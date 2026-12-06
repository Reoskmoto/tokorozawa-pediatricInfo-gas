# 基本設計書：Gemini API プロンプト＆JSONスキーマ設計（prompt_design.md）

## 1. API 呼び出し仕様

Gemini REST API の `generateContent` に対して1ページ単体PDFを `inlineData`（Base64）で送信し、`responseSchema` により構造化 JSON を取得します。

* **エンドポイント**：`https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`
* **デフォルトモデル**：`gemini-3.8-flash`（`設定` シートの `GEMINI_MODEL` で変更可）
* **認証方式**：リクエストヘッダ `x-goog-api-key: <GEMINI_API_KEY>`
* **生成パラメータ（`generationConfig`）**：
  * `temperature`: `0.1`（表記ゆれ・推測補完を抑制）
  * `responseMimeType`: `"application/json"`
  * `responseSchema`: 本書2章のスキーマ定義
  * `thinkingConfig`: `{ "thinkingLevel": "low" }`（1ページ表抽出のため思考オーバーヘッドを抑制）
* **リトライ方針**：
  * HTTP `429` / `500` / `503` の一時エラー時は、ウェイト（5秒 → 10秒）を挟み最大2回リトライする。
  * HTTP `400` / `401` / `403` / `404` 等の恒久エラーは即時失敗とし、エラー詳細を呼び出し元へ返す。

---

## 2. 構造化出力 JSON スキーマ（`responseSchema`）

広報ところざわ最終頁の **「小児科日曜日・祝休日診療」** および **「小児急患診療（市民医療センター）」** の2表と付随注記を欠落なく表現するため、以下のスキーマを定義します。

```json
{
  "type": "OBJECT",
  "properties": {
    "issueYearMonth": {
      "type": "STRING",
      "description": "広報紙の対象年月（西暦 YYYY-MM 形式。例: 令和8年12月号なら 2026-12）。PDFから判別できない場合は空文字"
    },
    "issueLabel": {
      "type": "STRING",
      "description": "広報紙の号数表記（例: 令和8年12月号）。記載がなければ空文字"
    },
    "sundayHolidayClinics": {
      "type": "ARRAY",
      "description": "「小児科日曜日・祝休日診療」の表に記載された医療機関一覧（掲載順）",
      "items": {
        "type": "OBJECT",
        "properties": {
          "name": {
            "type": "STRING",
            "description": "医療機関名（改行は除去して1行にする）"
          },
          "address": {
            "type": "STRING",
            "description": "所在地（改行は除去して1行にする）"
          },
          "phone": {
            "type": "STRING",
            "description": "電話番号（PDF記載どおり。例: 2937-3630）"
          },
          "sunAm": {
            "type": "STRING",
            "description": "日曜日・午前の記号および注記（例: ○、○(第2休)、×）"
          },
          "sunPm": {
            "type": "STRING",
            "description": "日曜日・午後の記号および注記（例: ×、○※）"
          },
          "holidayAm": {
            "type": "STRING",
            "description": "祝休日・午前の記号および注記（例: ○、×）"
          },
          "holidayPm": {
            "type": "STRING",
            "description": "祝休日・午後の記号および注記（例: ×、○※）"
          }
        },
        "required": ["name", "address", "phone", "sunAm", "sunPm", "holidayAm", "holidayPm"]
      }
    },
    "sundayHolidayNotes": {
      "type": "ARRAY",
      "items": { "type": "STRING" },
      "description": "「小児科日曜日・祝休日診療」の表直下に記載された注記一覧（※、◎、その他の案内文を1項目ずつ省略せず抽出）"
    },
    "emergencyCenter": {
      "type": "OBJECT",
      "description": "「小児急患診療（市民医療センター）」の情報",
      "properties": {
        "facilityName": {
          "type": "STRING",
          "description": "施設名（例: 市民医療センター）"
        },
        "address": {
          "type": "STRING",
          "description": "所在地（例: 上安松1224-1）"
        },
        "phone": {
          "type": "STRING",
          "description": "電話番号（PDF記載どおり。例: 2992-1151）"
        },
        "services": {
          "type": "ARRAY",
          "description": "事業名・受付時間ごとの行一覧（同一事業名で受付時間が複数行に分かれる場合は別要素として出力し、事業名を各行に明記する）",
          "items": {
            "type": "OBJECT",
            "properties": {
              "serviceName": {
                "type": "STRING",
                "description": "事業名（例: 夜間急患診療、深夜帯急患診療、日曜日・休日急患診療）"
              },
              "receptionHours": {
                "type": "STRING",
                "description": "受付時間（複数時間帯がある場合は「 / 」で連結。注記記号 ※2 等も含める）"
              },
              "mon": { "type": "STRING", "description": "月曜の記号（○、×、−、○※1 等。日付列結合行は空文字）" },
              "tue": { "type": "STRING", "description": "火曜の記号" },
              "wed": { "type": "STRING", "description": "水曜の記号" },
              "thu": { "type": "STRING", "description": "木曜の記号" },
              "fri": { "type": "STRING", "description": "金曜の記号" },
              "sat": { "type": "STRING", "description": "土曜の記号" },
              "sun": { "type": "STRING", "description": "日曜の記号" },
              "holiday": { "type": "STRING", "description": "祝休日の記号" },
              "specificDates": {
                "type": "STRING",
                "description": "曜日欄の代わりに具体的な実施日一覧が記載されている場合の文字列（例: 12月6日(日)・13日(日)・…）。該当しない行は空文字"
              }
            },
            "required": [
              "serviceName",
              "receptionHours",
              "mon",
              "tue",
              "wed",
              "thu",
              "fri",
              "sat",
              "sun",
              "holiday",
              "specificDates"
            ]
          }
        },
        "notes": {
          "type": "ARRAY",
          "items": { "type": "STRING" },
          "description": "「小児急患診療」の表直下に記載された注記一覧（※1、※2、◎ などを省略せず1項目ずつ抽出）"
        }
      },
      "required": ["facilityName", "address", "phone", "services", "notes"]
    }
  },
  "required": [
    "issueYearMonth",
    "issueLabel",
    "sundayHolidayClinics",
    "sundayHolidayNotes",
    "emergencyCenter"
  ]
}
```

