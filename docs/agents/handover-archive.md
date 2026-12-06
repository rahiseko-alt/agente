# 引き継ぎメモ（アーカイブ）

> `docs/agents/handover.md` の最新3件を超える古い記録を保管するファイルです。新しい記録を移動するときは、この下の区切り線 `---` の直下へ追記してください。

---

## 2026-12-05 低遅延運用（s軽量化・1回まとめ確認・pause新設・ADR-0003）

- **決めたこと**:
  - `s` スキル（agente・顧客テンプレート双方）を「会話1ターン目自動開始＝外部通信なしの高速モード（省略分は『未送信・PRは未確認（確認したいときは `s` と入力）』と明記・短い質問や雑談は本題へ即答）」と「明示 `s`／開始＝1回まとめ確認の完全確認モード」に分離した（ADR-0003）。
  - `AGENTS.md`・`s`・`f`・`next-step`・顧客テンプレートに「確認コマンドの原則1回まとめ実行」と「同一会話内で読み込み済み・未変更ファイルの重複読み込み防止」を組み込んだ。
  - 作業途中の会話リセット用スキル `skills/pause/SKILL.md` を新設し、`README.md` と `.github/workflows/guardrails.yml`（必須24ファイル）を更新した。
  - `main` ブランチを GitHub へ送信し、GitHub Actions（`Guardrails` 全7項目）の成功を確認した。
- **次にやること**:
  - 既存の `stock/` 製品フォルダを持ち込む、または `skills/make-sellable-agent/SKILL.md` で最初の顧客案件制作を開始する（必要に応じて `CONTEXT.md` の `_Avoid_` を登録）。
- **未解決の問題**:
  - なし

## 2026-12-05 独立採点サブエージェント・推奨モデル指針・ガードレール検査境界の整備

- **決めたこと**:
  - 実例テスト（`evals/`）の採点は独立した「採点専用サブエージェント」＋固定指示書（`eval-judge-prompt.md`）で行う運用を標準化した（ADR-0002）。
  - 用途別の推奨モデル指針を `CONTEXT.md` の1か所に集約し、顧客向け案内にも「標準上位以上推奨・超軽量モデル非推奨」を追加した。
  - `.github/workflows/guardrails.yml` に「`handover.md` 3件以内」と「全 `SKILL.md` フロントマター必須（500行超は警告のみ）」を追加した。
  - `main` ブランチを GitHub へ送信し、GitHub Actions（`Guardrails` 全7項目）の成功を確認した。
- **次にやること**:
  - 既存の `stock/` 製品フォルダを持ち込む、または `skills/make-sellable-agent/SKILL.md` で最初の顧客案件制作を開始する（必要に応じて `CONTEXT.md` の `_Avoid_` を登録）。
- **未解決の問題**:
  - なし

## 2026-12-04 agenteリポジトリ初期構築

- **決めたこと**:
  - 特定AIツール・モデル・OSに依存しない「顧客専用エージェント仕立てリポジトリ（agente）（完全版）」の初期構成（`AGENTS.md`、`CONTEXT.md`、標準 `skills/`、GitHub Actions による機械的強制 `.github/workflows/guardrails.yml`、`stock/` 受け皿、`make-sellable-agent` テンプレート一式）を構築した。
- **次にやること**:
  - 必要に応じて既存の `stock/` 製品フォルダをコピーして持ち込む、または `skills/make-sellable-agent/SKILL.md` を使って最初の顧客案件を仕立てる。
  - `CONTEXT.md` の `_Avoid_` に避けるべき呼び名があれば追記する。
- **未解決の問題**:
  - なし
