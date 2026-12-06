# 制作フロー記録：dev-flow（6ステップ標準フロー・二面ブラインドテスト・上流導入可否ゲート）

- **作成日**: 2026-12-06
- **対象**: agente 機能改善（`skills/dev-flow/` 6ステップ化・`skills/grill-with-docs/` 強化・`skills/orchestrate/` 強化・`AGENTS.md`・`guardrails.yml` 更新）
- **状態**: 完了（ステップ6最終ゲート合格・独立再検証済み）

## 使用スキル記録

- ステップ1: grill-with-docs（読み込み済み）
- ステップ3: orchestrate（読み込み済み）
- ステップ4: orchestrate（読み込み済み）
- ステップ5: code-review（読み込み済み）

## 1. グリリング記録

- **自律エージェント要否の入口判定**:
  - 要件詰め・OSS/スキル/知見の反復調査・並列検証は非構造な判断を含むため、単体＋スキル基本＋必要時サブ展開の6ステップ固定フロー（ゲートは決定的 Python スクリプト）とする。
- **要望・困りごと（白紙ヒアリング）**:
  - グリリング→要件定義→計画立案⇄OSS・スキル・知見探し（2回調査＋中間報告・適性モデル配分）→オーケストレーション実行→レビュー＆デバッグ→納品・マニュアル作成まで1本の固定フローにし、スキル登録＋各ステップをトリガーとゲートで挟んで強制したい。
  - 顧客に入れられない形式で開発を進めて無駄になるのを防ぐ上流ゲート、フォルダ構成先決め、バージョン管理、開発 vs 本番の契約境界、ランニングコスト配慮、および顧客向けマニュアル通りのブラウザ操作のみブラインドテスト＋致命的バッドシナリオ二面ブラインドテスト（コードのみ／ブラウザのみ）を組み込みたい。
- **技術・運用の確認結果（決定木フロンティア）**:
  - 汎用制作フロー（`skills/dev-flow/`）として新設し、`agente` 改善にも顧客案件にも共通適用（A案合意）。
  - Python 機械ゲート（`flow_gate.py` 1〜6）で各ステップを強制（A案合意）。
  - グリリングは最初の要望だけ白紙、設計・運用分岐から `➡️ おすすめ案` 1つ付き（A案合意）。
- **用語定義（GLOSSARY.md）とADR判定**:
  - `GLOSSARY.md` 即時更新ルールと ADR 3条件ゲートを `grill-with-docs` に統合。既存 ADR-0001〜0005 の範囲内のため新規 ADR は不要と判定。
- **共通認識の最終合意**: 合意済み（全分岐で利用者合意を取得）

## 2. 要件定義

- **目的・ゴール**:
  - 6ステップ固定フローを `dev-flow` として標準化し、上流の導入可否・契約・コスト・決定的境界から、中流の2回調査・中間報告・フォルダ/版数/オーケストレーション設計、下流の独立レビュー・二面ブラインドテスト・納品/マニュアル/ロールバック/オフボーディングまで機械ゲートで強制する。
- **対象範囲・非対象範囲**:
  - 対象: `skills/dev-flow/SKILL.md`、`skills/dev-flow/references/flow-template.md`、`skills/dev-flow/scripts/flow_gate.py`、`skills/grill-with-docs/SKILL.md`、`skills/orchestrate/SKILL.md`、`AGENTS.md`、`.github/workflows/guardrails.yml`、`.gitignore`。
  - 非対象: 顧客納品テンプレート（`assets/agent-repo/`）へのオーケストレーション持ち込み（ADR-0005 禁止）、既存動画案件リポジトリの直接改変（今回はブラウザブラインドテスト対象として読み取り検証のみ実施）。
- **完了条件**:
  - `flow_gate.py` がステップ1〜6の致命的バッドシナリオ（未記入突破・コードブロック内偽合格突破・必須項目欠落・異常引数・非UTF-8）をすべて正しく防ぎ、正常系を通すこと。
  - 独立コードレビューで違反 0 件・合格、コードのみ／ブラウザのみ二面ブラインドテストを実施・反映済みであること。
  - `guardrails.yml` YAML 構文と全チェックが合格すること。
- **安全境界・制約**:
  - ADR-0001〜0005・`CONTEXT.md` の `_Avoid_` 厳守。特定シェル構文（UNIX `grep` 等）へ依存せず、顧客納品物へ制作側スクリプトを入れない。
