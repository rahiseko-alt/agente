# 制作計画: Google Drive MCP 最新化・禁止語句登録・CI ガードレール OSS 強化

- **作成日**: 2026-12-05
- **関連 ADR**: `docs/adr/0004-oss-guardrails-and-drive-mcp.md`
- **目的**: ツール・モデル・OS非依存およびライセンス方針（MIT / Apache-2.0 のみ、GPL/AGPL 同梱禁止）を維持したまま、廃止済み Google Drive MCP の排除と GitHub Actions ガードレール検査（秘密情報履歴・スキル標準仕様・スキルセキュリティ）を強化する。

## 実施内容

1. **廃止済み Google Drive MCP の排除と `_Avoid_` 登録**
   - `CONTEXT.md` の `## _Avoid_` に廃止済み旧 Google Drive MCP パッケージを登録する。
   - `skills/make-sellable-agent/assets/agent-repo/mcp-config.json` を MIT ライセンスの `taylorwilsdon/google_workspace_mcp`（`uvx workspace-mcp --tool-tier core --tools drive --read-only`）へ刷新する。
   - `skills/make-sellable-agent/references/1-interview.md`、`2-build.md`、`4-check-and-package.md` を更新し、テンプレートファイルのパス明記・最小権限既定・Google 公式リモート Drive MCP への切替案内を整備する。
2. **GitHub Actions ガードレールの OSS 強化（`.github/workflows/guardrails.yml`）**
   - 最小権限 `permissions: contents: read` と `actions/checkout@v4` の `fetch-depth: 0` を設定し、必須ファイル一覧へ `docs/adr/0004-oss-guardrails-and-drive-mcp.md` を追加する（計25件）。
   - ステップ 8（`gitleaks` `v8.30.1`・MIT・SHA-256 検証付き）、ステップ 9（`agent-ecosystem/skill-validator` `v1.8.0`・MIT・SHA-256 検証付き）、ステップ 10（`cisco-ai-defense/skill-scanner` `2.3.3`・Apache-2.0）を追加する。
3. **設計記録・説明書・引き継ぎメモの更新**
   - `docs/adr/0004-oss-guardrails-and-drive-mcp.md` と本計画書を作成し、`README.md` の自動強制チェック一覧を 10 項目へ更新する。
   - `docs/agents/handover-archive.md` を新設して最古記録（2026-12-04）を移動し、`docs/agents/handover.md` を最新 3 件に保って今回の変更を追記する。

## 検証方法

- `mcp-config.json` の JSON 構文および `.github/workflows/guardrails.yml` の YAML 構文を確認する。
- `.github/workflows/guardrails.yml` のステップ 1〜7 をローカルで実行し、全項目終了コード 0・エラー 0 件・警告 0 件を確認する。
- ステップ 8（Gitleaks）およびステップ 9（`skill-validator`）を CI と同一バージョン・SHA-256 検証・コマンドでローカル実行し、エラー 0 件・警告 0 件を確認する（ステップ 10 の `cisco-ai-skill-scanner` は環境通信制約の有無を正直に報告し、GitHub 送信後の GitHub Actions で実測確認する）。
- `skills/code-review/SKILL.md` 基準で `CONTEXT.md`（`_Avoid_` を含む）と `docs/adr/0001`〜`0004` に照合違反がないことを確認し、ローカルコミットを作成する（`git push` は利用者確認後に実施）。
