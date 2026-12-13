# 制作フロー記録：LinQ 顧客セルフ利用版（1製品5,000円・招待制・APIサーバー中継）

- **作成日**: 2026-12-13
- **対象**: `agente`（`tools/live-monitor/`・`wrangler.jsonc`・Cloudflare Workers バックエンド構成）
- **状態**: ステップ1進行中（グリリング中）

## 使用スキル記録

- ステップ1: grill-with-docs（読み込み済み）
- ステップ3: orchestrate（読み込み済み）
- ステップ5: code-review（読み込み済み）

## 1. グリリング記録

- **AI・自律エージェント要否の入口判定（AI不使用で済むか含む）**:
  - 顧客の業務ヒアリング〜設計・エージェント一式生成を対話で行う Web アプリのため、AI 利用が必須。
  - 認証（招待メール制限）・APIキー秘匿・1製品あたりの利用上限遮断・ファイル検証は AI に任せず決定的処理（サーバー側コード）で強制する。
- **要望・困りごと（白紙ヒアリング）**:
  - LinQ という Web アプリを「使ってやってください」と顧客にそのまま渡して使ってもらいたい。
  - 顧客が怒ったり困ったり迷惑がかかったりする状態をなくしたい。
- **技術・運用の確認結果（決定木フロンティア）**:
  - ビジネスモデル：将来のプラン段階展開を見据え、初期目安は 1製品 5,000円。API コストは恒平さん負担（サーバー側で API キーを保持・中継し、顧客の API キー設定を不要にする）。
  - 規約・UI の金額非露出とクレジット換算：
    - 規約の賠償上限は固定金額を書かず、期間を明示した標準表現の「損害発生日の直前1か月間に利用者が当社へ実際に支払った利用料金の総額（当該期間に支払いが無い場合は最後に支払った1回分の利用料金）を上限とする（当社の故意または重過失による場合を除く）」とする（消費者契約法第8条・2023年改正サルベージ条項規制に準拠）。
    - 内部の原価上限（初期 1,000円/月、追加 1,000円購入あたり API 原価 200円分）は規約・顧客画面に出さず、顧客向けには **クレジット単位**（裏側レート：API原価 0.2円 ＝ 1クレジット。初期枠 5,000クレジット［裏原価1,000円］、追加1,000円 ＝ +1,000クレジット［裏原価200円］）で **数字＋プログレスバーの消費メーター** を常時表示し、残高 0 でサーバー側自動停止する。
  - 同意取得（クリックラップ・民法548条の2〜4準拠）：初回ログイン時に規約全文をスクロール表示し、末尾到達＋初期未チェックの専用チェックボックス手動チェックで同意。サーバー側追記ログへ「メール・規約バージョン・全文SHA-256・日時・IP/UA」を保存し、改定時は自動で再同意を求める。
  - 利用 AI とモード選択（モデル名非表示・モード名表示）：
    - 顧客画面では具体的なモデル名（Hydrogen / Neon / Carbon）は非表示にし、ユーザーが選べる **3段階モード（`Normal` / `High` / `Ultra`）** を表示する。
    - 裏側（サーバー側）の工程別マッピング：`Normal`（軽い工程＝Hydrogen、難しい工程［設計・実装・独立レビュー］＝Neon）、`High`（全工程＝Neon）、`Ultra`（難しい工程・レビュー＝Carbon、他＝Neon）。※実 API キー疎通時にモデル ID の有効性をスパイク検証し、環境変数で差し替え可能にする。
  - 生成物の範囲と対象外ブロック：PC ツール・ホームページ・かんたんな PWA（無料公開ナビ付き）・専用 AI エージェント一式に対応。対象外機能（オンライン決済［Stripe / PayPal / PCI DSS］、認証基盤・会員登録［OAuth 2.0 / OpenID Connect / パスワード認証］、バックエンド DB 複数人共有［PostgreSQL / MySQL / Supabase / Firebase 等］、ネイティブアプリ配布［Apple App Store / Google Play］、常時稼働バックエンドサーバー・独自ドメイン DNS 設定）は曖昧に言い換えず**正式名称**で「ユーザー様側の操作が必要であり LinQ のみでは完結しないため対応していません」と AI 案内＋決定的コードの2段構えで自動ブロックする。
  - UI 方針：顧客画面では管理・開発者向け UI（APIキー設定・モデル名表示・原価表示・Google Drive OAuth設定・技術ログ等）を非表示にし、**モード選択（Normal / High / Ultra）** と **消費メーター（数字＋バー）** をわかりやすく表示する。
  - ログイン方法：招待した顧客のメールアドレスだけでログインできるようにする（案1）。
  - 集金方法：最初はアプリ外（振込・請求書など）で集金し、入金確認後に恒平さんが招待・追加クレジット付与を行う（案1）。
