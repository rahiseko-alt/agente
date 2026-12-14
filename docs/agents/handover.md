# 引き継ぎメモ

> 運用ルール:
> - 新しい記録は、この下の区切り線 `---` の**直下**に `## YYYY-MM-DD 一言` 形式で追記する。
> - 各記録には **決めたこと**・**次にやること**・**未解決の問題** の3項目を書く。
> - このファイルには**最新の3件だけ**を残す（コードブロック内の `## ` は見出しとして数えない）。
> - 4件目以降の古い記録は、スクリプトを使わずAI自身が `docs/agents/handover-archive.md` の `---` 直下へ移す。

---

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

## 2026-12-13 第8回・対象別総合監査の残存欠陥10件全改修・独立レビュー合格とenforce_admins有効化

- **決めたこと**:
  - 第8回・対象別総合監査（対象コミット `6fa5996`）で残存した 10 件の欠陥（P0〜P2）および関連項目（C-2/C-5/英語失敗報告）をすべて改修し、設計判断を `docs/adr/0009-restore-not-delete-and-attestation-revocation.md`、新規教訓を `docs/lessons/L-008` / `L-009` へ記録した（個人利用プランの制限上、`video-editing-assist-agent` 側ブランチ保護不可・単独運用の職務分離限界は ADR に明記）。
    - **LinQ 本体（B-3/B-4/B-5/C-2/C-3/C-4/C-5）**: 大容量ファイルの外部退避→原子的バイト復元と特殊ファイル（FIFO等）・`chmod 0000`/`0555` ルート権限対応（Fail-Closed）、`req`/`exp` 分離の世代管理＋証跡中身ダイジェスト署名・Step-2 理由不一致遮断、送信直前の最終ペイロード全体スキャン（人名誤検知・すり抜けと役職＋空白＋実名対策を同期）、質問形・候補表現・安全緩和（二重否定含む）・納品形式変更の検出、必須4観点個別行＋英語失敗報告＋非ゼロ件数＋技術用語許容、`/api/syntax-check` 公式パーサー検査（`.cjs`/`.mjs` 判定含む）＋簡易値リテラル隣接検査を実装した。
    - **納品ゲート（C-6）**: `gate.py` で `prompt_sha256` / `criteria_sha256` を必須化し、初回納品 ZIP 中身（シンボリックリンク・Zip-Slip・暗号化・100MB 超過拒否）と `results.json` の `product_digest` の機械照合を追加した。`GLOSSARY.md`・テンプレート（`PRIVACY.md`・`01-setup.md`・`manual.html`）・`4-check-and-package.md` も ADR-0009 に揃えて更新した。
    - **制作製品 `video-editing-assist-agent` v1.2.0（D-2〜D-5）**: 標準 Google ドライブ接続は読み取り専用ではない事実・パターンB でも資料内容が AI 提供元へ送られる事実へ説明を是正し、SRT 連番・タイムコード機械照合／復元道具 `tools/srt_tool.py` と自己テスト（12項目・`__pycache__` 非生成）を同梱、`video-editing-assist-agent` リポジトリへ同期した（顧客手元へは v1.1.0 が既に納品済みのため、v1.2.0 更新版を送付するかは恒平さん判断）。
  - 独立コードレビューを 3 回実施（第1回 8件＋第2回 3件＋仕上げ 5件をすべて解消）し、第3回独立レビューで **判定：合格（違反0件）**、ローカル Guardrails 全 16 項目合格、`enforce_admins: true` 有効化、PR 経由マージまで完了した。
- **次にやること**（次回最初に開くスキル：案件進行時は `dev-flow`、教訓整理時は `lessons-db`）:
  1. `video-editing-assist-build-records` について、v1.2.0 に合わせた実例3件の再採点（`prompt_sha256` / `criteria_sha256`・新 `product_digest` 反映）と顧客実機 MacBook Pro での受入確認（`acceptance.md`）を進める（顧客へ v1.2.0 更新 ZIP を送るかは恒平さん判断）。
  2. Cloudflare Workers 本番環境（`https://linq.rahiseko.workers.dev/`）へ最新静的アセットを再デプロイし、実 API キー・実 Google Drive 許可フォルダ・未認証遮断（`E-06`）を確認する。
  3. 外部監査向けの公開要否を踏まえ、リポジトリ本体への `LICENSE` 追加要否を恒平さんが判断する。
- **未解決の問題**（※2026-12-13 時点の記録。次回はブランチ・PR・状態を必ず再確認すること）:
  - `video-editing-assist-agent` v1.2.0 の **Premiere Pro 実読み込み・Google ドライブ実機接続・顧客 MacBook Pro 実機受入確認** はこの環境に実機がないため未確認。
  - `video-editing-assist-build-records` は旧基準・旧ダイジェストのままであり、v1.2.0 の新 `gate.py` 段階 1〜5 には未適合（既存課題）。
  - 実 LLM による複数モデル比較評価、本番サーバーに対する権限突破（侵入）試験、および Cloudflare Workers 本番認証環境の実疎通は未確認。
  - リポジトリ本体の `LICENSE` ファイルは未設定（所有者判断待ち）、かつ単独運用のため `enforce_admins: true` 下でも承認者と作業者の完全分離には制限がある。

