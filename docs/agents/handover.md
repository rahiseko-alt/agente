# 引き継ぎメモ

> 運用ルール:
> - 新しい記録は、この下の区切り線 `---` の**直下**に `## YYYY-MM-DD 一言` 形式で追記する。
> - 各記録には **決めたこと**・**次にやること**・**未解決の問題** の3項目を書く。
> - このファイルには**最新の3件だけ**を残す（コードブロック内の `## ` は見出しとして数えない）。
> - 4件目以降の古い記録は、スクリプトを使わずAI自身が `docs/agents/handover-archive.md` の `---` 直下へ移す。

---

## 2026-12-05 案件完了ライフサイクル・顧客保護分離・マニュアル標準・並列オーケストレーション標準（ADR-0005）

- **決めたこと**:
  - 「開発完了（段階4）」と「案件完了（段階5：顧客端末導入・`点検`・実務1回通し・`acceptance.md` 合格）」を分離し、段階6（3区分トリアージ・回帰テスト・差分アップデート ZIP）を含む6段階ライフサイクルを標準化した（ADR-0005）。
  - `skills/make-sellable-agent/assets/agent-repo/` を「顧客保護領域（`customer/settings.md`・`customer/rules.md`・`mcp-config.json`・`docs/agent/`）」と「本体領域（`VERSION`・`CHANGELOG.md`・`docs/manual/` 4点＋HTML版・`skills/doctor/SKILL.md` 等）」へ物理分離し、Google Drive 接続をリモート MCP＋OAuth 2.1 第一推奨の2パターン標準へ刷新した。
  - 回帰・接続テスト標準（`promptfoo` MIT・`@modelcontextprotocol/inspector` MIT）と、母艦側限定の役割別モデル振り分け・並列オーケストレーション標準 `skills/orchestrate/SKILL.md` を新設し、`.github/workflows/guardrails.yml` を必須38ファイルへ拡張した。
  - 4件目となった「2026-12-05 独立採点サブエージェント…」を `docs/agents/handover-archive.md` へ移し、最新3件を維持した。
- **次にやること**:
  - ローカルコミットを GitHub（`main`）へ送信し、GitHub Actions（`Guardrails` 全10項目、ステップ10の Cisco `skill-scanner` 含む）の成功を確認したうえで、最初の顧客案件または `stock/` 持ち込みを開始する。
- **未解決の問題**:
  - ステップ 10（`cisco-ai-skill-scanner`）は作業環境の PyPI 通信制約によりローカル未実行のため、GitHub 送信後の Actions で確認が必要。

## 2026-12-05 Google Drive MCP 最新化・禁止語句登録・CI ガードレール OSS 強化（ADR-0004）

- **決めたこと**:
  - 廃止済みの旧 Google Drive MCP パッケージを `CONTEXT.md` の `## _Avoid_` へ登録し、納品テンプレートの既定（`skills/make-sellable-agent/assets/agent-repo/mcp-config.json`）を MIT ライセンスの `taylorwilsdon/google_workspace_mcp`（`uvx workspace-mcp --tool-tier core --tools drive --read-only`）へ刷新した（Google 公式リモート Drive MCP への切替案内も `references/2-build.md` 等に併記）。
  - `.github/workflows/guardrails.yml`（最小権限 `contents: read`・`fetch-depth: 0`・必須 25 ファイル）へ、`gitleaks` `v8.30.1`（MIT・SHA-256 検証付き）、`agent-ecosystem/skill-validator` `v1.8.0`（MIT・SHA-256 検証付き）、`cisco-ai-defense/skill-scanner` `2.3.3`（Apache-2.0）の 3 つの安全 OSS 検査を追加した（ADR-0004）。
  - `docs/agents/handover-archive.md` を新設し、4 件目となった 2026-12-04 の記録をアーカイブへ移して最新 3 件を維持した。
- **次にやること**:
  - 既存の `stock/` 製品フォルダを持ち込む、または `skills/make-sellable-agent/SKILL.md` で最初の顧客案件制作を開始する（GitHub Actions 全10項目は `47593906660` で合格済み）。
- **未解決の問題**:
  - なし

## 2026-12-05 低遅延運用（s軽量化・1回まとめ確認・pause新設・ADR-0003）

- **決めたこと**:
  - `s` スキル（母艦・顧客テンプレート双方）を「会話1ターン目自動開始＝外部通信なしの高速モード（省略分は『未送信・PRは未確認（確認したいときは `s` と入力）』と明記・短い質問や雑談は本題へ即答）」と「明示 `s`／開始＝1回まとめ確認の完全確認モード」に分離した（ADR-0003）。
  - `AGENTS.md`・`s`・`f`・`next-step`・顧客テンプレートに「確認コマンドの原則1回まとめ実行」と「同一会話内で読み込み済み・未変更ファイルの重複読み込み防止」を組み込んだ。
  - 作業途中の会話リセット用スキル `skills/pause/SKILL.md` を新設し、`README.md` と `.github/workflows/guardrails.yml`（必須24ファイル）を更新した。
  - `main` ブランチを GitHub へ送信し、GitHub Actions（`Guardrails` 全7項目）の成功を確認した。
- **次にやること**:
  - 既存の `stock/` 製品フォルダを持ち込む、または `skills/make-sellable-agent/SKILL.md` で最初の顧客案件制作を開始する（必要に応じて `CONTEXT.md` の `_Avoid_` を登録）。
- **未解決の問題**:
  - なし
