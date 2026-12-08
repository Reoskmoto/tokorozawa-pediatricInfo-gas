# tokorozawa-pediatricInfo-gas

所沢市の広報紙「広報ところざわ（PDF版）」の最終頁から、小児科の日曜・祝休日診療および小児急患診療（市民医療センター）の情報を毎月自動で抽出し、LINE Messaging API で通知するツールです。

## 概要

* **構成**：Google スプレッドシート ＋ Google Apps Script (GAS) ＋ Gemini API ＋ LINE Messaging API
* **対象データ**：所沢市公式HP「広報ところざわ PDF版」の最終頁（1ページ単体PDF）
  * 小児科日曜日・祝休日診療（医療機関一覧＋注記）
  * 小児急患診療・市民医療センター（夜間／深夜帯／日曜・休日急患＋注記）
* **主な機能**：
  * **毎月自動取得・一斉配信（Broadcast / Flex Message）**：毎月1日〜5日に最新号の最終頁PDFを自動探索・取得し、Gemini API で構造化抽出して公式アカウントの **友だち全員** へ見やすい **2枚カルーセルカード** で一斉配信（通知済みの月は自動スキップ）
  * **ワンタップ操作対応**：電話番号のタップ発信（`tel:`）、住所の **Google マップリンク**、市民医療センターの電話・地図・原本PDFボタン付き
  * **管理者専用テスト＆エラー通知（Push）**：動作確認用の「管理者のみテスト通知」および自動取得失敗時のエラー通知は `LINE_TARGET_ID`（管理者のみ）へ Push 送信し、家族のトークを汚さない設計
  * **手動リカバリ対応**：自動取得失敗時は `設定` シートの `MANUAL_PDF_URL` から手動実行可能
  * **（Want）LINE 即時照会**：GAS ウェブアプリ（`doPost`）を Webhook 設定すると、LINE トークからのメッセージに対しシートの最新データを Reply API（無料・無制限）で即返信

## ディレクトリ構成

```text
tokorozawa-pediatricInfo-gas/
├── .agents/          # AI開発用コンテキスト（Memory Bank / ルール / スキル）
├── docs/             # 要件定義・基本設計・検証観点（正本）
├── src/              # GASソースコード（clasp で GAS へ反映）
│   ├── appsscript.json
│   ├── config.gs
│   ├── kohoFinder.gs
│   ├── pdfFetcher.gs
│   ├── geminiParser.gs
│   ├── validator.gs
│   ├── sheetManager.gs
│   ├── lineNotifier.gs
│   └── main.gs
├── GEMINI.md         # プロジェクト固有ルール
└── README.md         # 本ファイル
```

---

## セットアップ手順

### 1. 事前準備
1. [Apps Script ユーザー設定](https://script.google.com/home/usersettings) で **「Google Apps Script API」をオン** にします。
2. [Google AI Studio](https://aistudio.google.com/) で **Gemini API キー** を発行します（無料枠で `gemini-3.8-flash` 等が利用可能）。
3. LINE Official Account Manager で公式アカウントを作成し、設定から **Messaging API を有効化** します（コミュニケーションプラン：月額0円・月200通無料）。
4. LINE Developers コンソールで以下を取得し、配信を受け取るメンバー（本人・家族）で公式アカウントを友だち追加します。
   * **チャネルアクセストークン（長期）**
   * **あなたのユーザーID**（`U...` で始まるID。管理者向けのテスト通知・エラー通知用）
5. Google ドライブで新規スプレッドシート（例：`所沢市_小児科休日診療管理`）を作成します。

### 2. `clasp` でソースコードをスプレッドシートへ反映
PowerShell で本リポジトリ直下に移動し、以下を実行します。

```powershell
# .clasp.json.example を .clasp.json へコピーし、
# スプレッドシートの「拡張機能 ＞ Apps Script ＞ プロジェクトの設定」の「スクリプト ID」を記入

# ローカルの src/ を GAS へ反映（マニフェスト上書き確認が出たら y を入力）
clasp push
```

### 3. スクリプトプロパティの設定（機密情報）
スプレッドシートの「拡張機能 ＞ Apps Script ＞ プロジェクトの設定（歯車） ＞ スクリプト プロパティ」に以下3件を登録します。

| プロパティ名 | 設定値 |
| :--- | :--- |
| `GEMINI_API_KEY` | Google AI Studio の Gemini API キー |
| `LINE_CHANNEL_ACCESS_TOKEN` | LINE Developers のチャネルアクセストークン（長期） |
| `LINE_TARGET_ID` | 管理者（ご自身）の `userId`（テスト通知・エラー通知の宛先。月次本番配信は Broadcast で友だち全員へ送信） |

---

## 使い方

1. スプレッドシートを再読み込みすると、上部メニューに **「小児科休日診療」** が表示されます。
2. **「① シートを初期化（設定・2表・履歴）」** を実行します（初回のみ権限承認画面が表示されます）。
3. まずは疎通確認として **「② 最新号を取得・解析してシートへ保存（通知なし）」** を実行し、`日曜祝休日診療`・`小児急患診療` シートの抽出内容を確認します。
4. **「④ 保存済みの最新情報を管理者のみへテスト通知」** を実行し、ご自身の LINE だけで文面や電話番号リンクを確認します。
5. 問題なければ **「⑤ 保存済みの最新情報を全員へ再通知（Broadcast）」** でご家族への配信を確認し、最後に **「⑥ 毎月自動実行トリガーを設定」** を実行すれば完了です。

### （任意・Want）LINE 友だち追加時の即時配信＆トークからの即時照会を有効にする場合
1. Apps Script エディタの右上「デプロイ ＞ 新しいデプロイ ＞ ウェブアプリ」を選択します。
   * 次のユーザーとして実行：**自分**
   * アクセスできるユーザー：**全員**
2. 発行されたウェブアプリ URL を LINE Developers の **Webhook URL** に設定し、「Webhookの利用」をオンにします。
3. （推奨）LINE Official Account Manager の「応答設定」で **「あいさつメッセージ」をオフ** にします（Webhook 側の友だち追加メッセージと重複しないようにするため）。
4. 友だち追加時に案内テキスト＋最新号 Flex Message が自動返信され、以降も1対1トークで任意のメッセージを送ると最新号が即返信されます（`ID確認` と送るとそのトークの `userId` / `groupId` を確認できます）。

## ドキュメント

* 要件定義：[docs/01_requirements/requirements.md](docs/01_requirements/requirements.md)
* 基本設計：[architecture.md](docs/02_design/architecture.md) / [prompt_design.md](docs/02_design/prompt_design.md) / [line_notification.md](docs/02_design/line_notification.md)
* 検証観点：[docs/03_verification/test_cases.md](docs/03_verification/test_cases.md)
