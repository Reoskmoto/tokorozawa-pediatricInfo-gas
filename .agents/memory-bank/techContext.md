# Tech Context

## 技術スタック

* **実行環境**：Google Apps Script (GAS / V8 ランタイム)
* **データストア・管理UI**：Google スプレッドシート
* **AI解析**：Gemini API（デフォルト `gemini-3.8-flash`、`gemini-4-hydrogen` 等へ設定シートから変更可。`generateContent` / `inlineData` によるPDFマルチモーダル入力 ＋ `responseSchema` 構造化JSON出力）
* **通知・Bot**：LINE Messaging API（コミュニケーションプラン：月額0円・月200通無料Push枠、Reply API無料無制限）
* **ローカル開発・デプロイ**：`@google/clasp`

## 設計上の参考構成

* 過去の GAS プロジェクト（`gomi-calendar-gas`）における PDF 取得・Gemini 構造化出力・設定シート管理の責務分離パターンを踏襲。

## 技術的制約・前提

* GAS 1回あたりの実行時間上限：6分（1ページPDFの解析＋LINE送信は数秒〜十数秒で完了見込み）
* Gemini API `inlineData` 上限：20MB（Base64膨張を考慮し PDF は 15MB 上限。1ページPDFのため大幅余裕あり）
* LINE Notify は 2025年3月31日でサービス終了済みのため使用不可。LINE Messaging API を使用。
* Google Keep API は Google Workspace 法人専用のため使用不可。
* 機密情報（`GEMINI_API_KEY`, `LINE_CHANNEL_ACCESS_TOKEN`, `LINE_TARGET_ID` 等）は GAS スクリプトプロパティに格納し、リポジトリには含めない。
