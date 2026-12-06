# 引き継ぎメモ

> 運用ルール:
> - 新しい記録は、この下の区切り線 `---` の**直下**に `## YYYY-MM-DD 一言` 形式で追記する。
> - 各記録には **決めたこと**・**次にやること**・**未解決の問題** の3項目を書く。
> - このファイルには**最新の3件だけ**を残す（コードブロック内の `## ` は見出しとして数えない）。
> - 4件目以降の古い記録は、スクリプトを使わずAI自身が `docs/agents/handover-archive.md` の `---` 直下へ移す。

---

## 2026-12-06 白紙ヒアリング・調査固定手順・段階ゲート方式

- **決めたこと**:
  - 要望ヒアリングは誘導・実例・おすすめ案なしで白紙、技術・運用の分岐点だけ選択肢と推奨案付き（AGENTS.md・grill-with-docs・1-interview.md・CONTEXT.md を更新）。
  - OSS調査を固定手順化（探す場所4つ・検索語3つ・候補3つ・独立再調査・ページ別の取り方）。段階1〜5を1ステップずつ進め、`skills/make-sellable-agent/scripts/gate.py` で段階ゲート検査、`guardrails.yml` 11番で手順書の消失を検査。案件を仕立てる依頼は最初に手順書とグリルを読む入口の合図を AGENTS.md に追加。
  - 動画クリエイター向け `video-editing-assist-agent` v1.0.0は独立した非公開リポジトリ `rahiseko-alt/video-editing-assist-agent`（agenteと無関係）に出した。段階1〜4は実施済みだが、新ゲートでは不合格（グリル使用記録・独立再調査・探した場所の記録・独立採点記録が未記載）。制作記録（spec.md・evals・acceptance.md・ZIP）は独立した非公開リポジトリ `rahiseko-alt/video-editing-assist-build-records` に保存済み（agenteの `tailor/` の写しは不要）。agenteの手順書は「案件フォルダはagenteの外に作る」に修正済み。
- **次にやること**:
  - 案件の記録を事実どおり書き足し、独立再調査（未確認のPyPI・MCP一覧・公式レジストリ）を別の調査役で行い、ゲートを通す。
  - 調査で出た `faster-whisper` / `whisper.cpp`（文字起こし）、`srt`（MIT、`pysrt` は GPL で不採用）を設計に足すか利用者と決める。
  - 失敗の教訓を3段階（索引→要約→詳細）で貯める `docs/lessons/` を作るか決める。
  - 実機（MacBook Pro・Premiere Pro）での受入確認は利用者が機材を持たないため、顧客本人の環境で行う。
- **未解決の問題**:
  - `guardrails.yml` の文法確認（この環境に yaml なし）と、`gate.py` のガード組み込みが未実施。
  - Google 公式リモート Drive MCP の個人アカウントでの読み取り可否は実機で未確認。

## 2026-12-05 案件完了ライフサイクル・顧客保護分離・マニュアル標準・並列オーケストレーション標準（ADR-0005）

- **決めたこと**:
  - 「開発完了（段階4）」と「案件完了（段階5：顧客端末導入・`点検`・実務1回通し・`acceptance.md` 合格）」を分離し、段階6（3区分トリアージ・回帰テスト・差分アップデート ZIP）を含む6段階ライフサイクルを標準化した（ADR-0005）。
  - `skills/make-sellable-agent/assets/agent-repo/` を「顧客保護領域（`customer/settings.md`・`customer/rules.md`・`mcp-config.json`・`docs/agent/`）」と「本体領域（`VERSION`・`CHANGELOG.md`・`docs/manual/` 4点＋HTML版・`skills/doctor/SKILL.md` 等）」へ物理分離し、Google Drive 接続をリモート MCP＋OAuth 2.1 第一推奨の2パターン標準へ刷新した。
  - 回帰・接続テスト標準（`promptfoo` MIT・`@modelcontextprotocol/inspector` MIT）と、agente側限定の役割別モデル振り分け・並列オーケストレーション標準 `skills/orchestrate/SKILL.md` を新設し、`.github/workflows/guardrails.yml` を必須38ファイルへ拡張した。
  - 4件目となった「2026-12-05 独立採点サブエージェント…」を `docs/agents/handover-archive.md` へ移し、最新3件を維持した。
  - `main` ブランチへ送信し、GitHub Actions（`Guardrails` 全10項目、`47596311481`、全11スキル `SAFE`）の成功を確認した。
- **次にやること**:
  - 既存の `stock/` 製品フォルダを持ち込む、または `skills/make-sellable-agent/SKILL.md` で最初の顧客案件制作を開始する。
- **未解決の問題**:
  - なし

## 2026-12-05 Google Drive MCP 最新化・禁止語句登録・CI ガードレール OSS 強化（ADR-0004）

- **決めたこと**:
  - 廃止済みの旧 Google Drive MCP パッケージを `CONTEXT.md` の `## _Avoid_` へ登録し、納品テンプレートの既定（`skills/make-sellable-agent/assets/agent-repo/mcp-config.json`）を MIT ライセンスの `taylorwilsdon/google_workspace_mcp`（`uvx workspace-mcp --tool-tier core --tools drive --read-only`）へ刷新した（Google 公式リモート Drive MCP への切替案内も `references/2-build.md` 等に併記）。
  - `.github/workflows/guardrails.yml`（最小権限 `contents: read`・`fetch-depth: 0`・必須 25 ファイル）へ、`gitleaks` `v8.30.1`（MIT・SHA-256 検証付き）、`agent-ecosystem/skill-validator` `v1.8.0`（MIT・SHA-256 検証付き）、`cisco-ai-defense/skill-scanner` `2.3.3`（Apache-2.0）の 3 つの安全 OSS 検査を追加した（ADR-0004）。
  - `docs/agents/handover-archive.md` を新設し、4 件目となった 2026-12-04 の記録をアーカイブへ移して最新 3 件を維持した。
- **次にやること**:
  - 既存の `stock/` 製品フォルダを持ち込む、または `skills/make-sellable-agent/SKILL.md` で最初の顧客案件制作を開始する（GitHub Actions 全10項目は `47593906660` で合格済み）。
- **未解決の問題**:
  - なし
