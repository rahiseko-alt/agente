/**
 * LinQ 3D Crystalline Flow Pipeline (Three.js ES Module)
 *
 * 画像コンセプト（VisionOS / ガラスブロック A〜E × 内部3ステップ発光球＋チューブ × 下層 ERROR ブロック分岐）を
 * Three.js のリアルタイム 3D 空間（MeshPhysicalMaterial + UnrealBloomPass）として構築する。
 */

const BLOCK_SPECS = [
  { id: "A", x: -4.6, y: 0.25, z: 0.0, icon: "🔐", label: "A: AUTH", sub: "招待JWT検証" },
  { id: "B", x: -2.3, y: 0.25, z: 0.0, icon: "📜", label: "B: CONSENT", sub: "規約同意・監査" },
  { id: "C", x:  0.0, y: 0.25, z: 0.0, icon: "🛡️", label: "C: POLICY GUARD", sub: "PII・対象外検査" },
  { id: "D", x:  2.3, y: 0.25, z: 0.0, icon: "⚡", label: "D: AI PROXY", sub: "モード・上限管理" },
  { id: "E", x:  4.6, y: 0.25, z: 0.0, icon: "📦", label: "E: REVIEW & ZIP", sub: "品質検査・納品" },
];

function createGlassBadgeTexture(THREE, icon, label, sub, accentHex = "#7dd3fc", isError = false) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 176;
  const ctx = canvas.getContext("2d");

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Rounded glass pill
  const r = 24;
  ctx.beginPath();
  ctx.moveTo(r, 8);
  ctx.lineTo(canvas.width - r, 8);
  ctx.quadraticCurveTo(canvas.width - 8, 8, canvas.width - 8, r);
  ctx.lineTo(canvas.width - 8, canvas.height - r);
  ctx.quadraticCurveTo(canvas.width - 8, canvas.height - 8, canvas.width - r, canvas.height - 8);
  ctx.lineTo(r, canvas.height - 8);
  ctx.quadraticCurveTo(8, canvas.height - 8, 8, canvas.height - r);
  ctx.lineTo(8, r);
  ctx.quadraticCurveTo(8, 8, r, 8);
  ctx.closePath();

  const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  if (isError) {
    grad.addColorStop(0, "rgba(127, 29, 29, 0.88)");
    grad.addColorStop(1, "rgba(45, 10, 16, 0.92)");
  } else {
    grad.addColorStop(0, "rgba(18, 34, 66, 0.85)");
    grad.addColorStop(1, "rgba(8, 16, 36, 0.90)");
  }
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.lineWidth = 3;
  ctx.strokeStyle = isError ? "rgba(248, 113, 113, 0.85)" : "rgba(125, 211, 252, 0.55)";
  ctx.stroke();

  // Icon
  ctx.font = "54px system-ui, Apple Color Emoji, Segoe UI Emoji, sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#ffffff";
  ctx.fillText(icon, 32, 74);

  // Main label
  ctx.font = "700 34px system-ui, -apple-system, sans-serif";
  ctx.fillStyle = isError ? "#fecaca" : "#ffffff";
  ctx.fillText(label, 106, 62);

  // Sub label
  ctx.font = "600 24px system-ui, -apple-system, sans-serif";
  ctx.fillStyle = isError ? "#fca5a5" : accentHex;
  ctx.fillText(sub, 106, 118);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createFlowPipeline3D(THREE, RoundedBoxGeometry) {
  const group = new THREE.Group();
  group.visible = false;

  const blockGeo = new RoundedBoxGeometry(1.74, 0.54, 1.44, 5, 0.14);
  const blockEdgeGeo = new THREE.EdgesGeometry(blockGeo, 24);
  const sphereGeo = new THREE.SphereGeometry(0.085, 20, 20);
  const packetGeo = new THREE.SphereGeometry(0.075, 16, 16);
  const errorBoxGeo = new RoundedBoxGeometry(1.65, 0.52, 1.35, 5, 0.14);
  const errorEdgeGeo = new THREE.EdgesGeometry(errorBoxGeo, 24);

  const blocks = {};
  const interPipes = [];
  const errorPipes = {};
  const flowPackets = [];

  // 1. Build 5 Translucent Crystalline Blocks (A -> E) + Internal 3-Step Flow
  for (let idx = 0; idx < BLOCK_SPECS.length; idx++) {
    const spec = BLOCK_SPECS[idx];
    const bGroup = new THREE.Group();
    bGroup.position.set(spec.x, spec.y, spec.z);

    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x1e3a8a,
      emissive: 0x0c4a6e,
      emissiveIntensity: 0.35,
      roughness: 0.14,
      metalness: 0.08,
      transmission: 0.52,
      ior: 1.45,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      transparent: true,
      opacity: 0.64,
    });
    const boxMesh = new THREE.Mesh(blockGeo, glassMat);
    bGroup.add(boxMesh);

    const edgeMat = new THREE.LineBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.55,
    });
    bGroup.add(new THREE.LineSegments(blockEdgeGeo, edgeMat));

    // Internal 3 glowing nodes + curved luminous tubes inside the glass block
    const nodeLocalPositions = [
      new THREE.Vector3(-0.56, 0.02, 0.22),
      new THREE.Vector3(0.0, 0.04, -0.22),
      new THREE.Vector3(0.56, 0.02, 0.18),
    ];
    const stepSpheres = [];
    for (const pos of nodeLocalPositions) {
      const sMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
      const sMesh = new THREE.Mesh(sphereGeo, sMat);
      sMesh.position.copy(pos);
      bGroup.add(sMesh);
      stepSpheres.push({ mesh: sMesh, mat: sMat });
    }

    const internalCurve = new THREE.CatmullRomCurve3([
      nodeLocalPositions[0],
      new THREE.Vector3(-0.28, 0.06, -0.05),
      nodeLocalPositions[1],
      new THREE.Vector3(0.28, 0.06, 0.02),
      nodeLocalPositions[2],
    ]);
    const internalTubeGeo = new THREE.TubeGeometry(internalCurve, 28, 0.024, 8, false);
    const internalTubeMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.85,
    });
    bGroup.add(new THREE.Mesh(internalTubeGeo, internalTubeMat));

    // Floating Glass Badge above the block
    const badgeTex = createGlassBadgeTexture(THREE, spec.icon, spec.label, spec.sub);
    const badgeMat = new THREE.SpriteMaterial({ map: badgeTex, transparent: true, depthWrite: false });
    const badge = new THREE.Sprite(badgeMat);
    badge.position.set(0, 0.78, 0);
    badge.scale.set(1.65, 0.56, 1);
    bGroup.add(badge);

    group.add(bGroup);
    blocks[spec.id] = {
      spec,
      group: bGroup,
      glassMat,
      edgeMat,
      stepSpheres,
      internalTubeMat,
      badge,
    };
  }

  // 2. Inter-block Luminous Energy Beams (A->B->C->D->E)
  for (let i = 0; i < BLOCK_SPECS.length - 1; i++) {
    const a = BLOCK_SPECS[i];
    const b = BLOCK_SPECS[i + 1];
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(a.x + 0.82, a.y, a.z),
      new THREE.Vector3((a.x + b.x) * 0.5, a.y, 0.0),
      new THREE.Vector3(b.x - 0.82, b.y, b.z),
    ]);
    const tubeGeo = new THREE.TubeGeometry(curve, 16, 0.042, 10, false);
    const tubeMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.72,
    });
    const mesh = new THREE.Mesh(tubeGeo, tubeMat);
    group.add(mesh);

    // 2 animated packets per pipe
    for (let k = 0; k < 2; k++) {
      const pMat = new THREE.MeshBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.95 });
      const pMesh = new THREE.Mesh(packetGeo, pMat);
      group.add(pMesh);
      flowPackets.push({ curve, mesh: pMesh, mat: pMat, t: k * 0.5, speed: 0.45, pipeIndex: i, isError: false });
    }
    interPipes.push({ from: a.id, to: b.id, curve, mat: tubeMat });
  }

  // 3. Lower Crimson ERROR Crystalline Block + Drop Tubes from Blocks A..E
  const errPos = new THREE.Vector3(1.15, -1.45, 1.55);
  const errorGroup = new THREE.Group();
  errorGroup.position.copy(errPos);

  const errorGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x991b1b,
    emissive: 0xef4444,
    emissiveIntensity: 0.45,
    roughness: 0.16,
    metalness: 0.1,
    transmission: 0.45,
    ior: 1.45,
    clearcoat: 1.0,
    transparent: true,
    opacity: 0.78,
  });
  errorGroup.add(new THREE.Mesh(errorBoxGeo, errorGlassMat));

  const errorEdgeMat = new THREE.LineBasicMaterial({ color: 0xf87171, transparent: true, opacity: 0.85 });
  errorGroup.add(new THREE.LineSegments(errorEdgeGeo, errorEdgeMat));

  const errBadgeMat = new THREE.SpriteMaterial({
    map: createGlassBadgeTexture(THREE, "⚠️", "ERROR BLOCK", "安全停止・遮断", "#fca5a5", true),
    transparent: true,
    depthWrite: false,
  });
  const errBadge = new THREE.Sprite(errBadgeMat);
  errBadge.position.set(0, 0.72, 0);
  errBadge.scale.set(1.65, 0.56, 1);
  errorGroup.add(errBadge);
  group.add(errorGroup);

  const errPacketMat = new THREE.MeshBasicMaterial({ color: 0xf87171, transparent: true, opacity: 0 });
  const errPacketMesh = new THREE.Mesh(packetGeo, errPacketMat);
  errPacketMesh.visible = false;
  group.add(errPacketMesh);

  for (const spec of BLOCK_SPECS) {
    const start = new THREE.Vector3(spec.x, spec.y - 0.25, spec.z + 0.15);
    const mid1 = new THREE.Vector3(spec.x, -0.78, 0.55);
    const mid2 = new THREE.Vector3(errPos.x + (spec.x - errPos.x) * 0.22, -1.15, errPos.z - 0.15);
    const end = new THREE.Vector3(errPos.x + Math.max(-0.45, Math.min(0.45, (spec.x - errPos.x) * 0.12)), errPos.y + 0.26, errPos.z);
    const curve = new THREE.CatmullRomCurve3([start, mid1, mid2, end]);
    const tubeGeo = new THREE.TubeGeometry(curve, 24, 0.032, 8, false);
    const isPrimary = spec.id === "C" || spec.id === "D";
    const tubeMat = new THREE.MeshBasicMaterial({
      color: 0xf87171,
      transparent: true,
      opacity: isPrimary ? 0.34 : 0.08,
    });
    const mesh = new THREE.Mesh(tubeGeo, tubeMat);
    group.add(mesh);
    errorPipes[spec.id] = { curve, mat: tubeMat, mesh, isPrimary };
  }

  // Runtime status state
  let state = {
    scenario: "ok", // "ok" | "error"
    activeBlock: "E",
    activeStep: 3,
    passedBlocks: new Set(["A", "B", "C", "D", "E"]),
    errorBlock: null,
    errorStep: null,
    errorTitle: "ERROR BLOCK",
    errorSub: "安全停止・遮断",
    errPacketT: 0,
  };

  function setStatus(next = {}) {
    const passed = Array.isArray(next.passedBlocks) ? new Set(next.passedBlocks) : new Set();
    state = {
      scenario: next.errorBlock ? "error" : "ok",
      activeBlock: next.activeBlock || "E",
      activeStep: Number(next.activeStep || 3),
      passedBlocks: passed,
      errorBlock: next.errorBlock || null,
      errorStep: next.errorStep ? Number(next.errorStep) : null,
      errorTitle: next.errorTitle || "ERROR BLOCK",
      errorSub: next.errorSub || "安全停止・遮断",
      errPacketT: 0,
    };
    const tex = createGlassBadgeTexture(THREE, "⚠️", state.errorTitle, state.errorSub, "#fca5a5", true);
    if (errBadgeMat.map) errBadgeMat.map.dispose();
    errBadgeMat.map = tex;
    errBadgeMat.needsUpdate = true;
  }

  function update(dt, t) {
    if (!group.visible) return;

    const blockOrder = ["A", "B", "C", "D", "E"];
    const errIdx = state.errorBlock ? blockOrder.indexOf(state.errorBlock) : 99;
    const actIdx = blockOrder.indexOf(state.activeBlock);

    for (let i = 0; i < blockOrder.length; i++) {
      const id = blockOrder[i];
      const b = blocks[id];
      const isErr = state.errorBlock === id;
      const isPassed = state.passedBlocks.has(id) || (!state.errorBlock && i <= actIdx);
      const isActive = !state.errorBlock && state.activeBlock === id;
      const isUnreached = state.errorBlock && i > errIdx;

      b.group.position.y = b.spec.y + Math.sin(t * 1.4 + i * 0.8) * 0.035;

      if (isErr) {
        b.glassMat.color.setHex(0x991b1b);
        b.glassMat.emissive.setHex(0xef4444);
        b.glassMat.emissiveIntensity = 0.65 + Math.sin(t * 5) * 0.2;
        b.glassMat.opacity = 0.78;
        b.edgeMat.color.setHex(0xf87171);
        b.edgeMat.opacity = 0.95;
        b.internalTubeMat.color.setHex(0xf87171);
      } else if (isPassed) {
        b.glassMat.color.setHex(0x065f46);
        b.glassMat.emissive.setHex(0x10b981);
        b.glassMat.emissiveIntensity = isActive ? 0.55 : 0.36;
        b.glassMat.opacity = 0.68;
        b.edgeMat.color.setHex(0x34d399);
        b.edgeMat.opacity = 0.82;
        b.internalTubeMat.color.setHex(0x34d399);
      } else if (isUnreached) {
        b.glassMat.color.setHex(0x0f172a);
        b.glassMat.emissive.setHex(0x0f172a);
        b.glassMat.emissiveIntensity = 0.1;
        b.glassMat.opacity = 0.28;
        b.edgeMat.color.setHex(0x475569);
        b.edgeMat.opacity = 0.25;
        b.internalTubeMat.color.setHex(0x334155);
      } else {
        b.glassMat.color.setHex(0x1e3a8a);
        b.glassMat.emissive.setHex(0x0284c7);
        b.glassMat.emissiveIntensity = 0.42;
        b.glassMat.opacity = 0.65;
        b.edgeMat.color.setHex(0x7dd3fc);
        b.edgeMat.opacity = 0.65;
        b.internalTubeMat.color.setHex(0x38bdf8);
      }

      // Highlight individual step spheres inside the block
      b.stepSpheres.forEach((sp, sIdx) => {
        const stepNum = sIdx + 1;
        if (isErr && state.errorStep === stepNum) {
          sp.mat.color.setHex(0xf87171);
          sp.mesh.scale.setScalar(1.35 + Math.sin(t * 7) * 0.2);
        } else if (isErr && state.errorStep && stepNum > state.errorStep) {
          sp.mat.color.setHex(0x475569);
          sp.mesh.scale.setScalar(0.8);
        } else if (isPassed || (isErr && stepNum < (state.errorStep || 4))) {
          sp.mat.color.setHex(0x34d399);
          sp.mesh.scale.setScalar(1.1);
        } else if (isUnreached) {
          sp.mat.color.setHex(0x334155);
          sp.mesh.scale.setScalar(0.8);
        } else {
          sp.mat.color.setHex(0x38bdf8);
          sp.mesh.scale.setScalar(1.05);
        }
      });
    }

    // Update inter-block pipes & packets
    interPipes.forEach((p, idx) => {
      const blockedBefore = state.errorBlock && idx >= errIdx;
      p.mat.color.setHex(blockedBefore ? 0x334155 : 0x34d399);
      p.mat.opacity = blockedBefore ? 0.16 : 0.85;
    });

    for (const pk of flowPackets) {
      const blocked = state.errorBlock && pk.pipeIndex >= errIdx;
      if (blocked) {
        pk.mesh.visible = false;
        continue;
      }
      pk.mesh.visible = true;
      pk.t = (pk.t + dt * pk.speed) % 1;
      pk.mesh.position.copy(pk.curve.getPointAt(pk.t));
      pk.mat.color.setHex(state.errorBlock ? 0x38bdf8 : 0x6ee7b7);
    }

    // Update error pipes & crimson ERROR block
    for (const id of blockOrder) {
      const ep = errorPipes[id];
      const activeErr = state.errorBlock === id;
      ep.mat.opacity = activeErr ? 0.92 : ep.isPrimary && !state.errorBlock ? 0.28 : 0.06;
      ep.mat.color.setHex(activeErr ? 0xff4d4f : 0xf87171);
    }

    if (state.errorBlock && errorPipes[state.errorBlock]) {
      const ep = errorPipes[state.errorBlock];
      state.errPacketT = (state.errPacketT + dt * 0.75) % 1;
      errPacketMesh.visible = true;
      errPacketMesh.position.copy(ep.curve.getPointAt(state.errPacketT));
      errPacketMat.opacity = 1.0;
      errorGlassMat.emissiveIntensity = 0.85 + Math.sin(t * 5) * 0.25;
      errorGroup.position.y = errPos.y + Math.sin(t * 3) * 0.04;
    } else {
      errPacketMesh.visible = false;
      errorGlassMat.emissiveIntensity = 0.35;
      errorGroup.position.y = errPos.y;
    }
  }

  return {
    group,
    setStatus,
    update,
  };
}
