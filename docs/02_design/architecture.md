# 基本設計書：全体構成・URL探索・シート設計（architecture.md）

## 1. システム全体構成

Google スプレッドシートを管理UI兼データストアとし、Google Apps Script (GAS) 上で **「広報ところざわ PDF 自動探索 → Gemini API 構造化解析 → シート保存 → LINE Messaging API 通知」** を一気通貫で実行します。

```mermaid
flowchart TD
    Trigger["GAS時間トリガー<br/>(毎月1日〜5日 朝9時)"] --> Main["main.gs<br/>オーケストレーター"]
    Menu["スプレッドシート<br/>カスタムメニュー(手動)"] --> Main

    Main -->|"1. 当月処理済チェック"| Sheet[("Google スプレッドシート<br/>設定 / 2表 / 実行履歴")]
    Main -->|"2. 最新号HTML取得・PDF特定"| Finder["kohoFinder.gs"]
    Finder -->|"HTTP GET"| CityHP["所沢市公式HP<br/>広報ところざわ PDF版"]
    Main -->|"3. 1ページPDF取得・検証"| Fetcher["pdfFetcher.gs"]
    Fetcher -->|"HTTP GET"| CityHP
    Main -->|"4. 表・注記をJSON抽出"| Parser["geminiParser.gs"]
    Parser -->|"POST generateContent"| Gemini["Gemini API"]
    Main -->|"5. 構造検証・電話番号整形"| Validator["validator.gs"]
    Main -->|"6. 結果・履歴保存"| SheetMgr["sheetManager.gs"]
    SheetMgr --> Sheet
    Main -->|"7. 月次通知 / エラー通知"| Line["lineNotifier.gs"]
    Line -->|"POST /v2/bot/message/broadcast & push"| LineAPI["LINE Messaging API"]

    User["LINEユーザー (Want)"] -->|"メッセージ送信"| Webhook["main.gs / doPost<br/>(Want: Reply API)"]
    Webhook -->|"最新データ読込"| Sheet
    Webhook -->|"POST /v2/bot/message/reply"| LineAPI
```

---

## 2. モジュール構成（`src/` 配下）

責務分離の方針に基づき、以下9ファイル構成とします。

| ファイル名 | 主な責務 |
| :--- | :--- |
| `appsscript.json` | GAS マニフェスト（タイムゾーン `Asia/Tokyo`、OAuth スコープ定義） |
| `config.gs` | 定数・シート名・スクリプトプロパティ（APIキー／LINEトークン等）・`設定` シート読み込み |
| `kohoFinder.gs` | 所沢市公式HPの月別HTML探索、および最終頁（1ページ単体PDF）URLの自動特定 |
| `pdfFetcher.gs` | PDFダウンロード、Content-Type／マジックバイト（`%PDF-`）／サイズ上限（15MB）検証、Base64変換 |
| `geminiParser.gs` | Gemini API 呼び出し（PDFマルチモーダル入力＋`responseSchema`構造化JSON出力・リトライ制御） |
| `validator.gs` | 抽出JSONの必須項目チェック、市外局番（`04-`）補完・整形、警告メッセージ生成 |
| `sheetManager.gs` | カスタムメニュー登録、シート初期化、最新2表の書き込み、`実行履歴` の冪等管理 |
| `lineNotifier.gs` | LINE Messaging API 向けテキスト整形、Push通知（月次更新／エラー）、（Want）Reply応答 |
| `main.gs` | 月次トリガーのエントリポイント、手動実行オーケストレーション、トリガー設定、（Want）`doPost` |

---

## 3. 広報ところざわ URL 自動探索アルゴリズム（`kohoFinder.gs`）

### 3.1 実サイトHTML構造の確認結果（令和8年12月号）
`https://www.city.tokorozawa.saitama.jp/tokoronews/koho/koho_pdf_23/r8/12.html` の実測HTMLでは、以下のように各ページ単体PDFと全ページ統合PDFが並んでいます。

```html
<a class="pdf" href="12.files/16.pdf" target="_blank">16ページ　市民カメラマンの撮れたてNews／休日急患当番医　ほか（PDF：665KB）</a>
<a class="pdf" href="12.files/1-16.pdf" target="_blank">PDF全ページ（開くのに少し時間がかかります）（PDF：5,635KB）</a>
```

* 最終頁の単体PDF（`16.pdf`）は **約 665KB** と極めて軽量です。
* 全ページ統合PDFは `1-16.pdf` のようにハイフンを含み、テキストに `PDF全ページ` が含まれます。

### 3.2 月別HTMLページの探索（年跨ぎ・暦年／年度フォールバック）
対象年月（西暦 `year`, 月 `month`）から以下の候補URLを順に `UrlFetchApp.fetch()` で確認し、最初に HTTP 200 を返したHTMLを採用します（重複候補は除外）。

* `reiwaCalendar = year - 2018`（暦年：2026年→`8`、2027年→`9`）
* `reiwaFiscal = (month >= 4 ? year : year - 1) - 2018`（年度：2027年1〜3月→`8`）
* `base = "https://www.city.tokorozawa.saitama.jp/tokoronews/koho/koho_pdf_23"`

1. `${base}/r${reiwaCalendar}/${month}.html`
2. `${base}/r${reiwaCalendar}/${pad2(month)}.html`
3. `${base}/r${reiwaFiscal}/${month}.html`
4. `${base}/r${reiwaFiscal}/${pad2(month)}.html`

### 3.3 最終頁（1ページ単体PDF）の特定ルール
取得したHTMLから `<a ... href="([^"]+\.pdf)"[^>]*>([\s\S]*?)<\/a>` をすべて抽出し、以下を適用します。

