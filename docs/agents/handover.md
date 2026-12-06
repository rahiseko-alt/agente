# 引き継ぎメモ

> 運用ルール:
> - 新しい記録は、この下の区切り線 `---` の**直下**に `## YYYY-MM-DD 一言` 形式で追記する。
> - 各記録には **決めたこと**・**次にやること**・**未解決の問題** の3項目を書く。
> - このファイルには**最新の3件だけ**を残す（コードブロック内の `## ` は見出しとして数えない）。
> - 4件目以降の古い記録は、スクリプトを使わずAI自身が `docs/agents/handover-archive.md` の `---` 直下へ移す。

---

## 2026-12-06 白紙ヒアリング・調査固定手順・段階ゲート方式・agenteから案件を切り離し

- **決めたこと**:
  - 要望ヒアリングは誘導・実例・おすすめ案なしで白紙、技術・運用の分岐点だけ選択肢と推奨案付き（AGENTS.md・grill-with-docs・1-interview.md・CONTEXT.md を更新済み）。
  - OSS調査は固定手順（探す場所4つ・検索語3つ・候補3つ・独立再調査・ページ別の取り方）。段階1〜5は1ステップずつ進め、`skills/make-sellable-agent/scripts/gate.py <案件フォルダ> <段階>` でゲート検査。`guardrails.yml` 11番で手順書の消失を検査。案件の依頼は最初に手順書とグリルを読む入口の合図を AGENTS.md に追加済み。
  - agente は「参考にするひな形と手順書」にとどめ、案件フォルダは agente の外・案件ごとに独立した非公開リポジトリにする。`tailor/` と `.gitignore`・`guardrails.yml` の除外は削除済み。「母艦」という呼称は使わず `agente` と書く（全文書き換え済み）。
  - 試作品 `studio-haru-video-ops` は破棄済み。
  - 今回の案件（動画クリエイター向け）:
    - エージェント本体（v1.0.0・20ファイル・agente 参照ゼロ）: `rahiseko-alt/video-editing-assist-agent`（非公開）。
    - 制作記録（spec.md・progress.md・acceptance.md・evals・ZIP）: `rahiseko-alt/video-editing-assist-build-records`（非公開）。
    - 実例テスト3件は独立採点で合格、段階1〜4は実施済みだが新ゲートでは不合格（グリル使用記録・独立再調査・探した場所の記録・独立採点記録が未記載）。
- **次にやること**（この順を推奨）:
  1. 独立再調査を別の調査役でやる（未確認だった PyPI の API・awesome-mcp-servers の元ファイル `curl`＋`grep`・公式MCPレジストリ）。結果を制作記録リポジトリの `spec.md` に「探した場所と未確認」「独立再調査」欄として書く。
  2. 文字起こし（`faster-whisper` MIT・`whisper.cpp` MIT。ローカル完結）を設計に足すか利用者と決める。足す場合は段階2〜4をやり直す。字幕の読み書きは `srt`（MIT）を使い `pysrt`（GPL）は不採用。
  3. 制作記録の `progress.md` に使用スキル記録（段階・スキル名・事実どおり。グリルは読まずに進めた旨も正直に）を追記し、`gate.py` を通す。
  4. 失敗の教訓を3段階（索引→要約→詳細）で貯める `docs/lessons/` を作るか決める（Agent Skills の段階的開示に倣い自作、既成OSSは不採用の調査結果）。
  5. `guardrails.yml` に `gate.py` の存在チェックを足し、文法確認する。
  6. 実機（MacBook Pro・Premiere Pro）での受入確認は、機材のある顧客本人の環境で行う。
- **未解決の問題**:
  - `guardrails.yml` の文法確認（この環境に yaml なし）と、除外削除後の実行結果が未確認。
  - Google 公式リモート Drive MCP の個人アカウントでの読み取り可否は実機で未確認。
  - ZIP の中身・過去コミットの履歴の機密確認は未実施。

## 2026-12-05 案件完了ライフサイクル・顧客保護分離・マニュアル標準・並列オーケストレーション標準（ADR-0005）

- **決めたこと**:
  - 「開発完了（段階4）」と「案件完了（段階5：顧客端末導入・`点検`・実務1回通し・`acceptance.md` 合格）」を分離し、段階6（3区分トリアージ・回帰テスト・差分アップデート ZIP）を含む6段階ライフサイクルを標準化した（ADR-0005）。
  - `skills/make-sellable-agent/assets/agent-repo/` を「顧客保護領域（`customer/settings.md`・`customer/rules.md`・`mcp-config.json`・`docs/agent/`）」と「本体領域（`VERSION`・`CHANGELOG.md`・`docs/manual/` 4点＋HTML版・`skills/doctor/SKILL.md` 等）」へ物理分離し、Google Drive 接続をリモート MCP＋OAuth 2.1 第一推奨の2パターン標準へ刷新した。
  - 回帰・接続テスト標準（`promptfoo` MIT・`@modelcontextprotocol/inspector` MIT）と、agente限定の役割別モデル振り分け・並列オーケストレーション標準 `skills/orchestrate/SKILL.md` を新設し、`.github/workflows/guardrails.yml` を必須38ファイルへ拡張した。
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
