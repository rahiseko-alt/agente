/**
 * LinQ 3D Crystalline Flow Pipeline v2 (Three.js ES Module)
 *
 * ソフトウェアWebGLでも確実に発光・透明ガラス質感を出すため、
 * 1) スモーククリスタルガラス（depthWrite:false + クリアコート + 二重エッジ）
 * 2) AdditiveBlending ラジアルグロースプライト（純白コア＋発光ハロー）
 * 3) 二重レーザーチューブ（高輝度コア芯＋発光シース）＆ 残像トレイル付き光パケット
 * 4) ブロック底面のボリュメトリック床面反射グロー
 * で構成する。
 */

const BLOCK_SPECS = [
  { id: "A", x: -4.6, y: 0.28, z: 0.0, icon: "🔐", label: "A: AUTH", sub: "招待JWT検証" },
  { id: "B", x: -2.3, y: 0.28, z: 0.0, icon: "📜", label: "B: CONSENT", sub: "規約同意・監査" },
  { id: "C", x:  0.0, y: 0.28, z: 0.0, icon: "🛡️", label: "C: POLICY GUARD", sub: "PII・対象外検査" },
  { id: "D", x:  2.3, y: 0.28, z: 0.0, icon: "⚡", label: "D: AI PROXY", sub: "モード・上限管理" },
  { id: "E", x:  4.6, y: 0.28, z: 0.0, icon: "📦", label: "E: REVIEW & ZIP", sub: "品質検査・納品" },
];