1. **除外フィルタ**：リンクテキストに `全ページ` を含むもの、またはファイル名がハイフン付き範囲指定（例：`1-16.pdf`）のものを除外する。
2. **優先一致（キーワード）**：残った単体PDFリンクのうち、リンクテキストに `休日急患当番医` または `小児` または `急患` を含むリンクを採用する。
3. **フォールバック（最大ページ番号）**：キーワード一致がない場合、単体PDFファイル名（例：`16.pdf`、`20.pdf`）の数値部分が最大のものを最終頁として採用する。
4. **相対URL解決**：抽出した `href`（例：`12.files/16.pdf`）を、取得成功したHTMLのディレクトリURL基準で絶対URLへ解決する。

### 3.4 手動リカバリ（A案フォールバック）
* `設定` シートの `MANUAL_PDF_URL` にURLが入力されている場合、手動メニュー実行時は自動探索をスキップし、指定されたPDF URLを直接取得・解析します。

---

## 4. 自動実行スケジュールと冪等性設計

毎月1日の広報公開タイミングのズレ（土日祝や午前中の更新遅延）を吸収しつつ、二重通知を防止します。

* **トリガー方式**：GAS の日次時間主導トリガー（毎日 **午前 9:00〜10:00**）を1本設定し、コード冒頭で以下を判定します。
  1. `設定` シートの `AUTO_RUN_ENABLED` が `TRUE` でなければ終了。
  2. 当日の日付が **毎月 1日〜5日** の範囲外であれば即終了（処理時間1秒未満）。
  3. `実行履歴` シートに当月（`YYYY-MM`）の `通知済` レコードが既に存在すれば即終了（**冪等性担保**）。
  4. 自動探索 → PDF取得 → Gemini解析 → シート保存 → LINE Push通知を実行。
     * **1日〜4日に未公開（HTTP 404）の場合**：エラー通知は送らず、`実行履歴` に `未公開待機` を記録して翌日リトライ。
     * **5日（最終リトライ日）でも失敗した場合、または解析・LINE送信エラーが発生した場合**：`実行履歴` に `エラー` を記録し、LINEへエラー通知を送信（手動URL入力によるリカバリを案内）。

---

## 5. スプレッドシート設計

スプレッドシートは以下の4シート構成とします。

### 5.1 `設定` シート（Key-Value形式）

| 設定キー | デフォルト値 | 説明 |
| :--- | :--- | :--- |
| `AUTO_RUN_ENABLED` | `TRUE` | 月次自動実行（1〜5日チェック）の有効／無効 |
| `GEMINI_MODEL` | `gemini-3.8-flash` | 使用する Gemini モデル名（無料枠対応。`gemini-4-hydrogen` 等へもシート上で変更可能） |
| `AREA_CODE_PREFIX` | `04-` | 市内局番のみ（例：`2937-3630`）の場合に補完する市外局番 |
| `MANUAL_PDF_URL` | `""` | 手動リカバリ用のPDF直接URL（空欄時は自動探索） |
| `MANUAL_YEAR_MONTH` | `""` | 手動実行時の対象年月（例：`2026-12`。空欄時は当月またはPDFから自動判定） |

### 5.2 `日曜祝休日診療` シート（最新号の表1）
* 上部メタ行：対象年月、取得元PDF URL、更新日時
* テーブル列：`医療機関名` | `所在地` | `電話番号（整形済）` | `日曜_午前` | `日曜_午後` | `祝休日_午前` | `祝休日_午後`
* テーブル下部：表下部の注記一覧（`※`、`◎` 等）

### 5.3 `小児急患診療` シート（最新号の表2）
* 上部メタ行：施設名（市民医療センター）、所在地、電話番号（整形済）
* テーブル列：`事業名` | `受付時間` | `月` | `火` | `水` | `木` | `金` | `土` | `日` | `祝休日` | `実施日・補足`
* テーブル下部：表下部の注記一覧（`※1`、`※2`、`◎` 等）

### 5.4 `実行履歴` シート（ログ兼冪等管理）
* 列構成：`実行日時` | `対象年月` | `実行種別(自動/手動)` | `取得PDF_URL` | `ステータス(通知済/解析済/未公開待機/エラー)` | `LINE通知日時` | `備考・エラー詳細`

---

## 6. スクリプトプロパティ設計（機密情報）

ソースコードやシートには一切記載せず、GAS の「プロジェクトの設定 ＞ スクリプト プロパティ」で管理します。

| プロパティキー | 必須 | 説明 |
| :--- | :---: | :--- |
| `GEMINI_API_KEY` | 必須 | Google AI Studio で発行した Gemini API キー |
| `LINE_CHANNEL_ACCESS_TOKEN` | 必須 | LINE Developers で発行した長期チャネルアクセストークン |
| `LINE_TARGET_ID` | 必須 | 管理者（ご自身）の `userId`（テスト通知・エラー通知の送信先。月次本番配信は Broadcast で友だち全員へ送信） |

---

## 7. カスタムメニュー設計

スプレッドシート起動時（`onOpen`）に **「小児科休日診療」** メニューを追加します。

1. `① シートを初期化（設定・2表・履歴）`
2. `② 最新号を取得・解析してシートへ保存（通知なし）` — 解析確認用
3. `③ 最新号を取得・解析して全員へLINE通知（Broadcast）` — 本番相当（確認ダイアログあり）
4. `④ 保存済みの最新情報を管理者のみへテスト通知` — ご自身のみの動作確認用（家族のトークを汚さない）
5. `⑤ 保存済みの最新情報を全員へ再通知（Broadcast）` — 友だち全員への手動再送用（確認ダイアログあり）
6. `⑥ 毎月自動実行トリガーを設定` / `⑦ 毎月自動実行トリガーを解除`
