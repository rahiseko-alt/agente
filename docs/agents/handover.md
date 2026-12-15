# 引き継ぎメモ

> 運用ルール:
> - 新しい記録は、この下の区切り線 `---` の**直下**に `## YYYY-MM-DD 一言` 形式で追記する。
> - 各記録には **決めたこと**・**次にやること**・**未解決の問題** の3項目を書く。
> - このファイルには**最新の3件だけ**を残す（コードブロック内の `## ` は見出しとして数えない）。
> - 4件目以降の古い記録は、スクリプトを使わずAI自身が `docs/agents/handover-archive.md` の `---` 直下へ移す。

---

## 2026-12-15 LinQ 3Dフロー撤去・チャット幅拡大・keep_vars適用と本番環境変数反映の残課題

- **決めたこと**:
  - **PR #6（`8438619` / `main` マージ済み）**: 恒平さん評価「全然ダメ」を受けた 3D フロー可視化（PR #4 の `linq-flow3d.js`・トグル・シナリオ切替）をすべて撤去し、元のシンプルな 8 工程画面へ戻した（全テスト・Playwright E2E 6/6 合格）。
  - **PR #7（`1a2fe94` / `main` マージ済み）**: 恒平さん指摘を受け、チャット欄（`.chat-stage`）の横幅を `min(370px, 32vw)` から `min(560px, 46vw)` へ拡大し、顧客モード（`body.customer-mode`）では不要な技術チップ（要件・探索・生成0・独立検証）と独立レビューボタンを非表示、`#machineBar` も ZIP 完成時のみ表示するよう改修した。
  - **PR #9（`49cbae1` / `main` マージ済み）**: 自動デプロイ時に管理画面の変数が上書き消去される対策として `wrangler.jsonc` に `"keep_vars": true` を追加した（PR #8 で `CF_ACCESS_AUD` を記載した際は Gitleaks `generic-api-key` でブロックされたためクローズし、`keep_vars: true` のみの PR #9 で通過）。
  - Cloudflare D1 データベース `linq-customer-db`（テーブル 4 種 `user_quotas` / `consent_logs` / `credit_grants` / `usage_events`）を作成した。
- **次にやること**（次回最初に開くスキル：案件進行時は `dev-flow`、教訓整理時は `lessons-db`）:
  1. 恒平さんから「やってもやっても消えるということはナビが悪い」との指摘を受けているため、Cloudflare Workers（`linq`）の `Settings` → `Runtime variables and secrets` / `Bindings` / `Builds` の現状スクリーンショットを確認し、なぜ設定が消える／反映されないか（タブ違い・手動再デプロイ要否・`wrangler.jsonc` 側の `d1_databases` 記載要否）を特定したうえで、1 回で確実に完了する手順（または CLI 一括設定）へ改善する。
  2. 本番 URL（`https://linq.rahiseko.workers.dev/`）でクリックラップ同意・チャット応答・クレジット消費・チャット欄の広さを実機確認する。
  3. `video-editing-assist-agent` v1.2.0 の MacBook Pro 実機受入確認を進める。
- **未解決の問題**（※2026-12-15 時点の記録。次回はブランチ・PR・状態を必ず再確認すること）:
  - 本番 `https://linq.rahiseko.workers.dev/api/me` が `{"error":"AUTH_NOT_CONFIGURED"}` を返す状態が解消されていない（一時的に認証通過した直後、再デプロイや再設定を経ても `AUTH_NOT_CONFIGURED` が再発しており、恒平さん側での設定反映経路の特定とナビ改善が必要）。
  - `video-editing-assist-agent` v1.2.0 の MacBook Pro 実機受入確認は未実施。

## 2026-12-14 LinQ 顧客セルフ利用版・3Dフロー可視化実装と恒平さん評価「全然ダメ」の記録

- **決めたこと**:
  - **恒平さんからの最終評価：「全然ダメ」**（3Dフロー可視化の見た目・質感・体験［光り方・ちゃちさ・直接触れない動画提示等］が要求水準を満たしていない、と明確に不合格評価を受領）。
  - **PR #3（`6c657bd` / `main` マージ済み）**: LinQ 顧客セルフ利用版 MVP（`workers/linq-api.js`・`linq-policy.js`・`schema.sql`・`ADR-0010`）を実装。Cloudflare Access JWT 検証、クリックラップ同意＋D1監査ログ（固定売価・原価非記載）、1ユーザー月1,000円（5,000クレジット）動的予約キャップ＋追加1,000円（+1,000クレジット）冪等付与、`Normal/High/Ultra` モード切替、対象外機能の正式名称2段ブロック、顧客プロンプト分離、およびグリリング「1回2問制限」の撤廃（`AGENTS.md`・`CONTEXT.md`・`grill-with-docs`・`dev-flow`・`build_brain.py`）を反映した。
  - **PR #4（`a04094f` / `main` マージ済み）**: `tools/live-monitor/linq-flow3d.js`（ガラスブロック A〜E＋内部3球＋下層 ERROR 分岐）を組み込み、GitHub Guardrails 全16項目・Playwright E2E 全6項目は通過した。
