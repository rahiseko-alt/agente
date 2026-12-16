# LinQ 顧客セルフ利用版 Cloudflare Workers セットアップ＆運用手順

このフォルダには、LinQ を「非エンジニア顧客が設定不要で使える招待制 Web アプリ」として動かすための Cloudflare Workers バックエンドが含まれます（ADR-0010）。

## 1. 初回セットアップ（恒平さん側・1回のみ）

デプロイと秘密情報の管理は **GitHub Actions（`.github/workflows/deploy-linq.yml`）と GitHub Repository Secrets の1か所** に完全統一しています（ADR-0011）。  
非秘密の構成（D1 バインディング `DB`・`CF_ACCESS_TEAM_DOMAIN`・`CF_ACCESS_AUD`・必須シークレット宣言 `secrets.required`）はリポジトリ直下の `wrangler.jsonc` を正本として固定しているため、**Cloudflare 管理画面の Variables and secrets を手動で触る必要はありません**。

1. **Cloudflare D1 テーブル初期化（環境新規作成時のみ）**
   ```sh
   npx wrangler d1 execute linq-customer-db --remote --file=./workers/schema.sql
   ```
   - `linq-customer-db`（`binding: "DB"`）は `wrangler.jsonc` に紐付け済みのため、管理画面でのバインディング追加は不要です。

2. **Cloudflare 側の自動ビルドを停止（1回のみ）**
   - Cloudflare Workers → `linq` → **Settings** → **Builds** を開き、**`Disable builds`** を押します。
   - 以降は GitHub Actions だけが本番デプロイを担当するため、管理画面との二重実行や PR 毎の失敗がなくなります。

3. **GitHub Repository Secrets に 4 件を登録（1回のみ）**
   - リポジトリの **Settings** → **Secrets and variables** → **Actions** → **New repository secret** から以下 4 件を登録します：
     - `CLOUDFLARE_ACCOUNT_ID`: Cloudflare アカウント ID
     - `CLOUDFLARE_API_TOKEN`: Cloudflare（My Profile → API Tokens → Create Token → **Edit Cloudflare Workers** テンプレート）で発行したトークン
     - `GEMINI_API_KEY`: 恒平さんの Google Gemini 有料 API キー（学習オフ契約）
     - `ADMIN_API_TOKEN`: 追加クレジット付与および `/admin.html` 閲覧用の長いランダム文字列

4. **自動デプロイと手動同期**
   - `workers/**`、`tools/live-monitor/**`、`wrangler.jsonc`、または `.github/workflows/deploy-linq.yml` を変更して `main` へマージすると、GitHub Actions がテスト検証のうえ `wrangler@4.173.1 deploy --secrets-file` を実行し、コードと暗号化 Secret を同時に本番へ反映します。
   - シークレットを更新した直後などに再同期したい場合は、GitHub の **Actions** → **Deploy LinQ (Cloudflare Workers)** → **Run workflow** から手動実行できます。
   - ※Gemini 公開 API でモデル名が異なる場合は、`wrangler.jsonc` の `vars` に `MODEL_HYDROGEN` / `MODEL_NEON` / `MODEL_CARBON` を追記すればコード修正なしで差し替えられます。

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

