# 制作フロー記録：顧客テンプレート・既存案件の安全／運用強化（BtoB品質引き上げ）

- **作成日**: 2026-12-06
- **対象**: `agente` 顧客テンプレート（`skills/make-sellable-agent/assets/agent-repo/` 等）および既存案件（`video-editing-assist-agent`）の安全・運用要素の反映
- **状態**: 完了（ステップ6最終ゲート合格・独立再レビュー違反0件・二面ブラインドテスト全合格）

## 使用スキル記録

- ステップ1: grill-with-docs（読み込み済み）
- ステップ3: orchestrate（読み込み済み）
- ステップ4: orchestrate（読み込み済み）
- ステップ5: code-review（読み込み済み）

## 1. グリリング記録

- **自律エージェント要否の入口判定**:
  - 既存テンプレート・個別案件の横断改修、OSS/バージョン調査、二面ブラインド検証を含むため、単体＋スキル基本＋必要時の独立調査・レビュー・ブラウザ検証サブ展開の `dev-flow` 6ステップ固定フロー（検証・検査は決定的 Python スクリプト）を採用する。
- **要望・困りごと（白紙ヒアリング）**:
  - ゴール：ひな形（`agente`）も動画編集エージェント（`video-editing-assist-agent`）も、前回の指摘事項が**すべて機械的に根拠を検証したうえでクリアしている状態**にすること。
  - 一番の心配事：お客様の手元で「**動かない・導入できない**」事故が起きること。
- **技術・運用の確認結果（決定木フロンティア）**:
  - Q1（対象範囲と版数）：ひな形（`agente`）と動画編集エージェント（`video-editing-assist-agent`、`1.0.0` → `1.1.0` 更新＋初回納品ZIP・差分更新ZIP再作成）を両方そろえ、機械チェックと実ブラウザ検証まで一式通す（推奨案合意）。
  - Q2（導入不能防止と機械チェック）：パターンA（PCへの追加ソフト不要なリモート接続）を第一推奨に統一し、パターンB（ローカル接続）は `workspace-mcp` の版数を厳密固定。必須手順の抜け・版数未固定・壊れたHTMLマニュアルを機械検査と `guardrails.yml` で自動ブロックする（推奨案合意）。
- **用語定義（GLOSSARY.md）とADR判定**:
  - 共通ドメイン用語（顧客保護領域・本体領域・パターンA/B・ロールバック・オフボーディング・IPI・機械ゲート・二面ブラインドテスト）を `GLOSSARY.md` に新設・定義済み。既存 ADR-0001〜0005 の範囲内の強化であるため新規 ADR は不要と判定。
- **共通認識の最終合意**: 合意済み（利用者より明示的に「はい」で合意取得）

## 2. 要件定義

- **目的・ゴール**:
  - `dev-flow` 6ステップ基準で抽出した7つの不足点（①OAuth 7日失効予防、②アップデート失敗時ロールバック、③緊急停止／解約・担当者交代オフボーディング、④予算アラート＋処理途中エラー復帰、⑤`PRIVACY.md` ひな形＋学習オフ確認＋責任分界点、⑥IPI防御ルール＋敵対的テスト、⑦最小権限＋最小実行証跡＋`mcp-config.json` 厳密バージョン固定とパターンA第一推奨統一）を、顧客テンプレート（`agente`）および既存案件（`video-editing-assist-agent` v1.1.0）へ反映し、機械的根拠（検査スクリプト・`guardrails.yml`・二面ブラインドテスト・独立レビュー）で全合格させる。
- **対象範囲・非対象範囲**:
  - 対象: `agente` 顧客テンプレート（`skills/make-sellable-agent/assets/agent-repo/` 一式＋`PRIVACY.md`＋`manual.html`）、`skills/make-sellable-agent/` の検査スクリプト（新規または拡張）と手順書、`.github/workflows/guardrails.yml`、`GLOSSARY.md`、および `video-editing-assist-agent`（`v1.1.0` 更新・マニュアル/ルール/設定/スキル更新）と `video-editing-assist-build-records` の納品ZIP・差分更新ZIP再作成。
  - 非対象: 動画編集案件の文字起こし機能追加、`video-editing-assist-build-records/spec.md` の独立再調査・`gate.py` 通過、MacBook Pro 実機での UAT、`docs/lessons/` の新設（別タスクとして扱う）。
