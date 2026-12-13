import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

import {
  CANONICAL_SLOT_SPECS,
  validateRequirementsCandidate,
  extractRequirementFactAssertions,
  isRequirementChangeMessage,
  isOssCandidateVetted,
  isExplorationEvidenceValid,
  evaluateReviewVerdict,
  scanOutboundPromptSecrets,
  inspectBinaryAttachmentSafety,
  runMechanicalStaticChecks,
  createCleanFlowState,
  validateAndBuildRestoredSession,
  selectRelevantLessons,
  doesApiKeyMatchProvider,
} from "../linq-core.js";
import {
  checkJavaScriptSyntax,
  checkPythonSyntax,
} from "../linq-syntax.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");
const SHARED_CFG = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, "docs/security/shared-config.json"), "utf8"),
);

const VALID_10_SLOTS_TEXT = [
  "- 使う人・人数・決裁者: 動画編集を担当する個人クリエーター1名（決裁も本人）",
  "- 端末・OS: Windows 11 デスクトップPCとChromeブラウザ",
  "- 既存ツールと乗り換え・連携可否: GoogleドライブとPremiere Proをそのまま連携利用",
  "- AI利用の有無: Claude CodeローカルCLIとGemini APIを利用中",
  "- 導入・権限の制約: 管理者権限あり、GPL系ソフトの同梱禁止と社内規定の外部公開禁止",
  "- データ・機密と実物見本の有無: 未公開企画書を扱うため学習オフ必須、SRT実物見本1件あり",
  "- 頻度・処理量と正確さ基準: 毎週5本（1本60分）、タイムコード崩れ0件を合格基準とする",
  "- 費用の条件（月額上限・初期目安）: API従量課金を含め月額上限3,000円以内",
  "- 希望時期・進め方: 今週中にまずMVPを作成して実物1件で試す段階導入",
  "- 安全・禁止事項: 元SRTの上書き・削除禁止、クライアント送信前の事前確認必須、サポート窓口へ連絡",
].join("\n");

// 1. Canonical 10 Slots Parity (A-03)
{
  assert.equal(CANONICAL_SLOT_SPECS.length, 10);
  assert.deepEqual(
    CANONICAL_SLOT_SPECS.map((s) => s.name),
    SHARED_CFG.requirementSlots.map((s) => s.name),
  );
}

// 2. C-1: Real JavaScript & Python Syntax Validation + Repo Zero-False-Positive Scan
{
  const badJsCases = [
    "const = 1;",
    "let = 'abc';",
    "const x;",
    "function () { return 1; }",
    "import from './mod.js';",
    "const s = `${foo(1, 2`;",
    "const a = 1 + ;",
    "const b = * 3;",
    "return 1 + * 2;",
    "if (a === ) { console.log(1); }",
  ];
  for (const code of badJsCases) {
    const errs = checkJavaScriptSyntax(code);
    assert.ok(errs.length > 0, `JS syntax error should be rejected: ${code}`);
  }

  const badPyCases = [
    "def foo()\n    return 1\n",
    "def foo() pass\n",
    "if True\n    x = 1\n",
    "if True:\n    x == 1 =\n",
    "def f():\n    1 = x\n",
    "def f():\n\t  x = 1\n  \ty = 2\n",
    "def f():\n    x = 1\n  y = 2\n",
    "x = 1 +\n",
    "else:\n    x = 1\n",
  ];
  for (const code of badPyCases) {
    const errs = checkPythonSyntax(code);
    assert.ok(errs.length > 0, `Python syntax error should be rejected: ${code}`);
  }

  const staticBad = runMechanicalStaticChecks(
    new Map([
      ["app.js", "const = 1;\n"],
      ["worker.py", "def run() pass\n"],
    ]),
    SHARED_CFG.secrets,
  );
  assert.ok(Array.isArray(staticBad) && staticBad.length >= 2);
  assert.ok(staticBad.some((x) => x.includes("app.js")));
  assert.ok(staticBad.some((x) => x.includes("worker.py")));

  // Zero false-positive scan across every real .js/.mjs/.py file in repository
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === ".git" || ent.name === "node_modules" || ent.name === "__pycache__") continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.name.endsWith(".js") || ent.name.endsWith(".mjs")) {
        const errs = checkJavaScriptSyntax(fs.readFileSync(full, "utf8"));
        assert.equal(errs, "", `False positive JS syntax error in ${full}: ${errs}`);
      } else if (ent.name.endsWith(".py")) {
        const errs = checkPythonSyntax(fs.readFileSync(full, "utf8"));
        assert.equal(errs, "", `False positive Python syntax error in ${full}: ${errs}`);
      }
    }
  };
  walk(REPO_ROOT);
}