- **確定条件（全枠が `[本人確認]` で埋まるまで質問を続ける・AI推測の穴埋め禁止）**:
  - `使う人・人数・決裁者`: [本人確認] 使う人＝非エンジニアの個人・小規模事業者（初期 1〜5人ほど）、決裁者＝恒平さん
  - `端末・OS`: [本人確認] PC ブラウザ中心（Windows / Mac 標準ブラウザ）、スマホでも閲覧可。生成物は PC ツール・サイト・かんたんな PWA（無料公開ナビ付き）まで対応
  - `既存ツールと乗り換え・連携可否`: [本人確認] MVP では Google ドライブ連携を外し、チャット＋手元の資料アップロード（PDF・テキスト・画像添付）のみ
  - `AI利用の有無`: [本人確認] あり（恒平さん側の Gemini API キーを Cloudflare Workers で中継。顧客にはモデル名を隠して `Normal` / `High` / `Ultra` の3モード選択を提供し、裏側で Hydrogen / Neon / Carbon へ工程別自動切替）
  - `導入・権限の制約`: [本人確認] 顧客は招待メールで Web ログイン＋クリックラップ規約同意するのみ（ソフト導入・API キー設定不要）。管理・開発者向け UI は非表示にし、モード選択と消費メーター（数字＋バー）のみ表示。集金・追加クレジット付与は初期アプリ外手動
  - `データ・機密と実物見本の有無`: [本人確認] 顧客の業務資料（添付可）。個人情報・秘密情報は送信前に自動ブロックし削除を案内。検証用見本＝架空の業務相談データで確認
  - `頻度・処理量と正確さ基準`: [本人確認] 初期 1〜5人、サーバー側の月間クレジット上限（初期枠＋追加クレジット枠）内なら複数案件でも利用可。合格基準＝招待外遮断・クリックラップ未同意遮断・残高0時の確実停止・モード別ルーティング・「恒平さん」呼び名ゼロ・対象外機能の正式名称2段ブロック・設定なしで完成ZIP出力まで到達
  - `費用の条件（月額上限・初期目安）`: [本人確認] 初期目安 1製品 5,000円・追加クレジット 1,000円（今後プラン段階展開予定のため規約に固定額は書かない）。API コストは恒平さん負担、サーバー側で初期月間上限 1,000円＋追加購入ごとに API 原価 200円分を加算（顧客にはクレジット数字＋バーで表示し原価は非表示）
  - `希望時期・進め方`: [本人確認] 即時案件（恒平さん運用ルール前提：今すぐ進め、MVP 一区切りで最小構成から公開する）
  - `安全・禁止事項`: [本人確認] 招待外アクセス遮断、クリックラップ同意ログ保存（改定時再同意）、消費者契約法準拠の責任制限（全部免責禁止・直前1か月支払総額上限［無支払時は最終1回分］）、クレジット残高0時のサーバー側自動停止、API キー・原価・モデル名の顧客非露出、個人情報・秘密情報の送信前自動ブロック、「恒平さん」呼び名排除、対象外機能の正式名称2段ブロック