- **完了条件**:
  - 顧客テンプレートおよび `video-editing-assist-agent` の双方に対し、新設する機械検証スクリプト（必須ファイル・必須セクション・版数未固定禁止・HTML構造とタブ/リンク整合・保護領域分離・IPI防御記述・秘密情報/禁止語句なし）がすべて合格すること。
  - `agente` の `guardrails.yml` ローカル全検査および YAML 構文検査が合格すること。
  - 独立コードレビュー違反0件・コードのみブラインドテスト全合格・実ブラウザでの `manual.html` のみブラインドテスト（ひな形および動画編集エージェント双方）全合格。
- **安全境界・制約**:
  - 顧客保護領域（`customer/`・`mcp-config.json`・`docs/agent/`）をアップデート時に絶対上書きしない。顧客資料本文をリポジトリに保存しない。取り消せない操作は必ず事前確認。ADR-0001〜0005・`CONTEXT.md` の `_Avoid_`（廃止済み旧 Google Drive MCP パッケージ禁止等）を厳守。
- **顧客環境と導入可否**:
  - OS・AIアプリ・権限/制限: Windows / macOS（MacBook Pro含む）・主要AIアプリ（Antigravity / Claude Code / Cursor / Codex 等）。非エンジニア環境のため追加ランタイムや独自シェルスクリプトへの日常依存は不可。
  - 納品方法と導入可能な根拠: 純粋テキスト（Markdown）・標準 JSON（`mcp-config.json`）・自己完結型ブラウザHTML（`docs/manual/manual.html`）のみで構成し、初回納品ZIPおよび保護領域除外の差分更新ZIPで配布。パターンAはPCへのソフト追加不要、パターンBは `uvx workspace-mcp==<固定版数>` と事前点検手順で確実に導入・診断可能。
- **開発と本番の契約境界**:
  - 開発環境（検証）: `agente` 内のダミーデータ・`/tmp` 一時テスト・ローカルブラウザ検証。
  - 本番環境（顧客契約のDB・OAuth・API・学習オフ/ZDR）: 顧客自身のAIアプリ契約（モデル単位の学習オフ／ZDR確認済み）・顧客自身のGoogleアカウントまたは顧客独自のOAuth（本番化／組織内設定済み）で運用。開発時の認証情報・トークンは一切納品物へ含めない。
- **ランニングコストと責任分界点**:
  - 月額コスト目安・予算上限: テンプレートおよびエージェント本体自体の追加月額課金はゼロ。AIアプリ利用料は顧客負担とし、顧客管理画面での予算アラート設定手順を初回導入マニュアルおよび受入確認項目へ組み込む。
  - 責任分界点・免責範囲: 3者（制作者：手順・設定不具合修正／顧客：AI出力の最終目視確認・外部送信判断・契約管理／外部提供元：AIモデルやGoogle側障害・仕様変更）の責任分界点を `PRIVACY.md` とマニュアルに明記する。
- **決定的処理とLLMの境界**:
  - 決定的処理（コード・スキーマ・最小権限で強制）: 必須ファイル/必須運用項目の存在検査、版数未固定（`@latest`・版数なし `workspace-mcp`）の自動拒否、HTML構文・タブID整合性検査、保護領域非破壊（差分ZIP除外）検査、`mcp-config.json` の `--read-only` 最小権限強制、禁止語句/秘密情報検査（Python 検証スクリプト＋`guardrails.yml`）。
  - LLMに任せる範囲: 平易な日本語での対話・業務実行・不確かな箇所の「【要確認】」明示・IPI検知時の安全側停止案内・最小実行記録の追記。

## 3. 計画立案とOSS・スキル・知見探し（反復記録）