- **次にやること**（次回最初に開くスキル：案件進行時は `dev-flow`、教訓整理時は `lessons-db`）:
  1. 3Dフロー可視化（`linq-flow3d.js` 等）について、「全然ダメ」と評価された見た目・質感・操作体験をゼロから見直すか撤去・別手段（実機直接操作・高品質シェーダー/表現等）へ切り替えるかを恒平さんとすり合わせる。
  2. Cloudflare Workers 本番環境について、`Workers Builds: linq` の失敗原因（管理画面ビルドログ）を確認し、D1 作成・シークレット登録（`GEMINI_API_KEY` / `ADMIN_API_TOKEN` / `CF_ACCESS_*`）・実デプロイ・実疎通を行う。
- **未解決の問題**（※2026-12-14 時点の記録。次回はブランチ・PR・状態を必ず再確認すること）:
  - **恒平さん評価「全然ダメ」が未解消**: 3Dフロー可視化の出来栄え・顧客提供水準の見た目について全面見直しが必要。
  - Cloudflare `Workers Builds: linq` が PR #3・PR #4 ともに失敗しており、本番（`https://linq.rahiseko.workers.dev/`）へ最新 `main` がデプロイされていない（D1 バインディング・シークレット設定・実 API キー疎通も未実施）。
  - `video-editing-assist-agent` v1.2.0 の MacBook Pro 実機受入確認は未実施。

## 2026-12-13 第9回・改修確認監査の残存指摘6件（R9-B01〜D01）全改修・v1.2.0独立採点とgate.py段階1〜4合格

- **決めたこと**:
  - 第9回・改修確認監査（対象コミット `e3ab3c2` / `86b076c` / `fd26c0b`）の残存指摘6件（High 3件・Medium 3件）をすべて改修し、独立コードレビュー **判定：合格（違反0件）** を取得した。
    - **R9-B01（`chat_backend.py`）**: 作業フォルダ自体が削除・ファイル/リンク置換された場合に `enforce_workspace_file_policy` / `_restore_workspace_snapshot` が見落とさず違反検知→再作成→5MB超退避データ含む全ファイル復元を行うよう修正し、`workspace_rollback_suite.py` へ回帰テストを追加。
    - **R9-B02（`linq-app.js`）**: バックアップ・セッション復元時に `syncServerProjectGate("sync", ...)` の戻り値（`requirements_verified` / `exploration_verified`）を UI 側 `flowState` へ反映し、失効済み承認証明で画面とサーバーが不整合にならないよう Fail-Closed 同期を実装。
    - **R9-C01（`linq-core.js` / `linq-app.js`）**: `reviewedSpecHash`・`reviewedSpecVersion` を追加し、レビュー開始・終了・保存・復元・ZIP出力のすべての経路で承認済み仕様との一致を強制。
    - **R9-C03（`linq-core.js` / `chat_backend.py` / `flow_gate.py` / `linq-syntax.js`）**: 3ファイルの `TENTATIVE_OR_QUESTION_RE` に条件付き表現（`〜ならよい` 等）拒否を同期、配送手段変更（`完成品をメールで届ける` 等）検出、レビュー不合格文言（`動きません` / `unusable` 等）拒否、Python 演算子隣接（`return 1 + * 2` 等）検出を追加。
    - **R9-D01（`stock/video-editing-assist-agent/tools/srt_tool.py`・`srt_tool_selftest.py`）**: 連番順入れ替わりおよび文字バイグラム類似度による字幕本文入れ替わり検知（`restore` は作成前中止、`check` は不合格）を追加し、自己テストを 12→14 項目へ拡充。`video-editing-assist-agent` へ同期し、`v1.2.0` フル ZIP / 差分 ZIP を再生成・機械検証。
    - **R9-C02（`video-editing-assist-build-records`）**: 独立審査サブエージェントによるブラインド A/B 採点（3/3 合格・各 6/6・即不合格 0 件）と `v1.2.0` `srt_tool.py check` によるケース1・2の機械照合を実施し、`evals/results.json`（製品ダイジェスト・各ファイル SHA-256 紐付け済み）・`evals/summary.md`・`progress.md`・`spec.md` を `v1.2.0` へ更新、`gate.py` 段階 1〜4 すべて合格を確認（未実施の段階5 `acceptance.md` は改ざんせずそのまま保持）。
- **次にやること**（次回最初に開くスキル：案件進行時は `dev-flow`、教訓整理時は `lessons-db`）:
  1. Cloudflare Workers 本番環境（`https://linq.rahiseko.workers.dev/`）での実 API キー・実 Google Drive 許可フォルダ・未認証遮断（`E-06`）の疎通確認。
  2. 外部監査向けの公開要否を踏まえ、リポジトリ本体への `LICENSE` 追加要否を恒平さんが判断する。
- **未解決の問題**（※2026-12-13 時点の記録。次回はブランチ・PR・状態を必ず再確認すること）:
  - 実 LLM による複数モデル比較評価、本番サーバーに対する侵入試験、Cloudflare Workers 本番認証環境の実疎通は未確認。
  - `video-editing-assist-agent` v1.2.0 の Premiere Pro 実読み込み・Google ドライブ実機接続（段階5 `acceptance.md`）はこの環境に実機がないため未確認。
  - リポジトリ本体の `LICENSE` ファイルは未設定（所有者判断待ち）。

