# 制作計画: 案件完了ライフサイクル・顧客保護分離・マニュアル＆自己診断・並列オーケストレーション（ADR-0005）

- **作成日**: 2026-12-05
- **関連 ADR**: `docs/adr/0005-delivery-lifecycle-and-orchestration.md`
- **目的**: 「開発完了（ZIP作成）」から一歩進め、顧客導入・受入確認（案件完了）・顧客保護領域を守った差分アップデート・マニュアル 4 点＋自己診断 `doctor`・agente側並列オーケストレーション標準（`skills/orchestrate/`）を整備する。

## 実施内容

1. **顧客テンプレートの刷新（`skills/make-sellable-agent/assets/agent-repo/`）**
   - `VERSION`・`CHANGELOG.md`・顧客保護領域（`customer/settings.md`、`customer/rules.md`）・標準マニュアル 4 点（`docs/manual/01-setup.md`〜`04-update-guide.md`）・自己診断スキル（`skills/doctor/SKILL.md`）を追加し、`AGENTS.md` を顧客保護分離に対応させる。
2. **`skills/make-sellable-agent/` の 6 段階化**
   - `SKILL.md` および `references/1-interview.md`〜`4-check-and-package.md` を更新し、`5-handoff-and-uat.md`（段階 5：導入・UAT＝案件完了）と `6-maintenance-and-updates.md`（段階 6：3 区分トリアージ・回帰テスト・差分アップデート ZIP）を新設する（旧 `5-improve-in-use.md` は統合削除）。
   - Google Drive 接続の 2 パターン標準（リモート MCP＋OAuth 2.1 第一推奨／ローカル `workspace-mcp`）および `promptfoo`・`@modelcontextprotocol/inspector`（MIT）の装備手順を組み込む。
3. **agente側の並列オーケストレーション標準と関連文書更新**
   - `skills/orchestrate/SKILL.md` を新設し、`AGENTS.md`、`skills/code-review/SKILL.md`、`README.md`、`.github/workflows/guardrails.yml`（必須 38 ファイル）、`docs/agents/handover-archive.md`、`docs/agents/handover.md`（最新 3 件維持）を更新する。

## 検証方法

- 旧 `5-improve-in-use.md` が削除され、壊れた参照がないことを確認する。
- `mcp-config.json`（JSON）および `.github/workflows/guardrails.yml`（YAML）の構文エラーゼロを確認する。
- `.github/workflows/guardrails.yml` のステップ 1〜7 をローカルで実行し、全項目終了コード 0・エラー 0 件・警告 0 件（必須 38 件 OK、`_Avoid_` 混入なし、`handover.md` 3 件 OK、全 11 件の `SKILL.md` 500 行未満 OK）を確認する。
- ステップ 8（Gitleaks）およびステップ 9（`skill-validator`）を CI と同一 SHA-256・同一コマンドでローカル実行し、agente 8 スキル・テンプレート 3 スキルともにエラー 0 件・警告 0 件（終了コード 0）を確認する（ステップ 10 の `cisco-ai-skill-scanner` は環境の PyPI 制約によりローカル未実行のため push 後に GitHub Actions で実測確認する）。
- `skills/code-review/SKILL.md` 基準の照合後にローカルコミットを作成し、`git push` の実施可否を利用者へ確認する。