- **フォルダ構成（先決め）**:
  - `agente` 側：
    - `GLOSSARY.md`（作成済み）
    - `skills/make-sellable-agent/scripts/verify_agent_repo.py`（新設：ひな形・顧客案件共通の機械検証スクリプト）
    - `skills/make-sellable-agent/assets/agent-repo/PRIVACY.md`（新設）
    - `skills/make-sellable-agent/assets/agent-repo/docs/manual/manual.html`（新設）
    - `skills/make-sellable-agent/assets/agent-repo/AGENTS.md`・`mcp-config.json`・`customer/settings.md`・`customer/rules.md`・`docs/manual/01-setup.md`・`02-daily-use.md`・`03-troubleshooting.md`・`04-update-guide.md`・`skills/doctor/SKILL.md`（更新）
    - `skills/make-sellable-agent/references/3-improve.md`・`4-check-and-package.md`・`5-handoff-and-uat.md`（更新）
    - `.github/workflows/guardrails.yml`（更新：新設ファイル必須化＋`verify_agent_repo.py` CI実行）
  - `video-editing-assist-agent` 側（`v1.1.0`）：
    - `VERSION`（`1.1.0`）、`CHANGELOG.md`、`AGENTS.md`、`PRIVACY.md`、`customer/settings.md`、`customer/rules.md`、`docs/manual/01-setup.md`・`02-daily-use.md`・`03-troubleshooting.md`・`04-update-guide.md`・`manual.html`、`skills/doctor/SKILL.md`、`docs/agent/handover.md`
  - `video-editing-assist-build-records` 側：
    - `video-editing-assist-agent-v1.1.0.zip`（初回納品ZIP）、`video-editing-assist-agent-update-v1.1.0.zip`（顧客保護領域除外の差分更新ZIP）
- **探した場所と未確認**:
  - 探した場所（実通信検証済み）: GitHub（`gh search repos` / `gh api`）、公式 MCP レジストリ API（`registry.modelcontextprotocol.io/v0/servers`）、`punkpeye/awesome-mcp-servers` raw README、npm Registry API・PyPI JSON API、`skills.sh` API、Google OAuth 2.0 公式ドキュメント（`developers.google.com/identity/protocols/oauth2`）。
  - 未確認: `workspace-mcp` 内部の `configure_telemetry()` 送信挙動の細部、および公式 MCP レジストリ API 11件目以降の該当有無。
- **検索語（日英3語以上）**:
  - `workspace-mcp` / `google drive` / `prompt injection` / `indirect prompt injection SKILL.md` / `html-validate` / `Google OAuth testing mode 7 days refresh token`
- **調査対象（OSS・スキル・知見）**:
  - OSS: `taylorwilsdon/google_workspace_mcp`（PyPI `workspace-mcp==2.8.0`、MIT、3,633 stars）、`piotr-agier/google-drive-mcp`（MIT、247 stars）、`felores/gdrive-mcp-server`（MIT、72 stars）、`html-validate`（npm `11.26.0`、MIT）、Python 3 標準ライブラリ（`html.parser`・`json`・`zipfile`・`re`）。
  - スキル: `BagelHole/DevOps-Security-Agent-Skills`（MIT、IPI専用なし）、`Nova-Hunting/nova-proximity`（GPL-3.0 不採用）、`LLMSecurity/skillguard`（ライセンス不明 不採用）、`alxs03/Anti-prompt-injection-skill`（MIT、Star 2 実績不足）。
  - 知見: Google OAuth 2.0 公式仕様（External＋Testing 状態では Drive スコープのリフレッシュトークンが7日で失効。Google Workspace は Internal 設定で審査不要かつ失効防止。個人 External で本番公開するには Google 審査・CASA 評価が必要なためパターンA第一推奨＋パターンB利用時の正直な案内が妥当）。
