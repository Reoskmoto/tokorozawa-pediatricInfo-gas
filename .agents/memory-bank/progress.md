# Progress

## 完了済み

* [x] 実現可否の調査（`tokorozawa.rlibrary.jp` / 所沢市公式HP PDF / Google Keep API / LINE Messaging API）
* [x] 基本方針の合意（取得元・抽出対象・LINE通知要件・プロジェクト名）
* [x] プロジェクト初期ディレクトリ構成・Memory Bank 整備
* [x] 要件定義書（`docs/01_requirements/requirements.md`）合意
* [x] 実サイトHTML構造検証（`r8/12.html`）
* [x] 基本設計書1/3（`docs/02_design/architecture.md`）合意
* [x] 基本設計書2/3（`docs/02_design/prompt_design.md`）合意
* [x] 基本設計書3/3（`docs/02_design/line_notification.md`）合意（A案複数宛先・エラー通知は管理者先頭1件のみ）
* [x] 検証観点書（`docs/03_verification/test_cases.md`）作成
* [x] Step 1：`appsscript.json`, `config.gs`, `kohoFinder.gs`, `pdfFetcher.gs` 実装・別エージェントレビュー・指摘修正・単体テスト完了
* [x] Step 2：`geminiParser.gs`, `validator.gs` 実装・別エージェントレビュー・指摘修正・単体テスト完了
* [x] Step 3：`sheetManager.gs`, `lineNotifier.gs`, `main.gs` 実装・別エージェントレビュー・指摘修正・統合単体テスト完了
* [x] `README.md` セットアップ・運用手順整備
* [x] 実環境 `clasp push`・実PDF（2026年12月号）解析確認・対象年月決定ロジック改善
* [x] LINE Broadcast 配信切替・管理者のみテスト通知追加・Flex Message（2枚カルーセル＋電話発信＋Googleマップリンク）実装・実機疎通確認完了
* [x] GitHub 公開前セキュリティ＆ローカルパス精査・ドキュメント整合性修正
* [x] LINE Webhook 友だち追加（`follow`）時の即時最新号配信対応・単体テスト・GAS Webアプリデプロイ＆実機疎通確認完了（友だち追加時＆トーク応答）

## 進行中

* [ ] GitHub 初回プッシュ ＆ 翌月の初回自動配信確認

## 今後の予定

* [ ] 翌月の自動実行結果に応じた微調整（必要時）