- **用語定義（GLOSSARY.md）とADR判定**:
  - 用語定義のズレなし（`GLOSSARY.md` 追加不要）。
  - ADR 3条件判定：Cloudflare Workers によるサーバー側 API プロキシ・`Normal/High/Ultra` モード別ルーティング・クレジット換算上限管理・クリックラップ同意監査ログと顧客向けモード分離は「①後で覆しにくい ②静的サイト方針（ADR-0007）からの大きな転換で文脈なしだと意外 ③恒平さんコスト負担と顧客体験のトレードオフがある」の3条件すべてを満たすため、ステップ3設計時に ADR-0010 として記録する。
- **共通認識の最終合意**: 合意済み

## 2. スパイク・Go/No-Go・MVP要件定義

- **実物スパイク結果**（一番怪しい箇所1点・実物見本1件で「動くか／精度／コスト」の3点のみ確認）:
  - 既存部品の事前調査と検証対象: Cloudflare Workers 公式機能（Static Assets `run_worker_first: ["/api/*"]`＋Cloudflare D1 SQLite 無料枠＋Cloudflare Access JWT Web Crypto RS256 検証）を用い、ゼロ依存で「認証・原子クレジット上限停止・`Normal/High/Ultra` ルーティング・正式名称の対象外ブロック」が成立するか、`spike_worker.mjs`（Node 22 `node:sqlite` + Web Crypto）で実動検証した。
  - 動くか／精度／コストの結果:
    - **動くか**: 合格（`jwtOk: true`、上限超過 `charge2_blocked: true`、追加クレジット付与後 `charge3_after_addon: true`、残高 `750 / 6000 クレジット` 計算一致）。
    - **精度**: 原子 SQL（`UPDATE ... WHERE (used_jpy + ?) <= (base_limit_jpy + bonus_jpy)`）により並列送信でも上限突破不可。対象外検知スパイクで「会員ログイン」の表記揺れを早期発見し、パターン拡充方針を確定。
    - **コスト**: インフラ固定費は Cloudflare Workers Free + D1 Free（500万読取/日・10万書込/日）+ Cloudflare Access Free（50名まで）で **$0/月**。API 原価は 1ユーザーあたり月1,000円（5,000クレジット）＋追加1,000円購入あたり200円（+1,000クレジット）で強制上限ロック。
    - **未確認事項**: 恒平さんの実 Gemini API キーでの `gemini-4-hydrogen` / `gemini-4-neon` / `gemini-4-carbon` の実応答（環境変数 `MODEL_HYDROGEN` / `MODEL_NEON` / `MODEL_CARBON` で即時差し替え可能に設計し、本番デプロイ直後に疎通確認する）。
- **Go/No-Go判定**（Go ／ 縮小Go ／ 既存ツール採用 ／ 撤退）: Go
- **目的・ゴール**:
  - LinQ を「非エンジニアの顧客にそのまま渡して使える招待制 Web アプリ」へ改修し、顧客が設定不要・トラブルゼロで PC ツール／サイト／かんたんな PWA（無料公開ナビ付き）／専用 AI エージェントの完成 ZIP を作成できるようにする。
- **対象範囲・非対象範囲**:
  - 対象（MVPで確実に解決する範囲）:
    1. Cloudflare Workers API バックエンド（`workers/linq-api.js`）＋ D1 スキーマ（`workers/schema.sql`）：Cloudflare Access JWT 検証、クリックラップ規約同意＆追記型監査ログ、ユーザー別月間クレジット原子的上限管理（初期 5,000クレジット＝原価1,000円、追加 1,000円＝+1,000クレジット＝原価200円）、Gemini API サーバー中継、`Normal/High/Ultra` モード別・工程別モデル切替、対象外機能の正式名称2段ブロック、管理者用クレジット付与エンドポイント（管理者シークレット保護）。
    2. 顧客向けプロンプト分離（`agente-brain.json` 顧客用プロファイル）：「恒平さん」呼び名・制作者 PC 環境前提を完全排除し、かんたんな PWA（無料公開手順ナビ付き）対応と対象外機能の正式名称案内を組み込む。
    3. 顧客向けフロントエンド UI（`tools/live-monitor/`）：管理・開発者向け UI（APIキー設定・モデル名・原価・Google Drive OAuth・技術ログ）を顧客モードで非表示にし、初回クリックラップ規約同意画面（末尾スクロール＋未チェック必須）、`Normal / High / Ultra` モード選択、クレジット消費メーター（数字＋バー）、残高0時の丁寧な停止表示を実装。
    4. 既存ローカル開発モード（`127.0.0.1` / `localhost`）との後方互換維持（恒平さん自身のローカル制作環境を壊さない）。
  - 非対象（本運用昇格・後続フェーズへ回す範囲）:
    - アプリ内クレジットカード決済（Stripe 等）の自動連携（初期はアプリ外手動集金→管理者招待／クレジット付与）。
    - 顧客向け Google ドライブ OAuth 連携。
    - App Store / Google Play ストア公開・会員制・決済・バックエンド DB 共有アプリ生成（正式名称で対象外と明示しブロック）。
