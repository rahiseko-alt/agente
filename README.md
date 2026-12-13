# 顧客専用エージェント仕立てリポジトリ（agente / LinQ）

特定のAIツール・モデル・OS（Windows / macOS / Linux）に依存せず、非エンジニアの顧客にそのまま渡せる「専用エージェント」や業務支援システムを仕立てて納品するためのリポジトリです。

## 中核コンセプト（LinQ ＝ 外部装備の Link）

- **ゼロから自作せず、実績ある外部装備をリンクする**: 製品コードを1から大量に自作するのではなく、既存SaaS・公式MCP・公式API・安全な実績OSS（MIT / Apache-2.0 / BSD・厳密バージョン固定）をリンクすることで、**多様性・安定性・スピード開発**を同時に成立させます。
- **コードの役割は「ツナギ・クッション材・固めるもの」**: 書くコードは外部装備同士の接着、入出力の緩衝（アダプタ）、および事故を防ぐ機械的ゲート・完全性検査（SHA-256）に限定します。

## 対応ツール・動作環境

- **対応AIツール**: Antigravity、Claude Code、Cursor、Codex など、`AGENTS.md` と標準 `skills/` 形式を読めるあらゆるAIコーディング・業務支援ツール（およびブラウザ制作スタジオ `LinQ`）
- **共通エントリー**: `CLAUDE.md` は `AGENTS.md` を参照する1行案内として用意しているため、どのツールで開いても同じルールで動きます。
- **対応OS**: Windows / macOS / Linux（日常運用で `.sh` スクリプトや特定ツール専用コマンドを必要としない構成です。制作側の検査用 Python スクリプトを Windows で実行する際は `python3` を `python` または `py -3` に読み替えて実行できます）
- **推奨モデルと設定の単一管理**: 推奨クラス指針は `CONTEXT.md` に、モデルID一覧・既定値・秘密情報検査パターンは `docs/security/shared-config.json` の1か所で一元管理しています。

## リポジトリ構成

```text
.
├── AGENTS.md                 # AIへの全体ルール・行動原則・制作フロー
├── CLAUDE.md                 # AGENTS.md への案内（1行）
├── CONTEXT.md                # 前提条件・対象顧客・禁止語句（_Avoid_）
├── GLOSSARY.md               # プロジェクト共通の用語定義
├── README.md                 # この説明書
├── wrangler.jsonc            # Cloudflare Workers Static Assets 配信設定（https://linq.rahiseko.workers.dev/）
├── .github/
│   ├── dependabot.yml        # GitHub Actions 週次脆弱性・更新監視
│   └── workflows/
│       └── guardrails.yml    # push / PR 時に自動で走る機械的検査（全16項目）
├── docs/
│   ├── adr/                  # 設計上の重要な決定記録（ADR-0001〜0008）
│   ├── agents/handover.md    # 引き継ぎメモ（最新3件を維持）
│   ├── lessons/              # 匿名化済みの3層教訓テキスト正本（L-001〜）
│   ├── plans/                # 制作フロー記録置き場
│   └── security/
│       └── shared-config.json # 確定条件10枠・モデル定義・秘密情報パターンの単一正本
├── stock/                    # 既存ストック製品の持ち込み先
│   ├── README.md             # 持ち込み基準と品質ルール
│   └── video-editing-assist-agent/ # 動画編集サポート専用エージェント（顧客納品基準検証済み参照製品）
├── tools/live-monitor/       # 8工程WebGL制作スタジオ「LinQ」＆ローカルモニター
│   ├── index.html            # 3D制作スタジオUI（CSP / SRI / ガイド付き8工程デモ / 視点固定）
│   ├── linq-core.js          # 構造契約ゲート・原子的案件分離・SHA-256・PII/PDF検査・ZIP生成
│   ├── linq-syntax.js        # JS / Python 字句・構文・インデント機械検査モジュール
│   ├── linq-scene3d.js       # 3D WebGL 自動画角フィット・ユーザー視点保持エンジン
│   ├── linq-app.js           # 非同期競合排他・2段階本人承認・ガイド付きデモ制御モジュール
│   ├── about.html            # LinQ 内部仕組みの解説スライド
│   ├── build_brain.py        # 本体ルール・10枠定義・教訓DB・共通設定を agente-brain.json へコンパイル
│   ├── monitor_server.py     # ローカルSSEモニター＆2段階承認・OSS検証サーバー（127.0.0.1限定）
│   ├── chat_backend.py       # Fail-Closed脳検証・隔離CLIワークスペース・自動ロールバック制御
│   └── tests/                # 構造契約異常系・バックエンド権限制御・実ブラウザPlaywright E2Eテスト群
└── skills/                   # 再利用できる標準スキル集
    ├── s/                    # セッション開始の儀式（自動は高速／明示は完全確認）
    ├── pause/                # 作業途中の会話リセット（一時停止）
    ├── f/                    # セッション終了の儀式
    ├── next-step/            # 最初の一手を1つ決める手順
    ├── grill-with-docs/      # 白紙要望＋確定条件10枠のヒアリング手順
    ├── dev-flow/             # MVP一区切り（ステップ1〜6）＋本運用昇格（ステップ7）の標準制作フロー
    ├── lessons-db/           # 3層教訓DB（SQLite FTS5）のオンデマンド検索・登録スキル
    ├── code-review/          # CONTEXT.md と ADR 基準の独立照合レビュー
    ├── orchestrate/          # 役割別モデル振り分け＋非重複ファイル境界での並列サブ運用
    └── make-sellable-agent/  # 顧客専用エージェントのテンプレート・実例採点・UAT・保守スキル
```

