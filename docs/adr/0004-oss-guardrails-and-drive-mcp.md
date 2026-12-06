# ADR-0004: Google Drive MCP の最新化と安全 OSS による CI ガードレール強化

- **状態**: 採用（Accepted）
- **作成日**: 2026-12-05
- **対象**: `CONTEXT.md`、`.github/workflows/guardrails.yml`、`skills/make-sellable-agent/`、`README.md`

## 背景

agenteのツール・モデル・OS非依存（ADR-0001〜0003）とライセンス基準（MIT / Apache-2.0 等の安全な OSS 優先、ライセンス不明・GPL/AGPL 同梱禁止）を維持したまま基盤をさらに強化するため、既存構成の棚卸しと OSS 調査を行った結果、次の3つの課題が判明した。

1. **納品テンプレートの Google Drive MCP が廃止済みパッケージだった**: 既定の `mcp-config.json` に記載されていた旧参照パッケージは開発終了（アーカイブ・非推奨）となっており、セキュリティ修正が提供されないうえ、AI が過去の学習記憶から同じ旧パッケージを選び続ける問題も知られていた。
2. **秘密情報検査の網羅性不足**: 既存の自作検査は特定パターンの最新ファイルのみを対象としており、過去コミット履歴に残った認証情報や多様なキー形式の検出には専用の秘密情報スキャナが必要だった。
3. **スキル仕様・悪性記述の自動検証不足**: `SKILL.md` の行数やフロントマター有無だけでなく、Agent Skills 国際標準（リンク切れ・閉じ忘れコードブロック・孤立ファイル・トークン肥大化）や、プロンプト注入・情報抜き取り等の悪性パターンを機械検査する仕組みが未整備だった。

## 決定

ローカルの完全テキスト運用（非エンジニアの Windows PC でも追加ツール無しで動く方針）を一切崩さず、テンプレート既定の更新と GitHub Actions（Ubuntu ランナー）側の OSS 強化を次のとおり採用する。

### 1. Google Drive 連携の刷新と `_Avoid_` による再発ブロック
- 廃止済みの旧 Google Drive MCP パッケージ名を `CONTEXT.md` の `## _Avoid_` に登録し、CI（ステップ 4）でリポジトリへの再混入を自動ブロックする。
- 顧客テンプレート（`skills/make-sellable-agent/assets/agent-repo/mcp-config.json`）の既定を、`taylorwilsdon/google_workspace_mcp`（`uvx workspace-mcp --tool-tier core --tools drive --read-only`、MIT ライセンス、依存チェーンを含め GPL/AGPL なし）へ切り替える。
- 既定は最小権限（Drive 読み取り専用・コアツール限定）とし、認証情報ファイルはエージェントフォルダ外のパス指定（`GOOGLE_CLIENT_SECRET_PATH`）で扱う。
- 顧客組織が Google Workspace Developer Preview 等を利用できる場合は、ローカル起動不要の Google 公式リモート Drive MCP（`https://drivemcp.googleapis.com/mcp/v1`、Streamable HTTP + OAuth 2.0）へ切り替えられるよう、`references/2-build.md` に顧客向け `README.md` への併記を義務付ける。

### 2. GitHub Actions（`.github/workflows/guardrails.yml`）への安全な OSS 3種の組み込み
すべて GitHub Actions 上の検査に閉じ込め、バージョンおよびアーカイブの SHA-256 をピン留めする（権限は最小限の `contents: read`）。

1. **ステップ 8: `gitleaks/gitleaks` 本体 CLI `v8.30.1`（MIT）による全履歴スキャン**
   - `actions/checkout@v4` に `fetch-depth: 0` を指定し、公式アーカイブを SHA-256 検証のうえ実行して全コミット履歴の秘密情報混入をブロックする。
2. **ステップ 9: `agent-ecosystem/skill-validator` `v1.8.0`（MIT）による Agent Skills 標準検査**
   - agente `skills/`（`--allow-nested-paths=assets/agent-repo` 指定）と顧客テンプレート配下 `skills/make-sellable-agent/assets/agent-repo/skills/` の両方を検査する。
   - 構造エラー・閉じ忘れコードブロック・リンク切れ（exit 1/3）は強制ブロックし、警告（exit 2）は ADR-0002 の境界方針に従い `::warning` 通知のみで通過させる。
3. **ステップ 10: `cisco-ai-defense/skill-scanner` `2.3.3`（Apache-2.0）による静的セキュリティ検査**
   - 外部 LLM API キーを必須としない静的解析モード（`scan-all skills/ --recursive --policy low-noise --fail-on-severity high`）で、情報抜き取りや危険な指示パターンを検査し、HIGH 以上または設定エラーをブロックする。

## 採用・不採用の判断記録

| 用途 | 候補 OSS / 公式サービス | ライセンス | 採否 | 理由 |
|---|---|---|---|---|
| Google Drive MCP（既定） | `taylorwilsdon/google_workspace_mcp`（`workspace-mcp`） | MIT | **採用** | プレビュー不要で今すぐ使え、読み取り専用・サービス絞込が可能。依存含め GPL/AGPL なし |
| Google Drive MCP（公式切替先） | Google 公式リモート Drive MCP | Google 公式 | **併記採用** | ローカル実行不要で最優先だが Developer Preview 制限があるため切替手順として案内 |
| 廃止済み旧 Drive MCP | `CONTEXT.md` の `_Avoid_` 登録対象 | MIT（Archived） | **不採用** | アーカイブ・非推奨で修正が入らないため使用禁止化 |
| 全履歴秘密情報スキャン | `gitleaks/gitleaks` 本体 CLI（v8.30.1） | MIT | **採用** | 軽量高速で全履歴対応。公式 GitHub Action 版は商用ライセンス化のため不採用 |
| 全履歴秘密情報スキャン（比較） | TruffleHog | AGPL-3.0 | **不採用** | AGPL 同梱・依存禁止の方針に反するため不採用 |
| スキル標準仕様・リンク検査 | `agent-ecosystem/skill-validator`（v1.8.0） | MIT | **採用** | リンク切れ・孤立ファイル・トークン量まで単一バイナリで検査可能 |
| スキル静的セキュリティ検査 | `cisco-ai-defense/skill-scanner`（2.3.3） | Apache-2.0 | **採用** | `SKILL.md` 特化の静的・データフロー解析ができ CI 組み込みが容易 |
| 大型実行フレームワーク | LangChain / CrewAI / AutoGen 等 | MIT 等 | **不採用** | 特定ランタイム依存となり ADR-0001 の完全テキスト非依存原則を壊すため見送り |

## トレードオフと対策

- **静的セキュリティ検査（`skill-scanner`）の限界**: 外部 LLM 審査を使わない静的モードだけでは未知の巧妙な攻撃を100%防ぐことはできない。
  - **対策**: `skills/code-review/SKILL.md` による人・最上位モデルの照合レビュー、および `skills/make-sellable-agent/` の独立採点サブエージェントとの多層防御で補う。
- **CI 実行時のダウンロード一時失敗・環境差異**: PyPI や GitHub Releases への一時的な通信障害が起きる可能性がある。また、外部 PyPI 接続が制限された作業環境ではステップ 10 をローカル実行できない。
  - **対策**: `curl --retry 3 --retry-delay 2` と SHA-256 検証を必須とし、ローカル未検証のステップは曖昧に「確認済み」とせず正直に明記して push 後の GitHub Actions で実測確認する。
