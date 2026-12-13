# 段階4: 開発完了検査と初回パッケージ化（＝開発完了）

この段階では、顧客へ渡す前の最終チェックを行い、非エンジニアでも読みやすいマニュアル HTML 版と受入確認表を用意したうえで、検証用ファイルを除外した初回納品 ZIP を作成します。

**注意**: この段階の合格はあくまで**「開発完了」**です。ZIP を作ったら必ず段階 5（`references/5-handoff-and-uat.md`）へ進み、顧客環境で動かして受入確認を得て**「案件完了」**にしてください。

## 手順 0: 段階移行ゲート（機械チェック・省略不可）

段階3以降へ進む前と、ZIP作成の前に、次を1回で実行します。1つでも失敗したら先へ進みません。

```
python3 -c "import sys,pathlib;d=pathlib.Path('<案件フォルダ>');s=(d/'spec.md').read_text(encoding='utf-8');p=(d/'progress.md').read_text(encoding='utf-8');e=[];e+=['spec.md: 独立再調査が未実施'] if '独立再調査**: 実施済み' not in s else [];e+=['spec.md: 探した場所と未確認の記録が無い'] if '探した場所と未確認' not in s else [];e+=['progress.md: 使用スキル記録が空'] if '使用スキル記録' not in p or '(例:' in p.split('使用スキル記録')[1].split('##')[0] and p.split('使用スキル記録')[1].split('##')[0].count('- ')<2 else [];print('\n'.join(e) or 'OK');sys.exit(1 if e else 0)"
```

## 手順 1: agenteの照合レビューと機械検証スクリプトを実行する

1. まず、agenteの `skills/code-review/SKILL.md` を使って `<エージェント名>/` 一式を点検し、`CONTEXT.md` や `docs/adr/` に反する箇所がないか確認します。
2. 次に、機械検証スクリプト `skills/make-sellable-agent/scripts/verify_agent_repo.py` を実行し、全項目 `OK` になることを確認します（ZIP 作成後は `--zip` および `--update-zip` も付けて再検証します）：

```text
python3 skills/make-sellable-agent/scripts/verify_agent_repo.py <案件フォルダ>/<エージェント名> --mode customer
```

## 手順 2: 開発完了チェックリスト（全項目合格が必須）

以下すべてが「はい」であることを1つずつ確認します（確認できなかった項目は「確認不可」とし、そのまま納品しません）：

1. **必須ファイルの存在**:
   - `AGENTS.md`、`CLAUDE.md`、`VERSION`（`1.0.0`）、`CHANGELOG.md`、`mcp-config.json`、`README.md`、`PRIVACY.md`、`LICENSE`
   - `customer/settings.md`、`customer/rules.md`（未設定の `<...>` が残っていないこと）
   - `docs/agent/handover.md`
   - `docs/manual/01-setup.md`、`02-daily-use.md`、`03-troubleshooting.md`、`04-update-guide.md`
   - `skills/s/SKILL.md`、`skills/f/SKILL.md`、`skills/doctor/SKILL.md`、`skills/<業務スキル>/SKILL.md`（各 500 行未満）
2. **顧客保護分離構造**:
   - 顧客設定と自己改善ルールが `AGENTS.md` 本体ではなく `customer/` に分離されており、将来のアップデート時に上書きされない構成になっている。
3. **秘密情報・個人情報ゼロ**:
   - APIキー、トークン、パスワード、`.env`、顧客の実データ・本名・連絡先が含まれていない。
4. **Google Drive 接続**:
   - `mcp-config.json` に Google Drive 接続設定があり、`CONTEXT.md` の `_Avoid_` に登録された廃止済み MCP パッケージが使われていないこと、パターンBでは最小権限（`--read-only`）・版数固定、パターンA（リモート接続）では書き込み・共有系の道具も含む前提で「読むだけ」運用と承認画面での注意が明記されていること、および顧客資料の本文をフォルダ内に複製せず指定外を検索しないルールが書かれていることを確認する。
5. **ツール・モデル・OS 非依存**:
   - 特定AIツール専用フォルダ、専用コマンド、専用ブラウザ機能名、独自ファイル参照記法、日常運用シェルスクリプト（`.sh`）が紛れていない。
   - Git が無い Windows ローカルフォルダでも `s` / `f` / `点検` が止まらず動く。
