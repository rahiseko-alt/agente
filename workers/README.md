# LinQ 顧客セルフ利用版 Cloudflare Workers セットアップ＆運用手順

このフォルダには、LinQ を「非エンジニア顧客が設定不要で使える招待制 Web アプリ」として動かすための Cloudflare Workers バックエンドが含まれます（ADR-0010）。

## 1. 初回セットアップ（恒平さん側・1回のみ）

非秘密の構成（D1 バインディング `DB`・`CF_ACCESS_TEAM_DOMAIN`・`CF_ACCESS_AUD`）はリポジトリ直下の `wrangler.jsonc` を正本として固定しています。管理画面から平文変数や D1 を手動追加しても次回デプロイで上書きされるため、構成変更は必ず `wrangler.jsonc` で行います。

1. **Cloudflare D1 テーブル初期化（初回のみ）**
   ```sh
   npx wrangler d1 execute linq-customer-db --remote --file=./workers/schema.sql
   ```
   - `linq-customer-db`（`binding: "DB"`）は `wrangler.jsonc` に紐付け済みのため、管理画面でのバインディング追加は不要です。

2. **必須シークレット 2 件の登録（暗号化 Secret・デプロイで消えない）**
   - **方法A（Cloudflare 管理画面）**: Workers → `linq` → **Settings** → 最上部の **Runtime variables and secrets**（※下部の `Settings > Builds > Variables and secrets` はビルド時専用で実行時に渡らないので注意）で、Type を **Secret** にして以下 2 件を追加して保存します。
   - **方法B（CLI）**:
     ```sh
     npx wrangler secret put GEMINI_API_KEY   # 恒平さんの Google Gemini 有料 API キー（学習オフ契約）
     npx wrangler secret put ADMIN_API_TOKEN  # 追加クレジット付与用の長いランダム文字列
     npx wrangler secret list                 # 2 件とも登録済みであることを確認
     ```
   - ※`wrangler.jsonc` の `secrets.required` にこの 2 件を宣言しているため、未登録のままデプロイしようとすると `wrangler deploy` がエラーで停止し、設定抜けによるサイレント障害を物理的に防止します。
   - ※Gemini 公開 API でモデル名が異なる場合は、`wrangler.jsonc` の `vars` に `MODEL_HYDROGEN` / `MODEL_NEON` / `MODEL_CARBON` を追記すればコード修正なしで差し替えられます。

3. **デプロイと Build watch paths 設定**
   - `main` ブランチへのマージで Cloudflare Workers Builds が自動デプロイします（手動の場合は `npx wrangler deploy`）。
   - ドキュメントや引き継ぎメモ更新時の不要な自動デプロイを防ぐため、Workers → `linq` → **Settings** → **Builds** → **Build watch paths** の `Include paths` に以下 3 件を設定しておくことを推奨します（公式仕様の `*` はサブディレクトリ配下にも一致します）：
     - `workers/*`
     - `tools/live-monitor/*`
     - `wrangler.jsonc`

## 2. 顧客の招待と追加クレジット付与（日常運用）

- **顧客招待**: Cloudflare Zero Trust（Access）の `linq` アプリの許可ポリシーに、入金確認済みの顧客メールアドレスを追加します。
- **追加クレジット付与（1,000円購入 → +1,000クレジット［裏原価200円分］）**:
  ```sh
  curl -X POST https://linq.rahiseko.workers.dev/api/admin/credits \
    -H "Authorization: Bearer <ADMIN_API_TOKEN>" \
    -H "Content-Type: application/json" \
    -d '{"email":"customer@example.com","addCredits":1000,"idempotencyKey":"2026-12-13-order-001","note":"銀行振込確認"}'
  ```
  - 同じ `idempotencyKey` を誤って2回送っても二重付与されません。

## 3. 管理者用チャット履歴の確認（サポート・品質確認）

サポート対応・品質確認・不具合調査のため、会話履歴（本文および添付ファイル名のみ。添付ファイルの中身・base64 は非保存）は D1 の `chat_logs` テーブルに最大 90 日間保存され、90 日を超えた古い記録は新規記録時および管理者履歴取得（`GET /api/admin/chats`）時に自動削除されます。

- **ブラウザ管理画面**: `https://linq.rahiseko.workers.dev/admin.html` を開き、`ADMIN_API_TOKEN` を入力して利用者ごとのチャット履歴を閲覧・絞り込み検索できます。
- **API 直接照会（`GET /api/admin/chats`）**:
  ```sh
  # 最新50件を取得
  curl "https://linq.rahiseko.workers.dev/api/admin/chats?limit=50&offset=0" \
    -H "Authorization: Bearer <ADMIN_API_TOKEN>"

  # 特定のメールアドレスで部分一致検索
  curl "https://linq.rahiseko.workers.dev/api/admin/chats?email=customer@example.com&limit=50" \
    -H "Authorization: Bearer <ADMIN_API_TOKEN>"
  ```
  - クエリパラメータ: `email`（任意・小文字部分一致）、`limit`（既定 50、1〜200）、`offset`（既定 0、0〜10000）。
  - レスポンスには `{ ok: true, total, limit, offset, logs, users }` が返ります。