## 基本的な使い方

1. **作業を始めるとき**: 会話の1ターン目は外部通信を行わない高速モードで `s` スキルが動き、手元の変更有無と前回の続きを報告します（省略した未送信・PR確認は「未確認」と明示）。未送信の記録やPRまでまとめて確認したいときは「`s`」または「開始」と送ってください。
2. **新規案件や機能を仕立てるとき**: 「仕組みを作る」「顧客向けエージェントを作る」と依頼すると、`skills/dev-flow/SKILL.md` に沿って **ステップ1（確定条件10枠グリリング）→ ステップ2（実物1件スパイク＆Go/No-Go・MVP要件定義）→ ステップ3（外部装備・OSS探索と最小設計）→ ステップ4（MVP実装）→ ステップ5（独立レビュー＆コード/ブラウザ二面ブラインドテスト）→ ステップ6（MVP一区切り）** を各出口ゲート（`flow_gate.py`）で強制検証しながら進めます。継続利用が決まった顧客案件は **ステップ7（本運用・本納品昇格）** と `skills/make-sellable-agent/SKILL.md`（実例3件の独立採点・`verify_agent_repo.py`・`gate.py`・実機受入確認）まで完了させます。
3. **ブラウザ制作スタジオ（LinQ）を使うとき**:
   - **本番配信URL（Cloudflare Workers ＋ Cloudflare Access 認証保護）**: **`https://linq.rahiseko.workers.dev/`**（※旧 GitHub Pages `rahiseko-alt.github.io/agente` は未認証公開防止のため廃止済み）
   - **ローカル起動**: `python3 tools/live-monitor/monitor_server.py`（Windows では `python tools/live-monitor/monitor_server.py`）
   - なお、ルール切り詰めによる事故を防ぐため本体ルール＋現在工程のスキル全文＋承認済み要件＋関連教訓DBを送信します。費用目安は標準上位モデルで1回約3〜4円（Anthropic プロンプトキャッシュ等の適用時は2回目以降 約0.3〜1円／回）です（詳細は `docs/adr/0007-linq-link-philosophy-and-gate-integrity.md` および `docs/adr/0008-structural-validation-and-atomic-isolation.md`）。
4. **作業途中の会話リセットと終了**: 会話が重くなったときは「`pause`」（10行以内で `handover.md` に整理）、作業を終えるときは「`f`」（未保存・未送信・引き継ぎメモ最新3件整理・教訓DB確認・本番反映）と送ってください。

## 既存 `stock/` アプリの持ち込み手順