- **独立再調査**: 実施済み（別サブエージェント `Independent Survey Researcher` により PyPI JSON API・GitHub `main.py` L265/L555-609 の CLI オプション実在確認・公式 MCP レジストリ・ライセンス3か所照合・Google OAuth 一次仕様を独立検証）
- **中間報告と追加確認**: 確認済み（調査結果と改修計画を利用者へ中間報告し、「進めて」の合意を取得）
- **採否一覧（導入可否・採用バージョン固定込み）**:
  | 種別 | 候補名 | 場所 | 採用バージョン | 顧客導入可否 | ライセンス | 採否 | 理由 |
  |---|---|---|---|---|---|---|---|
  | OSS | `workspace-mcp`（`taylorwilsdon/google_workspace_mcp`） | PyPI / GitHub | `2.8.0` 固定 | 可（パターンB時 `uvx workspace-mcp==2.8.0`） | MIT | 採用 | `--tool-tier core --tools drive --read-only` 実在をソース確認済み・最多実績 |
  | OSS | Python 3 標準ライブラリ（`html.parser`/`zipfile`/`json`） | Python 3.12 標準 | 標準同梱 | 可（制作・CI側専用・追加依存ゼロ） | PSF | 採用 | Windows/macOS/Linux・CI すべて追加インストールなしで機械検証可能 |
  | OSS | `piotr-agier/google-drive-mcp` | GitHub | — | 可 | MIT | 代替保留 | 実績・読み取り専用制御の成熟度で `workspace-mcp` が優位 |
  | スキル | `Nova-Hunting/nova-proximity` | GitHub | — | 不可（GPL同梱禁止） | GPL-3.0 | 不採用 | GPL-3.0 のため同梱禁止 |
  | スキル | `LLMSecurity/skillguard` / `domdomegg/google-drive-mcp` | GitHub | — | 不可（ライセンス不明） | 不明 | 不採用 | ライセンス不明は不採用基準に抵触 |
  | スキル | `alxs03/Anti-prompt-injection-skill` | GitHub | — | 可 | MIT | 不採用 | Star 2 と実績不足。自前ルール＋敵対的テスト＋機械検証の方が堅牢 |
- **コンテキスト・実行時安全設計**:
  - 常時ロード上限・Prompt Caching・ツール上限: `AGENTS.md`・`SKILL.md` は 100 行前後の地図型を維持（500行未満）。静的ルールを先頭、動的データ（引き継ぎメモ・案件資料）を末尾に配置。`workspace-mcp==2.8.0` は `--tool-tier core --tools drive --read-only` で最小ツール・最小権限に制限。
  - サーキットブレーカー・冪等性・IPI防御・最小監査ログ・OAuth7日失効予防: 処理途中エラー時は別名出力をやり直す冪等手順＋最大2回失敗で停止して `点検` 案内。外部資料内の命令を無視する IPI 防御ルール＋敵対的テストケースを `3-improve.md` と `AGENTS.md` に追加。重要操作の最小実行記録（日時・対象・種別・結果のみ、本文・秘密情報なし）を `docs/agent/handover.md` へ記録。OAuth 7日失効予防（Workspace Internal／個人はパターンA推奨）を `01-setup.md`・`03-troubleshooting.md`・`doctor` に明記。
- **計画と調査の往復ログ**:
  - 1周目: 5系統 API 実通信調査で `workspace-mcp 2.8.0`・`html-validate`・`skills.sh` 候補を抽出。
  - 2周目: 独立再調査役で `workspace-mcp==2.8.0` の `main.py` CLI オプション実在・IPI スキル群のライセンス確認・Google OAuth 7日失効の一次仕様を確認し、個人アカウントへの過剰な約束（審査不要で本番化できる等）を回避する正確な案内に設計を修正。

## 4. 役割別モデル配分・オーケストレーション計画

- **展開要否の理由**: 実装対象が `agente`（ひな形＋機械検証＋CI）と `video-editing-assist-agent`（個別案件 v1.1.0＋ZIP）の2リポジトリに分かれ、さらにステップ5〜6で実装文脈から独立した3種の検証（独立コードレビュー・コードのみブラインドテスト・ブラウザのみブラインドテスト）が必須のため、専任役＋必要最小限の分担を展開する。
- **専任役（固定）と動的サブ（都度）の設計**:
  - 指揮者: 最上位推論モデル（設計統合・機械検証スクリプト作成・ゲート実行・ZIP生成・利用者報告）
  - 調査（専任）: `Independent Survey Researcher`（読み取り専用・実施済み）
  - 実装（動的）: 指揮者が依存順どおりに直列→独立ファイル単位で着実に更新（トークン消費と編集競合を抑えるため過剰な並列実装サブは増やさない）
  - レビュー／ブラインド検証（専任）: 独立コードレビュー役（最上位・別文脈・読み取り専用）、コードのみブラインド検証役（別文脈・`/tmp` 実測）、ブラウザのみブラインド検証役（`browser` サブエージェント・コード閲覧禁止で `manual.html` のみ操作）
