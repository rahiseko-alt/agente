# 引き継ぎメモ

> 運用ルール:
> - 新しい記録は、この下の区切り線 `---` の**直下**に `## YYYY-MM-DD 一言` 形式で追記する。
> - 各記録には **決めたこと**・**次にやること**・**未解決の問題** の3項目を書く。
> - このファイルには**最新の3件だけ**を残す（コードブロック内の `## ` は見出しとして数えない）。
> - 4件目以降の古い記録は、スクリプトを使わずAI自身が `docs/agents/handover-archive.md` の `---` 直下へ移す。

---

## 2026-12-06 新規案件2件の通し検証・5ステージWebGLライブモニター（実AI接続付き）・固定ルール反映

- **決めたこと**:
  - `dev-flow` で新規クライアント案件2件（①学校の先生向け授業スライド作成エージェント `v1.0.0` ステップ1〜7全合格・96分、②中小企業30名向けローカル給与計算システム `v1.0.0` 1円単位 `Decimal`・本物SSE＋最小カードWebGLガラスUI・独立レビュー/コード8/8/実ブラウザ7/7全合格）を構築・検証した（納品ZIP各1個を成果物出力）。
  - `agente/tools/live-monitor/` を新設（`monitor_server.py`・`emit_status.py`・`chat_backend.py`・`index.html`：Python3標準ライブラリのみ・`127.0.0.1:8787`・起動時ブラウザ自動オープン）。5工程ごとに別表現へ切り替わるWebGL（待機・探索レーダー・0から3D構築・レーザー走査＆赤バグ撃破・結晶完成）と、手元の `claude`/`codex` CLI または `GEMINI_API_KEY`/`OPENAI_API_KEY`/`ANTHROPIC_API_KEY` を自動検出してチャット欄から直接AIを呼べる実接続を実装した。
  - `AGENTS.md`・`skills/{dev-flow,grill-with-docs,make-sellable-agent}/SKILL.md` へ恒久ルール5点（①初回納品物はZIP 1個のみ提示、②完了時は「完了しました。」と明言、③素人向け質問は1問2行以内、④希望時期は恒平さんへ聞き直さない、⑤`dev-flow` 節目で `emit_status.py` を自動実行）を反映した。
- **次にやること**（次回最初に開くスキル：案件進行時は `dev-flow`、教訓登録・参照時は `lessons-db`）:
  1. 手元 Windows PC で `git pull` 後、`python tools/live-monitor/monitor_server.py` を起動し、実 `claude`/`codex` CLI または API キーでの5ステージWebGLチャット実動を確認する。
  2. 今回のステップ5で検出した「Python3 Unicode正規表現の `\b` が日本語文字直結の電話番号ですり抜ける罠」を、恒平さん確認のうえ `docs/lessons/` へ匿名化登録する。
  3. 事前ヒアリング表（`skills/dev-flow/references/pre-hearing-form.md` 下部の9枠→10枠整合）および動画編集案件の制作記録（`video-editing-assist-build-records`）の仕上げを進める。
- **未解決の問題**（※2026-12-06 時点の記録。次回はブランチ・PR・状態を必ず再確認すること）:
  - 授業スライドエージェントおよび給与計算システム（VMローカル・ZIP納品物）の Windows 実機での最終表示・印刷確認は未実施。
  - `tools/live-monitor/chat_backend.py` の手元 Windows PC での実 `claude`/`codex` CLI 応答確認は未実施（`monitor_server.py` の `/api/backend`・`/api/chat`・SSE E2E は確認済み）。
  - GitHub Actions 側の外部ツール検査（`guardrails.yml` ステップ8〜10）は push 後に自動検証される。

## 2026-12-06 制作フロー6工程MVP化と教訓データベース（教訓DB）MVPの構築完了

- **決めたこと**:
  - `dev-flow` を中小企業向け **ステップ1〜6（MVP一区切り）＋ステップ7（本運用・本納品昇格）** へ改修し、確定条件10枠の `[本人確認]` 機械検証・ステップ2実物1件スパイク＆`Go/No-Go判定`・小規模/非AI向け軽量例外を `skills/dev-flow/`・`skills/grill-with-docs/`・`AGENTS.md`・`flow_gate.py`・`guardrails.yml`（ステップ13全11ケース）へ反映した。あわせて `CONTEXT.md`・`AGENTS.md` に恒平さんの確認済み制作環境・呼び名統一・迎合禁止を明文化。
  - `agente` 制作・保守側専用の **教訓データベース（教訓DB）MVP** を `dev-flow` ステップ1〜6全ゲート合格（`MVP完了`）で構築した（詳細・5系統ソース×2回独立再調査・検証根拠は `docs/plans/2026-12-06-lessons-db.md` と `docs/adr/0006-lessons-db-architecture.md` を参照）。
  - 採用構成は外部追加依存0件・追加費用0円の **Python標準 `sqlite3` FTS5（`trigram` ＋ 2文字以下 `LIKE` 併用）** とし、Git管理テキスト正本（`docs/lessons/`・初期匿名化実教訓4件）から `.local/lessons.sqlite`（`.gitignore` 除外）を自動再構築する。3層取得・固定JSON・読み取り専用の検索特化AI（`skills/lessons-db/`）・再発回数キャップ（`count >= 2` 優先枠＆ルール昇格案内）を `AGENTS.md`・`skills/{f,dev-flow,orchestrate}/`・`guardrails.yml` ステップ14へ統合済み（顧客保護領域は変更0件）。
  - ステップ5の独立コードレビューで3件の実バグ（本文内 `id:` 誤マッチ、`bump`/`deprecate` ロールバック復元・事前検証欠如、`_Avoid_` 大文字小文字区別）を検出・修正して再レビュー合格、コードのみブラインド検証（8/8）および検索特化AI `pass^3`（15/15）にすべて合格した。
- **次にやること**（次回最初に開くスキル：案件進行時は `dev-flow`、教訓参照時は `lessons-db`）:
  1. 後回しにしていた事前ヒアリング表（`skills/dev-flow/references/pre-hearing-form.md` 下部の9枠表記→10枠表記整合）を必要時に調整する。
  2. 動画編集案件の制作記録（`video-editing-assist-build-records`）の仕上げ（独立再調査・文字起こし追加判断・`gate.py` 通過・過去コミット/ZIP機密確認・実機 MacBook Pro での UAT）を進める。
  3. 今後の作業・レビュー・終了（`f`）で `skills/lessons-db/SKILL.md` を実運用し、教訓の追加・カウントアップ・ルール昇格を回す。
- **未解決の問題**（※2026-12-06 時点の記録。次回はブランチ・PR・状態を必ず再確認すること）:
  - GitHub Actions 側の外部ツール検査（`guardrails.yml` ステップ8〜10：Gitleaks / skill-validator / Cisco skill-scanner）はローカル未確認（push 後に GitHub Actions で自動検証される）。
  - 動画編集案件の Google 公式リモート Drive MCP の個人アカウント動作、過去コミット履歴の機密確認、`workspace-mcp==2.8.0` の `configure_telemetry()` 挙動は引き続き未確認。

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
