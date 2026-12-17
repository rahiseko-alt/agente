# 引き継ぎメモ（アーカイブ）

> `docs/agents/handover.md` の最新3件を超える古い記録を保管するファイルです。新しい記録を移動するときは、この下の区切り線 `---` の直下へ追記してください。

---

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

## 2026-12-12 LinQ 画角・視点固定・8工程デモ改修と第7回総合監査対応・追加レビュー全件解消（6fa5996）

- **決めたこと**:
  - 恒平さんの指摘「デモ・操作中の画角でキューブが見えにくい／動かしても戻る／デモが分からない」に対し、LinQ の3D画面を **画角の自動フィット・利用者が動かした視点の固定（勝手に戻さない）・8工程ガイド付きデモ** へ改修した（PC／スマホ両方でスクリーンショット確認）。
  - 第7回総合監査の指摘と、その後の独立コードレビュー指摘（CR-1〜CR-7）＋独立再検証で見つかった追加7件をすべて改修し、コミット `6fa5996` で `main` へ反映した。設計判断は `docs/adr/0008-structural-validation-and-atomic-isolation.md` を参照。
    - 主な修正：デモ終了時に元の工程・部品へ戻しセッション保存へ混入させない、案件切替時の古い非同期処理の破棄（epoch/projectId ガード）、Drive 取込の中断制御、カスタム接続先の完全一致許可リスト、秘密情報検査パターン欠落時の Fail-Closed、OSS 探索の承認済み仕様ハッシュ必須化、ロールバック時にリンク／ジャンクションを辿らない走査、`flow_gate.py --workspace` のパス脱出拒否、`gate.py` 合格セル80%判定、`dev-flow` への教訓DB先行検索・照合手順の明記。
  - 新規テスト `tests/workspace_rollback_suite.py` を追加し Guardrails（Step 15）へ組み込んだ。ローカル全スイート合格、独立検証サブエージェント最終 `指摘0件`、GitHub Actions Guardrails（Run `49070427859`）・Workers Builds: linq とも成功を確認した。
- **次にやること**（次回最初に開くスキル：案件進行時は `dev-flow`、教訓整理時は `lessons-db`）:
  1. 恒平さんが本番 URL（`https://linq.rahiseko.workers.dev/`）で、画角・視点固定・デモの見え方を実機確認する。
  2. 実 API キー・実 Google Drive 許可フォルダ・未認証遮断（`E-06`）の本番疎通を確認する。
  3. 動画編集案件の制作記録（`video-editing-assist-build-records`）の新 `gate.py` 通過・実機 MacBook Pro 受入確認を進める。
  4. `enforce_admins` を `true` にするか検討する。
- **未解決の問題**（※2026-12-12 時点の記録。次回はブランチ・PR・状態を必ず再確認すること）:
  - 本番 URL はログイン制のため、この作業環境からは画面を目視確認できていない（未確認）。
  - `enforce_admins` は `false` のままで、今回のプッシュも必須チェックを管理者権限で迂回した（その後 CI は成功）。
  - 動画編集案件の Google 公式リモート Drive MCP 個人アカウント動作は引き続き未確認。
  - プレビュー用スクリーンショットは最後のロジックのみの修正より前に撮影したもの。

## 2026-12-08 第3回再レビュー・第4回＆第6回総合監査全件改修と追加バッドシナリオ30本（BS-11〜BS-40）全合格

- **決めたこと**:
  - 3回の監査サイクル（第3回再レビュー `N1〜N6`/`M6`、第4回総合監査 `R4-01〜R4-10`/`R4-A01〜R4-A08`、第6回対象別監査 `B-01/B-02/B-05`/`C-01〜C-03`/`E-02`/`A-01/A-04`）の全指摘を3コミット（`a054bb6`・`b3ca212`・`130fd42`）で段階的に改修し、各回で独立サブエージェントによる敵対的ブラインドテスト10本ずつ（計30本 `BS-11〜BS-40` 全合格）・独立コードレビュー（全回 `合格（違反0件）`）・GitHub Actions Guardrails **15 / 15 合格**（最新 Run `48200257887`）を確認した。
  - 主な改修内容：秘密情報パターンの境界条件化・大容量ZIPテキストのストリーム検査・PII（メール/電話/顧客名・住所）外部送信遮断、工程ゲート終了分岐（`撤退`/`既存ツール採用`/`MVP完了`）の後続遮断、`gate.py` の `results.json`＋OS非依存 `product_digest`（SHA-256）必須化、ローカルCLIのサーバー側ゲート検証（`/api/gate-state`）・案件別ワークスペース隔離・読み取り専用フラグ・プロセスツリー停止、`agente-brain.json` 本体ハッシュ同期検査、LinQ の10枠構造化検証（第9枠統一・`後日決定` 排除）・仕様変更検知・OSS採用審査・承認要件の構築AI常時注入・事前見積もり＆実 `usage` 予算制御・リクエスト単位非同期競合防止・JSONバックアップ保存/復元UI、および教訓DBロックのPID生存確認。
