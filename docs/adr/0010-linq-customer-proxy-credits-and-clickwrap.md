# ADR-0010: LinQ 顧客セルフ利用版（Cloudflare Workers API 中継・クレジット上限・クリックラップ同意・対象外正式名称ブロック）

- **状態**: 採用（Accepted）
- **作成日**: 2026-12-13
- **対象**: `wrangler.jsonc`、`workers/linq-api.js`、`workers/linq-policy.js`、`workers/schema.sql`、`tools/live-monitor/build_brain.py`、`tools/live-monitor/index.html`、`tools/live-monitor/linq-app.js`

## 背景

ADR-0007 時点の LinQ 本番（`https://linq.rahiseko.workers.dev/`）は静的アセットのみの配信であり、顧客がそのまま使うには ①Cloudflare Access の招待設計、②顧客自身による有料 API キー設定（BYOK）、③`agente-brain.json` への制作者呼び名（「恒平さん」）および内部ルール混入、④利用規約同意・免責・原価上限制御の欠如、という課題があった。

これらを解消し、非エンジニア顧客へ直接提供できる招待制 Web アプリ（初期目安 1製品 5,000円・追加クレジット 1,000円・将来プラン段階展開）へ拡張するため、以下を決定する。

## 決定

### 1. Cloudflare Workers + Static Assets + D1 によるサーバー中継構成（ゼロ外部依存）
- `wrangler.jsonc` に `"main": "./workers/linq-api.js"` と `"assets": { "directory": "./tools/live-monitor", "binding": "ASSETS", "run_worker_first": ["/api/*"] }` を設定し、`/api/*` のみ Worker で処理し、静的ファイル配信は従来の Cloudflare Static Assets を維持する。
- 状態管理には Cloudflare D1（SQLite・無料枠 $0/月）を採用し、外部 npm 依存は一切追加しない。
- 本番認証は Cloudflare Access の `Cf-Access-Jwt-Assertion` を Web Crypto API（RS256＋JWKS＋`iss`/`aud`/`exp` 検証）で Fail-Closed 検証する。

### 2. クレジット換算による原価非露出と原子SQL上限停止
- 内部原価上限（初期 1,000円/月、追加 1,000円購入あたり API 原価 200円分）は規約・顧客画面へ一切表示せず、顧客向けには **1クレジット＝API原価 0.2円** の換算レート（初期 5,000クレジット、追加購入 +1,000クレジット）で **数字＋プログレスバーの消費メーター** として表示する。
- 課金消費は D1 の条件付き原子 SQL（`UPDATE user_quotas SET used_jpy = used_jpy + ? WHERE email = ? AND month = ? AND (used_jpy + ?) <= (base_limit_jpy + bonus_jpy)`）で予約・確定し、並列送信による上限突破を防止する。残高 0 で即座に API 呼び出しを遮断する。

### 3. モデル名非表示の3モード選択（`Normal` / `High` / `Ultra`）
- 顧客画面では具体的なモデル名（Hydrogen / Neon / Carbon）を隠蔽し、ユーザーが選べる3モードを表示する。
- サーバー側ルーティング（環境変数 `MODEL_HYDROGEN` / `MODEL_NEON` / `MODEL_CARBON` で即時差し替え可）：
  - `normal`: 軽い工程（hearing / requirements / explore / done）＝Hydrogen、難しい工程（plan / build / review / debug）＝Neon
  - `high`: 全工程＝Neon
  - `ultra`: 難しい工程・レビュー（plan / build / review / debug）＝Carbon、その他＝Neon

### 4. クリックラップ同意・追記型監査ログ・消費者契約法準拠
- 民法548条の2〜4および消費者契約法第8条（2023年改正サルベージ条項規制含む）に従い、初回ログイン時に規約全文スクロール→末尾到達→初期未チェックの専用チェックボックス手動チェックを必須とする。
- 同意時に `consent_logs`（追記型）へ「メールアドレス・規約バージョン・全文 SHA-256・日時・IP・User-Agent」を記録し、規約改定時は未同意ユーザーを 403 で自動遮断して再同意を求める。
- 規約本文には固定金額・内部原価上限を書かず、「損害発生日の直前1か月間に利用者が実際に支払った利用料金の総額（無支払時は最後に支払った1回分の利用料金）を上限とする（故意・重過失を除く）」および「プランごとに定める月間利用上限（フェアユース上限）」と規定する。

### 5. 対象外機能の正式名称による2段ブロックと顧客プロンプト分離
- 顧客向けプロンプト（`agente-brain.json` 内の顧客プロファイル）から「恒平さん」呼び名・制作者 PC 環境前提を完全除去し、PC ツール・ホームページ・かんたんな PWA（無料公開手順ナビ付き）・専用 AI エージェント一式を標準対応とする。
- 対象外機能（オンライン決済［Stripe / PayPal / PCI DSS］、認証基盤・会員登録［OAuth 2.0 / OpenID Connect / パスワード認証・セッション管理］、バックエンドデータベース複数人共有［PostgreSQL / MySQL / Supabase / Firebase 等］、ネイティブアプリ配布［Apple App Store / Google Play］、常時稼働バックエンドサーバー・独自ドメイン DNS 設定）は曖昧に言い換えず **正式名称** を明示して「ユーザー様側の操作が必要であり LinQ のみでは完結しないため対応していません」と AI 案内＋決定的コード検査の2段構えでブロックする。

## トレードオフと対策

- **運営側の API 原価負担リスク**: 顧客の使いすぎで赤字になるリスクがある。
  - **対策**: 原子 SQL による月間上限（初期 1,000円/月）の強制停止と、追加クレジット購入（1,000円→原価200円）の分離により、1ユーザーあたりの原価率を構造的に 20% 以下へ固定する。
- **本番 Gemini モデル ID 疎通の未確認**: 開発環境からは本番の恒平さん API キーへ接続できない。
  - **対策**: モデル ID を Worker 環境変数で外部化し、本番デプロイ直後の1回疎通で即座に調整できる構成とする。
