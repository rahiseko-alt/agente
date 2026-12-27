# ADR-0012: モジュール分割1ターン1ファイル構築・思考予算制御・独立チェックポイント再開エンジン

- **状態**: 承認済み（実装中）
- **日付**: 2026-12-27
- **対象**: `workers/linq-policy.js`, `workers/linq-api.js`, `tools/live-monitor/linq-core.js`, `tools/live-monitor/linq-app.js`, `tools/live-monitor/build_brain.py`, `tools/live-monitor/agente-brain.json`

## 背景と課題

PR #19 では `plan`/`build`/`debug` 工程の `maxOutputTokens` を `16384` へ引き上げ、単体 `index.html` 優先指示を追加した。しかし、実案件規模（例：7工程×4モードのDevMap等）では以下の3つの構造的ボトルネックにより出力途切れ（`MAX_TOKENS`）とコンテキスト膨張が再発した。

1. **思考トークンによる出力枠の圧迫**: Gemini 4 系モデルでは `thinkingLevel` の既定値が `high` であり、`maxOutputTokens` は思考トークンと可視出力トークンの合算上限として消費される。`thinkingConfig` を未指定のままでは、生成本文に使える実枠が大幅に削られる。
2. **単体モノリス出力の構造的破綻**: UI・CSS・JS・大量データを1つの巨大 `index.html` へ押し込む設計は、1ターンあたりの出力上限に衝突しやすく、閉じタグ欠落やコード生ダンプを引き起こす。
3. **履歴雪だるま効果（Token Snowball Effect）と再開不能性**: 毎ターン全会話履歴や全ファイル全文を再注入すると入力トークンが雪だるま式に膨張する。さらに、通信エラー・手動停止・上限到達・ページ再読込で途切れた際に「続きから再開する」独立した状態管理が欠落していた。

## 決定事項（2層アーキテクチャ）

「**止まりにくくする仕組み（第1層）**」と「**止まっても続きから再開できる仕組み（第2層）**」を明確に分離して設計・実装する。

### 第1層：止まりにくくする・雪だるまを防ぐ仕組み（Pillars 1–4）

1. **Pillar 1: 工程別 `thinkingConfig.thinkingLevel` 制御と未閉じ `[FILE:]` 検査**
   - `workers/linq-policy.js` に `resolveThinkingLevel(stageRaw)` を導入し、`hearing`/`requirements`/`explore`/`done` は `"low"`、`plan`/`build`/`debug` は `"medium"`、`review` は `"high"` とする（`"minimal"` は一部モデル非対応のため使用しない）。
   - `workers/linq-api.js` の `callGeminiUpstream` で `generationConfig.thinkingConfig = { thinkingLevel }` を送信し、可視テキストからは `part.thought === true` を除外、課金トークン計測では `candidatesTokenCount + thoughtsTokenCount` を合算する。
   - 途中切れの未閉じ `[FILE:path]...` ブロックも `scanAiFileBlocksForOutOfScope` および `stripBlockedFiles` の対象に含め、対象外コードのすり抜けを遮断する。

2. **Pillar 2: `[MANIFEST:[...]]` によるモジュール分割・1ターン1ファイル自動構築ループ**
   - PR #19 の「単体HTML優先」指示を撤回し、複数役割・中〜大規模ツールでは 3〜6 個の小さなモジュールファイル（各150〜350行目安）を `[MANIFEST:["README.md","index.html",...]]` で宣言し、**1ターン1ファイルずつ**生成する契約へ変更する。
   - `linq-app.js` は未生成ファイルが残っている間 `runIndependentReview(0)` を保留し、全ファイル完了後にまとめて独立レビューを実行する（`[MANIFEST:...]` 未出力の既存ケースは従来どおり即時レビューで後方互換を維持）。

3. **Pillar 3: O(1) コンテキスト設計（履歴退避・ファイル地図・進捗チェックリスト）**
   - `chatHistory` には生 `[FILE:...]` 本文を残さず `sanitizeChatHistoryText` で1行要約へ退避する。
   - 構築・修正ターンでは全ファイル全文を丸ごと再送信せず、コンパクトな **File Map（パス・行数・主要ID/CSS変数/関数・参照関係）** と **進捗チェックリスト（`[x]`/`[~]`/`[ ]`）** を渡す。

4. **Pillar 4: 独立レビュー自動修復時の対象ファイル限定再生成**
   - `runIndependentReview` の自動修復プロンプトでは、全ファイル全文バンドルの代わりに `extractTargetFilesFromReview` で特定した指摘対象ファイル全文＋全体の File Map だけを送信し、修正が必要なファイルのみ `[FILE:...]` で出力させる。

### 第2層：止まっても続きから再開できる仕組み（独立チェックポイント＆再開エンジン）

5. **Mechanism A: ファイル途中切れ（`MAX_TOKENS` / 未閉じ `[FILE:]`）の退避・自動結合**
   - 未閉じ `[FILE:path]...` を `extractUnclosedFileBlock` で捕捉し、生コードをチャット欄へ流さず `flowState.buildPlan.partialFile` に退避する。
   - 継続リクエスト時は末尾25行をアンカーとして続きのみを求め、`mergePartialFileChunk`（誤った全文再出力置換・行重複除去・途中行結合・文字重複除去）で安全に結合する。1ファイルあたり最大3回の自動継続チャンクを実行する。

6. **Mechanism B: 複数ファイル構築の永続チェックポイント＆ワンクリック再開**
   - `flowState.buildPlan`（`manifest`, `status`, `currentFile`, `partialFile`, `lastError`, `updatedAt`）を `localStorage`（`linq_session_v2`）および JSON バックアップへ保存する。
   - 通信エラー・手動停止・クレジット上限到達・ページ再読込が発生しても生成済みファイルは失われず、復元時には `status: "building"` を安全に `"paused"` へ正規化したうえで **「▶ 続きから再開」** ボタン（および「続き」「再開」等のチャット入力）から残ファイルまたは途中ファイルを正確に再開できる。

## 影響・トレードオフ

- **メリット**: 1ターンあたりの出力サイズと思考消費を抑え、ターン数が増えても入力トークンが雪だるま式に膨張しにくい。途中停止しても既生成分を捨てずに再開可能。
- **トレードオフ**: 複数ファイル案件では API 呼び出し回数（1ファイル＝1ターン）が増えるが、1回あたりの入力が平坦（O(1)）になり、途中失敗時の再実行コストも1ファイル分だけで済む。
- **安全性**: `manifest` と `partialFile.path` は `sanitizeFilePath` で検証され、復元時は要件ロック・探索証跡が有効な場合のみ保持される（`validateAndBuildRestoredSession`）。