- **完了条件**:
  - 以下すべてが自動テスト・独立レビュー・二面ブラインド検証で合格（違反0件）：
    1. 未認証リクエスト（JWT なし・不正署名・期限切れ）を 401 で確実に遮断する。
    2. 規約未同意または旧バージョン同意のみのユーザーからのチャット・生成 API を 403 で確実に遮断し、同意時にメール・版数・SHA-256・日時・IP/UA を D1 へ追記保存する。
    3. ユーザー別月間クレジット残高が 0 に達した時点で 402/429 で確実に停止し、並列リクエストでも上限を突破しない。追加クレジット（+1,000クレジット＝原価200円）付与後に再開できる。
    4. `Normal / High / Ultra` 選択に応じてサーバー側で Hydrogen / Neon / Carbon へ工程別切替され、顧客画面・レスポンスにモデル名・APIキー・原価（円）が一切露出しない。
    5. 顧客向けプロンプトおよび画面出力に「恒平さん」呼び名・制作者内部ルールが一切混入しない。
    6. 対象外機能（Stripe / PayPal / OAuth 2.0 / PostgreSQL / Supabase / Firebase / App Store / Google Play / DNS 等）の要求・生成コードを正式名称つきで2段ブロックする。
    7. 既存の Guardrails 全検査（`verify_agent_repo.py`・`workspace_rollback_suite.py` 等）が引き続き全合格する。
- **安全境界・制約**:
  - サーバー側 Fail-Closed：認証・同意・残高・対象外コード検査のいずれか1つでも失敗・未設定なら外部 AI API を絶対に呼ばない。
  - API キー（`GEMINI_API_KEY`）と管理トークン（`ADMIN_API_TOKEN`）は Cloudflare Workers Secret のみに保持し、リポジトリ・ブラウザ・レスポンスへ一切出力しない。
  - 監査ログ（`usage_events`・`consent_logs`）には顧客の相談本文・添付ファイル内容・個人情報を保存しない。
  - 規約の免責条項は消費者契約法第8条・2023年改正準拠（全部免責禁止・直前1か月支払総額上限［無支払時は最終1回分］・故意重過失除外・固定金額非記載）。
- **利用環境と導入可否**:
  - OS・端末・利用ツール（AI利用の有無含む）・権限/制限: 顧客は Windows / Mac の標準 Web ブラウザ（スマホ閲覧可）から URL を開くのみ。ソフト導入・API キー取得・管理者権限すべて不要。
  - 納品方法と導入可能な根拠: 既存の Cloudflare Workers（`https://linq.rahiseko.workers.dev/`）へそのままデプロイし、Cloudflare Access の招待メール許可リストへ顧客メールを追加するだけ。
  - 根拠（ステップ1確定条件参照）: ステップ1の確定条件（PC ブラウザ中心・招待メールログイン・設定不要）およびスパイク検証結果に完全一致。
