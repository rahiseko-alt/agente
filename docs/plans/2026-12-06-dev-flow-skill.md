# 制作フロー記録：dev-flow（トリガー＋ゲート強制5ステップ標準フロー）

- **作成日**: 2026-12-06
- **対象**: agente 機能改善（`skills/dev-flow/` 新設・`skills/grill-with-docs/` 強化・`AGENTS.md`・`guardrails.yml` 更新）
- **状態**: 完了（ステップ5ゲート合格）

## 使用スキル記録

- ステップ1: grill-with-docs（読み込み済み）
- ステップ3: orchestrate（読み込み済み）
- ステップ4: orchestrate（読み込み済み）
- ステップ5: code-review（読み込み済み）

## 1. グリリング記録

- **要望・困りごと（白紙ヒアリング）**:
  - 「グリリング → 要件定義 → 計画立案とOSS・スキル・知見探しを相互に繰り返しながら計画を固める（適性モデルに役割を配分する計画も立ててオーケストレーション）→ レビューとデバッグ」という流れに、スキルのトリガーも各ステップのゲートも無いため、フロー自体を固定し、スキル登録してステップ内にトリガーとゲートで挟んで強制したい。
  - グリリングはマットさん（Matt Pocock）オリジナルの用語定義など全仕組みを再確認し、調査は OSS だけでなくスキルや知見も含め、2回探して一旦報告し追加の有無を確認する作りにしたい。また、候補の検索先が本当に読めるか実通信で確認すること。
- **技術・運用の確認結果（決定木フロンティア）**:
  - 位置づけ: 汎用制作フロー（`skills/dev-flow/`）として新設し、`agente` 改善にも顧客案件にも共通の入口にする（A案で合意）。
  - ゲート方式: Python のゲートスクリプト（`skills/dev-flow/scripts/flow_gate.py`）で各ステップの成果物・必須記録を機械検査する（A案で合意）。
  - グリリングの提案タイミング: 最初の「要望・困りごと」だけは白紙で聞き、その後の設計・運用の決定木から提案を添える（A案で合意）。
- **用語定義（GLOSSARY.md）とADR判定**:
  - 新規の用語集ファイル（`GLOSSARY.md`）を運用手順へ組み込み、会話中に確定した用語を即時追記するルールを整備。今回は既存 ADR-0001・0002・0005 の延長であるため新規 ADR 作成は不要と判定。
- **共通認識の最終合意**: 合意済み（利用者より各分岐すべて合意を取得）

## 2. 要件定義

- **目的・ゴール**:
  - 5ステップ（グリリング→要件定義→計画立案⇄OSS・スキル・知見探しの2回調査＋中間報告＋モデル配分計画→オーケストレーション実行→レビュー＆デバッグ）を1本の標準スキル `dev-flow` に固定し、各ステップの入口トリガーと出口ゲートでスキップ・浅い調査・自己採点を機械的に防ぐ。
- **対象範囲・非対象範囲**:
  - 対象: `skills/dev-flow/SKILL.md`、`skills/dev-flow/references/flow-template.md`、`skills/dev-flow/scripts/flow_gate.py`、`skills/grill-with-docs/SKILL.md`、`AGENTS.md`、`.github/workflows/guardrails.yml`、標準スキル構成としての登録。
  - 非対象: 顧客納品テンプレート（`skills/make-sellable-agent/assets/agent-repo/`）へのオーケストレーション持ち込み（ADR-0005 で禁止）。
- **完了条件**:
  - `flow_gate.py` がステップ1〜5の正常・異常（未記入テンプレート1〜5全`NG`、未合意`NG`、中間報告未確認`NG`）を正しく判定すること。
  - `guardrails.yml` の YAML 構文と全ローカル再現チェックが通ること。
  - 独立レビューサブエージェントによる `code-review` で違反 0 件の合格を得ること。
- **安全境界・制約**:
  - ADR-0001〜0005 および `CONTEXT.md` の `_Avoid_` を厳守する。
  - `flow_gate.py` は `agente` 制作環境側の読み取り専用検査のみとし、顧客納品物へは入れない。
  - ツール固有記法やシェルスクリプト依存を持ち込まない。

## 3. 計画立案とOSS・スキル・知見探し（反復記録）

- **探した場所と未確認**:
  - 探した場所（すべて実通信テスト実施）:
    1. GitHub（`gh search repos` / `gh api`）：HTTP 200・JSON取得OK
    2. 公式 MCP レジストリ API（`registry.modelcontextprotocol.io/v0/servers?search=...`）：HTTP 200・JSON取得OK
    3. `awesome-mcp-servers`（`raw.githubusercontent.com/.../README.md` を `curl`＋`grep`）：HTTP 200・1.84MB全文OK
    4. npm Registry API（`registry.npmjs.org/-/v1/search`）：HTTP 200・JSON取得OK ／ PyPI JSON API（`pypi.org/pypi/<名前>/json`）：HTTP 200・JSON取得OK（`pypi.org/search/` HTML画面は Fastly Client Challenge で読めないため禁止）
    5. `skills.sh` API（`https://skills.sh/api/search?q=...`）：HTTP 200・JSON取得OK ＋ Web検索
  - 未確認: なし（全候補ソースの可読性を実通信で確認済み）
