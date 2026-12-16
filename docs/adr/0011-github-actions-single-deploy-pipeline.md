# ADR-0011: LinQ 本番デプロイとシークレット管理の GitHub Actions 単一パイプライン化

- **状態**: 採用（Accepted）
- **作成日**: 2026-12-16
- **対象**: `.github/workflows/deploy-linq.yml`、`wrangler.jsonc`、`workers/README.md`

## 背景

ADR-0010 導入後の本番運用において、Cloudflare Workers Builds（Cloudflare ダッシュボード上の Git 連携自動ビルド）に依存したことで以下の構造的問題が繰り返し発生した。

1. **二重化された設定画面による誤登録と消失**: Cloudflare ダッシュボード上に `Builds > Variables and secrets`（CI コンテナ専用で本番 Worker には渡らない）と `Runtime variables and secrets`（本番 Worker 用、かつ初期値 `Text` はデプロイ時に上書き消去される）の2か所が混在し、設定したつもりのシークレットが本番に反映されない／消える事象が再発した。
2. **デプロイログの不透明性と PR ブランチの常時赤化**: Workers Builds の詳細ビルドログは GitHub CheckRun API からは読めず、毎回手動貼り付けに頼らざるを得なかった。また PR ブランチでも未設定環境のままプレビュービルドが走り、PR チェックが毎回 `FAILURE` になっていた。
3. **発火パス制御と Wrangler 版数の管理分散**: ドキュメント更新だけのマージでも毎回自動デプロイが走り、`Build watch paths` も管理画面の手動設定に依存していた。さらに Wrangler の実行バージョンもリポジトリ側で固定されていなかった。

## 決定

Cloudflare Workers Builds を無効化（`Disable builds`）し、本番デプロイ・シークレット同期・発火パス制御・Wrangler バージョン固定をすべて **GitHub Actions（`.github/workflows/deploy-linq.yml`）と GitHub Repository Secrets の1か所** へ完全一本化する。

1. **正本の分離と1か所管理**:
   - **非秘密の構成（`vars`・`d1_databases`・`assets`・`secrets.required`）**: `wrangler.jsonc` を唯一の正本とする。
   - **秘密情報（`CLOUDFLARE_API_TOKEN`・`CLOUDFLARE_ACCOUNT_ID`・`GEMINI_API_KEY`・`ADMIN_API_TOKEN`）**: GitHub Repository Secrets のみを正本とし、Cloudflare 管理画面での変数・シークレット手入力を一切廃止する。
2. **シークレットの原子的注入**:
   - `.github/workflows/deploy-linq.yml` が `main` マージ（対象パス変更時）または手動 `workflow_dispatch` で起動し、テスト通過後に一時ファイル（`chmod 700` ディレクトリ配下 `0o600`、終了時 `trap` で必ず削除）経由で `npx --yes wrangler@4.173.1 deploy --secrets-file` を実行する。
   - これにより `wrangler.jsonc` の `secrets.required` 検証を通過しつつ、毎回確実に暗号化 Secret が同期されるため、設定消失が構造的に起こらない。
3. **発火制御・安全境界・検証**:
   - PR ブランチではデプロイを走らせず（PR 時検査は `guardrails.yml` のみ）、`main` の対象パス（`workers/**`、`tools/live-monitor/**`、`wrangler.jsonc`、`.github/workflows/deploy-linq.yml`）変更時のみ直列実行（`concurrency`）する。
   - 使用 Action はコミット SHA で厳密固定し、権限は `contents: read` のみに絞る。
   - デプロイ後に `/api/me` と `/admin.html` への HTTP 302（Cloudflare Access ゲート応答）をスモーク検証し、公開ログに詳細が残る GitHub Actions 上で誰でも失敗理由を追跡できるようにする。

## トレードオフと対策

- **初回切り替え作業の発生**: GitHub Repository Secrets への 4 件登録と Cloudflare 側の `Disable builds` 操作が初回 1 回だけ必要になる。
  - **対策**: `workers/README.md` に手順と必要権限（`Edit Cloudflare Workers` テンプレート）を明記し、1 回の登録後は管理画面での変数操作を不要にする。さらにワークフロー冒頭で未登録シークレット名（値非表示）を即時エラー表示し、原因切り分けを容易にする。
- **トークン集中管理に伴う権限管理**: GitHub Secrets にデプロイ権限トークンを置くため、リポジトリ管理権限の保護が前提となる。
  - **対策**: ワークフローは `main` への `push` と `workflow_dispatch` のみに限定し、PR からのトリガー（`pull_request` / `pull_request_target`）を一切許可しないことでフォーク PR 等からのシークレット流出経路を遮断する。