- **費用と契約境界**:
  - 開発環境（検証）: ローカル Node 22（`node:sqlite` + Web Crypto モック）および既存ローカルサーバーで無償検証。
  - 本番環境（顧客側の契約・認証・保存先・AI利用時の学習オフ/ZDR）: 恒平さんの Cloudflare アカウント（Workers / D1 / Access）と恒平さんの Google Gemini 有料 API キー（データ学習オフ契約）を使用。会話・生成物は顧客ブラウザ内保存、サーバー D1 は同意ログ・クレジット残高・最小利用メタデータのみ保存。
  - 月額コスト目安・ランニングコスト・予算上限・責任分界点: Cloudflare 無料枠 $0/月（拡大時 $5/月）＋ Gemini API 原価（1ユーザー最大 1,000円/月＋追加購入あたり 200円で強制上限）。責任分界点はクリックラップ利用規約へ明記（生成物の最終確認責任は利用者、運営の軽過失賠償は直前1か月支払総額上限）。
- **決定的処理とAIの境界**:
  - 決定的処理（コード・スキーマ・最小権限で強制）: Cloudflare Access JWT 署名検証、クリックラップ規約同意チェック＆D1監査ログ保存、原子SQLによるクレジット残高予約・確定・0残高遮断、モード×工程→モデルID ルーティング、秘密情報・PII 送信前ブロック、対象外機能（正式名称）のコード出力強制ブロック、既存仕様ハッシュ・ZIP完全性検査。
  - AIに任せる範囲（AI不使用の場合は「不使用」）: 業務ヒアリング対話、要件整理、構成・HTML/CSS/JS/PWA/エージェント設計と生成、独立レビュー指摘・自動修復、無料公開手順ナビの案内。
- **要件定義の利用者合意**: 合意済み

## 3. 最小設計と採用部品・体制

- **フォルダ構成**（先決め・顧客保護領域分離）:
  - `wrangler.jsonc`: Worker エントリ（`./workers/linq-api.js`）＋ Static Assets（`./tools/live-monitor`, `run_worker_first: ["/api/*"]`）＋ D1 バインディング（`DB`）
  - `workers/linq-policy.js`: 共有純粋ロジック（クリックラップ規約本文・版数・SHA-256、`Normal/High/Ultra`×工程ルーティング、クレジット換算・単価計算、対象外機能の正式名称ブロック検査）
  - `workers/linq-api.js`: Cloudflare Workers API（`/api/me`, `/api/consent`, `/api/chat`, `/api/review`, `/api/admin/credits` + `ASSETS` フォールバック、Cloudflare Access JWT Web Crypto RS256 検証、D1 原子クレジット制御、Gemini API 中継）
  - `workers/schema.sql`: Cloudflare D1 スキーマ（`user_quotas`, `consent_logs`, `usage_events`）
  - `workers/tests/worker_customer_suite.mjs`: Node 22 `node:sqlite` + Web Crypto による全自動回帰・セキュリティテスト
  - `tools/live-monitor/build_brain.py` / `agente-brain.json`: 顧客向けプロンプト（`customer_core_prompt`, `customer_directives`）分離生成
  - `tools/live-monitor/index.html` / `linq-app.js`: 顧客モード UI（管理UI非表示、クリックラップ規約モーダル、`Normal/High/Ultra` モード切替、クレジット消費メーター［数字＋バー］、サーバー中継チャット＆レビュー）
  - `docs/adr/0010-linq-customer-proxy-credits-and-clickwrap.md`: ADR-0010
- **探した場所と未確認**（既存標準機能のみ・非AIで新規外部部品なしなら「対象外（理由）」）:
  - 探した場所（5系統ソース）・検索語（日英3語以上）: 対象外（新規外部 OSS / MCP パッケージは一切採用せず、Cloudflare Workers 公式ランタイム［Static Assets / D1 / Web Crypto API］・Google Gemini 公式 REST API・Node 22 標準機能のみで構成するため）。なお、Cloudflare 公式ドキュメントおよび日本の法務・クリックラップ設計ベストプラクティスはステップ1〜2で実検索し確認済み。
  - 未確認: 恒平さんの本番 Gemini API キーにおける `gemini-4-hydrogen` / `gemini-4-neon` / `gemini-4-carbon` の実応答（本番デプロイ直後に確認し、必要に応じて環境変数で差し替え）。
  - 独立再調査（2回目調査）: 対象外（新規外部 OSS / MCP 採用なしのため）
