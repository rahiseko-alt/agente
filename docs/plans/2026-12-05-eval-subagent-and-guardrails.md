# 制作計画: 独立採点サブエージェント・推奨モデル指針・ガードレール検査境界の整備

- **作成日**: 2026-12-05
- **関連 ADR**: `docs/adr/0002-eval-subagent-and-guardrails-boundary.md`
- **目的**: どのLLMでも安全品質のブレを抑えつつ、機械的検査のやりすぎによる弊害（無理な記述削減・誤検知停止）を防ぐ。

## 実施内容

1. **採点専用サブエージェントの標準化**
   - `skills/make-sellable-agent/references/eval-judge-prompt.md` を新設し、匿名ブラインド比較と即不合格ルールを固定化する。
   - `skills/make-sellable-agent/SKILL.md` および `references/3-improve.md`、`4-check-and-package.md`、`5-improve-in-use.md`、`skills/code-review/SKILL.md` を更新する。
2. **推奨モデル指針の集約**
   - `CONTEXT.md` に用途別推奨クラスと具体モデル参考表（Claude / Gemini / GPT）を1か所で管理するセクションを追加する。
   - 顧客納品用 `AGENTS.md` と `references/2-build.md` に標準上位以上推奨・超軽量非推奨の案内を追加する。
3. **GitHub Actions 検査拡張（`.github/workflows/guardrails.yml`）**
   - Step 6（強制ブロック）: `docs/agents/handover.md` の3件以内チェック（コードブロック内 `## ` 除外）。
   - Step 7（メタ情報は強制ブロック／500行超は警告のみ）: 全 `SKILL.md` の `name`/`description` フロントマター検証と、500行超の `::warning` 通知。
4. **説明・引き継ぎの更新**
   - `README.md` と `docs/agents/handover.md` を最新化する。

## 検証方法

- JSON / YAML 構文チェック
- ツール固有禁止記述6種の残存ゼロ確認
- `guardrails.yml` 全7ステップのローカル実行合格
- Step 6・Step 7 の異常系（4件超過、フロントマター欠落、505行警告）単体検証
