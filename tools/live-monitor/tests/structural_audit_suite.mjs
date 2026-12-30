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
  createCleanBuildPlan,
  parseManifestTag,
  extractUnclosedFileBlock,
  mergePartialFileChunk,
  sanitizeChatHistoryText,
  buildFileMapSummary,
  buildProgressChecklist,
  getRemainingManifestFiles,
  extractTargetFilesFromReview,
  validateAndBuildRestoredSession,
  selectRelevantLessons,
  doesApiKeyMatchProvider,
  sha256Hex,
  computeFilesDigestSha256,
  buildStandardZipBytes,
  sanitizeFilePath,
  computeCanonicalBrainHash,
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
    "def f(): return 1 2\n",
    "x = foo bar\n",
  ];
  for (const code of badPyCases) {
    const errs = checkPythonSyntax(code);
    assert.ok(errs.length > 0, `Python syntax error should be rejected: ${code}`);
  }
  for (const code of ["const x = 1 2;", "let y = a b;", "return 'a' 'b';", "const x = true false;", "const x = null 1;"]) {
    assert.ok(checkJavaScriptSyntax(code).length > 0, `JS adjacency error should be rejected: ${code}`);
  }
  for (const code of ["def f(): return True 1\n", "x = None 2\n"]) {
    assert.ok(checkPythonSyntax(code).length > 0, `Python value adjacency error should be rejected: ${code}`);
  }
  // Valid look-alikes must NOT be flagged
  for (const code of ["const x = typeof a;", "for (const k of items) {}", "if (a instanceof B) {}", "const s = `a ${b} c`;"]) {
    assert.equal(checkJavaScriptSyntax(code), "", `Valid JS flagged: ${code}`);
  }
  for (const code of ["s = 'a' 'b'\n", "x = not y\n", "y = a if b else c\n", "match x:\n    case 1:\n        pass\n"]) {
    assert.equal(checkPythonSyntax(code), "", `Valid Python flagged: ${code}`);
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

  // 第8回監査 C-2: question-form / candidate / tentative values in every slot must be rejected
  const tentativeSuffixes = ["でしょうか？", "の予定かもしれません", "を候補として検討中", "になると思う", "たぶん"];
  for (const suf of tentativeSuffixes) {
    const text = VALID_10_SLOTS_TEXT.split("\n").map((l) => `${l}${suf}`).join("\n");
    assert.equal(validateRequirementsCandidate(text).ok, false, `Tentative slot values must be rejected: ${suf}`);
  }
  // A single question-form slot is enough to reject
  const oneQuestion = VALID_10_SLOTS_TEXT.replace("Windows 11 デスクトップPCとChromeブラウザ", "Windows 11 デスクトップPCですか？");
  assert.equal(validateRequirementsCandidate(oneQuestion).ok, false);

  // 第8回監査 C-3: safety loosening (source write, double-negatives) and deliverable format change must be detected
  for (const msg of [
    "元の資料にも書き込むようにしてください",
    "納品物はPDFにする",
    "Driveのファイルを削除してもよいです",
    "元の資料に書き込むが問題ない",
    "自動で送信しても問題ないです",
    "Driveのファイルを削除しても問題ない",
    "確認なしで削除しても差し支えない",
    "自動で送信して構いません",
  ]) {
    assert.equal(isRequirementChangeMessage(msg, "build", true, validRes.slots), true, `Must detect spec/safety change: ${msg}`);
  }
  // Restating the existing safety rule is NOT a change
  assert.equal(isRequirementChangeMessage("元資料には書き込まないでください", "build", true, validRes.slots), false);
  assert.equal(isRequirementChangeMessage("自動で送信しないでください", "build", true, validRes.slots), false);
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

  // Valid evidence-backed review pass (第8回監査 C-4: all 4 pillars, one distinct result line each)
  const GOOD_REVIEW_BODY = [
    "独立コードレビュー結果:",
    "- 機密・個人情報保護: ハードコードされた鍵や個人情報は0件、読み取り専用境界を確認",
    "- 非破壊・権限安全: 元データへの書き込み・削除処理は0件、送信前確認ありを確認",
    "- ライセンス・版数固定: MITのみ採用で版数固定済み、GPL同梱は0件",
    "- 構文・実行整合性: 公式パーサーで全ファイル検査し構文エラー0件",
  ].join("\n");
  const goodReview = evaluateReviewVerdict(`[REVIEW:PASS]\n${GOOD_REVIEW_BODY}`);
  assert.equal(goodReview.passed, true, `Valid review should pass: ${goodReview.reason}`);

  // Missing one pillar (構文) must fail
  const threePillars = GOOD_REVIEW_BODY.split("\n").slice(0, 4).join("\n");
  assert.equal(evaluateReviewVerdict(`[REVIEW:PASS]\n${threePillars}`).passed, false);
  // Pillar line without a concrete result ("について記述します") must fail
  assert.equal(
    evaluateReviewVerdict(
      `[REVIEW:PASS]\n${GOOD_REVIEW_BODY.replace("公式パーサーで全ファイル検査し構文エラー0件", "動作確認について記述します")}`,
    ).passed,
    false,
  );
  // Non-zero defect count paired with "問題なし" must still fail
  assert.equal(
    evaluateReviewVerdict(
      `[REVIEW:PASS]\n${GOOD_REVIEW_BODY.replace("ハードコードされた鍵や個人情報は0件、読み取り専用境界を確認", "違反1件あるが軽微なので問題なしです")}`,
    ).passed,
    false,
  );
  // One line claiming all pillars at once must fail (each pillar needs its own line)
  assert.equal(
    evaluateReviewVerdict(
      "[REVIEW:PASS]\n- 機密・非破壊・ライセンス・構文: すべて問題は0件でした。確認済みです。",
    ).passed,
    false,
  );
  // English failure statements must fail; benign design phrases and "No regressions found." must pass
  for (const en of ["All tests failed.", "The script does not run.", "Build failed with 3 errors."]) {
    assert.equal(evaluateReviewVerdict(`[REVIEW:PASS]\n${GOOD_REVIEW_BODY}\n${en}`).passed, false, `EN failure: ${en}`);
  }
  assert.equal(evaluateReviewVerdict(`[REVIEW:PASS]\n${GOOD_REVIEW_BODY}\nNo errors found.`).passed, true);
  assert.equal(
    evaluateReviewVerdict(`[REVIEW:PASS]\n${GOOD_REVIEW_BODY}\nFail-Closed 設計と error handling を確認済み。No regressions found.`).passed,
    true,
  );
  assert.equal(
    evaluateReviewVerdict(
      `[REVIEW:PASS]\n${GOOD_REVIEW_BODY.replace("ハードコードされた鍵や個人情報は0件、読み取り専用境界を確認", "欠陥は0件（確認2件）、違反は０件（確認2件）")}`,
    ).passed,
    true,
  );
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
  for (const realName of [
    "担当の山田太郎様へ共有",
    "担当は山田健一様です",
    "担当は山田 健一 様です",
    "担当は佐藤太一様です",
    "担当は田中博文様です",
    "担当は高橋慶多様です",
    "担当 山田太郎様",
    "社長 佐藤一郎様",
    "代表 鈴木健太様",
  ]) {
    assert.equal(scanOutboundPromptSecrets(realName, sharedSecrets).safe, false, `Must detect personal name: ${realName}`);
  }

  // Generic honorifics, role suffixes, benign compounds & owner name must NOT false-positive
  assert.equal(
    scanOutboundPromptSecrets(
      "お客様およびご担当者様、営業担当者様、法人担当者様、営業 担当者 様、利用態様、クリエーター様、恒平さんへの確認事項です。",
      sharedSecrets,
    ).safe,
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

// 9. 第9回監査 R9-C01 & R9-C03: conditional slots, delivery channel change, review failure phrases, Python operator adjacency, review-spec binding
{
  // R9-C03 (1): conditional slot expressions ("〜ならよい") must be rejected
  const condSlots = {
    users: "営業担当3名ならよい",
    os: "Windows PCならよい",
    existingTools: "Excel CSVならよい",
    aiEnv: "ブラウザ版ChatGPTならよい",
    constraints: "インストール不可ならよい",
    data: "個人情報なしならよい",
    volume: "週10件ならよい",
    budget: "無料0円ならよい",
    deliverable: "ZIP配布ならよい",
    safety: "削除は事前確認ならよい",
  };
  const condCheck = validateRequirementsCandidate(condSlots, SHARED_CFG.requirementSlots);
  assert.equal(condCheck.ok, false, "Conditional '〜ならよい' slots must be rejected");

  // R9-C03 (2): delivery channel change ("完成品をメールで届ける") must be detected
  const baseSlots = {
    users: "社内担当2名（決裁は本人）",
    os: "macOS（MacBook Pro）",
    existingTools: "Googleドライブ",
    aiEnv: "Claude Code利用中",
    constraints: "追加インストールなし",
    data: "個人情報なし・公開資料のみ",
    volume: "週3本",
    budget: "月額0円（無料枠のみ）",
    deliverable: "ZIPパッケージでローカル保存",
    safety: "元資料には書き込まない・外部送信前に確認",
  };
  assert.equal(isRequirementChangeMessage("完成品をメールで届ける。", "build", true, baseSlots), true);
  assert.equal(isRequirementChangeMessage("成果物をZIPでローカル保存します。", "build", true, baseSlots), false);

  // R9-C03 (3): review verdict must reject "この製品は動きません" and "The application is unusable."
  const passPillars =
    "[REVIEW:PASS]\n" +
    "- 機密・個人情報保護: 違反0件（全ファイルに秘密情報・個人情報の直書きなし）\n" +
    "- 非破壊・権限安全: 違反0件（元ファイルの変更・勝手な送信なし）\n" +
    "- ライセンス・版数固定: 違反0件（標準ライブラリのみ使用）\n" +
    "- 構文・実行整合性: 違反0件（構文エラーなし）\n";
  assert.equal(evaluateReviewVerdict(passPillars + "補足: この製品は動きません。").passed, false);
  assert.equal(evaluateReviewVerdict(passPillars + "Note: The application is unusable.").passed, false);

  // R9-C03 (4): Python adjacent binary operators (`return 1 + * 2`) caught while unary/unpacking pass
  const pyBadOp = runMechanicalStaticChecks(new Map([["bad_op.py", "def f():\n    return 1 + * 2\n"]]), SHARED_CFG.secrets);
  assert.ok(pyBadOp.length > 0, "return 1 + * 2 must be flagged");
  const pyGoodOp = runMechanicalStaticChecks(
    new Map([["good_op.py", "def f(*args, **kwargs):\n    return 1 + -2\n"]]),
    SHARED_CFG.secrets,
  );
  assert.equal(pyGoodOp.length, 0, `valid unary/unpacking Python must pass, got: ${pyGoodOp.join("; ")}`);

  // R9-C01: restored session with mismatched reviewedSpecHash or reviewedSpecVersion must invalidate reviewPassed
  const r9ReqHash = await sha256Hex(VALID_10_SLOTS_TEXT);
  const r9Files = [["README.md", "# Test\n"], ["app.py", "x = 1\n"]];
  const r9Map = new Map(r9Files);
  const r9Digest = await computeFilesDigestSha256(r9Map);
  const r9ZipSha = await sha256Hex(
    buildStandardZipBytes([...r9Map.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([path, content]) => ({ path, content }))),
  );
  const makeBackup = (revSpecHash, revSpecVer) => ({
    v: 4,
    stage: "done",
    parts: { oss: [], skill: [], lib: [], mcp: [] },
    flowState: {
      projectId: "proj-r9-spec-bind",
      specVersion: 2,
      approvedSpecVersion: 2,
      requirementsLocked: true,
      requirementsApprovedAt: new Date().toISOString(),
      requirementsText: VALID_10_SLOTS_TEXT,
      requirementsHash: r9ReqHash,
      explorationEvidence: {
        verified: true,
        mode: "standard_only_confirmed",
        reason: "既存標準機能のみ採用（外部OSS追加なし）",
        specHash: r9ReqHash,
        specVersion: 2,
        verifiedAt: new Date().toISOString(),
      },
      reviewPassed: true,
      reviewedDigest: r9Digest,
      reviewedZipSha256: r9ZipSha,
      reviewedSpecHash: revSpecHash,
      reviewedSpecVersion: revSpecVer,
      lastReviewStatus: "pass",
    },
    filesCount: 2,
    files: r9Files,
    chatHistory: [{ role: "user", text: "test" }],
  });
  const staleSpecRev = await validateAndBuildRestoredSession(makeBackup("0".repeat(64), 1), {
    customSlotSpecs: SHARED_CFG.requirementSlots,
  });
  assert.equal(staleSpecRev.ok, true);
  assert.equal(staleSpecRev.state.flowState.reviewPassed, false, "Stale reviewedSpecHash/Version must invalidate reviewPassed");
  const matchedSpecRev = await validateAndBuildRestoredSession(makeBackup(r9ReqHash, 2), {
    customSlotSpecs: SHARED_CFG.requirementSlots,
  });
  assert.equal(matchedSpecRev.ok, true);
  assert.equal(matchedSpecRev.state.flowState.reviewPassed, true, "Matching reviewedSpecHash/Version must preserve reviewPassed");
}

// 10. ADR-0012: Modular Build, Context Engineering & Independent Checkpoint/Resume Helpers
{
  // parseManifestTag: valid, dedup, traversal rejected
  const pm = parseManifestTag(
    '計画です\n[MANIFEST:["README.md","index.html","../evil.js","index.html","data.js"]]\n続けます'
  );
  assert.deepEqual(pm.manifest, ["README.md", "index.html", "data.js"]);
  assert.ok(!pm.cleanedText.includes("[MANIFEST:"));
  assert.ok(pm.cleanedText.includes("計画です") && pm.cleanedText.includes("続けます"));

  // extractUnclosedFileBlock: captures trailing partial code and hides raw source
  const uf = extractUnclosedFileBlock('説明文\n[FILE:data.js]\nconst items = [{ q: "途中');
  assert.deepEqual(uf.unclosedFile, { path: "data.js", content: 'const items = [{ q: "途中' });
  assert.ok(!uf.cleanedText.includes("const items"));
  assert.ok(uf.cleanedText.includes("生成途中で一時停止: data.js"));

  const ufBad = extractUnclosedFileBlock("[FILE:../../etc/passwd]\nroot:x");
  assert.equal(ufBad.unclosedFile, null);
  assert.ok(ufBad.cleanedText.includes("危険なファイルパスを遮断"));

  // mergePartialFileChunk: (a) mid-line quote split
  const mergedMidLine = mergePartialFileChunk(
    '  tip: "「分離の仕組み」と「確認テスト',
    '」が重要です"\n};'
  );
  assert.equal(mergedMidLine, '  tip: "「分離の仕組み」と「確認テスト」が重要です"\n};');

  // mergePartialFileChunk: (b) overlapping tail/head lines
  const mergedOverlap = mergePartialFileChunk(
    "line1\nline2\nline3\nline4",
    "line3\nline4\nline5\nline6"
  );
  assert.equal(mergedOverlap, "line1\nline2\nline3\nline4\nline5\nline6");

  // mergePartialFileChunk: (c) accidental full-file rewrite dedup
  const longStart = "<!DOCTYPE html>\n<html lang=\"ja\">\n<head><title>App</title></head>\n<body>\n" + "x".repeat(120);
  const fullRewrite = longStart + "\n<script>ok()</script>\n</body></html>";
  const mergedRewrite = mergePartialFileChunk(longStart, fullRewrite);
  assert.equal(mergedRewrite, fullRewrite);

  // mergePartialFileChunk: (d) clean newline join
  const mergedClean = mergePartialFileChunk("const a = 1;\n", "const b = 2;\n");
  assert.equal(mergedClean, "const a = 1;\nconst b = 2;\n");

  // mergePartialFileChunk: (e) truncated mid-line repeated prefix
  const mergedMidRepeat = mergePartialFileChunk(
    'const msg = "hello',
    'const msg = "hello world";\nconsole.log(msg);'
  );
  assert.equal(mergedMidRepeat, 'const msg = "hello world";\nconsole.log(msg);');

  // sanitizeChatHistoryText
  const cleanedHist = sanitizeChatHistoryText(
    '作成しました\n[FILE:app.js]\nconst huge = 1;\n[/FILE]\n```js\n' + "a".repeat(900) + "\n```"
  );
  assert.ok(cleanedHist.includes("生成済みファイル: app.js"));
  assert.ok(!cleanedHist.includes("const huge = 1;"));
  assert.ok(cleanedHist.includes("長文コードブロックを省略"));

  // buildFileMapSummary & buildProgressChecklist & getRemainingManifestFiles
  const filesMap = new Map([
    ["README.md", "# Demo\n使い方の説明\n"],
    ["index.html", '<!DOCTYPE html><html><body><div id="app"></div><script src="app.js"></script></body></html>'],
  ]);
  const fMap = buildFileMapSummary(filesMap, { includeFullPaths: ["index.html"] });
  assert.ok(fMap.includes("index.html") && fMap.includes("IDs: app") && fMap.includes("参照: app.js"));
  assert.ok(fMap.includes("=== 編集対象ファイル全文: index.html ==="));
  assert.ok(!fMap.includes("=== 編集対象ファイル全文: README.md ==="));

  const bp = {
    ...createCleanBuildPlan(),
    manifest: ["README.md", "index.html", "data.js", "app.js"],
    partialFile: { path: "data.js", content: "const d = [", chunks: 1 },
  };
  const cl = buildProgressChecklist(bp, filesMap);
  assert.ok(cl.includes("- [x] README.md"));
  assert.ok(cl.includes("- [~] data.js"));
  assert.ok(cl.includes("- [ ] app.js"));
  assert.deepEqual(getRemainingManifestFiles(bp, filesMap), ["data.js", "app.js"]);

  // extractTargetFilesFromReview
  const tFiles = extractTargetFilesFromReview("data.js に構文エラーがあります", new Map([
    ["README.md", "# doc"],
    ["index.html", "<html></html>"],
    ["src/data.js", "const x = 1;"],
  ]));
  assert.deepEqual(tFiles, ["src/data.js"]);

  // validateAndBuildRestoredSession buildPlan validation & building->paused normalization
  const reqHash = await sha256Hex(VALID_10_SLOTS_TEXT);
  const backupWithPlan = {
    v: 4,
    stage: "build",
    parts: { oss: [], skill: [], lib: [], mcp: [] },
    flowState: {
      projectId: "proj-adr0012-plan",
      specVersion: 1,
      approvedSpecVersion: 1,
      requirementsLocked: true,
      requirementsApprovedAt: new Date().toISOString(),
      requirementsText: VALID_10_SLOTS_TEXT,
      requirementsHash: reqHash,
      explorationEvidence: {
        verified: true,
        mode: "standard_only_confirmed",
        reason: "既存標準機能のみ採用（外部OSS追加なし）",
        specHash: reqHash,
        specVersion: 1,
        verifiedAt: new Date().toISOString(),
      },
      buildPlan: {
        manifest: ["README.md", "../bad.js", "index.html", "data.js"],
        status: "building",
        currentFile: "data.js",
        partialFile: { path: "data.js", content: "const x = [", chunks: 2 },
        lastError: "temp network",
        updatedAt: new Date().toISOString(),
      },
    },
    filesCount: 2,
    files: [...filesMap.entries()],
    chatHistory: [{ role: "user", text: "作って" }],
  };
  const restoredPlanRes = await validateAndBuildRestoredSession(backupWithPlan, {
    customSlotSpecs: SHARED_CFG.requirementSlots,
  });
  assert.equal(restoredPlanRes.ok, true);
  assert.deepEqual(restoredPlanRes.state.flowState.buildPlan.manifest, ["README.md", "index.html", "data.js"]);
  assert.equal(restoredPlanRes.state.flowState.buildPlan.status, "paused", "status='building' must normalize to 'paused'");
  assert.equal(restoredPlanRes.state.flowState.buildPlan.partialFile.path, "data.js");

  // Unsafe partialFile path must be stripped on restore
  backupWithPlan.flowState.buildPlan.partialFile.path = "../../secret.js";
  const restoredUnsafePartial = await validateAndBuildRestoredSession(backupWithPlan, {
    customSlotSpecs: SHARED_CFG.requirementSlots,
  });
  assert.equal(restoredUnsafePartial.state.flowState.buildPlan.partialFile, null);
}

// Blind test regressions: BS-32, BS-33, BS-47, BS-48
{
  // BS-32 & BS-33: sanitizeFilePath rejects absolute paths, sensitive dotfiles, and prototype-pollution segments
  assert.equal(sanitizeFilePath("/etc/shadow"), "");
  assert.equal(sanitizeFilePath(".env"), "");
  assert.equal(sanitizeFilePath(".env.local"), "");
  assert.equal(sanitizeFilePath("__proto__/evil.js"), "");
  assert.equal(sanitizeFilePath("constructor/evil.js"), "");
  assert.equal(sanitizeFilePath("prototype/evil.js"), "");
  assert.equal(sanitizeFilePath(".git/config"), "");
  assert.equal(sanitizeFilePath("./src/app.js"), "src/app.js");

  const protoBackup = {
    v: 4,
    stage: "build",
    parts: { oss: [], skill: [], lib: [], mcp: [] },
    flowState: { projectId: "proj-proto-block", specVersion: 1 },
    filesCount: 1,
    files: [["__proto__/evil.js", "x"]],
    chatHistory: [],
  };
  const protoRes = await validateAndBuildRestoredSession(protoBackup, {
    customSlotSpecs: SHARED_CFG.requirementSlots,
  });
  assert.equal(protoRes.ok, false, "__proto__/evil.js backup must be rejected");

  // BS-47: missing local <script src="./missing.js"> flagged while present file & external URL pass
  const missingScriptIssues = runMechanicalStaticChecks(
    new Map([["index.html", '<!doctype html><html><head></head><body><script src="./missing.js"></script></body></html>']]),
    SHARED_CFG.secrets,
  );
  assert.ok(
    missingScriptIssues.some((msg) => msg.includes("./missing.js")),
    `expected missing script issue, got: ${missingScriptIssues.join("; ")}`
  );
  const okScriptIssues = runMechanicalStaticChecks(
    new Map([
      ["index.html", '<!doctype html><html><head></head><body><script src="https://cdn.example/lib.js"></script><script src="./app.js"></script></body></html>'],
      ["app.js", "console.log('ok');\n"],
    ]),
    SHARED_CFG.secrets,
  );
  assert.equal(okScriptIssues.length, 0, `valid script refs must pass, got: ${okScriptIssues.join("; ")}`);

  // BS-48: computeCanonicalBrainHash matches real agente-brain.json and catches tampered copy
  const realBrain = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "agente-brain.json"), "utf8"));
  assert.equal(await computeCanonicalBrainHash(realBrain), realBrain.sourceHash);
  const tamperedBrain = { ...realBrain, customerDirectives: "TAMPERED_DIRECTIVES" };
  assert.notEqual(await computeCanonicalBrainHash(tamperedBrain), realBrain.sourceHash);
}

console.log("OK: structural_audit_suite.mjs 全構造検証・異常系テスト合格");