- **採否一覧**（導入可否・ライセンス・サプライチェーン精査込み／外部新規採用なしなら「対象外（理由）」）:
  | 種別 | 候補名 | 場所 | 採用バージョン | 顧客導入可否 | ライセンス | 採否 | 理由 |
  |---|---|---|---|---|---|---|---|
  | 公式基盤 | Cloudflare Workers + D1 + Access | Cloudflare 公式 | `compatibility_date: 2026-12-01` | 可（ブラウザのみ・導入不要） | 商用公式サービス（無料枠あり） | 採用 | 既存 `wrangler.jsonc` の延長で稼働し、ゼロ依存で JWT 検証・原子 SQL 上限管理・API 中継が可能 |
  | 公式API | Google Gemini REST API | Google 公式 | `v1beta/models/{model}:generateContent` | 可（サーバー中継・顧客設定不要） | 商用公式 API | 採用 | 恒平さん指定プロバイダ。サーバー中継により顧客へ API キー・モデル名・原価を露出させない |
- **採用バージョン**（`@latest`・未固定 `npx` 禁止／外部新規採用なしなら「対象外（理由）」）:
  - 対象外（外部 npm / PyPI パッケージの新規追加なし。Cloudflare Workers `compatibility_date: "2026-12-01"` でランタイム固定）
- **中間報告と追加確認**: 確認済み
- **実行時安全設計**（常時ロード上限・Prompt Caching・サーキットブレーカー・冪等性・IPI防御・最小監査ログ・OAuth7日失効予防）:
  - **Fail-Closed 認証・同意**: JWT 署名検証失敗・未同意・旧版同意は外部 AI 呼び出し前に 401/403 で即遮断。
  - **原子的クレジット上限（サーキットブレーカー）**: 呼び出し前に見込み最大コストを予約（`UPDATE ... WHERE used_jpy + reserve <= base_limit_jpy + bonus_jpy`）し、応答後に実トークン使用量で精算（エラー時は予約を解放）。残高 0 で即 402 停止。
  - **管理者付与の冪等性**: `POST /api/admin/credits` は `ADMIN_API_TOKEN`（定数時間比較）＋ `idempotency_key` により二重付与を防止。
  - **最小監査ログ**: `consent_logs`・`usage_events` は追記型で本文・個人情報を一切保存しない。
  - **IPI・対象外防御**: 顧客プロンプトに IPI 無視ルールを内蔵し、対象外機能は入力警告＋コード出力時の決定的ブロックの2段構え。OAuth 7日失効は MVP で Google Drive OAuth を外すため非該当。
- **教訓DB先行検索**（`lessons_db.py` による関連教訓・常習教訓の確認結果）:
  - `lessons_db.py search --query "LinQ ゲート 課金 レビュー 認証" --limit 5 --layer 2` を実行。常習教訓 `L-001`（OAuth 7日失効 → MVP で Google Drive OAuth を顧客画面から除外済み）・`L-003`（機械ゲート括弧注記不一致 → 判定文・正規表現を厳格一致で設計）を確認し反映。
- **実装体制（展開要否・編集境界）**（小規模単体MVPなら「展開不要（単体実装）」可）:
  - 展開要否と理由（モデル配分・専任/動的）: ステップ4実装は `/api/*` 契約が密結合するため **展開不要（指揮者単体で直列実装）**。ステップ5検証では必ず **独立レビュー役（読み取り専用サブ）** と **ブラインド検証役（コードのみ＋ブラウザのみ）** を分離展開する。
  - 依存順（直列→並列）・ファイル非重複編集境界・失敗時ルール: 直列順＝①`workers/linq-policy.js` → ②`workers/schema.sql` → ③`workers/linq-api.js` → ④`wrangler.jsonc` → ⑤`build_brain.py`＆`agente-brain.json`再生成 → ⑥`index.html`＆`linq-app.js` → ⑦`workers/tests/worker_customer_suite.mjs` ＆ 既存全スイート実行。失敗時は指揮者が原因特定し最大2回以内で収束させる。