1. 既存リポジトリの `stock/<製品名>/` フォルダを、このリポジトリの `stock/<製品名>/` にコピーします。
2. `node_modules/` や `.env`、APIキー等の秘密情報が含まれていれば削除します。
3. `stock/README.md` の必須4要素（`README.md`、`操作フロー.md`、`evidence/` 内の実画面画像1枚以上、テスト手順）が揃っているか確認します。
4. コミットして push / PR を出すと、GitHub Actions の検査が自動で合否を確認します。

## GitHub Actions による自動強制チェック（`.github/workflows/guardrails.yml`）

push および PR 時に以下 **全16項目** を自動検査し、違反があればマージを強制ブロックします。

1. **必須ファイル存在・件数整合チェック**: `AGENTS.md`、`CLAUDE.md`、`CONTEXT.md`、`GLOSSARY.md`、`docs/adr/`、`docs/security/shared-config.json`、`tools/live-monitor/`、顧客テンプレート一式など必須ファイル（70件）の存在と README 記載件数の一致を確認
2. **秘密情報混入チェック**: `docs/security/shared-config.json` の共通パターン（`sk-proj-`・`sk-ant-`・Google APIキー・GitHub PAT・秘密鍵・生値代入・`.env` 等）に基づき全ファイルをスキャン
3. **ツール固有禁止記述チェック**: 特定AIツール専用のフォルダ・コマンド・参照記法や禁止補助スクリプトが混入していないか（`stock/` は除外）
4. **`CONTEXT.md` の `_Avoid_` チェック**: 登録された禁止呼び名・廃止済み旧部品名が他のファイルに使われていないか
5. **`stock/<製品名>/` の構成チェック**: 必須4要素が揃い、`node_modules` が混入していないか
6. **`handover.md` 最新3件以内チェック**: `docs/agents/handover.md` の記録が3件以下に整理されているか（コードブロック内の `##` は除外）
7. **`SKILL.md` 構造チェック**: 全 `SKILL.md` 先頭に `name`・`description` のメタ情報があるか
8. **Gitleaks 全履歴秘密情報スキャン（MIT・SHA256固定）**: 過去の全コミット履歴を含めて秘密情報の漏れがないか
9. **`skill-validator` 標準仕様・リンク・トークン検査（MIT・SHA256固定）**: Agent Skills 標準仕様、閉じ忘れコードブロック、内部リンク切れ、孤立ファイルを検査
10. **Cisco `skill-scanner` 静的セキュリティ検査（Apache-2.0・版数固定）**: スキル内の情報抜き取りや危険な指示パターンを検査し、HIGH 以上をブロック
11. **手順書からの必須ルール欠落チェック**: 調査手順・使用スキル記録・10枠確定条件などの必須ルールが手順書から消えていないか
12. **顧客テンプレート＆`stock/`製品機械検証（`verify_agent_repo.py`）**: テンプレートおよび `stock/` 製品の保護領域・`mcp-config.json` 版数固定・`manual.html` オフライン完結性を検査
13. **`flow_gate.py` 構造契約セルフテスト**: 確定条件10枠のドメインアンカー検証・`[本人確認]`・括弧書き打ち消し拒否を含む正常系・異常系回帰テスト
14. **教訓DB（`lessons_db.py`）形式・排他ロック・秘密情報セルフテスト**: `docs/lessons/` 正本検証と3層検索・`sk-proj-` 遮断・並列排他ロックの隔離テスト
15. **LinQ 脳同期（`build_brain.py --check`）・`gate.py`・構造契約＆バックエンド権限制御テスト**: `agente-brain.json` 本文SHA-256一致、`gate.py` の実出力ハッシュ紐付け、および `structural_audit_suite.mjs` / `backend_security_suite.py` の全異常系自動検証
16. **実ブラウザ Playwright E2E ＆ OSV 依存パッケージ継続脆弱性検査**: Headless Chromium 実機での 3D 画角・視点固定・ガイド付きデモ・原子的案件分離（バックアップ復元混入ゼロ）・2段階本人承認の統合試験と、OSV.dev API による依存パッケージ脆弱性検査