- **次にやること**（次回最初に開くスキル：案件進行時は `dev-flow`、本番デプロイ確認または教訓整理時は `lessons-db`）:
  1. Cloudflare Workers 本番環境（`https://linq.rahiseko.workers.dev/`）へ最新コミット（`130fd42`）の静的アセットを再デプロイし、実 API キー・実 Google Drive 許可フォルダ・未認証遮断（`E-06`）の本番疎通を確認する。
  2. 動画編集案件の制作記録（`video-editing-assist-build-records`）について、独立再調査追記・新 `gate.py`（`results.json`＋`product_digest`）通過・実機 MacBook Pro 受入確認を進める。
  3. 必要に応じて `docs/lessons/` の棚卸し（`L-003` 卒業等）や、`index.html` のさらなるモジュール分割（`E-03`）を検討する。
- **未解決の問題**（※2026-12-08 時点の記録。次回はブランチ・PR・状態を必ず再確認すること）:
  - Cloudflare Workers 本番 URL（`https://linq.rahiseko.workers.dev/`）への最新コミット（`4045775`〜`130fd42`）の再デプロイおよび実 API キー・実 Drive・未認証アクセス拒否（`E-06`）の実環境検証は未実施。
  - `main` ブランチ保護の `enforce_admins` は単独運用の便宜上 `false` のまま（`E-01`）。また `actions/checkout` の Node 20 廃止予定警告（動作影響なし）が残存。
  - 動画編集案件の Google 公式リモート Drive MCP 個人アカウント動作および過去コミット機密確認は引き続き未実施。

## 2026-12-08 第3回総合監査・再レビュー全件改修（Link原則・SHA-256完全性・単一正本化）と致命的バッドシナリオ10本全合格

- **決めたこと**:
  - LinQ の中核思想 **「Link（自作コード肥大化を避け、既存SaaS・公式MCP/API・安全な実績OSSをリンクし、コードは薄いツナギ・クッション・安全ガードに徹する）」** を `docs/adr/0007-linq-link-philosophy-and-gate-integrity.md`・`README.md`・`tools/live-monitor/` に明文化し、単一設定正本 `docs/security/shared-config.json` と純粋 ES Module コア `tools/live-monitor/linq-core.js` へ責務を分離した。
  - 第3回総合監査（`R3-01〜R3-07`・`H-08`・`P1` Fail-Closed・Host検証・Drive添付直前再照会・異種プロバイダキー漏洩遮断・教訓DB排他ロック）および再レビュー2回目（`R1〜R4`・`M2〜M11`・`D4`・必須58件同期・CSP/SRI・独立レビュアーモデル/プロバイダ分離・プロンプト費用試算とAnthropicキャッシュ）を全件実装した。
  - 致命的バッドシナリオ10本（`BS-01〜BS-10`）を作成し、独立サブエージェント3体で2巡のブラインド検証を実施。途中で検出した抜け道（重複判定行、正規表＋不合格本文、入れ子 `shell=True`、`ZipExtFile._left` 切り詰めを悪用した6バイト＋CRC偽装105MB DEFLATE ZIP爆弾、Drive許可フォルダ空欄時のOAuth起動、インラインJS重複 `let`、Cisco `skill-scanner` の上限なし `while` 検知）をすべて塞ぎ、**敵対的シナリオ `10/10 PASS`・実ブラウザUI `6/6 PASS`・独立コードレビュー `合格（違反0件）`・GitHub Actions Guardrails 全15検査合格（コミット `4045775` / Run `48069734908`）** を確認した。
- **次にやること**（次回最初に開くスキル：案件進行時は `dev-flow`、本番デプロイ確認または教訓整理時は `lessons-db`）:
  1. 恒平さんのタイミングで Cloudflare Workers 本番環境（`https://linq.rahiseko.workers.dev/`）へ最新静的アセット（`index.html` / `linq-core.js` / `about.html` / `agente-brain.json` / `_headers`）を再デプロイし、実 API キーと Google Drive 許可フォルダでの本番疎通を確認する。
  2. 今回機械検査（`guardrails.yml` ステップ13〜15）へ直接昇格した再発防止策を踏まえ、既存の `L-003` 卒業（`deprecate`）や「Python `ZipExtFile` の `file_size` 切り詰め罠」等の教訓DB登録要否を事前確認のうえ判断する。
  3. 動画編集案件の制作記録（`video-editing-assist-build-records`）の独立再調査追記・新 `gate.py` 通過・実機 MacBook Pro 受入確認を進める。