// 3. C-2 & C-3: Requirements Structural Validation & Declarative Spec-Change Diffing
{
  const validRes = validateRequirementsCandidate(VALID_10_SLOTS_TEXT);
  assert.equal(validRes.ok, true, `Valid 10 slots must pass: ${(validRes.errors || []).join("; ")}`);
  assert.equal(Object.keys(validRes.slots).length, 10);

  // C-2 #1: All 10 slots "決まり次第" (and deferred/delegated morphology variants)
  const deferredPhrases = [
    "決まり次第",
    "決まり次第共有します",
    "後日決定します",
    "追って連絡します",
    "運用しながら決める予定です",
    "お任せします",
    "未確定のため相談中",
    "TBD",
  ];
  for (const phrase of deferredPhrases) {
    const text = CANONICAL_SLOT_SPECS.map((s) => `- ${s.name}: ${phrase}`).join("\n");
    const r = validateRequirementsCandidate(text);
    assert.equal(r.ok, false, `Deferred phrase must be rejected: ${phrase}`);
  }

  // C-2 #2: All 10 slots bare meta-status ("確認済み", "合意済み", "問題なし", "OK")
  const metaPhrases = ["確認済み", "本人確認済み", "合意済み", "了承済み", "問題なし", "OK", "はい"];
  for (const phrase of metaPhrases) {
    const text = CANONICAL_SLOT_SPECS.map((s) => `- ${s.name}: ${phrase}`).join("\n");
    const r = validateRequirementsCandidate(text);
    assert.equal(r.ok, false, `Bare meta-status must be rejected: ${phrase}`);
  }

  // Domain anchor mismatch (putting OS description into 費用の条件 slot)
  const wrongDomainText = VALID_10_SLOTS_TEXT.replace(
    "API従量課金を含め月額上限3,000円以内",
    "Windowsパソコンのデスクトップ画面でボタンを押して起動する",
  );
  assert.equal(validateRequirementsCandidate(wrongDomainText).ok, false);

  // Copy-paste identical filler across 4 slots
  const filler = "担当1名がWindowsでGoogleとClaudeを使い権限あり見本あり毎日5件月額1000円今週中削除禁止";
  const lines = VALID_10_SLOTS_TEXT.split("\n");
  const duplicatedText = CANONICAL_SLOT_SPECS.map((s, idx) =>
    idx < 4 ? `- ${s.name}: ${filler}` : lines[idx],
  ).join("\n");
  assert.equal(validateRequirementsCandidate(duplicatedText).ok, false);

  // C-2 #3 & #4: Declarative requirement modifications against approved baseline
  assert.equal(isRequirementChangeMessage("予算は月500円です", "explore", true, validRes.slots), true);
  assert.equal(isRequirementChangeMessage("利用者は5名です", "explore", true, validRes.slots), true);
  assert.equal(isRequirementChangeMessage("MacBookで動かしたいです", "build", true, validRes.slots), true);
  assert.equal(isRequirementChangeMessage("顧客の個人情報リストも扱います", "build", true, validRes.slots), true);
  assert.equal(isRequirementChangeMessage("無料枠0円だけで運用します", "plan", true, validRes.slots), true);
  // Fail-closed when baseline slots omitted on declarative fact statement
  assert.equal(isRequirementChangeMessage("予算は月500円です", "explore", true, null), true);
  assert.equal(isRequirementChangeMessage("利用者は5名です", "explore", true, null), true);
  // Normal workflow progression messages must NOT falsely trigger spec change
  assert.equal(
    isRequirementChangeMessage("ありがとうございます。次の探索工程へ進めてください。", "explore", true, validRes.slots),
    false,
  );
  assert.equal(isRequirementChangeMessage("はい、進めてください", "build", true, validRes.slots), false);
  assert.ok(extractRequirementFactAssertions("予算は月500円です").some((f) => f.slotKey === "budget"));
  // Numeric digit-boundary regression (e.g., "1,500円" must NOT swallow "500円", "15名" must NOT swallow "5名")
  const subSlots = { ...validRes.slots, budget: "月額1,500円以内", users: "社員15名で利用" };
  assert.equal(isRequirementChangeMessage("予算は月500円です", "explore", true, subSlots), true);
  assert.equal(isRequirementChangeMessage("利用者は5名です", "explore", true, subSlots), true);
}

