# LinQ 顧客セルフ利用版 Cloudflare Workers セットアップ＆運用手順

このフォルダには、LinQ を「非エンジニア顧客が設定不要で使える招待制 Web アプリ」として動かすための Cloudflare Workers バックエンドが含まれます（ADR-0010）。

## 1. 初回セットアップ（恒平さん側・1回のみ）

1. **Cloudflare D1 データベース作成とバインディング登録・テーブル初期化**
   ```sh
   npx wrangler d1 create linq-customer-db
   npx wrangler d1 execute linq-customer-db --remote --file=./workers/schema.sql
   ```
   - 作成した D1 データベースを、Cloudflare 管理画面（Workers → `linq` → Settings → Bindings → Add → D1 database、変数名 `DB`）で紐付けるか、`wrangler.jsonc` に実際の `database_id` を追記します。

2. **必須シークレット・環境変数の登録**
   ```sh
   npx wrangler secret put GEMINI_API_KEY        # 恒平さんの Google Gemini 有料 API キー（学習オフ契約）
   npx wrangler secret put ADMIN_API_TOKEN       # 追加クレジット付与用の長いランダム文字列
   npx wrangler secret put CF_ACCESS_TEAM_DOMAIN # 例: white-term-7f23.cloudflareaccess.com
   npx wrangler secret put CF_ACCESS_AUD         # Cloudflare Access アプリの AUD タグ
   ```
   - ※Gemini 公開 API でモデル名が異なる場合は、必要に応じて `MODEL_HYDROGEN` / `MODEL_NEON` / `MODEL_CARBON` を Cloudflare Workers の環境変数に設定すればコード修正なしで差し替えられます。

3. **デプロイ**
   ```sh
   npx wrangler deploy
   ```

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