- **顧客環境と導入可否**:
  - OS・AIアプリ・権限/制限: Windows / macOS / Linux・主要AIツール（Antigravity / Claude Code / Cursor / Codex 等）共通。
  - 納品方法と導入可能な根拠: 標準 Markdown スキル（`skills/<name>/SKILL.md`）＋制作側 Python 3 標準ライブラリのみのため追加依存なしで確実に導入可能。
- **開発と本番の契約境界**:
  - 開発環境（検証）: `agente` リポジトリ内のテスト・`/tmp` 一時検証データ。
  - 本番環境（顧客契約のDB・OAuth・API・学習オフ/ZDR）: 顧客案件適用時はステップ2で顧客自身の契約・認証・学習オフ（データ非保持／ZDR）と開発検証環境を分離する規定をゲート化。
- **ランニングコストと責任分界点**:
  - 月額コスト目安・予算上限: `agente` 自体の追加課金はゼロ。オーケストレーションは単体＋スキル基本でマルチ展開による3〜8倍トークン増を抑制。
  - 責任分界点・免責範囲: 顧客案件ではステップ2で3者（制作者／顧客／外部提供元）の責任分界点とAI出力の最終確認責任（顧客）を明文化する規定をゲート化。
- **決定的処理とLLMの境界**:
  - 決定的処理（コード・スキーマ・最小権限で強制）: 各ステップの必須項目・合意・レビュー合格・プレースホルダー除去の検査（`flow_gate.py`）、CI ガードレール（`guardrails.yml`）。
  - LLMに任せる範囲: ヒアリング対話・設計検討・OSS/スキル/知見の比較要約・コード実装・独立レビュー。

## 3. 計画立案とOSS・スキル・知見探し（反復記録）

- **フォルダ構成（先決め）**:
  - `skills/dev-flow/SKILL.md`、`skills/dev-flow/references/flow-template.md`、`skills/dev-flow/scripts/flow_gate.py`、`skills/grill-with-docs/SKILL.md`、`skills/orchestrate/SKILL.md`、`AGENTS.md`、`.github/workflows/guardrails.yml`、`docs/plans/2026-12-06-dev-flow-skill.md`。
- **探した場所と未確認**:
  - 探した場所（実通信検証＋4体並列調査）: GitHub（`gh search repos`/`gh api`）、公式 MCP レジストリ API、awesome-mcp-servers raw README、npm API・PyPI JSON API、`skills.sh` API、および一次/二次文献（Anthropic / OpenAI / Google / OWASP Top 10 for Agentic Applications 2026 / OWASP MCP・Agentic Skills Top 10 / NIST NCCoE / 経産省AI事業者ガイドライン第1.2版 / FinOps Foundation / LangChain / Thoughtworks / Martin Fowler / Manus / arXiv:2608.11095）。
  - 未確認: なし（全5系統ソースの実通信可読性を検証済み。`pypi.org/search/` HTML は Fastly Client Challenge で読めないため禁止確定）。
- **検索語（日英3語以上）**:
  - `mattpocock grill-me SKILL.md` / `multi-agent subagent orchestration best practices 2026` / `OWASP Top 10 for Agentic Applications 2026` / `Harness engineering context rot` / `AI agent FinOps model deprecation rollback`
- **調査対象（OSS・スキル・知見）**:
  - OSS: Python 標準ライブラリ（`re`/`sys`/`pathlib`）、`punkpeye/awesome-mcp-servers`（MIT）、公式 MCP レジストリ API
  - スキル: `mattpocock/skills`（`grilling`・`domain-modeling`、MIT、`skills.sh` 166万+ installs）
  - 知見: 4体並列調査で抽出した本番失敗10大抜け漏れ（自律要否判定、導入可否/契約/ZDR/コスト/責任分界点、決定的処理 vs LLM境界、サプライチェーン/厳密バージョン固定、Context Rot/Tool Bloat/Prompt Caching、サーキットブレーカー/冪等性/HITL2層/IPI防御/監査ログ、OAuth7日失効予防、`pass^k`/陰性・敵対的テスト、ロールバック/オフボーディング/モデル廃止保守/メモリ棚卸し）および二面ブラインドテスト。
