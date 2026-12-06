# 段階6: 運用保守・不具合対応・安全アップデート

納品後（案件完了後）に顧客から連絡が来たときは、思いつきでファイルを上書きせず、**「区分判定（トリアージ）→ 回帰テスト付き修正 → 顧客保護領域を守った差分アップデート」**の順で対応します。

## 手順 1: 連絡内容の 3 区分トリアージ（まず切り分ける）

顧客から連絡（`03-troubleshooting.md` の連絡テンプレートや `点検` の診断メモ等）が届いたら、まず次の 3 区分に振り分けます。すでに診断メモで分かることは聞き返しません（不足確認は 1 回 2 問＋推奨案）。

| 区分 | 内容の例 | 対応方針 | 版数更新 |
|---|---|---|---|
| **A. 環境・操作サポート** | 認証切れ、モデル選択ミス（超軽量モデルを使っていた等）、依頼の仕方が分からない | `点検`（`doctor`）の結果と `01-setup.md` / `03-troubleshooting.md` に沿って案内して解決 | **不要** |
| **B. 不具合・品質修正** | `spec.md` の合意どおり動かない、出力形式崩れ、事前確認漏れ、言い回し不備 | 再現ケースを `evals/` へ追加して修正し、全件回帰テスト後に差分更新を配布 | **パッチ版上げ**（例: `1.0.0` → `1.0.1`） |
| **C. 仕様変更・機能追加** | 新しい業務の追加、連携先アプリの追加、帳票項目の大幅変更 | 別要件（必要に応じて見積・納期合意）として整理し、`spec.md` 更新後に構築・再テストして配布 | **マイナー版上げ**（例: `1.0.x` → `1.1.0`） |

## 手順 2: 2 回以上の注意を受けた場合の自己改善ルール

- 顧客が普段の運用中に同じ直し方を 2 回以上伝えた場合は、`<エージェント名>/customer/rules.md` へ 1 行追記します（顧客保護領域なので今後の本体アップデートでも消えません）。
- agente側の作り方やテンプレート自体の教訓であれば、agente `AGENTS.md` の「運用中の決まり」または `CONTEXT.md` の `_Avoid_` にも追記します。

## 手順 3: 修正・機能追加の実装と回帰テスト（区分 B・C）

1. **`spec.md` と `progress.md` を更新する**:
   - 変更内容・原因・対応区分（B または C）・新しい目標バージョンを記録します。
2. **再現用ケースを `evals/` へ追加する**:
   - 指摘された不具合や新機能を再現できる `evals/case4-<内容>/prompt.md` と `criteria.md` を追加します（既存ケースが壊れないように残します）。
3. **本体領域のみを修正する**:
   - `<エージェント名>/skills/<業務スキル>/SKILL.md` や `AGENTS.md`、`docs/manual/` を修正します（500行未満・平易な日本語・Google Drive 原則・事前確認ルールを維持）。
   - ※顧客側の `customer/`・`mcp-config.json`・`docs/agent/` の内容を変更する必要がある場合は、お客様環境の手動反映案内も併せて用意します。
4. **全ケースで回帰テストを実施する（必須）**:
   - 新規ケースだけでなく、既存の `evals/` 3 ケースも含めた**全件**で出力を作り直し、`references/eval-judge-prompt.md` を使った独立した採点専用サブエージェント（非対応ツールのみ新規別チャット）で全件合格を確認します（`promptfoo` 設定がある場合は一括自動実行結果も添付）。
5. **agenteの照合レビューと版数・履歴更新**:
   - `skills/code-review/SKILL.md` 基準で違反ゼロを確認し、`<エージェント名>/VERSION` と `CHANGELOG.md`（今回の変更内容を平易に 1〜3 行）を更新します。
   - マニュアルに変わる点があれば `docs/manual/` と `docs/manual/manual.html` も再生成します。

## 手順 4: 顧客保護領域を守った「差分アップデート ZIP」の作成

お客様が育てた `customer/`・`mcp-config.json`・`docs/agent/` を絶対に消さないよう、**顧客保護領域を除外した差分アップデート ZIP**（`<エージェント名>-update-vX.Y.Z.zip`）を作成します（全面新規導入の顧客向けにフル版 ZIP を作る場合は、従来どおり `evals/` 等だけを除外します）。

### macOS / Linux の手順（差分アップデート ZIP）

作業対象フォルダの親（`<案件フォルダ>/`）で実行します：

```bash
zip -r "<エージェント名>-update-vX.Y.Z.zip" "<エージェント名>" \
  -x "*/evals/*" "evals/*" "*/customer/*" "*/mcp-config.json" "*/docs/agent/*" \
  "*.DS_Store" "*Thumbs.db" "*/.env" "*/.env.*" "*/node_modules/*"
```

### Windows（PowerShell）の手順（差分アップデート ZIP）

```powershell
$src = "<エージェント名>"
$tmp = "_update_tmp"
$zip = "<エージェント名>-update-vX.Y.Z.zip"
Remove-Item $tmp, $zip -Recurse -Force -ErrorAction SilentlyContinue
Copy-Item $src (Join-Path $tmp $src) -Recurse
$dropDirs = @("evals", "node_modules", "customer")
foreach ($d in $dropDirs) {
  Get-ChildItem $tmp -Recurse -Directory -Filter $d | Remove-Item -Recurse -Force
}
$agentDocs = Join-Path (Join-Path $tmp $src) "docs/agent"
if (Test-Path $agentDocs) { Remove-Item $agentDocs -Recurse -Force }
Get-ChildItem $tmp -Recurse -Force -Include "mcp-config.json",".DS_Store","Thumbs.db",".env",".env.*" | Remove-Item -Force
Compress-Archive -Path (Join-Path $tmp $src) -DestinationPath $zip -Force
Remove-Item $tmp -Recurse -Force
```

作成後、ZIP の中身一覧を確認し、`customer/`、`mcp-config.json`、`docs/agent/`、`evals/` が含まれていないことを必ず確かめます。

## 手順 5: 顧客への配布とアップデート後確認

1. 差分アップデート ZIP と更新概要を顧客へ送り、`docs/manual/04-update-guide.md` に沿ってバックアップ → 上書き展開してもらいます。
2. 展開後に顧客端末で **`点検`** を実行してもらい、`VERSION` が新しい番号へ上がったことと接続 OK を確認します。
3. 修正または追加した業務を 1 回だけ実際に動かして問題ないことを確認し、`progress.md` に更新完了を記録します。