---

## 3. プロンプト設計

```text
あなたは日本の自治体が発行する広報紙PDFから医療情報を正確に構造化する専門家です。
添付された「広報ところざわ」の1ページPDFから、以下の2つのセクションのみを抽出し、指定JSONスキーマに従って出力してください。

【抽出対象】
1. 「小児科日曜日・祝休日診療」の表およびその直下の注記
2. 「小児急患診療」（市民医療センター）の表およびその直下の注記

【抽出対象外（絶対に混ぜないこと）】
- ページ上部の「休日急患当番医」の表や、医療以外の記事（市民カメラマン等）は含めないこと。

【厳守ルール】
1. 表記の忠実な再現と改行の除去：
   - 医療機関名・所在地・注記文の途中にあるレイアウト上の改行は除去し、自然な1行テキストにすること。
   - 電話番号はハイフンを含めてPDFの記載どおりに抽出すること（勝手に市外局番を推測しないこと）。
2. セル内注記・記号の厳密な保持：
   - 「○」「×」「−」「○(第2休)」「○※」「○※1」などの記号と注記マークを絶対に省略しないこと。
   - 特に「×」と「−」を取り違えないこと。
3. 結合セルの明示展開（「小児急患診療」表）：
   - 「夜間急患診療」のように1つの事業名に対して受付時間が2行に分かれている場合は、`services` 配列に2要素として出力し、どちらの要素にも `serviceName` に「夜間急患診療」を設定すること。
   - 「日曜日・休日急患診療」のように月〜祝休日の列が結合されて具体的な実施日が書かれている行は、`mon`〜`holiday` をすべて空文字 `""` にし、実施日テキスト全体をそのまま `specificDates` に格納すること。
4. 表直下の注記（重要）：
   - 年末年始の休診・特別診療（◎）、受付時間変更（※・※1）、要事前問い合わせ（※2）など、表の直下にある注記は1文字も要約・省略せず配列へ格納すること。
   - 2つの表それぞれの注記を混同せず、`sundayHolidayNotes` と `emergencyCenter.notes` に正しく振り分けること。
5. 対象年月の和暦→西暦変換（推測禁止）：
   - ページ内に号数・年号が明記されている場合のみ `issueYearMonth`（例：`2026-12`）と `issueLabel`（例：`令和8年12月号`）を出力すること。カレンダーの曜日並びから年を推測せず、明記がなければ必ず空文字 `""` にすること。
```

---

## 4. 抽出後の検証・正規化ルール（`validator.gs` との役割分担）

AI 側の負担とハルシネーションを防ぐため、電話番号の補完や整合性チェックはプログラム側（`validator.gs`）で行います。

1. **必須データ検証（エラー扱い）**
   * `sundayHolidayClinics` が 0 件、または `emergencyCenter.services` が 0 件の場合は「対象表が抽出できなかった（誤ったページのPDFを取得した可能性）」としてエラー送出する。
   * 各医療機関の `name` が空文字の場合はエラーとする。
2. **電話番号の整形（`AREA_CODE_PREFIX` = `04-` 補完）**
   * 全角数字・長音記号（`ー`/`―`/`−`）を半角数字・半角ハイフン（`-`）へ正規化。
   * `^\d{4}-\d{4}$`（例：`2937-3630`）のように市外局番が省略されている場合、先頭に `04-` を付与して `04-2937-3630` とする（LINE上でタップ発信しやすくするため）。
   * すでに `0` から始まる市外局番付き（例：`04-2937-3630`）の場合はそのまま保持する。
3. **記号の正規化・警告チェック**
   * `○`/`〇` の揺れを `○` へ統一、`×`/`✕` を `×` へ統一。
   * 表セル内に `※` 系マークがあるにもかかわらず対応する注記リストが空の場合、警告メッセージを生成して `実行履歴` の備考欄へ記録する（処理自体は止めない）。
4. **対象年月の決定優先順位（AI誤推測防止）**
   * 最終頁単体PDFに年号表記がない場合、AIが曜日並びから別の年（例：2026年12月を2020年12月）と誤推測する事象を防ぐため、プログラム側（`validator.gs`）で **「URL / 探索対象年月（`fallbackYearMonth`）」を最優先** とし、`issueLabel`（例：`令和8年12月号`）も確定年月から自動生成する。AI 抽出値は上記が取得できない場合の最終フォールバックのみに使用する。