- **独立再調査**: 実施済み（4体の専門調査サブエージェント並列展開＋`gh api` 実ファイル照合＋全5系統API実通信テスト）
- **中間報告と追加確認**: 確認済み（4体調査結果10点・オーケストレーション基準・二面ブラインドテスト追加を利用者へ報告し、「全部実行」の合意を取得）
- **採否一覧（導入可否・採用バージョン固定込み）**:
  | 種別 | 候補名 | 場所 | 採用バージョン | 顧客導入可否 | ライセンス | 採否 | 理由 |
  |---|---|---|---|---|---|---|---|
  | スキル | `mattpocock/skills`（`grilling`＋`domain-modeling`） | GitHub / `skills.sh` | 2026-12-06 main 確認版 | 可（テキスト手順統合） | MIT | 採用 | 決定木フロンティア・`GLOSSARY.md`・ADR3条件ゲート |
  | OSS | Python 標準ライブラリ | Python 3.12 標準 | 標準同梱 | 可（制作側専用・OS非依存） | PSF | 採用 | 追加依存ゼロ・既存 `gate.py` と統一 |
  | 検索先 | `pypi.org/search/` HTML | PyPI | — | 不可（Bot ブロック） | — | 不採用 | Fastly Client Challenge で読めないため PyPI JSON API に固定 |
- **コンテキスト・実行時安全設計**:
  - 常時ロード上限・Prompt Caching・ツール上限: `SKILL.md` は各 150 行前後（500行未満・地図型＋テンプレート分離）。静的ルール先頭・動的データ末尾の方針をステップ3設計へ組み込み。
  - サーキットブレーカー・冪等性・IPI防御・最小監査ログ・OAuth7日失効予防: すべてステップ2〜3の必須設計項目およびステップ5〜6の検証項目へ組み込み。
- **計画と調査の往復ログ**:
  - 1周目: 5ステップ初版 → 独立レビューで4件修正。
  - 2周目: `mattpocock/skills` 実物確認＋5系統API実通信確認 → グリリング強化＋OSS/スキル/知見3観点＋2回調査・中間報告ゲート反映。
  - 3周目: 4体並列の業界知見調査＋利用者指摘（導入可否・契約/コスト・フォルダ/版数・オーケストレーション基準・二面ブラインドテスト）を反映し6ステップ版へ確定。

## 4. 役割別モデル配分・オーケストレーション計画

- **展開要否の理由**: 4領域の広範な知見調査と、実装文脈から切り離した3種の独立検証（コードのみブラインド・ブラウザのみブラインド・独立コードレビュー）が必要なため展開。
- **専任役（固定）と動的サブ（都度）の設計**:
  - 指揮者: 最上位推論モデル（要件整理・依存順確定・統合・ゲート検証・利用者確認）
  - 調査（専任）: 専門調査サブ 4体並列（読み取り専用・編集禁止）
  - 実装（動的）: 標準上位〜バランス型（確定したフォルダ構成と非重複境界で更新）
  - レビュー／ブラインド検証（専任）: 独立コードレビュー役＋コードのみブラインド検証役＋ブラウザのみブラインド検証役（いずれも読み取り専用・別文脈）
- **依存順（直列→並列）**:
  - 直列1（4体並列調査→設計確定）→ 直列2（`SKILL.md`・`flow-template.md`・`flow_gate.py`・`orchestrate`・`AGENTS.md`・`guardrails.yml` 更新）→ 並列3（コードのみブラインド＋ブラウザのみブラインド＋独立コードレビュー）→ 直列4（検出バグ修正→再検証→ステップ6ゲート）。
- **編集境界（ファイル非重複）**:
  - 調査・レビュー・ブラインド検証役はすべて編集禁止（`/tmp` 一時テストのみ許可）。リポジトリ編集は指揮者側で一元実施。
- **失敗時ルール（上限・引き取り条件）**:
  - サブの再実行は最大2回まで。検出バグ・違反は指揮者が修正し、再検証で違反0件を確認するまで次へ進めない。

## 5. 実行記録

- **変更・作成ファイル一覧**:
  - `skills/dev-flow/SKILL.md`
  - `skills/dev-flow/references/flow-template.md`
  - `skills/dev-flow/scripts/flow_gate.py`
  - `skills/grill-with-docs/SKILL.md`
  - `skills/orchestrate/SKILL.md`
  - `AGENTS.md`
  - `.github/workflows/guardrails.yml`
  - `.gitignore`
  - `docs/plans/2026-12-06-dev-flow-skill.md`