## 4. MVP実装記録

- **変更・作成ファイル一覧**:
  - `workers/linq-policy.js`（新規）：クリックラップ利用規約本文・版数・SHA-256（消費者契約法第8条・2023年改正準拠、固定金額・原価非記載）、`Normal/High/Ultra`×工程ルーティング、クレジット換算（0.2円=1クレジット）、対象外機能の正式名称2段ブロック検査。
  - `workers/schema.sql`（新規）：Cloudflare D1 テーブル定義（`user_quotas`, `consent_logs`, `credit_grants`, `usage_events`）。
  - `workers/linq-api.js`（新規）：Cloudflare Workers API（`/api/me`, `/api/consent`, `/api/chat`, `/api/review`, `/api/admin/credits` + `ASSETS` フォールバック、Web Crypto RS256 JWT 検証、D1 原子クレジット上限、Gemini 中継）。
  - `workers/README.md`（新規）：D1 作成・シークレット設定・デプロイ・顧客招待・追加クレジット付与手順。
  - `workers/tests/worker_customer_suite.mjs`（新規）：Node 22 `node:sqlite` + Web Crypto RS256 による7項目自動検証スイート。
  - `wrangler.jsonc`（更新）：`main: "./workers/linq-api.js"`・`assets.run_worker_first: ["/api/*"]`・D1 バインディング設定。
  - `tools/live-monitor/build_brain.py`・`agente-brain.json`（更新）：顧客向けプロンプト（`customerCorePrompt`, `customerDirectives`）分離生成、「恒平」混入の機械遮断アサーション追加。
  - `tools/live-monitor/index.html`・`linq-app.js`（更新）：顧客モード自動切替（管理UI/Driveボタン/原価/モデル名非表示）、初回クリックラップ規約モーダル、`Normal / High / Ultra` モード選択、クレジット消費メーター（数字＋バー）、`/api/chat`・`/api/review` 中継。
  - `.github/workflows/guardrails.yml`（更新）：Step 15 に `node workers/tests/worker_customer_suite.mjs` を追加。
  - `docs/adr/0010-linq-customer-proxy-credits-and-clickwrap.md`（新規）：ADR-0010。
- **実物データ動作確認**:
  - `node workers/tests/worker_customer_suite.mjs`: 全7テスト合格（未認証/偽造/期限切れ/AUD不一致401、初期5,000クレジット・モデル名/原価/APIキー非露出、未同意403・未スクロール400・同意監査ログ記録、Normal/High/Ultra工程別切替・環境変数差し替え、月間1,000円上限停止＆追加1,000円=+200円=+1,000クレジット冪等付与再開、対象外機能の正式名称2段ブロック＆否定文誤検知回避、顧客プロンプト「恒平」混入0件）。
  - `python3 tools/live-monitor/build_brain.py --check`: 合格。
  - `node tools/live-monitor/tests/structural_audit_suite.mjs` / `python3 tools/live-monitor/tests/backend_security_suite.py` / `python3 tools/live-monitor/tests/workspace_rollback_suite.py`: すべて合格。

## 5. 安全検証・レビュー記録

