# 段階4: 納品前検査とZIP梱包

この段階では、顧客へ渡す前の最終チェックを行い、検証用ファイルを除外した綺麗な ZIP パッケージを作成して、非エンジニア向けの分かりやすい報告を行います。

## 手順 1: 母艦の照合レビューを実行する

まず、母艦の `skills/code-review/SKILL.md` を使って `<エージェント名>/` 一式を点検し、`CONTEXT.md` や `docs/adr/` に反する箇所がないか確認します。

## 手順 2: 納品前チェックリスト（全項目合格が必須）

以下すべてが「はい」であることを1つずつ確認します（確認できなかった項目は「確認不可」とし、そのまま納品しません）：

1. **必須ファイルの存在**:
   - `AGENTS.md`、`CLAUDE.md`、`mcp-config.json`、`README.md`、`PRIVACY.md`、`LICENSE`
   - `docs/agent/handover.md`
   - `skills/s/SKILL.md`、`skills/f/SKILL.md`、`skills/<業務スキル>/SKILL.md`（500行未満）
2. **秘密情報・個人情報ゼロ**:
   - APIキー、トークン、パスワード、`.env`、顧客の実データ・本名・連絡先が含まれていない。
3. **Google Drive 接続**:
   - `mcp-config.json` に Google Drive 接続設定があり、`CONTEXT.md` の `_Avoid_` に登録された廃止済み MCP パッケージが使われていないこと、既定が最小権限（読み取り専用）になっていること、および顧客資料の本文をフォルダ内に複製せず指定外を検索しないルールが書かれていることを確認する。
4. **ツール・モデル・OS 非依存**:
   - 特定AIツール専用フォルダ、専用コマンド、専用ブラウザ機能名、独自ファイル参照記法、日常運用シェルスクリプト（`.sh`）が紛れていない。
   - Git が無い Windows ローカルフォルダでも `s` / `f` が止まらず動く。
5. **説明書・規約・ライセンス・推奨モデル案内**:
   - `README.md`（非エンジニア向けの使い方＋推奨AIモデルと超軽量モデル非推奨の案内）、`PRIVACY.md`、`LICENSE`（MIT）が揃っている。
   - `spec.md` に採用部品と不採用部品のライセンス・採否理由が記録されており、GPL/AGPL が同梱されていない。
6. **品質テスト合格（独立採点）**:
   - 独立した採点専用サブエージェント（非対応ツールのみ新規別チャット）で `evals/` の実例3件すべてが合格している。

## 手順 3: 納品用 ZIP を作成する

`tailor/<顧客名>-<仕事名>/<エージェント名>/` を固め、テスト用の `evals/` や OS 不要ファイル（`.DS_Store`、`Thumbs.db`、`.env*`、`node_modules`）は**必ず除外**します。出力先は `tailor/<顧客名>-<仕事名>/<エージェント名>.zip` とします。

### macOS / Linux の手順

作業対象フォルダの親（`tailor/<顧客名>-<仕事名>/`）で実行します：

```bash
zip -r "<エージェント名>.zip" "<エージェント名>" \
  -x "*/evals/*" "evals/*" "*.DS_Store" "*Thumbs.db" "*/.env" "*/.env.*" "*/node_modules/*"
```

### Windows（PowerShell）の手順

`zip` コマンドを使わず、標準の PowerShell で不要ファイルを除いた一時フォルダを作ってから圧縮します：

```powershell
$src = "<エージェント名>"
$tmp = "_package_tmp"
$zip = "<エージェント名>.zip"
Remove-Item $tmp, $zip -Recurse -Force -ErrorAction SilentlyContinue
Copy-Item $src (Join-Path $tmp $src) -Recurse
Get-ChildItem $tmp -Recurse -Force -Include ".DS_Store","Thumbs.db",".env",".env.*" | Remove-Item -Force
Get-ChildItem $tmp -Recurse -Directory -Filter "node_modules" | Remove-Item -Recurse -Force
Get-ChildItem $tmp -Recurse -Directory -Filter "evals" | Remove-Item -Recurse -Force
Compress-Archive -Path (Join-Path $tmp $src) -DestinationPath $zip -Force
Remove-Item $tmp -Recurse -Force
```

圧縮後、ZIP の中身一覧を確認し、`evals/`、`.DS_Store`、`.env`、`node_modules` が入っていないことを確かめます。

## 手順 4: 進捗更新と納品報告

`progress.md` の段階4をチェック済みにし、利用者へ次の形式で平易に報告します：

- **できたもの**: エージェント名・ZIP ファイルの場所
- **このエージェントでできること**: 1〜2行
- **お客様への渡し方・使い始め方**: ZIP を解凍してAIツールでフォルダを開き、`s` と打つだけ（Google Drive の認証案内は `README.md` に記載済み）
- **確認済みの安全対策**: テスト3件合格、秘密情報なし、送信等の事前確認あり