function createRadialGlowTexture(THREE, innerHex, midHex) {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
  g.addColorStop(0.0, "#ffffff");
  g.addColorStop(0.18, innerHex);
  g.addColorStop(0.45, midHex);
  g.addColorStop(1.0, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createFloorAuraTexture(THREE) {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(128, 128, 8, 128, 128, 124);
  g.addColorStop(0.0, "rgba(255,255,255,0.65)");
  g.addColorStop(0.35, "rgba(255,255,255,0.22)");
  g.addColorStop(1.0, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}

function createGlassBadgeTexture(THREE, icon, label, sub, accentHex = "#7dd3fc", isError = false) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 160;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const r = 22;
  ctx.beginPath();
  ctx.moveTo(r, 10);
  ctx.lineTo(canvas.width - r, 10);
  ctx.quadraticCurveTo(canvas.width - 10, 10, canvas.width - 10, r);
  ctx.lineTo(canvas.width - 10, canvas.height - r);
  ctx.quadraticCurveTo(canvas.width - 10, canvas.height - 10, canvas.width - r, canvas.height - 10);
  ctx.lineTo(r, canvas.height - 10);
  ctx.quadraticCurveTo(10, canvas.height - 10, 10, canvas.height - r);
  ctx.lineTo(10, r);
  ctx.quadraticCurveTo(10, 10, r, 10);
  ctx.closePath();

  const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  if (isError) {
    grad.addColorStop(0, "rgba(95, 16, 24, 0.78)");
    grad.addColorStop(1, "rgba(32, 8, 14, 0.88)");
  } else {
    grad.addColorStop(0, "rgba(16, 30, 58, 0.72)");
    grad.addColorStop(1, "rgba(7, 14, 30, 0.84)");
  }
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.lineWidth = 2.5;
  ctx.strokeStyle = isError ? "rgba(252, 165, 165, 0.78)" : "rgba(147, 197, 253, 0.45)";
  ctx.stroke();

  // Subtle top highlight line
  ctx.beginPath();
  ctx.moveTo(30, 13);
  ctx.lineTo(canvas.width - 30, 13);
  ctx.strokeStyle = isError ? "rgba(254, 202, 202, 0.45)" : "rgba(224, 242, 254, 0.45)";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.font = "50px system-ui, Apple Color Emoji, Segoe UI Emoji, sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#ffffff";
  ctx.fillText(icon, 30, 78);

  ctx.font = "700 32px system-ui, -apple-system, sans-serif";
  ctx.fillStyle = isError ? "#fecaca" : "#f8fafc";
  ctx.fillText(label, 102, 58);

  ctx.font = "500 23px system-ui, -apple-system, sans-serif";
  ctx.fillStyle = isError ? "#fca5a5" : accentHex;
  ctx.fillText(sub, 102, 110);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createFlowPipeline3D(THREE, RoundedBoxGeometry) {
  const group = new THREE.Group();
  group.visible = false;

  const glowCyanTex = createRadialGlowTexture(THREE, "rgba(103,232,249,0.92)", "rgba(34,211,238,0.28)");
  const glowEmeraldTex = createRadialGlowTexture(THREE, "rgba(110,231,183,0.92)", "rgba(16,185,129,0.28)");
  const glowRedTex = createRadialGlowTexture(THREE, "rgba(252,165,165,0.95)", "rgba(239,68,68,0.34)");
  const floorAuraTex = createFloorAuraTexture(THREE);

  const blockGeo = new RoundedBoxGeometry(1.76, 0.48, 1.44, 6, 0.14);
  const blockEdgeGeo = new THREE.EdgesGeometry(blockGeo, 20);
  const sphereGeo = new THREE.SphereGeometry(0.068, 20, 20);
  const packetCoreGeo = new THREE.SphereGeometry(0.055, 16, 16);
  const errorBoxGeo = new RoundedBoxGeometry(1.68, 0.48, 1.36, 6, 0.14);
  const errorEdgeGeo = new THREE.EdgesGeometry(errorBoxGeo, 20);
  const auraGeo = new THREE.PlaneGeometry(2.35, 1.95);

  const blocks = {};
  const interPipes = [];
  const errorPipes = {};
  const flowPackets = [];

  // 1. 5 Smoke-Crystal Glass Blocks (A -> E) + Luminous Internal 3-Step Nodes
  for (let idx = 0; idx < BLOCK_SPECS.length; idx++) {
    const spec = BLOCK_SPECS[idx];
    const bGroup = new THREE.Group();
    bGroup.position.set(spec.x, spec.y, spec.z);

    // Floor reflection aura underneath block
    const auraMat = new THREE.MeshBasicMaterial({
      map: floorAuraTex,
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const auraMesh = new THREE.Mesh(auraGeo, auraMat);
    auraMesh.rotation.x = -Math.PI / 2;
    auraMesh.position.y = -0.38;
    bGroup.add(auraMesh);

    // Smoked translucent glass shell (depthWrite: false so internal glowing spheres shine through)
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x0b1a36,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.22,
      roughness: 0.08,
      metalness: 0.18,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    const boxMesh = new THREE.Mesh(blockGeo, glassMat);
    boxMesh.renderOrder = 2;
    bGroup.add(boxMesh);

    const edgeMat = new THREE.LineBasicMaterial({
      color: 0xbae6fd,
      transparent: true,
      opacity: 0.72,
    });
    bGroup.add(new THREE.LineSegments(blockEdgeGeo, edgeMat));

    // Internal 3 glowing nodes + dual-layer luminous curve
    const nodeLocalPositions = [
      new THREE.Vector3(-0.56, 0.0, 0.24),
      new THREE.Vector3(0.0, 0.02, -0.24),
      new THREE.Vector3(0.56, 0.0, 0.18),
    ];
    const stepSpheres = [];
    for (const pos of nodeLocalPositions) {
      const coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      const coreMesh = new THREE.Mesh(sphereGeo, coreMat);
      coreMesh.position.copy(pos);
      bGroup.add(coreMesh);

      const haloMat = new THREE.SpriteMaterial({
        map: glowCyanTex,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const halo = new THREE.Sprite(haloMat);
      halo.position.copy(pos);
      halo.scale.set(0.52, 0.52, 1);
      bGroup.add(halo);

      stepSpheres.push({ mesh: coreMesh, mat: coreMat, halo, haloMat });
    }

    const internalCurve = new THREE.CatmullRomCurve3([
      nodeLocalPositions[0],
      new THREE.Vector3(-0.28, 0.02, -0.06),
      nodeLocalPositions[1],
      new THREE.Vector3(0.28, 0.02, 0.02),
      nodeLocalPositions[2],
    ]);
    const internalCoreGeo = new THREE.TubeGeometry(internalCurve, 28, 0.015, 8, false);
    const internalCoreMat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.95 });
    bGroup.add(new THREE.Mesh(internalCoreGeo, internalCoreMat));

    const internalSheathGeo = new THREE.TubeGeometry(internalCurve, 28, 0.042, 8, false);
    const internalSheathMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.35,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    bGroup.add(new THREE.Mesh(internalSheathGeo, internalSheathMat));

    // Floating VisionOS Glass Badge above block
    const badgeTex = createGlassBadgeTexture(THREE, spec.icon, spec.label, spec.sub);
    const badgeMat = new THREE.SpriteMaterial({ map: badgeTex, transparent: true, depthWrite: false });
    const badge = new THREE.Sprite(badgeMat);
    badge.position.set(0, 0.82, 0);
    badge.scale.set(1.62, 0.51, 1);
    bGroup.add(badge);

    group.add(bGroup);
    blocks[spec.id] = {
      spec,
      group: bGroup,
      auraMat,
      glassMat,
      edgeMat,
      stepSpheres,
      internalCoreMat,
      internalSheathMat,
    };
  }

  // 2. Dual-layer Luminous Energy Beams between Blocks (A->B->C->D->E)
  for (let i = 0; i < BLOCK_SPECS.length - 1; i++) {
    const a = BLOCK_SPECS[i];
    const b = BLOCK_SPECS[i + 1];
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(a.x + 0.86, a.y, a.z),
      new THREE.Vector3((a.x + b.x) * 0.5, a.y, 0.0),
      new THREE.Vector3(b.x - 0.86, b.y, b.z),
    ]);

    const coreMat = new THREE.MeshBasicMaterial({ color: 0xecfeff, transparent: true, opacity: 0.92 });
    group.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.022, 8, false), coreMat));

    const sheathMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    group.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.072, 10, false), sheathMat));

    // Animated glowing packets with additive halo
    for (let k = 0; k < 2; k++) {
      const pMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      const pMesh = new THREE.Mesh(packetCoreGeo, pMat);
      const hMat = new THREE.SpriteMaterial({
        map: glowCyanTex,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const hSprite = new THREE.Sprite(hMat);
      hSprite.scale.set(0.45, 0.45, 1);
      pMesh.add(hSprite);
      group.add(pMesh);
      flowPackets.push({ curve, mesh: pMesh, hMat, t: k * 0.5, speed: 0.52, pipeIndex: i });
    }
    interPipes.push({ coreMat, sheathMat });
  }

  // 3. Lower Smoked-Ruby ERROR Glass Block + Glowing Drop Tubes
  const errPos = new THREE.Vector3(1.15, -1.42, 1.55);
  const errorGroup = new THREE.Group();
  errorGroup.position.copy(errPos);

  const errAuraMat = new THREE.MeshBasicMaterial({
    map: floorAuraTex,
    color: 0xef4444,
    transparent: true,
    opacity: 0.25,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const errAura = new THREE.Mesh(auraGeo, errAuraMat);
  errAura.rotation.x = -Math.PI / 2;
  errAura.position.y = -0.36;
  errorGroup.add(errAura);

  const errorGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x450a0a,
    emissive: 0xdc2626,
    emissiveIntensity: 0.35,
    roughness: 0.1,
    metalness: 0.15,
    clearcoat: 1.0,
    transparent: true,
    opacity: 0.48,
    depthWrite: false,
  });
  const errMesh = new THREE.Mesh(errorBoxGeo, errorGlassMat);
  errMesh.renderOrder = 2;
  errorGroup.add(errMesh);

  const errorEdgeMat = new THREE.LineBasicMaterial({ color: 0xfca5a5, transparent: true, opacity: 0.85 });
  errorGroup.add(new THREE.LineSegments(errorEdgeGeo, errorEdgeMat));

  // Inner glowing crimson core inside ERROR block
  const errInnerMat = new THREE.SpriteMaterial({
    map: glowRedTex,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const errInnerGlow = new THREE.Sprite(errInnerMat);
  errInnerGlow.scale.set(1.25, 1.25, 1);
  errorGroup.add(errInnerGlow);

  const errBadgeMat = new THREE.SpriteMaterial({
    map: createGlassBadgeTexture(THREE, "⚠️", "ERROR BLOCK", "安全停止・遮断", "#fca5a5", true),
    transparent: true,
    depthWrite: false,
  });
  const errBadge = new THREE.Sprite(errBadgeMat);
  errBadge.position.set(0, 0.74, 0);
  errBadge.scale.set(1.62, 0.51, 1);
  errorGroup.add(errBadge);
  group.add(errorGroup);

  const errPacketMesh = new THREE.Mesh(packetCoreGeo, new THREE.MeshBasicMaterial({ color: 0xffffff }));
  const errPacketHalo = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowRedTex,
      transparent: true,
      opacity: 1.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  errPacketHalo.scale.set(0.55, 0.55, 1);
  errPacketMesh.add(errPacketHalo);
  errPacketMesh.visible = false;
  group.add(errPacketMesh);

  for (const spec of BLOCK_SPECS) {
    const start = new THREE.Vector3(spec.x, spec.y - 0.22, spec.z + 0.15);
    const mid1 = new THREE.Vector3(spec.x, -0.78, 0.58);
    const mid2 = new THREE.Vector3(errPos.x + (spec.x - errPos.x) * 0.22, -1.14, errPos.z - 0.15);
    const end = new THREE.Vector3(errPos.x + Math.max(-0.42, Math.min(0.42, (spec.x - errPos.x) * 0.12)), errPos.y + 0.22, errPos.z);
    const curve = new THREE.CatmullRomCurve3([start, mid1, mid2, end]);

    const isPrimary = spec.id === "C" || spec.id === "D";
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xfecaca,
      transparent: true,
      opacity: isPrimary ? 0.25 : 0.05,
    });
    group.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.016, 8, false), coreMat));

    const sheathMat = new THREE.MeshBasicMaterial({
      color: 0xf87171,
      transparent: true,
      opacity: isPrimary ? 0.22 : 0.04,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    group.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.056, 8, false), sheathMat));

    errorPipes[spec.id] = { curve, coreMat, sheathMat, isPrimary };
  }

  let state = {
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
      const isUnreached = state.errorBlock && i > errIdx;

      b.group.position.y = b.spec.y + Math.sin(t * 1.4 + i * 0.8) * 0.032;

      if (isErr) {
        b.glassMat.color.setHex(0x450a0a);
        b.glassMat.emissive.setHex(0xef4444);
        b.glassMat.emissiveIntensity = 0.55 + Math.sin(t * 5) * 0.18;
        b.glassMat.opacity = 0.46;
        b.edgeMat.color.setHex(0xfca5a5);
        b.edgeMat.opacity = 0.95;
        b.auraMat.color.setHex(0xef4444);
        b.auraMat.opacity = 0.45;
        b.internalCoreMat.color.setHex(0xfecaca);
        b.internalSheathMat.color.setHex(0xef4444);
        b.internalSheathMat.opacity = 0.65;
      } else if (isPassed) {
        b.glassMat.color.setHex(0x062c2b);
        b.glassMat.emissive.setHex(0x10b981);
        b.glassMat.emissiveIntensity = 0.30;
        b.glassMat.opacity = 0.36;
        b.edgeMat.color.setHex(0x6ee7b7);
        b.edgeMat.opacity = 0.85;
        b.auraMat.color.setHex(0x10b981);
        b.auraMat.opacity = 0.30;
        b.internalCoreMat.color.setHex(0xd1fae5);
        b.internalSheathMat.color.setHex(0x34d399);
        b.internalSheathMat.opacity = 0.55;
      } else if (isUnreached) {
        b.glassMat.color.setHex(0x090f1e);
        b.glassMat.emissive.setHex(0x0f172a);
        b.glassMat.emissiveIntensity = 0.06;
        b.glassMat.opacity = 0.18;
        b.edgeMat.color.setHex(0x475569);
        b.edgeMat.opacity = 0.25;
        b.auraMat.opacity = 0.04;
        b.internalCoreMat.color.setHex(0x334155);
        b.internalSheathMat.opacity = 0.08;
      } else {
        b.glassMat.color.setHex(0x0b1a36);
        b.glassMat.emissive.setHex(0x0ea5e9);
        b.glassMat.emissiveIntensity = 0.26;
        b.glassMat.opacity = 0.34;
        b.edgeMat.color.setHex(0xbae6fd);
        b.edgeMat.opacity = 0.72;
        b.auraMat.color.setHex(0x38bdf8);
        b.auraMat.opacity = 0.24;
        b.internalCoreMat.color.setHex(0xe0f2fe);
        b.internalSheathMat.color.setHex(0x38bdf8);
        b.internalSheathMat.opacity = 0.42;
      }

      b.stepSpheres.forEach((sp, sIdx) => {
        const stepNum = sIdx + 1;
        if (isErr && state.errorStep === stepNum) {
          sp.haloMat.map = glowRedTex;
          sp.haloMat.opacity = 1.0;
          const pulse = 0.78 + Math.sin(t * 7) * 0.16;
          sp.halo.scale.set(pulse, pulse, 1);
          sp.mesh.scale.setScalar(1.35);
        } else if (isUnreached || (isErr && state.errorStep && stepNum > state.errorStep)) {
          sp.haloMat.opacity = 0.12;
          sp.halo.scale.set(0.32, 0.32, 1);
          sp.mesh.scale.setScalar(0.75);
        } else if (isPassed || (isErr && stepNum < (state.errorStep || 4))) {
          sp.haloMat.map = glowEmeraldTex;
          sp.haloMat.opacity = 0.95;
          sp.halo.scale.set(0.56, 0.56, 1);
          sp.mesh.scale.setScalar(1.1);
        } else {
          sp.haloMat.map = glowCyanTex;
          sp.haloMat.opacity = 0.9;
          sp.halo.scale.set(0.52, 0.52, 1);
          sp.mesh.scale.setScalar(1.0);
        }
      });
    }

    interPipes.forEach((p, idx) => {
      const blocked = state.errorBlock && idx >= errIdx;
      p.coreMat.color.setHex(blocked ? 0x334155 : 0xecfeff);
      p.coreMat.opacity = blocked ? 0.15 : 0.95;
      p.sheathMat.color.setHex(blocked ? 0x1e293b : 0x34d399);
      p.sheathMat.opacity = blocked ? 0.08 : 0.52;
    });

    for (const pk of flowPackets) {
      const blocked = state.errorBlock && pk.pipeIndex >= errIdx;
      if (blocked) { pk.mesh.visible = false; continue; }
      pk.mesh.visible = true;
      pk.t = (pk.t + dt * pk.speed) % 1;
      pk.mesh.position.copy(pk.curve.getPointAt(pk.t));
      pk.hMat.map = state.errorBlock ? glowCyanTex : glowEmeraldTex;
    }

    for (const id of blockOrder) {
      const ep = errorPipes[id];
      const activeErr = state.errorBlock === id;
      ep.coreMat.opacity = activeErr ? 0.96 : ep.isPrimary && !state.errorBlock ? 0.25 : 0.04;
      ep.sheathMat.opacity = activeErr ? 0.72 : ep.isPrimary && !state.errorBlock ? 0.20 : 0.03;
    }

    if (state.errorBlock && errorPipes[state.errorBlock]) {
      const ep = errorPipes[state.errorBlock];
      state.errPacketT = (state.errPacketT + dt * 0.85) % 1;
      errPacketMesh.visible = true;
      errPacketMesh.position.copy(ep.curve.getPointAt(state.errPacketT));
      errorGlassMat.emissiveIntensity = 0.68 + Math.sin(t * 5) * 0.22;
      errInnerMat.opacity = 0.95;
      errAuraMat.opacity = 0.52;
      errorGroup.position.y = errPos.y + Math.sin(t * 3) * 0.04;
    } else {
      errPacketMesh.visible = false;
      errorGlassMat.emissiveIntensity = 0.24;
      errInnerMat.opacity = 0.45;
      errAuraMat.opacity = 0.18;
      errorGroup.position.y = errPos.y;
    }
  }

  return { group, setStatus, update };
}