// 4. C-2 #5 & #6: Review Verdict Evidence & Contradiction Structural Checks
{
  // C-2 #5: Bare tag with no substantive body
  assert.equal(evaluateReviewVerdict("[REVIEW:PASS]").passed, false);
  assert.equal(evaluateReviewVerdict("[REVIEW:PASS]\n合格です。").passed, false);

  // C-2 #6: Tag + runtime/startup failure contradiction
  assert.equal(
    evaluateReviewVerdict(
      "[REVIEW:PASS]\nセキュリティ設定とライセンスを確認しました。ただし現状のスクリプトは起動に失敗します。",
    ).passed,
    false,
  );
  assert.equal(
    evaluateReviewVerdict(
      "[REVIEW:PASS]\nコード境界と権限設定を検証しました。構文崩れにより動作不能な箇所があるため修正が必要です。",
    ).passed,
    false,
  );

  // Valid evidence-backed review pass
  const goodReview = evaluateReviewVerdict(
    "[REVIEW:PASS]\n独立コードレビュー結果:\n- セキュリティ・秘密情報保護: ハードコード0件、読み取り専用境界を確認\n- ライセンス・依存関係: MITのみ、重大な欠陥は0件で問題ありません。",
  );
  assert.equal(goodReview.passed, true, `Valid review should pass: ${goodReview.reason}`);
}

// 5. C-2 #7 & #8: OSS Identity Cross-Field & Future/Stale Date Checks
{
  const nowIso = new Date().toISOString();
  const goodRepo = {
    name: "workspace-mcp",
    fullName: "taylorwilsdon/workspace-mcp",
    url: "https://github.com/taylorwilsdon/workspace-mcp",
    license: "MIT",
    pushedAt: nowIso,
  };
  assert.equal(isOssCandidateVetted(goodRepo), true);
  assert.equal(
    isExplorationEvidenceValid(
      {
        verified: true,
        mode: "github_api",
        query: "workspace mcp",
        specHash: "hash123",
        specVersion: 1,
        verifiedAt: nowIso,
        repos: [goodRepo],
      },
      "hash123",
      1,
    ),
    true,
  );

  // C-2 #7: Name/fullName vs URL mismatch
  assert.equal(
    isOssCandidateVetted({
      ...goodRepo,
      url: "https://github.com/other-org/completely-different-repo",
    }),
    false,
  );
  assert.equal(isOssCandidateVetted({ ...goodRepo, name: "different-name" }), false);
  assert.equal(
    isOssCandidateVetted({
      ...goodRepo,
      url: "https://github.com/taylorwilsdon/workspace-mcp/issues/1",
    }),
    false,
  );

  // C-2 #8: Future pushedAt (year 2099) & stale (>24 months)
  assert.equal(isOssCandidateVetted({ ...goodRepo, pushedAt: "2099-01-01T00:00:00Z" }), false);
  assert.equal(isOssCandidateVetted({ ...goodRepo, pushedAt: "2020-01-01T00:00:00Z" }), false);
}

// 6. B-2: Atomic Backup Validation & Complete Project Isolation
{
  // Incomplete backup JSON (Audit B-2 exact reproduction payload)
  const incompleteRes = await validateAndBuildRestoredSession({
    chatHistory: [{ role: "user", text: "新案件の相談です" }],
  });
  assert.equal(incompleteRes.ok, false);

  // Missing files array
  const missingFilesRes = await validateAndBuildRestoredSession({
    stage: "hearing",
    flowState: createCleanFlowState("proj-new-1234"),
    chatHistory: [],
  });
  assert.equal(missingFilesRes.ok, false);

  // filesCount mismatch
  const mismatchCountRes = await validateAndBuildRestoredSession({
    stage: "build",
    flowState: createCleanFlowState("proj-new-1234"),
    chatHistory: [],
    filesCount: 3,
    files: [["README.md", "# test"]],
  });
  assert.equal(mismatchCountRes.ok, false);

  // Malformed file entry (object instead of [path, content] tuple) must be rejected
  const malformedEntryRes = await validateAndBuildRestoredSession({
    stage: "build",
    flowState: createCleanFlowState("proj-new-1234"),
    chatHistory: [],
    filesCount: 1,
    files: [{ path: "README.md", content: "# test" }],
  });
  assert.equal(malformedEntryRes.ok, false);

  // Valid backup builds clean isolated state (reviewRunning reset, unverified lock reset)
  const validBackup = await validateAndBuildRestoredSession({
    stage: "build",
    flowState: {
      projectId: "proj-new-9999",
      specVersion: 1,
      requirementsLocked: false,
      reviewPassed: false,
      reviewRunning: true,
    },
    chatHistory: [{ role: "user", text: "新案件の要件です" }],
    filesCount: 1,
    files: [["README.md", "# 新案件エージェント\n"]],
  });
  assert.equal(validBackup.ok, true, `Valid backup should pass: ${(validBackup.errors || []).join("; ")}`);
  assert.equal(validBackup.state.flowState.projectId, "proj-new-9999");
  assert.equal(validBackup.state.flowState.reviewRunning, false);
  assert.equal(validBackup.state.files.size, 1);
}

