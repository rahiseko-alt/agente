# ADR-0005: 「案件完了」ライフサイクル・顧客保護分離・マニュアル標準・並列オーケストレーション

- **状態**: 採用（Accepted）
- **作成日**: 2026-12-05
- **対象**: `AGENTS.md`、`README.md`、`skills/make-sellable-agent/`、`skills/code-review/`、`skills/orchestrate/`、`.github/workflows/guardrails.yml`

## 背景

ADR-0001〜0004 でツール・モデル・OS非依存のagente構成と CI ガードレールを整えたが、実際に非エンジニアの顧客へ納品して使い続けてもらう観点で点検した結果、次の 5 つの課題が判明した。

1. **「開発完了」と「案件完了」が混同されていた**: ZIP を作って手元テスト 3 件が通った段階を完了扱いにしており、顧客端末での初回接続・本番データでの 1 回通し確認・受入（UAT）の合格ゲートが無かった。
2. **顧客向けマニュアル・自己診断手段の標準装備が無かった**: 導入手順・日常依頼文例・トラブル報告テンプレート・アップデート手順が体系化されておらず、顧客が困ったときに原因を切り分ける手段も不足していた。
3. **アップデート時に顧客設定や育てたルールが消える危険があった**: 顧客設定・接続設定・自己改善ルール・引き継ぎメモが本体ファイルと同じ領域に混在しており、修正版 ZIP を上書きすると顧客資産が消える構造だった。
4. **Google Drive 初回接続の難易度と納品後の保守境界が曖昧だった**: ローカル実行（`uvx`＋GCP OAuth 設定）は非エンジニアに重く、また納品後の連絡が「環境操作サポート／不具合修正／機能追加」のどれに当たるかの切り分け基準と版数管理が無かった。
5. **複数サブエージェント＋役割別モデルの運用基準が無かった**: 採点サブ 1 体のみが定義されており、agenteで調査・実装・レビューを安全に並列分担しつつ過剰展開（自律スウォーム）を防ぐ標準手順が無かった。

## 決定

### 1. 制作・納品・保守を 6 段階へ再編（段階 4＝開発完了／段階 5＝案件完了）
- `skills/make-sellable-agent/` を 6 段階に整理する：
  - 段階 1〜4（ヒアリング・構築・実例テスト・開発完了検査と初回 ZIP / HTML マニュアル生成）を「開発完了」とする。
  - 段階 5（`references/5-handoff-and-uat.md`：顧客端末導入・`点検` 実行・実務 1 回通し成功・`acceptance.md` 記録）で顧客受入を得た時点を**「案件完了」**とする。
  - 段階 6（`references/6-maintenance-and-updates.md`）で、顧客からの連絡を「A: 操作サポート（版数不変）／B: 不具合修正（`v1.0.x`）／C: 機能追加（`v1.x.0`）」へトリアージし、回帰テスト後に差分アップデート ZIP を配布する。

### 2. 本体領域と顧客保護領域の物理分離＋マニュアル 4 点＋自己診断 `doctor`
- `skills/make-sellable-agent/assets/agent-repo/` を 2 領域へ明確に分離する：
  - **顧客保護領域（更新時に絶対に上書きしない）**: `customer/settings.md`、`customer/rules.md`（2 回以上の注意の追記先）、`mcp-config.json`、`docs/agent/handover.md`
  - **本体領域（更新時に差し替える）**: `AGENTS.md`、`CLAUDE.md`、`VERSION`、`CHANGELOG.md`、`docs/manual/`（`01-setup.md`〜`04-update-guide.md`＋段階 4 生成の `manual.html`）、`skills/`（`s`・`f`・`doctor`・業務スキル）
- 全顧客エージェントへ読み取り専用・秘密情報非開封の自己診断スキル `skills/doctor/SKILL.md`（合図：`点検`／`doctor`）を標準装備する。
- 段階 6 の修正配布時は顧客保護領域を除外した差分アップデート ZIP を作成する。

### 3. 非エンジニア向け Google Drive 接続の 2 パターン標準
- **パターンA（第一推奨）**: リモート MCP＋OAuth 2.1（Google 公式リモート Drive MCP `https://drivemcp.googleapis.com/mcp/v1`、または自社ホストの `taylorwilsdon/google_workspace_mcp` Streamable HTTP）。顧客は URL 登録と Google ログインのみでローカル依存ソフト不要。
- **パターンB（クラウド経由不可の顧客向け）**: ローカル `workspace-mcp`（MIT・読み取り専用既定）＋`01-setup.md` の手順＋`点検` 自己診断（対応アプリ向けには `modelcontextprotocol/mcpb`［MIT / Apache-2.0］も選択可）。

### 4. 回帰テスト・接続確認 OSS の採用（すべて MIT）
- 段階 3 および段階 6 の自動回帰テストに `promptfoo/promptfoo`（MIT）、納品・更新前の接続事前確認に `@modelcontextprotocol/inspector`（MIT・MCP 公式）を推奨装備として位置付ける（いずれも顧客環境には同梱せず制作・保守環境側で使用）。

### 5. agente限定の並列オーケストレーション標準（`skills/orchestrate/SKILL.md`）
- 顧客側エージェントはシンプルさと速度優先で単体（標準上位モデル）を維持し、agenteの制作・保守作業のみに `skills/orchestrate/SKILL.md` を導入する。
- 単体で済む作業では展開せず、複数作業や分離検証が必要な場合のみ「指揮者（最上位推論）＋調査サブ（軽量・並列可）／実装サブ（標準上位・編集ファイル非重複）／レビュー＆採点サブ（最上位・独立文脈）」の 2〜3 役で運用する。エージェント同士の自律会話スウォームは禁止する。

## トレードオフと対策

- **テンプレートファイル数の増加（6 件 → 15 件）**: 構成が増えた分、複製・検査時の漏れやスキル管理の煩雑さが起きやすい。
  - **対策**: `.github/workflows/guardrails.yml` の必須ファイルチェック（ADR-0005 制定時点 38 件、以降 ADR-0006・ADR-0007 の機能追加に連動して拡張）と `skill-validator` の孤立ファイル検査（全 15 ファイルを `references/2-build.md` に明記して警告 0 件を維持）で機械的に防ぐ。
- **差分アップデート展開時の手動操作リスク**: 非エンジニアが誤って顧客保護領域を消す恐れがある。
  - **対策**: 差分 ZIP 自体から `customer/`・`mcp-config.json`・`docs/agent/` を物理除外する標準コマンドを `6-maintenance-and-updates.md` に固定し、`04-update-guide.md` にバックアップ→展開→`点検` の手順を明記する。
