# 制作計画: agenteの無駄な処理・応答遅延の改善（軽量化・1回まとめ確認・pause新設）

- **作成日**: 2026-12-05
- **関連 ADR**: `docs/adr/0003-low-latency-operations.md`
- **目的**: ツール・モデル・OS非依存および「確認失敗や省略確認を『問題なし』と偽らない」原則を保ったまま、会話立ち上がりの遅延・確認の往復・長会話による重さを解消する。

## 実施内容

1. **`s` スキルの軽量化（自動開始と明示実行の分離）**
   - `AGENTS.md`、`skills/s/SKILL.md`、および顧客テンプレート側（`skills/make-sellable-agent/assets/agent-repo/AGENTS.md`、`skills/s/SKILL.md`）を更新する。
   - 会話1ターン目の自動開始は外部通信なしの高速モード（省略項目は「未送信・PRは未確認（確認したいときは `s` と入力）」と明記、短い質問・雑談だけは本題へ即答）、明示的な `s`／開始は完全確認モードとする。
2. **確認コマンドの「1回まとめ実行」と重複読み込み防止**
   - `AGENTS.md`、顧客テンプレート `AGENTS.md`、`skills/s/SKILL.md`、`skills/f/SKILL.md`、`skills/next-step/SKILL.md`、顧客テンプレート `s` / `f` に「原則1回のコマンドにまとめて実行」「同一会話内で読み込み済み・未変更ファイルの再読み込み禁止」を明記する。
3. **作業途中の会話リセット用スキル `skills/pause/SKILL.md` の新設**
   - `skills/pause/SKILL.md` を新設（10行以内・最新3件整理・Git送信/PR非強制・案内して停止）し、`AGENTS.md` と `README.md` に使い方を反映する。
4. **決定記録・ガードレール検査更新・引き継ぎ更新**
   - `docs/adr/0003-low-latency-operations.md` を作成し、`.github/workflows/guardrails.yml` の必須ファイルへ `skills/pause/SKILL.md` と `docs/adr/0003-low-latency-operations.md` を追加する。
   - `docs/agents/handover.md` を更新し（3件以内維持）、ローカル検証後にコミットする。

## 検証方法

- `.github/workflows/guardrails.yml` の全7ステップをローカルで実行し、すべて終了コード 0・エラー 0件・警告 0件であることを確認する。
- `skills/code-review/SKILL.md` 基準で `CONTEXT.md`・`ADR-0001`〜`0003` との矛盾・違反が無いことを照合確認する。
- リモート送信（`git push`）は行わず、ローカルコミット作成後に `git status --short --branch` と `git log origin/main..HEAD --oneline` を確認して報告する。
