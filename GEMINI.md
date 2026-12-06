# プロジェクト固有ルール（tokorozawa-pediatricInfo-gas）

本ファイルは、このプロジェクト配下で作業する際の開発方針・ドキュメント規約・Memory Bank運用ルールを定義します。

## 1. プロジェクト概要・前提

* **プロダクト**：所沢市が毎月発行する「広報ところざわ（PDF版）」の最終頁から小児科の日曜・祝休日診療および小児急患診療の情報を自動抽出し、LINE Messaging API で月1回自動通知するツール
* **MVPスコープ**：自分・家族向けの個人ツール（Google Apps Script + スプレッドシート + Gemini API + LINE Messaging API）
* **開発体制**：個人開発 × AI駆動開発

## 2. Memory Bank 運用ルール（必須）

本プロジェクトでは `.agents/memory-bank/` を作業コンテキストの記憶場所として使用する。

1. **作業開始時**：新しいセッションやタスクを開始する際は、`.agents/memory-bank/` 配下のファイル（特に `activeContext.md` と `progress.md`）を読み、現在のフェーズ・決定事項・未決論点を把握してから着手すること。
2. **作業中の参照**：確定した仕様・設計は `docs/` 配下を正本（Single Source of Truth）とし、推測で補完せず必ず該当ドキュメントを確認すること。
3. **節目での更新**：要件の合意、設計決定、タスク完了などの節目ごとに、`activeContext.md` と `progress.md`（必要に応じて `projectbrief.md` / `techContext.md`）を最新状態へ更新すること。

## 3. ドキュメントの正本（Single Source of Truth）

* **要件定義**：`docs/01_requirements/requirements.md`
* **基本設計**：`docs/02_design/` 配下
  * 全体構成・URL探索・シート設計：`docs/02_design/architecture.md`
  * AI解析プロンプト＆スキーマ：`docs/02_design/prompt_design.md`
  * LINE通知・Reply仕様：`docs/02_design/line_notification.md`
* **検証・テスト観点**：`docs/03_verification/test_cases.md`

## 4. 開発・設計の基本方針

* **安全・堅牢な自動取得**：市公式HPのURL規則（暦年/年度の揺れ・月ごとの総ページ数変動）を吸収するフォールバック探索を行い、自動取得失敗時は LINE へエラー通知＋手動URL指定でリカバリ可能とする。
* **医療情報の正確性担保**：抽出結果（特に休診例外・受付時間・第2休などの注記）はスプレッドシートへ履歴保存し、通知メッセージ内でも注記・元PDF URL を併記して確認しやすくする。
* **機密情報の保護**：Gemini APIキー、LINE チャネルアクセストークン、送信先ID（`userId`/`groupId`）、`.clasp.json`、`.clasprc.json` はコードやGitコミットに含めず、GASのスクリプトプロパティおよび `.gitignore` で保護する。
