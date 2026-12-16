# 引き継ぎメモ

> 運用ルール:
> - 新しい記録は、この下の区切り線 `---` の**直下**に `## YYYY-MM-DD 一言` 形式で追記する。
> - 各記録には **決めたこと**・**次にやること**・**未解決の問題** の3項目を書く。
> - このファイルには**最新の3件だけ**を残す（コードブロック内の `## ` は見出しとして数えない）。
> - 4件目以降の古い記録は、スクリプトを使わずAI自身が `docs/agents/handover-archive.md` の `---` 直下へ移す。

---

## 2026-12-16 LinQ デプロイ一本化（GitHub Actions）・履歴/個人設定/1問3択実装・重複質問バグ修正PR #15作成

- **決めたこと**:
  - **PR #11（`8b9a58a` / `main` マージ済み）**: `wrangler.jsonc` の `keep_vars: true` を廃止し、公開環境変数（`CF_ACCESS_TEAM_DOMAIN` / `CF_ACCESS_AUD`）と D1 バインディング（`DB` → `linq-customer-db`）を `wrangler.jsonc` へ正本固定。`.gitleaks.toml` は `condition = "AND"` で該当公開 `CF_ACCESS_AUD` 行のみ厳密許可。
  - **PR #12（`f8f7b76` / `main` マージ済み）**: LinQ 顧客モードへ ①D1 チャット履歴記録（90日自動削除・添付中身非保存）＋管理者閲覧画面 `/admin.html`、②個人設定6項目の複数端末同期＆AI自動反映（保存前・送信前 PII/秘密検査＋`<user_profile_data>` 注入防御）、③1ラリー1問・選択肢3つ（おすすめ付き）プロンプト＋利用規約 v2（`2026-12-16.v2`）を実装。独立レッドチームレビュー2回を経て合格（違反0件）。
  - **PR #13（`eb4c498` / `main` マージ済み）**: `wrangler.jsonc` に `secrets.required`（`GEMINI_API_KEY`, `ADMIN_API_TOKEN`）を追加。
  - **PR #14（`7779eb8` / `main` マージ済み / `ADR-0011`）**: Cloudflare Workers Builds の二重UI・設定消失・ログ不透明問題を根本解決するため、Workers Builds を `Disable builds` 化し、`.github/workflows/deploy-linq.yml`＋GitHub Secrets 4件（`CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `GEMINI_API_KEY`, `ADMIN_API_TOKEN`）による `wrangler@4.173.1 deploy --secrets-file` 単一デプロイパイプラインへ移行。本番デプロイ（Run `49751902635`・26秒）成功・Access ゲート通過・実機チャット疎通を確認。
  - **PR #15（`d61461e` / OPEN・独立レビュー合格・未マージ）**: 実機チャットで発生した「7往復目以降に同じ質問を繰り返す」バグの4大根本原因（画面側 `slice(-6)` 3往復打ち切り、Worker 側 `role: "ai"` の `"user"` 誤変換、サーバー/ローカル/自動保存の履歴窓不足、顧客プロンプトの既回答再質問禁止・収束ルール不足）を修正（Worker 14/14・Playwright E2E 9/9・Guardrails CI 全16項目・独立レビュー合格）。
- **次にやること**（次回最初に開くスキル：案件進行時は `dev-flow`、教訓整理時は `lessons-db`）:
  1. **PR #15（重複質問バグ根本修正）の `main` マージ判断と本番実機再確認**: マージ後、GitHub Actions（`deploy-linq.yml`）の自動デプロイ完了を確認し、本番 URL（`https://linq.rahiseko.workers.dev/`）で10往復以上の連続チャットと `/admin.html` 履歴閲覧を確認する。
  2. **リサイクル業向け見積書・請求書スマホツール作成（希望時）**: 恒平さんから「最初からいったん f」との指示で終了したため、次回希望があれば最初から（または確認済み8条件から）進める。
  3. **教訓DB（`docs/lessons/`）への新規登録確認**: 今回の知見2件（①Cloudflare 二重UI罠と単一デプロイ化、②履歴 `slice(-6)` 切り捨て＋`role: "ai"` 変換漏れ）を登録するか恒平さんへ事前確認する。
  4. **`video-editing-assist-agent` v1.2.0 の MacBook Pro 実機受入確認**: 引き続き未実施。
- **未解決の問題**（※2026-12-16 時点の記録。次回はブランチ・PR・状態を必ず再確認すること）:
  - **PR #15 が未マージのまま OPEN**: マージされるまで本番 LinQ には重複質問バグ修正が未反映。
  - Cloudflare 側の旧 `Workers Builds: linq` チェックが PR ブランチ上で依然 `FAILURE` 表示を出す（プレビュービルド側の連携解除は未実施）。
  - `video-editing-assist-agent` v1.2.0 の Premiere Pro 実読み込み・Google ドライブ実機接続（段階5 `acceptance.md`）はこの環境に実機がないため未確認。
  - リポジトリ本体の `LICENSE` ファイルは未設定（所有者判断待ち）。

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