- **検索語（日英3語以上）**:
  - `mattpocock grill-me SKILL.md` / `grill-with-docs domain-modeling` / `mcp server` / `SKILL.md` / `grill`
- **調査対象（OSS・スキル・知見）**:
  - OSS: Python 標準ライブラリ（`re`, `sys`, `pathlib`）、`punkpeye/awesome-mcp-servers`（MIT）、公式 MCP レジストリ API
  - スキル: `mattpocock/skills`（`grilling`・`grill-me`・`grill-with-docs`・`domain-modeling`、MIT、`skills.sh` 166万インストール超）
  - 知見: Matt Pocock の決定木フロンティア・サブエージェント事実調査・`GLOSSARY.md` 即時更新・ADR 3条件ゲート、および PyPI HTML 検索ブロック回避（JSON API 利用）
- **独立再調査**: 実施済み（`gh api` で `mattpocock/skills` の実ファイル4本を直接取得して照合し、かつ全5系統ソースの HTTP ステータスと応答本文を実測検証）
- **中間報告と追加確認**: 確認済み（マットさんオリジナルの全仕組みと5系統ソースの実通信テスト結果を利用者へ報告し、A案および全反映の合意を取得）
- **採否一覧**:
  | 種別 | 候補名 | 場所 | 星数/利用数 | 最終更新日 | ライセンス | 採否 | 理由 |
  |---|---|---|---|---|---|---|---|
  | スキル | `mattpocock/skills`（`grilling`＋`domain-modeling`） | GitHub / `skills.sh` | 166万+ installs | 2026年 | MIT | 採用（仕組み統合） | 決定木フロンティア・`GLOSSARY.md`・ADR3条件ゲートが要件に合致 |
  | OSS | Python 標準ライブラリ（`re`/`sys`/`pathlib`） | Python 3.12 標準 | 標準同梱 | 2026年 | PSF | 採用 | 追加依存ゼロ・OS非依存・既存 `gate.py` と統一 |
  | 検索先 | `pypi.org/search/` HTML 画面 | PyPI | — | 2026年 | — | 不採用 | Fastly Client Challenge で中身が読めないため禁止し、PyPI JSON API を採用 |
- **計画と調査の往復ログ**:
  - 1周目: 初版 `dev-flow` と `flow_gate.py` を作成 → 独立レビューで4件の不具合を検出し修正。
  - 2周目: `mattpocock/skills` の実物（`grilling`・`domain-modeling`）と全5系統検索先の可読性を実通信で確認 → `grill-with-docs` に決定木・`GLOSSARY.md`・ADR3条件ゲート・最終合意を統合し、`dev-flow` と `flow_gate.py` に OSS/スキル/知見の3観点＋2回調査＋中間報告確認ゲートを組み込み確定。

## 4. 役割別モデル配分・オーケストレーション計画

- **指揮者**: 最上位推論モデル（要件整理・設計・統合・ゲート検証・利用者確認）
- **調査**: 高速・軽量モデル（既存スキル・実通信テスト・`mattpocock/skills` 実物確認）
- **実装**: 標準上位〜バランス型（`skills/dev-flow/`・`skills/grill-with-docs/`・`AGENTS.md`・`guardrails.yml` 更新）
- **レビュー**: 最上位推論モデル・独立文脈（独立レビューサブエージェントへ `skills/code-review/SKILL.md` を渡して照合レビュー）
- **編集境界**:
  - 新設: `skills/dev-flow/SKILL.md`, `skills/dev-flow/references/flow-template.md`, `skills/dev-flow/scripts/flow_gate.py`, `docs/plans/2026-12-06-dev-flow-skill.md`
  - 更新: `skills/grill-with-docs/SKILL.md`, `AGENTS.md`, `.github/workflows/guardrails.yml`

## 5. 実行記録

- **変更・作成ファイル一覧**:
  - `skills/dev-flow/SKILL.md`
  - `skills/dev-flow/references/flow-template.md`
  - `skills/dev-flow/scripts/flow_gate.py`
  - `skills/grill-with-docs/SKILL.md`
  - `AGENTS.md`
  - `.github/workflows/guardrails.yml`
  - `docs/plans/2026-12-06-dev-flow-skill.md`
- **ローカル動作確認**:
  - `flow_gate.py` で未記入テンプレート（1〜5すべて `NG`）・本計画ファイルのステップ1〜4 `OK`・ステップ5未レビュー時 `NG` を確認。
  - `ruby -ryaml` で `guardrails.yml` 構文正常、および `guardrails.yml` 内全8個の Python 検査ブロックの合格を確認。

## 6. レビュー・デバッグ記録

- **独立レビュー役**: 独立レビューサブエージェント（別文脈）で `skills/code-review/SKILL.md` に従い最終版を全件照合（違反0件・合格）。
- **レビュー判定**: 合格
- **デバッグ・検証結果**:
  - 独立レビューの改善提案2件（`__pycache__/` 削除＋`.gitignore` 追記、`flow_gate.py` の `utf-8-sig` BOM 対応）まで反映済み。`flow_gate.py` ステップ5合格および `guardrails.yml` 全8項目のローカル合格を確認。
