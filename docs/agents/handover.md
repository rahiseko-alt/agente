# 引き継ぎメモ

> 運用ルール:
> - 新しい記録は、この下の区切り線 `---` の**直下**に `## YYYY-MM-DD 一言` 形式で追記する。
> - 各記録には **決めたこと**・**次にやること**・**未解決の問題** の3項目を書く。
> - このファイルには**最新の3件だけ**を残す（コードブロック内の `## ` は見出しとして数えない）。
> - 4件目以降の古い記録は、スクリプトを使わずAI自身が `docs/agents/handover-archive.md` の `---` 直下へ移す。

---

## 2026-12-06 顧客ひな形・動画編集エージェント v1.1.0 の安全／運用強化と機械検証基盤の整備

- **決めたこと**:
  - `dev-flow` 6ステップ全ゲート合格で、顧客ひな形（`agente` の `skills/make-sellable-agent/assets/agent-repo/` 全17ファイル＋`GLOSSARY.md`＋`references/2-build.md`〜`5-handoff-and-uat.md`）および動画編集エージェント（`video-editing-assist-agent` `v1.1.0`＋初回納品ZIP・保護領域除外の差分更新ZIP 2種）へ7つの不足点（OAuth 7日失効予防、更新失敗時ロールバック、緊急停止／解約オフボーディング、月額予算アラート、処理途中エラー復帰、`PRIVACY.md` 学習オフ＋3者責任分界点、IPI防御＆敵対的テスト、最小権限・最小実行記録・`workspace-mcp==2.8.0` 厳密版数固定）を反映した（詳細・採否・修正履歴は `docs/plans/2026-12-06-customer-template-hardening.md` を参照）。
  - 機械検証スクリプト `skills/make-sellable-agent/scripts/verify_agent_repo.py` を新設し、`.github/workflows/guardrails.yml` ステップ12へ統合した。独立コードレビュー（再レビュー違反0件・合格）、コードのみブラインドテスト（10シナリオ＋追加抜け穴5件修正＆再検証全合格）、実ブラウザのみブラインドテスト（ひな形・動画案件双方の `manual.html` 全4タブ・7項目すべて PASS）を通過済み。
- **次にやること**（次回最初に開くスキル：`dev-flow`）:
  1. **失敗記録（教訓）の仕組みづくり（利用者指定の次期タスク）**:
     - **設計思想**: データベースのように **3層構造（索引 → 要約 → 詳細）で機械的に索引・検索する仕組み** をベースにすることで、**効率（不要なコンテキスト読み込み削減・高速検索）と精度（必要な教訓だけを確実に引き当てて再発防止）の両立** を図る。
     - **実装方針**: ゼロから自作せず、**既存の安全な OSS（MIT / Apache-2.0 / BSD 等の既存検索／DB ツール・基盤）をベースに構築する**（`dev-flow` ステップ3の2回調査＋中間報告を経て選定する）。
  2. **動画編集案件の制作記録（`video-editing-assist-build-records`）の仕上げ**: 独立再調査・文字起こし追加判断・`gate.py` 通過、および過去コミット／ZIP 内の機密確認＋実機（MacBook Pro・Premiere Pro）での受入確認（UAT）を進める。
- **未解決の問題**（※2026-12-06 時点の記録。次回はブランチ・PR・状態を必ず再確認すること）:
  - 動画編集案件の Google 公式リモート Drive MCP の個人アカウント動作、および過去コミット履歴の機密確認は未実施。
  - `workspace-mcp==2.8.0` 内の `configure_telemetry()` の具体挙動（デフォルト有効／送信先有無）は未確認。

## 2026-12-06 6ステップ標準フロー（dev-flow）・二面ブラインドテスト・引き継ぎ2層基準の整備

- **決めたこと**:
  - 入口トリガーと機械ゲート（`skills/dev-flow/scripts/flow_gate.py` 1〜6）で強制する6ステップ標準制作フロー（`skills/dev-flow/SKILL.md`）を新設・スキル登録し、4体並列の業界知見調査・コードのみ／ブラウザのみ二面ブラインドテスト・独立コードレビューを経て `main` へ反映した（詳細・採否・修正履歴は `docs/plans/2026-12-06-dev-flow-skill.md` を参照、`Guardrails` 全11項目合格 `47656864240`）。
  - `skills/grill-with-docs/SKILL.md` に `mattpocock/skills`（MIT）の決定木フロンティア・サブエージェント事実調査・`GLOSSARY.md` 即時更新・ADR3条件ゲート・共通認識の最終合意を統合（要望の最初だけ白紙・設計分岐から提案付き）。
  - `skills/orchestrate/SKILL.md` を「単体＋スキル基本＋専任2〜3役と動的サブのハイブリッド・依存順・失敗上限2回・コスト配慮」へ強化。
  - 引き継ぎメモの「機械制御（最新3件・日付見出し・必須骨格・未記入プレースホルダー禁止を `guardrails.yml` 6番で検査）× 柔軟性（ポインタ主義・Why重視・次回使うスキル明記・鮮度前提）」の2層基準を `skills/f/SKILL.md`・`skills/pause/SKILL.md`・`guardrails.yml` に反映。
- **次にやること**（次回最初に開くスキル：`dev-flow` および顧客テンプレート改修時は `make-sellable-agent`）:
  1. **最優先（BtoB製品64点→85点への引き上げ）**: `dev-flow` 6ステップ基準で追加した要素（OAuth 7日失効予防・アップデート失敗時ロールバック・緊急停止／解約オフボーディング・予算アラート・IPI敵対的テスト・`PRIVACY.md` テンプレート・最小権限＋実行証跡）を顧客テンプレート（`skills/make-sellable-agent/assets/agent-repo/`）および既存動画クリエイター案件（`video-editing-assist-agent` の `manual.html` 等）へ反映する。
  2. 動画クリエイター案件の制作記録（`video-editing-assist-build-records`）の独立再調査・文字起こし追加判断・`gate.py` 通過、および実機（MacBook Pro・Premiere Pro）での受入確認（UAT）を進める。
  3. 失敗の教訓を3段階（索引→要約→詳細）で貯める `docs/lessons/` を作るか利用者と決める。
- **未解決の問題**（※2026-12-06 時点の記録。次回はブランチ・PR・状態を必ず再確認すること）:
  - ブラウザのみブラインドテストで、`video-editing-assist-agent/docs/manual/manual.html` に「OAuth 7日失効予防・ロールバック・緊急停止/解約オフボーディング・予算アラート・処理途中エラー復帰」が未記載であることを実測確認済み（次回の改修対象）。
  - 動画クリエイター案件の Google 公式リモート Drive MCP の個人アカウント動作、および過去コミット／ZIP 内の機密確認は未実施。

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