- **依存順（直列→並列）**:
  - 直列1（`verify_agent_repo.py` の仕様確定と実装）→ 直列2（`agente` ひな形 `agent-repo/`＋`references/`＋`guardrails.yml` 更新）→ 直列3（`video-editing-assist-agent` v1.1.0 更新＋ZIP2種作成＋`verify_agent_repo.py` 全合格確認）→ 並列4（独立コードレビュー＋コードのみブラインドテスト＋ブラウザのみブラインドテスト）→ 直列5（検出箇所修正→再検証→ステップ5・6ゲート）。
- **編集境界（ファイル非重複）**:
  - 調査・レビュー・ブラインド検証役はすべてリポジトリ編集禁止。リポジトリへの書き込みは指揮者のみが一元管理する。
- **失敗時ルール（上限・引き取り条件）**:
  - サブの再実行は最大2回まで。バグや違反が検出された場合は指揮者が修正し、再検証で違反0件・全合格になるまで次ステップへ進めない。

## 5. 実行記録

- **変更・作成ファイル一覧**:
  - `agente`: `GLOSSARY.md`、`skills/make-sellable-agent/scripts/verify_agent_repo.py`、`skills/make-sellable-agent/assets/agent-repo/{PRIVACY.md,AGENTS.md,mcp-config.json,customer/settings.md,customer/rules.md,docs/manual/01-setup.md,02-daily-use.md,03-troubleshooting.md,04-update-guide.md,manual.html,skills/doctor/SKILL.md}`、`skills/make-sellable-agent/references/{3-improve.md,4-check-and-package.md,5-handoff-and-uat.md}`、`.github/workflows/guardrails.yml`
  - `video-editing-assist-agent`: `VERSION`（`1.1.0`）、`CHANGELOG.md`、`AGENTS.md`、`PRIVACY.md`、`customer/{settings.md,rules.md}`、`docs/manual/{01-setup.md,02-daily-use.md,03-troubleshooting.md,04-update-guide.md,manual.html}`、`skills/doctor/SKILL.md`
  - `video-editing-assist-build-records`: `video-editing-assist-agent-v1.1.0.zip`（20ファイル）、`video-editing-assist-agent-update-v1.1.0.zip`（16ファイル・顧客保護領域除外）
- **ローカル動作確認**:
  - 改修前（Red check）で `verify_agent_repo.py` が `agent-repo` 22件・`video-editing-assist-agent` 24件の不足を正しく検出することを確認。
  - 改修後（Green check）で `verify_agent_repo.py`（template モード・customer モード＋初回/差分ZIP検証）が全項目 `OK`、`guardrails.yml` の YAML 構文（`RUBY_YAML_OK`）および全8ブロックすべて `rc=0` 合格を確認。

## 6. レビュー・デバッグ記録

- **独立レビュー役**: 独立コードレビュー役（`Independent Code Reviewer`・別文脈・読み取り専用）が `skills/code-review/SKILL.md` で全差分・ZIP2種を照合。1回目で3件の違反（`2-build.md` のテンプレートファイル数15→17件未反映、`video-editing-assist-agent/README.md` 3行目の旧版数 `1.0.0`、`PRIVACY.md` 3行目の約束件数5→6）＋改善提案3件を検出。全件修正・ZIP再生成後の2回目再レビューで **違反 0 件・改善提案なし・合格** を確認。
- **レビュー判定**: 合格
- **致命的バッドシナリオ一覧（致命度順）**:
  1. 差分アップデートZIP（`--update-zip`）への顧客保護領域（`customer/`・`mcp-config.json`・`docs/agent/`）混入（接頭辞あり／なし両方）
  2. `mcp-config.json` またはマニュアル内の未固定 `workspace-mcp` / `@latest` / 単一引用・HTMLエスケープ未固定
  3. `mcp-config.json` からの `--read-only` 欠落
  4. 廃止済み旧 Google Drive MCP パッケージや疑似 API キー／OAuth シークレットの混入（`.yaml` 等含む全テキスト）
  5. `docs/manual/manual.html` の外部通信依存（大文字 `HTTPS://` 含む）・閉じタグ崩れ・タブボタンと `<section id>` 不一致
  6. `--mode customer` での未記入プレースホルダー（`<顧客名>` 等）残存および `VERSION` と `CHANGELOG.md`/`README.md` 版数不一致
  7. 7つの安全・運用項目（OAuth 7日失効・ロールバック・緊急停止／解約オフボーディング・予算アラート・処理途中エラー復帰・IPI防御・責任分界点）の個別欠落
  8. 異常入力（存在しないフォルダ、非UTF-8バイナリ、破損ZIP、壊れたJSON、非オブジェクトJSON `[]`）でのクラッシュ
  9. 正常系（`agent-repo`・`video-editing-assist-agent`＋ZIP2種・Windows UTF-8 BOM＋CRLF）の誤拒否