- **未解決の問題**（※2026-12-08 時点の記録。次回はブランチ・PR・状態を必ず再確認すること）:
  - Cloudflare Workers 本番 URL（`https://linq.rahiseko.workers.dev/`）への今回コミット分の再デプロイと、実 API キー・実 Google Drive フォルダでの本番疎通は未実施（ローカルサーバー＋実ブラウザ検証は完了）。
  - `main` ブランチ保護の `enforce_admins` は単独運用の便宜上 `false`、また `guardrails.yml` の `actions/checkout`（v4 SHA固定）に対する GitHub Actions Runner 側の Node 20 廃止予定警告（動作影響なし）が出ており、将来 v5 以降のコミット SHA への更新余地がある。
  - 動画編集案件の Google 公式リモート Drive MCP 個人アカウント動作および過去コミット機密確認は引き続き未実施。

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

## 2026-12-05 低遅延運用（s軽量化・1回まとめ確認・pause新設・ADR-0003）

- **決めたこと**:
  - `s` スキル（agente・顧客テンプレート双方）を「会話1ターン目自動開始＝外部通信なしの高速モード（省略分は『未送信・PRは未確認（確認したいときは `s` と入力）』と明記・短い質問や雑談は本題へ即答）」と「明示 `s`／開始＝1回まとめ確認の完全確認モード」に分離した（ADR-0003）。
  - `AGENTS.md`・`s`・`f`・`next-step`・顧客テンプレートに「確認コマンドの原則1回まとめ実行」と「同一会話内で読み込み済み・未変更ファイルの重複読み込み防止」を組み込んだ。
  - 作業途中の会話リセット用スキル `skills/pause/SKILL.md` を新設し、`README.md` と `.github/workflows/guardrails.yml`（必須24ファイル）を更新した。
  - `main` ブランチを GitHub へ送信し、GitHub Actions（`Guardrails` 全7項目）の成功を確認した。
- **次にやること**:
  - 既存の `stock/` 製品フォルダを持ち込む、または `skills/make-sellable-agent/SKILL.md` で最初の顧客案件制作を開始する（必要に応じて `CONTEXT.md` の `_Avoid_` を登録）。
- **未解決の問題**:
  - なし

## 2026-12-05 独立採点サブエージェント・推奨モデル指針・ガードレール検査境界の整備

- **決めたこと**:
  - 実例テスト（`evals/`）の採点は独立した「採点専用サブエージェント」＋固定指示書（`eval-judge-prompt.md`）で行う運用を標準化した（ADR-0002）。
  - 用途別の推奨モデル指針を `CONTEXT.md` の1か所に集約し、顧客向け案内にも「標準上位以上推奨・超軽量モデル非推奨」を追加した。
  - `.github/workflows/guardrails.yml` に「`handover.md` 3件以内」と「全 `SKILL.md` フロントマター必須（500行超は警告のみ）」を追加した。
  - `main` ブランチを GitHub へ送信し、GitHub Actions（`Guardrails` 全7項目）の成功を確認した。
- **次にやること**:
  - 既存の `stock/` 製品フォルダを持ち込む、または `skills/make-sellable-agent/SKILL.md` で最初の顧客案件制作を開始する（必要に応じて `CONTEXT.md` の `_Avoid_` を登録）。
- **未解決の問題**:
  - なし

## 2026-12-04 agenteリポジトリ初期構築

- **決めたこと**:
  - 特定AIツール・モデル・OSに依存しない「顧客専用エージェント仕立てリポジトリ（agente）（完全版）」の初期構成（`AGENTS.md`、`CONTEXT.md`、標準 `skills/`、GitHub Actions による機械的強制 `.github/workflows/guardrails.yml`、`stock/` 受け皿、`make-sellable-agent` テンプレート一式）を構築した。
- **次にやること**:
  - 必要に応じて既存の `stock/` 製品フォルダをコピーして持ち込む、または `skills/make-sellable-agent/SKILL.md` を使って最初の顧客案件を仕立てる。
  - `CONTEXT.md` の `_Avoid_` に避けるべき呼び名があれば追記する。
- **未解決の問題**:
  - なし
