# 段階2: 既存部品探しと構築

この段階では、まず車輪の再発明を避けるために既存部品を探し、採否を `spec.md` に記録したうえで、`assets/agent-repo/` を複製して「本体領域」と「顧客保護領域」を分けた専用エージェントを組み立てます。

## 手順 1: 既存部品を探す（作る前に必ず実施）

業務に必要な機能について、次の優先順位で既存部品を探します：

1. **最優先**: 公式 MCP サーバー、公式 API、またはagenteの `stock/` にある実績済み製品
2. **次点**: メンテナンスされていて信頼できる OSS（MIT / Apache-2.0 / BSD 系ライセンス）
3. **不採用・禁止**:
   - ライセンス表記が不明なものは**不採用**
   - GPL / AGPL のコード・パッケージは**同梱しない**

### 探し方の固定手順（浅い調査の禁止・省略不可）

LLM の記憶や判断だけで「無い」「重い」と決めません。**業務の作業単位（例：字幕整形、文字起こし、要約、書き出し）ごとに**次をすべて実施し、証拠を残します。

1. **探す場所（4つ全部）**: ① `gh search repos`（星数・最終更新日で並べ替え） ② 公式 MCP レジストリと MCP 一覧まとめ（awesome-mcp-servers 等） ③ npm・PyPI の検索 ④ 対象ツールの公式サイト・公式ドキュメント。
2. **検索語**: 作業単位ごとに日本語と英語を合わせて最低 3 つ。
3. **候補**: 作業単位ごとに最低 3 つを並べる（無ければ「検索語・場所・0件」を記録）。
4. **記録項目**: 場所・検索語・候補名・星数・最終更新日・ライセンス・採否・理由を `spec.md` の表または補足に必ず書く。
5. **独立再調査**: 作る側とは別のサブ（調査役）に同じ手順で再調査させ、見落としがあれば追記する。自己申告だけで「調査済み」にしない。

### ページの種類ごとの取り方（取得できないときの代替）

- **PyPI**: 検索ページは中身が読めないことがあるため、JSON API（`https://pypi.org/pypi/<名前>/json`）で星・ライセンス・最終更新を確認する。候補名は GitHub 検索から拾う。
- **GitHub**: `gh search repos` と `gh api repos/<owner>/<repo>`（星・ライセンス・最終更新）。
- **巨大な一覧（awesome-mcp-servers 等）**: ブラウザ取得は途中で切れるため、元ファイルを `curl` で取得して `grep` で関連語を絞る。
- **公式 MCP レジストリ**: 画面が取得できなければ API で確認する。
- **どうしても取得できなかった場所**: 「未確認（理由）」と書く。「調べた」と書かない。未確認が残るときは別の調査役で補う。

これらが `spec.md` に揃っていなければ、段階3へ進みません。

探した結果（候補名・ライセンス・採否・理由）は、必ず `<案件フォルダ>/spec.md` の「3. 連携する道具・既存部品の採否記録」表に追記します。

## 手順 2: テンプレートを複製する

`skills/make-sellable-agent/assets/agent-repo/` の中身一式を、`<案件フォルダ>/<エージェント名>/` へ丸ごと複製します。

複製直後の構成（全 17 ファイル）：
- `assets/agent-repo/AGENTS.md`（本体ルール：更新時差し替え対象）
- `assets/agent-repo/CLAUDE.md`（入口案内 1 行）
- `assets/agent-repo/VERSION`（版数管理：`1.0.0`）
- `assets/agent-repo/CHANGELOG.md`（お客様向け変更履歴）
- `assets/agent-repo/PRIVACY.md`（データ取り扱い・学習オフ確認・3者責任分界点）
- `assets/agent-repo/mcp-config.json`（【顧客保護領域】Google Drive 接続設定）
- `assets/agent-repo/customer/settings.md`（【顧客保護領域】顧客ごとの設定・参照範囲・窓口）
- `assets/agent-repo/customer/rules.md`（【顧客保護領域】2 回以上の注意を貯める自己改善ルール）
- `assets/agent-repo/docs/agent/handover.md`（【顧客保護領域】引き継ぎメモ）
- `assets/agent-repo/docs/manual/01-setup.md`（初回導入マニュアル）
- `assets/agent-repo/docs/manual/02-daily-use.md`（日常操作マニュアル）
- `assets/agent-repo/docs/manual/03-troubleshooting.md`（トラブル対処＆不具合連絡テンプレート）
- `assets/agent-repo/docs/manual/04-update-guide.md`（安全アップデート・ロールバック・解約手順書）
- `assets/agent-repo/docs/manual/manual.html`（オフライン完結型ブラウザマニュアル）
- `assets/agent-repo/skills/s/SKILL.md`（開始スキル）
- `assets/agent-repo/skills/f/SKILL.md`（終了スキル）
- `assets/agent-repo/skills/doctor/SKILL.md`（自己診断「点検」スキル）

## 手順 3: `mcp-config.json` を整える（非エンジニア配慮の 2 パターン標準）

非エンジニアが環境構築でつまずかないよう、`spec.md` で決めた方式に合わせて設定します：

1. **パターンA（第一推奨・非エンジニア向け）: リモート MCP＋OAuth 2.1（ログインのみ）**
   - 顧客組織が Google Workspace Developer Preview（または一般提供後）を使える場合は Google 公式リモート Drive MCP（`https://drivemcp.googleapis.com/mcp/v1`、Streamable HTTP + OAuth 2.0）を使います。
   - または、`taylorwilsdon/google_workspace_mcp`（MIT）をこちら側の管理環境（Cloud Run 等）で `--transport streamable-http`・OAuth 2.1・`--tools drive --read-only` としてホストし、顧客へは接続先 URL だけを設定させます。
   - **利点**: 顧客 PC への `uv` 導入や Google Cloud Console 操作が不要で、URL 登録と Google ログインだけで動き始めます。