- **ローカル動作確認**:
  - `flow_gate.py` の全8バッドシナリオ（修正後のコードブロック内偽合格ブロック・非UTF-8安全終了含む）、`guardrails.yml` YAML 構文正常（`RUBY_YAML_OK`）、および `guardrails.yml` 全8個の Python 検査ブロック全合格を確認。

## 6. レビュー・デバッグ記録

- **独立レビュー役**: 独立レビューサブエージェント（別文脈）で `skills/code-review/SKILL.md` を実施。1回目で `dev-flow/SKILL.md` の UNIX シェル構文依存（`curl | grep`）違反1件＋改善提案3件を検出し全件修正。
- **レビュー判定**: 合格
- **致命的バッドシナリオ一覧（致命度順）**:
  1. 未記入テンプレートによるステップ1〜6突破
  2. セクション内コードブロックへの偽 `レビュー判定: 合格` 記述によるゲート突破
  3. ステップ2の導入可否・契約境界・コスト・決定的境界の欠落
  4. ステップ3のフォルダ構成・採用バージョン・独立再調査・中間報告確認の欠落
  5. ステップ5の二面ブラインドテスト・バッドシナリオ・合格判定の欠落
  6. ステップ6の納品方法・マニュアル・ロールバック/オフボーディング・保守・ブラウザブラインドテストの欠落
  7. 正常系（Windows BOM付きUTF-8・太字なし・コードブロック内偽見出し）の誤拒否
  8. 異常引数・存在しないファイル・非UTF-8ファイルでのクラッシュ
- **コードのみブラインドテスト**: 独立検証役が上記8シナリオを `/tmp` 実測テスト。1回目で致命度2（コードブロック内偽合格による突破バグ）＋非UTF-8例外を検出し、`extract_section()` からコードブロック内容を完全除外＋`UnicodeDecodeError` 捕捉へ修正。再テストで全8シナリオ＋非UTF-8すべて合格。
- **ブラウザのみブラインドテスト**: 独立ブラウザ検証役がコードを見ずに既存顧客マニュアル（`video-editing-assist-agent/docs/manual/manual.html`）を実ブラウザ操作で検証。タブ切替・レイアウト・学習オフ手順は OK、一方で「OAuth7日失効予防」「アップデート失敗時ロールバック」「緊急停止/解約オフボーディング」「予算アラート」「処理途中エラー復帰」の未記載を実測検出（この結果自体がステップ6ゲート必須化の有効性を実証。既存案件マニュアルへの反映は次アクションへ引き継ぎ）。
- **デバッグ・検証結果**:
  - 検出した突破バグ1件・ADR違反1件・例外処理1件・改善提案3件をすべて修正し、再テストおよび `guardrails.yml` ローカル全8項目合格を確認。

## 7. 納品・マニュアル・保守準備記録

- **納品方法・パッケージ**: 対象外（本件は `agente` リポジトリ自体の機能改善。顧客向けZIP梱包は顧客案件適用時に `make-sellable-agent` と接続して実施）。標準スキルとして `skills/dev-flow/` 配置および環境スキル登録完了。
- **顧客向けマニュアル（manual.html含む）**: 対象外（社内制作基盤 `agente` の改修。手順書本体 `skills/dev-flow/SKILL.md`・`flow-template.md`・`AGENTS.md` を整備済み）。
- **ロールバック・オフボーディング手順**: Git 履歴による即時切り戻し可能。顧客案件向けのロールバック・緊急停止/解約オフボーディング必須要件を `dev-flow` ステップ6および `flow_gate.py 6` へ組み込み済み。
- **保守・モデル廃止・メモリ棚卸し・予算アラート**: `CONTEXT.md` の推奨モデル指針1か所集約＋`guardrails.yml` ステップ11による手順書記述の自動保護を設定済み。顧客案件向けのモデル廃止移行・7日/30日後フォロー・`rules.md` 定期棚卸し・予算アラートをステップ6ゲートへ組み込み済み。
- **マニュアル通りブラウザブラインドテスト**: 既存顧客マニュアル（`video-editing-assist-agent/docs/manual/manual.html`）を対象に実ブラウザで先行実証済み（新ステップ6の有効性を確認）。本件自体の顧客用HTMLマニュアルは対象外。
- **納品ゲート判定**: 合格