6. **説明書・マニュアル・ライセンス・推奨モデル案内**:
   - `README.md`・`customer/settings.md`（推奨AIモデルと超軽量モデル非推奨の案内、問い合わせ窓口）、`PRIVACY.md`、`LICENSE`（MIT）が揃っている。
   - `spec.md` に採用部品と不採用部品のライセンス・採否理由が記録されており、GPL/AGPL が同梱されていない。
7. **品質テスト合格（独立採点）**:
   - 独立した採点専用サブエージェント（非対応ツールのみ新規別チャット）で `evals/` の実例3件すべてが合格している。

## 手順 3: ブラウザで開ける単体 HTML マニュアルと受入表を用意する

1. **HTML マニュアル作成（`docs/manual/manual.html`）**:
   - 非エンジニアが `.md` ファイルを開きにくい環境でも迷わないよう、`<エージェント名>/docs/manual/` 内の 4 つのマニュアル（`01-setup`〜`04-update-guide`）と業務別の依頼文例を 1 枚の綺麗な単体 HTML（CSS/JS 完結・外部通信なし・図解フローつき）にまとめた `docs/manual/manual.html` を生成する。
2. **受入確認書の準備（`<案件フォルダ>/acceptance.md`）**:
   - `references/5-handoff-and-uat.md` のひな形を使って `acceptance.md` を作成し、段階 5 ですぐ使える状態にする。

## 手順 4: 初回納品用 ZIP を作成する

`<案件フォルダ>/<エージェント名>/` を固め、テスト用の `evals/` や OS 不要ファイル（`.DS_Store`、`Thumbs.db`、`.env*`、`node_modules`）は**必ず除外**します。出力先は `<案件フォルダ>/<エージェント名>-v1.0.0.zip`（または `<エージェント名>.zip`）とします。

### macOS / Linux の手順

作業対象フォルダの親（`<案件フォルダ>/`）で実行します：

```bash
zip -r "<エージェント名>-v1.0.0.zip" "<エージェント名>" \
  -x "*/evals/*" "evals/*" "*.DS_Store" "*Thumbs.db" "*/.env" "*/.env.*" "*/node_modules/*"
```

### Windows（PowerShell）の手順

`zip` コマンドを使わず、標準の PowerShell で不要ファイルを除いた一時フォルダを作ってから圧縮します：

```powershell
$src = "<エージェント名>"
$tmp = "_package_tmp"
$zip = "<エージェント名>-v1.0.0.zip"
Remove-Item $tmp, $zip -Recurse -Force -ErrorAction SilentlyContinue
Copy-Item $src (Join-Path $tmp $src) -Recurse
Get-ChildItem $tmp -Recurse -Force -Include ".DS_Store","Thumbs.db",".env",".env.*" | Remove-Item -Force
Get-ChildItem $tmp -Recurse -Directory -Filter "node_modules" | Remove-Item -Recurse -Force
Get-ChildItem $tmp -Recurse -Directory -Filter "evals" | Remove-Item -Recurse -Force
Compress-Archive -Path (Join-Path $tmp $src) -DestinationPath $zip -Force
Remove-Item $tmp -Recurse -Force
```

圧縮後、ZIP の中身一覧を確認し、`evals/`、`.DS_Store`、`.env`、`node_modules` が入っていないことを確かめます。

**採点した製品と ZIP の同一性**: `gate.py` 段階4は、初回納品 ZIP の中身（`customer/`・`docs/agent/`・`evidence/`・`操作フロー.md` を除く）のダイジェストが `evals/results.json` の `product_digest` と一致するかを機械照合します。採点後に1文字でも本体を直した場合は、段階3の採点からやり直してください。

## 手順 5: 進捗更新と段階 5 への引き継ぎ

`progress.md` の段階 4 をチェック済みにし、利用者へ「**開発完了（初回 ZIP と HTML マニュアルの準備完了）**」を報告したうえで、**段階 5（`references/5-handoff-and-uat.md`：顧客導入と受入確認）へ進む案内**を出します。