// 7. B-4: Outbound Secret/PII Detection (Sample Email Allowlist, Unlabeled PII, Compressed PDF, Binary Fail-Closed)
{
  const sharedSecrets = SHARED_CFG.secrets;

  // CR-4: Missing/empty pattern definitions MUST fail closed
  assert.equal(scanOutboundPromptSecrets("x", null).safe, false);
  assert.equal(scanOutboundPromptSecrets("x", { patterns: [] }).safe, false);
  assert.equal(scanOutboundPromptSecrets("", undefined).safe, false);

  // Public RFC 2606 sample email is allowed
  assert.equal(
    scanOutboundPromptSecrets("連絡先の記入例は support@example.com または user@example.jp です。", sharedSecrets).safe,
    true,
  );

  // Real unlabeled email, address, phone, personal name with honorific are blocked
  assert.equal(scanOutboundPromptSecrets("tanaka.taro@acme-client.co.jp へ送付", sharedSecrets).safe, false);
  assert.equal(scanOutboundPromptSecrets("〒150-0001 東京都渋谷区神宮前1-2-3 渋谷ビル5F", sharedSecrets).safe, false);
  assert.equal(scanOutboundPromptSecrets("直通は 09012345678 です", sharedSecrets).safe, false);
  assert.equal(scanOutboundPromptSecrets("担当の山田太郎様へ共有", sharedSecrets).safe, false);

  // Generic honorifics & owner name must NOT false-positive
  assert.equal(
    scanOutboundPromptSecrets("お客様およびご担当者様、クリエーター様、恒平さんへの確認事項です。", sharedSecrets).safe,
    true,
  );

  // Compressed FlateDecode PDF containing a real email address must be detected!
  const pdfStreamBody = Buffer.from("BT (Confidential Contact: secret.person@realcompany.co.jp) Tj ET", "latin1");
  const compressed = zlib.deflateSync(pdfStreamBody);
  const pdfBytes = Buffer.concat([
    Buffer.from("%PDF-1.4\n1 0 obj\n<< /Filter /FlateDecode /Length " + compressed.length + " >>\nstream\n", "latin1"),
    compressed,
    Buffer.from("\nendstream\nendobj\n%%EOF", "latin1"),
  ]);
  const pdfRes = await inspectBinaryAttachmentSafety(
    {
      name: "client-brief.pdf",
      mimeType: "application/pdf",
      bytes: new Uint8Array(pdfBytes),
      piiClearedByUser: true,
    },
    sharedSecrets,
  );
  assert.equal(pdfRes.safe, false, "Compressed PDF containing real email must be blocked");

  // Uninspectable PNG image must fail closed unless user explicitly confirms PII-free
  const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const pngUnconfirmed = await inspectBinaryAttachmentSafety(
    {
      name: "screenshot.png",
      mimeType: "image/png",
      bytes: fakePng,
      piiClearedByUser: false,
    },
    sharedSecrets,
  );
  assert.equal(pngUnconfirmed.safe, false);
  assert.equal(pngUnconfirmed.requiresUserAttestation, true);

  const pngConfirmed = await inspectBinaryAttachmentSafety(
    {
      name: "screenshot.png",
      mimeType: "image/png",
      bytes: fakePng,
      piiClearedByUser: true,
    },
    sharedSecrets,
  );
  assert.equal(pngConfirmed.safe, true);
}

// 8. A-04 & Provider Guard: Verbatim On-Demand Lessons & Cross-Provider Key Leak Prevention
{
  const sampleLessons = [
    {
      id: "L-001",
      title: "Google Drive 読み取り専用境界",
      status: "active",
      count: 2,
      tags: ["mcp", "security", "drive"],
      conclusion: "Google Drive MCP は必ず読み取り専用で接続する。",
      layer2_summary: "- 対策: read-only フラグまたは公式リモート読み取りスコープを強制する",
    },
  ];
  assert.equal(selectRelevantLessons(sampleLessons, "hearing", "drive"), "");
  const planLessons = selectRelevantLessons(sampleLessons, "plan", "Google Drive 接続");
  assert.ok(planLessons.includes("Google Drive MCP は必ず読み取り専用で接続する。"));

  const dummyAntKey = "sk-" + "ant-api03-1234567890abcdefghij";
  const dummyGglKey = "AI" + "zaSyA12345678901234567890123456789";
  assert.equal(doesApiKeyMatchProvider("custom", dummyAntKey), false);
  assert.equal(doesApiKeyMatchProvider("openai", dummyGglKey), false);
  assert.equal(doesApiKeyMatchProvider("claude", dummyAntKey), true);
}

console.log("OK: structural_audit_suite.mjs 全構造検証・異常系テスト合格");