- **独立レビュー役**: 独立コードレビュー＆コードブラインド検証サブエージェント（別文脈・読み取り専用、`skills/code-review/SKILL.md` 準拠）
- **レビュー判定**: 合格
- **致命的バッドシナリオ**（致命度順：元データ非破壊・機密保護・勝手な送信/削除禁止・費用上限・導入可否・IPI・二重送信等）:
  1. 未認証・偽造署名・期限切れ・AUD/ISS不一致 JWT による不正アクセス（401 Fail-Closed 遮断）
  2. クリックラップ未同意・未スクロール・規約改定後の旧版同意での利用（403/400 遮断＋最新規約返却＋再同意）
  3. 月間原価上限（1,000円＝5,000クレジット）の長文・並列送信・`usageMetadata` 欠落による突破（`MAX_INPUT_CHARS`・`MAX_OUTPUT_TOKENS`・動的予約・予約額キャップ精算で物理防止）
  4. 顧客画面・APIレスポンス・レビュー表示へのモデル名（Hydrogen/Neon/Carbon）・原価（円）・APIキー・「恒平さん」呼び名の露出
  5. 対象外機能（Stripe / PayPal / OAuth 2.0 / PostgreSQL / Supabase / Firebase / App Store / Google Play / DNS）の否定前置すり抜け・添付ファイル経由・AI押し切り生成コードの2段ブロック
  6. 管理者追加クレジット付与のトークン不正・`Infinity`・並列二重付与（定数時間比較＋`Number.isSafeInteger`＋`INSERT OR IGNORE` 原子冪等化）
- **コードのみブラインドテスト**: 合格（第1回独立レビューで5件の違反［テスト秘密情報形式・動的予約上限・顧客レビュー分離・403最新規約同期・対象外matchAll/添付＆管理者原子冪等］を検出し全件修正。第2回独立レビューで違反0件・`worker_customer_suite.mjs` 全8件・`build_brain.py --check`・既存回帰全3スイート・秘密情報スキャン0件を確認）
- **ブラウザのみブラインドテスト**（UIがない場合は「非該当（理由）」）: 実施済み（`http://127.0.0.1:8788/?mode=customer` で実ブラウザ検証。初回クリックラップ規約モーダル自動表示・背面操作遮断・末尾スクロールでチェック有効化・`⚙ 設定` と `📁` 非表示・`Normal/High/Ultra` モード切替表示・クレジット数値＋プログレスバー表示・禁止語句［Hydrogen/Neon/Carbon/1,000円/5,000円/恒平］0件を確認。※ブラウザサンドボックス内の POST 制約により `/api/consent` POST は同一サーバーへの直接 HTTP で 200 OK を確認、チャット実送信は VM 一時停止で中断したため本番実機確認で最終確認する）
- **デバッグ・検証結果**:
  - 第1回独立レビュー指摘5件＋改善提案2件をすべて解消し、第2回独立レビューで **判定：合格（違反0件）** を取得。
  - `node workers/tests/worker_customer_suite.mjs`（8/8 合格）、`python3 tools/live-monitor/build_brain.py --check`（合格）、`node tools/live-monitor/tests/structural_audit_suite.mjs`（合格）、`python3 tools/live-monitor/tests/backend_security_suite.py`（合格）、`python3 tools/live-monitor/tests/workspace_rollback_suite.py`（合格）。
- **教訓DB照合・更新確認**（新規登録・再発カウント+1・または該当なしの判定）:
  - `L-001`（OAuth 7日失効）は MVP で顧客画面から Google Drive OAuth を除外済み、`L-003`（括弧注記不一致）はゲート判定文の厳格一致で確認済み。今回の独立レビューで出た動的予約上限・テスト秘密情報パターンは本件コード・回帰テストへ即時組み込み済み（新規教訓登録は不要）。

## 6. MVP一区切り・実使用確認記録

- **実使用確認結果**:
  - <未記入>
- **フィードバックと修正候補**:
  - <未記入>
- **MVP区切り判定**（修正ループ ／ 本運用昇格 ／ MVP完了 ／ 撤退）: （未実施）

## 7. 本運用・本納品昇格記録

- **納品方法・パッケージ**: <未記入>
- **顧客向けマニュアル**（導入・日常・トラブル・更新・manual.html）: <未記入>
- **ロールバック・オフボーディング**（切り戻し・緊急停止・解約/交代時権限剥奪）: <未記入>
- **保守・モデル廃止・メモリ棚卸し**（予算アラート・回帰テスト移行・7日/30日フォロー・rules.md棚卸し）: <未記入>
- **マニュアル通りブラウザブラインドテスト**: （未実施）
- **本運用ゲート判定**: （未実施）
