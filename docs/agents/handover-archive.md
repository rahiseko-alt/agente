# 引き継ぎメモ（アーカイブ）

> `docs/agents/handover.md` の最新3件を超える古い記録を保管するファイルです。新しい記録を移動するときは、この下の区切り線 `---` の直下へ追記してください。

---

## 2026-12-04 母艦リポジトリ初期構築

- **決めたこと**:
  - 特定AIツール・モデル・OSに依存しない「顧客専用エージェント仕立て母艦（完全版）」の初期構成（`AGENTS.md`、`CONTEXT.md`、標準 `skills/`、GitHub Actions による機械的強制 `.github/workflows/guardrails.yml`、`stock/` 受け皿、`make-sellable-agent` テンプレート一式）を構築した。
- **次にやること**:
  - 必要に応じて既存の `stock/` 製品フォルダをコピーして持ち込む、または `skills/make-sellable-agent/SKILL.md` を使って最初の顧客案件を仕立てる。
  - `CONTEXT.md` の `_Avoid_` に避けるべき呼び名があれば追記する。
- **未解決の問題**:
  - なし
