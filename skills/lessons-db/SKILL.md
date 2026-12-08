---
name: lessons-db
description: agente（制作・保守側）専用の3層教訓データベース（教訓DB）を検索・登録・更新・廃止するスキル。設計・実装・レビュー前やエラー調査時に検索特化AIを先行起動（または直接3層取得）し、再発防止とルール昇格を安全に運用する。
---

# 教訓データベース（教訓DB）運用スキル

`agente`（制作・保守側）で得た失敗・レビュー指摘・再発防止の知見を、**必要な時に必要な分だけ**高速かつ正確に引き当てるための運用手順です。

- **適用範囲**: `agente`（制作・保守側）専用。顧客納品テンプレート（`skills/make-sellable-agent/assets/agent-repo/`）や顧客保護領域（`customer/`・`mcp-config.json`・`docs/agent/`）には含めず、顧客固有ルールは `customer/rules.md` と住み分けます。
- **正本と検索DBの役割分担**:
  - テキスト正本（Git管理）: `docs/lessons/L-NNN-<slug>.md`（1教訓1ファイル・3層構造）
  - ローカル検索DB（Git管理外）: `.local/lessons.sqlite`（Python 標準 `sqlite3` FTS5 により正本から自動構築・再構築）
  - 管理スクリプト: [scripts/lessons_db.py](scripts/lessons_db.py)
  - 検索特化AIプロンプト: [references/search-agent-prompt.md](references/search-agent-prompt.md)

## 1. 起動タイミング（常時全件読み込み禁止）

- **会話の冒頭で教訓を全件読み込まない**（コンテキスト圧迫防止）。
- 次のタイミングでのみ教訓DBを検索する：
  1. 設計・実装・レビューに入る前
  2. エラー・不具合・テスト失敗の原因調査時
  3. 終了儀式（`f`）や `dev-flow` ステップ5などの節目で、新規登録・再発カウントを確認する時

## 2. 検索手順（先行起動の検索特化AI／直接3層取得）

### パターンA：サブエージェント対応環境（推奨・先行起動）

設計・実装・レビューやエラー調査の**早い段階**で、[references/search-agent-prompt.md](references/search-agent-prompt.md) をそのまま渡して「検索特化AI」（読み取り専用・軽量モデル）を並列で先行起動します。

- 検索特化AIは `search` / `get` のみ実行し、**固定 JSON のみ**を返します（言い換え上限3回・0件時は即 `results: []`・再要約と推測は禁止・第2層要約は正本原文パススルー）。
- 返却 JSON の `recurring_top`（発生回数2回以上・上位3件）はキーワード一致に頼らず必ず目を通します。
- `needs_layer3_ids` に挙がった ID だけ、必要に応じてメイン会話から第3層を取得します。

### パターンB：サブ非対応ツール・単発のピンポイント確認

サブエージェント機能が無いツールや、ID が既に分かっている確認では、[scripts/lessons_db.py](scripts/lessons_db.py) を直接呼び出して同じ3層手順で取得します。

## 3. 3層段階取得と重複読み込み防止

1. **第1層（索引）で絞る**: `search --query "<語>" --layer 1 --limit 5` で ID・発生回数・タイトル・結論・更新日・状態と `recurring_top` を確認する。
2. **該当分のみ第2層（要約）を開く**: 関連する教訓だけ `get --id <ID> --layer 2`（または `search --query "<語>" --layer 2 --limit 5`）で原因・対策の正本原文を取得する。
3. **必要時のみ第3層（詳細）を開く**: 再現条件や経緯の確認が必要な ID だけ `get --id <ID> --layer 3` を実行する。
4. **重複読み込み防止**: 同一会話内で既に取得済みの教訓 ID は、内容を再取得しない。

## 4. 登録・再発カウント・昇格案内・廃止（メイン会話のみ・事前確認）

書き込み操作（`add` / `bump` / `deprecate`）は検索特化AIに禁止し、**メイン会話で恒平さんへ対象 ID・内容を示して事前確認を得た後**に実行します。

- **新規登録（`add`）**:
  - 既存の類似教訓が無いか先に検索してから登録する。
  - **匿名化必須**: 顧客名・案件資料本文・APIキー・トークン・個人情報・`CONTEXT.md` の `_Avoid_` 禁止語句は一切書かず一般化する。
- **再発時（`bump`）**:
  - 同じ失敗が再発したら重複登録せず、`bump --id <ID>` で発生回数を `+1` し、`last_occurred` を更新する。
- **再発上限キャップと昇格案内（`promote_candidate: true`）**:
  - 発生回数が **2回以上** になった教訓は `promote_candidate: true` となり、検索時の `recurring_top` に自動表示される。
  - `AGENTS.md` の常時ルールまたは `.github/workflows/guardrails.yml` の機械検査へ昇格すべき候補として恒平さんへ提案する。
- **廃止・卒業（`deprecate`）**:
  - ルール昇格や機械検査で再発を構造的に防げるようになった教訓、または前提が古くなった教訓は `deprecate --id <ID> --reason "<理由>"` で `status: deprecated` へ移行する。
  - 廃止教訓は通常検索から自動除外される（履歴確認時のみ `--include-deprecated` を使用）。

## 5. 自動再構築と全件検証

- `.local/lessons.sqlite` は Git 管理外（`.gitignore` 除外）。削除しても、新規クローン直後でも、`build` または `search` / `get` 実行時に正本（`docs/lessons/L-*.md`）の指紋を確認して自動再構築される（読み取り専用環境ではインメモリへフォールバック）。
- 正本を手動編集・追加した後は必ず `validate` を実行し、3層欠損・重複ID・秘密情報・`_Avoid_` 禁止語句が無いことを確認する。

## 6. 主要コマンド一覧

```bash
# 全件検証（3層構造・重複ID・秘密情報・_Avoid_）
python3 skills/lessons-db/scripts/lessons_db.py validate

# 検索DBの手動再構築（通常は search/get 時に自動実行）
python3 skills/lessons-db/scripts/lessons_db.py build

# 第1層（索引）検索（既定: active のみ・上位5件）
python3 skills/lessons-db/scripts/lessons_db.py search --query "認証" --layer 1 --limit 5

# 第2層（要約）・第3層（詳細）の個別取得
python3 skills/lessons-db/scripts/lessons_db.py get --id L-001 --layer 2
python3 skills/lessons-db/scripts/lessons_db.py get --id L-001 --layer 3

# 新規登録（メイン会話のみ・匿名化＆事前確認後）
python3 skills/lessons-db/scripts/lessons_db.py add \
  --id L-005 --slug short-name --title "見出し" --conclusion "一言結論" \
  --summary $'- 原因: ...\n- 対策: ...' --detail "- 経緯・再現条件: ..." --tags "tag1, tag2"

# 再発カウント +1（重複登録禁止・事前確認後）
python3 skills/lessons-db/scripts/lessons_db.py bump --id L-001

# 廃止・卒業（機械防御達成後・事前確認後）
python3 skills/lessons-db/scripts/lessons_db.py deprecate --id L-001 --reason "guardrails.ymlで機械検査化"
```