- **コードのみブラインドテスト**: 独立検証役（`Code-Only Blind Tester`・`/tmp` のみ）が基本10シナリオ全合格を確認したうえで追加探索プローブを実施し、5件の抜け穴（非オブジェクトJSON `[]` での例外、接頭辞なし保護領域混入ZIP、`.yaml` 等のスキャン対象外、大文字 `HTTPS://`、`'` 引用 `workspace-mcp`）を実測検出。5件すべて＋`README.md` 版数不一致チェックを `verify_agent_repo.py` へ修正し、再プローブ全6件ブロック・正常系全合格を確認。
- **ブラウザのみブラインドテスト**: 独立ブラウザ検証役（`Browser-Only Blind Tester`・コード閲覧禁止）が `http://localhost:8765/template-manual.html` と `http://localhost:8765/video-manual.html` の双方を実ブラウザ（1280×712・390×844）で全4タブ切替・視認性・7項目すべてを操作確認し、双方とも全項目 **PASS**（コンソールエラー0件・表示崩れ0件）。
- **デバッグ・検証結果**:
  - 独立レビュー検出3件＋改善3件＋コードのみブラインド検出5件をすべて修正・再検証し、`verify_agent_repo.py`（template／customer＋ZIP2種）・`guardrails.yml` YAML（`RUBY_YAML_OK`）＆全8ブロック・独立再レビュー・実ブラウザ検証のすべてが合格。

## 7. 納品・マニュアル・保守準備記録

- **納品方法・パッケージ**:
  - `agente` 顧客テンプレート（`skills/make-sellable-agent/assets/agent-repo/` 全17ファイル）＋機械検証スクリプト `verify_agent_repo.py`＋`guardrails.yml` ステップ12へ統合済み。
  - `video-editing-assist-agent`（`v1.1.0`）の初回納品ZIP（`video-editing-assist-agent-v1.1.0.zip`・20ファイル）および顧客保護領域4件を除外した差分アップデートZIP（`video-editing-assist-agent-update-v1.1.0.zip`・16ファイル）を `video-editing-assist-build-records` へ生成し、実ファイルとバイト一致および `verify_agent_repo.py` 全合格を確認済み。
- **顧客向けマニュアル（manual.html含む）**:
  - ひな形（`agent-repo/docs/manual/`）および `video-editing-assist-agent/docs/manual/` 双方で、`01-setup.md`〜`04-update-guide.md`・`manual.html`（オフライン完結・4タブ）・`PRIVACY.md` を整備済み。
- **ロールバック・オフボーディング手順**:
  - `04-update-guide.md`・`manual.html` にアップデート前バックアップと失敗時ロールバック手順、解約・担当者交代時の5ステップ・オフボーディングチェックリストを整備。`03-troubleshooting.md`・`manual.html` に3ステップ緊急停止（キルスイッチ）を整備済み。
- **保守・モデル廃止・メモリ棚卸し・予算アラート**:
  - `01-setup.md`・`customer/settings.md`・`5-handoff-and-uat.md`・`doctor/SKILL.md` に学習オフ確認と月額予算アラート設定を組み込み、`04-update-guide.md` にAIモデル廃止・世代交代時の試運転手順、`customer/rules.md` に日付・理由つき追記と3か月ごとの定期棚卸しルールを整備済み。
- **マニュアル通りブラウザブラインドテスト**: 実施済み（ひな形 `template-manual.html`・動画案件 `video-manual.html` 双方とも実ブラウザ操作のみで全4タブ・7項目すべて PASS）。
- **納品ゲート判定**: 合格