2. **パターンB（クラウド経由不可・ローカル完結が必要な顧客向け）: ローカル `workspace-mcp`**
   - テンプレート既定の `taylorwilsdon/google_workspace_mcp`（`uvx workspace-mcp==2.8.0 --tool-tier core --tools drive --read-only`、MIT・版数固定・依存チェーンを含め GPL/AGPL なし）を維持します。
   - OAuth 認証用 JSON ファイルは顧客フォルダの外に置き、`GOOGLE_CLIENT_SECRET_PATH` にパスを設定する手順を `docs/manual/01-setup.md` に明記します。
   - 対応デスクトップアプリ専用のローカル配布が必要な場合は、`modelcontextprotocol/mcpb`（`.mcpb` バンドル形式、MIT / Apache-2.0）も検討できます（ただしアプリ非依存を保つため標準 `mcp-config.json` は残します）。
3. **共通の安全ルール**:
   - **重要**: `CONTEXT.md` の `_Avoid_` に登録された廃止済みの旧 Google Drive MCP パッケージは一切使用しません。
   - 書き込みや Google Docs / Sheets / Gmail 等の追加サービスが業務上必須な場合のみ、`spec.md` に理由を記録し、対象操作の事前確認ステップを業務スキルへ組み込んだうえで `--read-only` の解除や `--tools` へのサービス追加を行います。
   - **生の APIキー・トークン・パスワード・秘密鍵ファイル本体は絶対に書き込まない**（利用者が自分の環境で設定するプレースホルダまたは空欄にします）。
4. `spec.md` で採用した他の公式 MCP 等があれば同じ標準 JSON 形式で追加し、接続口が無い外部アプリは汎用的なブラウザ操作手順または手動操作案内として業務スキルへ落とし込みます。

## 手順 4: `customer/settings.md` の設定箇所を埋める

顧客保護領域の `<エージェント名>/customer/settings.md` に、以下を記入します（`AGENTS.md` 本体は汎用ルールのまま保ち、将来のアップデートで顧客設定が消えないようにします）：

- 顧客名・担当業務
- Google Drive 接続方式（パターンA／B）と参照先フォルダ名（指定外検索禁止）
- 文体・ルール・避ける表現
- 取り消せない操作の確認ポイント
- 問い合わせ窓口・受付時間

`customer/rules.md` は初期状態のまま残し、`VERSION` が `1.0.0` であることを確認します。

## 手順 5: 業務スキル `skills/<動詞-ing>/SKILL.md` を作る

顧客の主業務を行うスキルを `skills/<動詞-ing>/SKILL.md`（例: `skills/drafting-weekly-report/SKILL.md`）として作成します。

必ず満たすべき条件：

1. **YAML フロントマター**（`name`、`description`）を付ける（`name` はフォルダ名と一致させる）。
2. **500行未満**に収め、読みやすく簡潔にする。
3. **番号付き手順**（1. 〜 2. 〜 3. 〜）で迷わずたどれる構成にする。
4. **手順の冒頭に Google Drive 参照原則**を明記する：
   - 顧客資料の本文をエージェントのフォルダ内に保存・複製しないこと
   - `customer/settings.md` で指定された Google Drive フォルダ・ファイル以外は検索しないこと
5. **接続口が無い道具の扱い**: 専用接続が無いツールは、汎用的なブラウザ操作または利用者へコピー＆ペースト・操作手順を案内する形にする（特定AIツール専用の拡張機能名や固有コマンドに依存しない）。
6. **取り消せない操作の事前確認**: 送信・確定・削除・共有・公開の前に、必ず下書きや対象内容を表示して「実行してよろしいですか？」と確認するステップを入れる。
7. **「要確認」の出力ルール**: 情報が足りない項目や推測で補った箇所は、隠さず必ず「【要確認】理由：〇〇」と明記して出力する。

## 手順 6: 説明書・マニュアル4点・規約・ライセンスを具体化する

`<エージェント名>/` 配下の以下ファイルを顧客案件に合わせて整えます：

1. **`README.md`**: 非エンジニアの顧客向けに、「このエージェントでできること」「最初に開くマニュアル（`docs/manual/manual.html` または `docs/manual/01-setup.md`）」「普段の合図（`s` で開始・`点検` で診断・`f` で終了）」「推奨AIモデル（標準上位〜バランス型以上推奨・超軽量非推奨）」「困ったときの窓口」を平易にまとめる。
2. **`docs/manual/01-setup.md` 〜 `04-update-guide.md`**:
   - `01-setup.md` は `spec.md` で選んだ接続方式（パターンA／B）に合わせて不要な迷いを減らす。
   - `02-daily-use.md` の「そのままコピーして使える依頼文例」をこの案件の具体例へ書き換える。
   - `03-troubleshooting.md`・`04-update-guide.md` の連絡先・フォルダ名が `customer/settings.md` と一致していることを確認する。
3. **`CHANGELOG.md`**: `1.0.0` の日付と初回納品内容を記入する。
4. **`PRIVACY.md`**: 顧客資料の本文をローカルに複製保存しない方針、指定外フォルダを検索しない方針、秘密情報を保存しない方針、取り消せない操作の確認方針を明記する。
5. **`LICENSE`**: MIT License の全文を配置する（権利者名・年号を埋める。採用 OSS のライセンスと矛盾させない）。

## 手順 7: 構成セルフチェックと進捗更新

- 特定AIツール専用フォルダ、専用コマンド、日常運用シェルスクリプト、秘密情報、顧客本番データが紛れ込んでいないか目視確認する。
- `progress.md` の段階2をチェック済みにし、段階3（`references/3-improve.md`）へ進む。
