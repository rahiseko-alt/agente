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
   - **方法A（Cloudflare 管理画面）**: Workers → `linq` → **Settings** → **Variables and Secrets**（※`Settings > Build > Build variables and secrets` ではないので注意）で、Type を **Secret** にして以下 2 件を追加し、最後に **Deploy** を押します。
   - **方法B（CLI）**:
     ```sh
     npx wrangler secret put GEMINI_API_KEY   # 恒平さんの Google Gemini 有料 API キー（学習オフ契約）
     npx wrangler secret put ADMIN_API_TOKEN  # 追加クレジット付与用の長いランダム文字列
     npx wrangler secret list                 # 2 件とも登録済みであることを確認
     ```
   - ※Gemini 公開 API でモデル名が異なる場合は、`wrangler.jsonc` の `vars` に `MODEL_HYDROGEN` / `MODEL_NEON` / `MODEL_CARBON` を追記すればコード修正なしで差し替えられます。

3. **デプロイ**
   - `main` ブランチへのマージで Cloudflare Workers Builds が自動デプロイします（手動の場合は `npx wrangler deploy`）。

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
