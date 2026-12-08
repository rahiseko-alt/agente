# 引き継ぎメモ

> 運用ルール:
> - 新しい記録は、この下の区切り線 `---` の**直下**に `## YYYY-MM-DD 一言` 形式で追記する。
> - 各記録には **決めたこと**・**次にやること**・**未解決の問題** の3項目を書く。
> - このファイルには**最新の3件だけ**を残す（コードブロック内の `## ` は見出しとして数えない）。
> - 4件目以降の古い記録は、スクリプトを使わずAI自身が `docs/agents/handover-archive.md` の `---` 直下へ移す。

---

## 2026-12-08 LinQ 本番公開（Cloudflare Workers＋Access）と第2回総合監査・独立レビュー統合修正パック完了

- **決めたこと**:
  - `tools/live-monitor/` を **LinQ** として 8 工程 3D スタジオ＋解説スライド（`about.html`）へ仕上げ、未認証 GitHub Pages（`.github/workflows/pages.yml`）を撤去して **Cloudflare Workers Static Assets＋Cloudflare Access（メール許可制・シークレットウィンドウ遮断確認済み）** の `https://linq.rahiseko.workers.dev/` へ本番移行した。
  - `main` ブランチ保護（`Guardrails` 必須チェック・強制プッシュ/削除禁止、`enforce_admins: false`）を有効化し、Guardrails の `_Avoid_` 自己汚染を解消して 14 / 14 合格を定着させた。
  - 第2回総合監査および独立レビューの統合修正パック（`H1〜H5`・`N-01〜N-06`・`M1/M4/L1/L2/L5`）をコミット `ce5ee36` で完了し、ローカル 7/7 テストおよび GitHub Actions Guardrails **14 / 14 合格**（Run `48021845766`）を確認した。
    - 主な修正：Claude 5.5 / GPT-5.6〜6.2 現行モデル化＋3社 API モデル一覧取得、4200字切り落とし廃止と工程別スキル全文連動、未承認 `[FILE:...]` 遮断、要件承認本文スナップショット＆ハッシュ保存・再承認、成果物ダイジェスト検証、Google Drive Fail Closed 化、`flow_gate.py` / `gate.py` / `verify_agent_repo.py` / `chat_backend.py` 厳格化、`.assetsignore` による `.py` 配信除外。
- **次にやること**（次回最初に開くスキル：案件進行時は `dev-flow`、教訓登録・参照時は `lessons-db`）:
  1. 必要に応じて第3回総合監査を実行し、Cloudflare Workers 本番環境（`https://linq.rahiseko.workers.dev/`）で Claude / OpenAI / Gemini の実疎通と Google Drive 許可フォルダ動作を確認する。
  2. 今回の監査で判明した設計教訓（4200字切り落とし・行末一致漏れ・Fail Open 罠）を必要に応じて `docs/lessons/` へ登録する。
  3. 事前ヒアリング表の9枠→10枠整合および動画編集案件の制作記録仕上げを進める。
- **未解決の問題**（※2026-12-08 時点の記録。次回はブランチ・PR・状態を必ず再確認すること）:
  - `main` ブランチ保護の `enforce_admins` は単独運用の便宜上 `false` のまま（必要時に `true` へ切り替え検討）。
  - Cloudflare Workers 本番 URL 上での実 API キーによる各プロバイダ疎通および Google Drive 許可フォルダ実測は未実施。
  - 動画編集案件の Google 公式リモート Drive MCP 個人アカウント動作・過去コミット機密確認は引き続き未実施。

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
