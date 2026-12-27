/**
 * LinQ 3D WebGL Crystalline Studio Engine (ES Module).
 *
 * Designed for crystal-clear non-engineer legibility across Desktop & Mobile:
 *   1. Viewport-Safe Auto-Framing: uses Three.js camera.setViewOffset() centered on the open 3D area
 *      (accounting for #chatStage, .topbar, and bottom HUD / #demoGuidePanel) + mathematical frustum
 *      auto-fit distance so cubes never clip or hide behind panels.
 *   2. Sticky User Camera: user orbit (drag / 1-finger), pan (right-drag / Shift+drag / 2-finger),
 *      and zoom (wheel / pinch) persist across all stage transitions and NEVER snap back unless
 *      resetUserCamera() is explicitly invoked.
 *   3. Plain-Japanese High-Contrast Cube Cards: crisp navy "✓ 採用" vs crimson "✕ 除外" cards,
 *      clean separation in Stage 4 (計画), dissolution of excluded cubes in Stages 5–8, and a
 *      non-overlapping 3×2×2 crystalline monolith assembly.
 */

import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

export const STAGE_META = {
  hearing: {
    idx: 0,
    badge: "1. ヒアリング",
    title: "1. ヒアリング — 困りごとをそのまま聞く",
    sub: "専門用語は不要です。左のチャットで「やりたいこと・困っている作業」を教えてください",
  },
  requirements: {
    idx: 1,
    badge: "2. 要件定義",
    title: "2. 要件定義 — 事故を防ぐ「10の約束」を固める",
    sub: "誰が使うか・予算上限・AIに勝手にさせない範囲など10項目を確定し、骨格をロックします",
  },
  explore: {
    idx: 2,
    badge: "3. 探索",
    title: "3. 探索 — 使える公式連携・安全部品を集める",
    sub: "ゼロから作らず、Googleドライブ連携や実績ある安全な部品キューブを並べて比較します",
  },
  plan: {
    idx: 3,
    badge: "4. 計画",
    title: "4. 計画 — 安全な部品（青）を残し、危険な動作（赤）を除外",
    sub: "採用する青いキューブと、事故防止のため切り離す赤い「✕除外」キューブを選別しています",
  },
  build: {
    idx: 4,
    badge: "5. 構築",
    title: "5. 構築 — 採用した部品だけを中央コアへ合体",
    sub: "除外された赤キューブを廃棄し、承認済みの安全な部品だけで専用AIを組み上げています",
  },
  review: {
    idx: 5,
    badge: "6. レビュー",
    title: "6. レビュー — 作ったAIとは「別のAI」が外周から二重検査",
    sub: "2本の検査リングが回り、約束違反・情報漏えい・設定ミスを第三者視点で検査しています",
  },
  debug: {
    idx: 6,
    badge: "7. デバッグ",
    title: "7. デバッグ — 緑のスキャン光でエラー（赤点）を検知・修復",
    sub: "上下のレーザースキャンで不具合を見つけ出し、すべての検査項目が正常（緑）になるまで直します",
  },
  done: {
    idx: 7,
    badge: "8. 完成",
    title: "8. 完成 — 全検査クリア・専用AIパッケージ出力可能",
    sub: "完了しました。手元ですぐ使える専用AIと説明書を1個のZIPで受け取れます",
  },
};

export const DEMO_STEP_GUIDES = [
  {
    stage: "hearing",
    stepLabel: "デモ 1 / 8",
    title: "1. ヒアリング — まずは「困りごと」をそのまま聞く",
    desc: "専門用語は不要です。中央の青いクリスタルコアが、あなたの業務の悩みを受け止める出発点になります。",
    showLegend: false,
    durationMs: 3600,
  },
  {
    stage: "requirements",
    stepLabel: "デモ 2 / 8",
    title: "2. 要件定義 — 事故を防ぐ「10の約束」で骨格をロック",
    desc: "「誰が使うか」「予算上限」「AIに勝手にさせない範囲」など10項目を確定し、コアの枠組みを固めます。",
    showLegend: false,
    durationMs: 3800,
  },
  {
    stage: "explore",
    stepLabel: "デモ 3 / 8",
    title: "3. 探索 — 候補となる16個の部品キューブを並べて比較",
    desc: "ゼロから無理に作らず、Googleドライブ連携・安全ルール・業務処理などの候補キューブを一覧で集めます。",
    showLegend: true,
    durationMs: 6200,
  },
  {
    stage: "plan",
    stepLabel: "デモ 4 / 8",
    title: "4. 計画 — 安全な12個（青）を残し、危険な4個（赤）を右へ除外",
    desc: "「勝手な外部送信」「推測で穴埋め」など事故のもとになる赤いキューブを右へ切り離し、安全な構成だけを選びます。",
    showLegend: true,
    durationMs: 6500,
  },
  {
    stage: "build",
    stepLabel: "デモ 5 / 8",
    title: "5. 構築 — 採用した12個の安全部品だけを1つの専用AIに合体",
    desc: "赤い除外キューブは消去され、選ばれた12個の青いキューブ（前6＋奥6の2層）が中央で噛み合って専用AIを組み上げます。",
    showLegend: false,
    durationMs: 4600,
  },
  {
    stage: "review",
    stepLabel: "デモ 6 / 8",
    title: "6. レビュー — 制作AIとは「別のAI」が検査リングで二重チェック",
    desc: "外周の2本の検査リングが回転し、約束違反・情報漏えい・仕様の抜け漏れがないかを第三者の目で厳しく検査します。",
    showLegend: false,
    durationMs: 4600,
  },
  {
    stage: "debug",
    stepLabel: "デモ 7 / 8",
    title: "7. デバッグ — 緑のレーザースキャンで不具合（赤点）を検知・修復",
    desc: "上下に走る緑のスキャン光が赤いエラー箇所を捉え、その場で緑（正常）へ修復して安全性を確かめます。",
    showLegend: false,
    durationMs: 4800,
  },
  {
    stage: "done",
    stepLabel: "デモ 8 / 8（完成）",
    title: "8. 完成 — 全検査クリア！手元で使える専用AI（ZIP 1個）に",
    desc: "コアがエメラルド色に輝き、専用AIと説明書が1つのZIPにまとまります。（ドラッグや指で自由に回して裏側も見られます）",
    showLegend: false,
    durationMs: 0,
  },
];

export const CATEGORIES = [
  { key: "mcp",   label: "外部連携",     glyph: "◎", hex: "#22d3ee", color: 0x22d3ee },
  { key: "skill", label: "ルール・手順", glyph: "✦", hex: "#60a5fa", color: 0x60a5fa },
  { key: "lib",   label: "安全ガード",   glyph: "⬢", hex: "#818cf8", color: 0x818cf8 },
  { key: "oss",   label: "業務処理",     glyph: "◈", hex: "#38bdf8", color: 0x38bdf8 },
];

export const DEFAULT_DEMO_PARTS = {
  mcp: [
    { name: "Google Drive", keep: true },
    { name: "1案件のみ参照", keep: true },
    { name: "読み取り専用", keep: true },
    { name: "勝手な外部送信", keep: false },
  ],
  skill: [
    { name: "10項目ロック", keep: true },
    { name: "用語集照合",   keep: true },
    { name: "別AI二重検査", keep: true },
    { name: "推測で穴埋め", keep: false },
  ],
  lib: [
    { name: "上書き防止",   keep: true },
    { name: "個人情報遮断", keep: true },
    { name: "改ざん検知",   keep: true },
    { name: "未検証コード", keep: false },
  ],
  oss: [
    { name: "資料読み取り", keep: true },
    { name: "表記ゆれ整形", keep: true },
    { name: "変更点一覧",   keep: true },
    { name: "制限つき部品", keep: false },
  ],
};

// Stage camera framing presets: needW / needH specify world-space bounding span guaranteed to fit inside open 3D area
const STAGE_CAM = [
  { yaw: -0.24, pitch: 0.22, needW: 5.4, needH: 4.9 }, // 1. hearing: bold, crystal-clear central Rubik core
  { yaw:  0.22, pitch: 0.24, needW: 6.0, needH: 5.4 }, // 2. requirements: expanded locked lattice + frame ring
  { yaw:  0.00, pitch: 0.05, needW: 8.8, needH: 8.1 }, // 3. explore: full 4x4 16-cube matrix facing straight & legible
  { yaw: -0.02, pitch: 0.06, needW: 9.8, needH: 7.9 }, // 4. plan: 12 kept (4x3 left) cleanly separated from 4 excluded (right)
  { yaw: -0.24, pitch: 0.21, needW: 6.8, needH: 5.6 }, // 5. build: 3/4 isometric view clearly showing front 6 + rear 6 3D monolith
  { yaw:  0.22, pitch: 0.22, needW: 7.8, needH: 6.2 }, // 6. review: 3D monolith + outer orbital inspection rings
  { yaw: -0.20, pitch: 0.20, needW: 7.4, needH: 6.0 }, // 7. debug: 3D monolith + vertical emerald laser scan & bug repair
  { yaw: -0.22, pitch: 0.20, needW: 6.8, needH: 5.6 }, // 8. done: emerald-lit finished 12-cube 3D monolith
];

export function initLinqScene3D(container, { onCameraStateChange = null, onUserInteract = null } = {}) {
  let currentVisualStage = "hearing";
  let stageEnteredAt = performance.now();

  // Persistent user camera state (NEVER wiped by setVisualStage!)
  let userCameraModified = false;
  let userYawOffset = 0;
  let userPitchOffset = 0;
  let userZoomFactor = 1.0;
  let userPanX = 0;
  let userPanY = 0;

  function notifyCameraState() {
    if (typeof onCameraStateChange === "function") {
      onCameraStateChange({
        modified: userCameraModified,
        yawOffset: userYawOffset,
        pitchOffset: userPitchOffset,
        zoomFactor: userZoomFactor,
        panX: userPanX,
        panY: userPanY,
      });
    }
  }

  try {
    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x04070f, 0.016);

    const initW = (container && container.clientWidth) || window.innerWidth || 1280;
    const initH = (container && container.clientHeight) || window.innerHeight || 720;
    const camera = new THREE.PerspectiveCamera(38, initW / Math.max(1, initH), 0.1, 160);
    const lookTarget = new THREE.Vector3(0, 0, 0);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
      stencil: false,
    });
    const gl = renderer.getContext();
    const dbgInfo = gl.getExtension("WEBGL_debug_renderer_info");
    const rendererStr = String(
      (dbgInfo && gl.getParameter(dbgInfo.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || ""
    );
    const isSoftwareWebGL = /swiftshader|llvmpipe|software|mesa offscreen/i.test(rendererStr);

    renderer.setPixelRatio(isSoftwareWebGL ? 1 : Math.min(window.devicePixelRatio || 1, 2.0));
    renderer.setSize(initW, initH);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    if (isSoftwareWebGL) {
      renderer.setClearColor(0x000000, 0);
    }
    renderer.domElement.style.touchAction = "none";
    container.appendChild(renderer.domElement);

    let composer = null;
    let bloomPass = null;
    if (!isSoftwareWebGL) {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = envTex;
      scene.environmentIntensity = 0.72;

      composer = new EffectComposer(renderer);
      composer.addPass(new RenderPass(scene, camera));
      // Moderate bloom threshold & strength so glowing accents shine without washing out cube text!
      bloomPass = new UnrealBloomPass(new THREE.Vector2(initW, initH), 0.36, 0.42, 0.72);
      composer.addPass(bloomPass);
      composer.addPass(new OutputPass());
    }

    scene.add(new THREE.AmbientLight(0xcbd5e1, 0.55));
    const keyLight = new THREE.DirectionalLight(0xf0f9ff, 2.1);
    keyLight.position.set(6, 11, 10);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0x38bdf8, 1.05);
    fillLight.position.set(-8, 4, 6);
    scene.add(fillLight);
    const rimLight = new THREE.DirectionalLight(0x818cf8, 0.9);
    rimLight.position.set(0, 6, -10);
    scene.add(rimLight);

    const coreLight = new THREE.PointLight(0x38bdf8, 5.5, 26, 1.5);
    coreLight.position.set(0, 0.2, 2.2);
    scene.add(coreLight);

    const floorUniforms = {
      uTime: { value: 0 },
      uCoreColor: { value: new THREE.Color(0x38bdf8) },
      uEnergy: { value: 0.48 },
    };
    const floorMat = new THREE.ShaderMaterial({
      uniforms: floorUniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: `
        varying vec3 vWorld;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorld = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uCoreColor;
        uniform float uEnergy;
        varying vec3 vWorld;
        void main() {
          vec2 p = vWorld.xz;
          float dist = length(p);
          vec2 g = abs(fract(vWorld.xz * 0.72 - 0.5) - 0.5) / fwidth(vWorld.xz * 0.72);
          float line = 1.0 - min(min(g.x, g.y), 1.0);
          float gridFade = exp(-dist * 0.13);
          float pool = exp(-dist * 0.36) * (0.45 + 0.55 * uEnergy);
          float ripple = exp(-abs(dist - mod(uTime * 1.25, 8.0)) * 4.2) * exp(-dist * 0.22) * uEnergy;
          float haloRing = exp(-abs(dist - 2.45) * 12.0) * (0.35 + 0.45 * uEnergy);
          vec3 col = vec3(0.012, 0.020, 0.038);
          col += uCoreColor * line * gridFade * 0.24;
          col += uCoreColor * (pool * 0.38 + ripple * 0.30 + haloRing * 0.55);
          float alpha = clamp(gridFade * 0.85 + pool * 0.88, 0.0, 0.95);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    const floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(56, 56), floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = -3.68;
    scene.add(floorMesh);

    const auroraUniforms = {
      uTime: { value: 0 },
      uColA: { value: new THREE.Color(0x0c4a6e) },
      uColB: { value: new THREE.Color(0x38bdf8) },
      uIntensity: { value: 0.55 },
    };
    const auroraMat = new THREE.ShaderMaterial({
      uniforms: auroraUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uColA;
        uniform vec3 uColB;
        uniform float uIntensity;
        varying vec3 vDir;
        float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p){
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y);
        }
        float fbm(vec2 p){
          float v = 0.0, a = 0.5;
          for(int i=0;i<4;i++){ v += a * noise(p); p = p * 2.05 + vec2(0.13, -0.17); a *= 0.5; }
          return v;
        }
        void main() {
          vec3 d = normalize(vDir);
          float angle = atan(d.x, -d.z);
          float elev = d.y;
          vec2 uv = vec2(angle * 1.4, elev * 2.8);
          float n1 = fbm(uv + vec2(uTime * 0.07, -uTime * 0.04));
          float n2 = fbm(uv * 1.8 - vec2(uTime * 0.10, uTime * 0.05) + n1 * 1.2);
          float ribbon = smoothstep(0.34, 0.84, n2) * exp(-abs(elev - 0.10) * 3.2);
          float rays = pow(0.5 + 0.5 * sin(angle * 7.0 + uTime * 0.30 + n1 * 2.5), 4.0) * exp(-abs(elev) * 2.6);
          vec3 col = vec3(0.016, 0.025, 0.048);
          col += mix(uColA, uColB, n1) * (ribbon * 0.62 + rays * 0.34) * uIntensity;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    if (!isSoftwareWebGL) {
      scene.add(new THREE.Mesh(new THREE.SphereGeometry(56, 32, 24), auroraMat));
    }

    const sparkCount = 420;
    const sparkSeed = new Float32Array(sparkCount * 3);
    for (let i = 0; i < sparkCount; i++) {
      sparkSeed[i * 3] = Math.random();
      sparkSeed[i * 3 + 1] = Math.random();
      sparkSeed[i * 3 + 2] = 0.55 + Math.random() * 1.5;
    }
    const sparkGeo = new THREE.BufferGeometry();
    sparkGeo.setAttribute("position", new THREE.BufferAttribute(sparkSeed, 3));
    const sparkUniforms = {
      uTime: { value: 0 },
      uVortex: { value: 0.22 },
      uColor: { value: new THREE.Color(0x7dd3fc) },
    };
    const sparkMat = new THREE.ShaderMaterial({
      uniforms: sparkUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `
        uniform float uTime;
        uniform float uVortex;
        varying float vAlpha;
        void main() {
          float a0 = position.x * 6.283185;
          float life = fract(position.y + uTime * (0.06 + uVortex * 0.18));
          float r = mix(position.z * 5.4, 1.4 + position.z * 1.8, uVortex * life);
          float ang = a0 + uTime * (0.15 + uVortex * 0.85) + life * uVortex * 2.8;
          vec3 p = vec3(
            cos(ang) * r,
            mix(-3.5, 4.2, life) - uVortex * 0.8 * life,
            sin(ang) * r * 0.72
          );
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = (13.0 + 14.0 * uVortex) * (1.0 / max(1.0, -mv.z));
          vAlpha = sin(life * 3.14159) * (0.28 + 0.52 * uVortex);
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        varying float vAlpha;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          float glow = exp(-d * d * 18.0);
          gl_FragColor = vec4(uColor * 1.2, glow * vAlpha);
        }
      `,
    });
    scene.add(new THREE.Points(sparkGeo, sparkMat));

    const shockMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const shockRing = new THREE.Mesh(new THREE.RingGeometry(0.92, 1.02, 64), shockMat);
    shockRing.rotation.x = -Math.PI / 2;
    shockRing.position.set(0, -3.64, 0);
    scene.add(shockRing);

    const studioRoot = new THREE.Group();
    studioRoot.position.set(0, 0, 0);
    scene.add(studioRoot);

    function drawRoundedRect(ctx, x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    }

    function makeCubeLabelTexture(text, catLabel = "部品", glyph = "◈", accentHex = "#38bdf8", keep = true) {
      const c = document.createElement("canvas");
      c.width = 512;
      c.height = 512;
      const ctx = c.getContext("2d");
      ctx.clearRect(0, 0, 512, 512);

      // High-contrast deep navy (adopted) vs deep crimson (excluded) glass card background
      const g = ctx.createLinearGradient(0, 0, 512, 512);
      if (keep) {
        g.addColorStop(0, "rgba(10, 32, 68, 0.95)");
        g.addColorStop(0.55, "rgba(6, 18, 42, 0.96)");
        g.addColorStop(1, "rgba(12, 38, 76, 0.95)");
      } else {
        g.addColorStop(0, "rgba(76, 12, 28, 0.95)");
        g.addColorStop(0.55, "rgba(44, 8, 18, 0.96)");
        g.addColorStop(1, "rgba(68, 12, 26, 0.95)");
      }
      drawRoundedRect(ctx, 14, 14, 484, 484, 40);
      ctx.fillStyle = g;
      ctx.fill();

      ctx.lineWidth = 8;
      ctx.strokeStyle = keep ? accentHex : "#fb7185";
      ctx.stroke();

      // Top category & status pill
      drawRoundedRect(ctx, 32, 34, 448, 84, 26);
      ctx.fillStyle = keep ? "rgba(56, 189, 248, 0.18)" : "rgba(244, 63, 94, 0.28)";
      ctx.fill();

      ctx.font = "800 38px 'Inter', 'Noto Sans CJK JP', 'Yu Gothic UI', sans-serif";
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      ctx.fillStyle = keep ? accentHex : "#fda4af";
      ctx.fillText(`${glyph} ${catLabel}`, 54, 76, 236);

      ctx.textAlign = "right";
      ctx.font = "900 40px 'Inter', 'Noto Sans CJK JP', 'Yu Gothic UI', sans-serif";
      ctx.fillStyle = keep ? "#6ee7b7" : "#fecdd3";
      ctx.fillText(keep ? "✓採用" : "✕除外", 458, 76);

      // Main cube title (high contrast white with crisp dark stroke)
      const clean = String(text || "Cube").trim();
      let lines = [];
      if (clean.length <= 7) {
        lines = [clean];
      } else if (clean.length <= 14) {
        const spaceIdx = clean.indexOf(" ");
        if (spaceIdx > 1 && spaceIdx < clean.length - 1) {
          lines = [clean.slice(0, spaceIdx), clean.slice(spaceIdx + 1)];
        } else {
          const mid = Math.ceil(clean.length / 2);
          lines = [clean.slice(0, mid), clean.slice(mid)];
        }
      } else {
        lines = [clean.slice(0, 7), clean.slice(7, 13) + "…"];
      }

      const maxLen = Math.max(...lines.map((l) => l.length));
      const fontSize = lines.length === 1
        ? (maxLen <= 4 ? 110 : maxLen <= 6 ? 88 : 76)
        : (maxLen <= 6 ? 84 : 72);

      ctx.textAlign = "center";
      ctx.font = `900 ${fontSize}px 'Inter', 'Noto Sans CJK JP', 'Yu Gothic UI', sans-serif`;
      ctx.lineWidth = 13;
      ctx.lineJoin = "round";
      ctx.strokeStyle = "rgba(2, 6, 23, 0.96)";
      ctx.fillStyle = keep ? "#ffffff" : "#ffe4e6";

      if (lines.length === 1) {
        ctx.strokeText(lines[0], 256, 300, 456);
        ctx.fillText(lines[0], 256, 300, 456);
      } else {
        ctx.strokeText(lines[0], 256, 250, 456);
        ctx.fillText(lines[0], 256, 250, 456);
        ctx.strokeText(lines[1], 256, 354, 456);
        ctx.fillText(lines[1], 256, 354, 456);
      }

      if (!keep) {
        // Subtle diagonal strike line indicating exclusion without obscuring the label
        ctx.strokeStyle = "rgba(251, 113, 133, 0.42)";
        ctx.lineWidth = 8;
        ctx.beginPath();
        ctx.moveTo(64, 424);
        ctx.lineTo(448, 170);
        ctx.stroke();
      }

      const tex = new THREE.CanvasTexture(c);
      tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      tex.colorSpace = THREE.SRGBColorSpace;
      return tex;
    }

    // Central Crystalline Core anchored cleanly at world origin (0, 0, 0)
    const coreAnchor = new THREE.Vector3(0, 0, 0);
    const coreGroup = new THREE.Group();
    coreGroup.position.copy(coreAnchor);
    studioRoot.add(coreGroup);

    const heartMat = new THREE.MeshStandardMaterial({
      color: 0xe0f2fe,
      emissive: 0x38bdf8,
      emissiveIntensity: 1.8,
      roughness: 0.12,
      metalness: 0.18,
    });
    const heartMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.58, 0), heartMat);
    coreGroup.add(heartMesh);

    // Bold, sculpted 2x2x2 + axial crystal sub-cubes so Stages 1 & 2 look unmistakable & crisp at default boot!
    const subCubeGeo = new RoundedBoxGeometry(0.68, 0.68, 0.68, 4, 0.08);
    const subCubeEdgeGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(0.69, 0.69, 0.69));
    const coreSubCubes = [];
    const subCoords = [
      [-1, -1, -1], [1, -1, -1], [-1, 1, -1], [1, 1, -1],
      [-1, -1,  1], [1, -1,  1], [-1, 1,  1], [1, 1,  1],
      [ 1.42, 0, 0], [-1.42, 0, 0], [0, 1.42, 0], [0, -1.42, 0], [0, 0, 1.42], [0, 0, -1.42],
    ];
    subCoords.forEach(([sx, sy, sz], i) => {
      const g = new THREE.Group();
      const mat = new THREE.MeshPhysicalMaterial({
        color: 0x103260,
        emissive: 0x0284c7,
        emissiveIntensity: 0.72,
        metalness: 0.22,
        roughness: 0.12,
        clearcoat: 1.0,
        transparent: true,
        opacity: 0.88,
      });
      g.add(new THREE.Mesh(subCubeGeo, mat));
      const eMat = new THREE.LineBasicMaterial({ color: 0xbae6fd, transparent: true, opacity: 0.92 });
      g.add(new THREE.LineSegments(subCubeEdgeGeo, eMat));
      const rest = new THREE.Vector3(sx * 0.74, sy * 0.74, sz * 0.74);
      g.position.copy(rest);
      coreGroup.add(g);
      coreSubCubes.push({ group: g, rest, mat, eMat, phase: i * 0.55 });
    });

    // Inspection & Halo Rings (sized cleanly outside the 3x2x2 monolith so they never slice labels)
    const effectsGroup = new THREE.Group();
    studioRoot.add(effectsGroup);

    const gimbalMatA = new THREE.MeshStandardMaterial({
      color: 0xbae6fd,
      emissive: 0x38bdf8,
      emissiveIntensity: 1.25,
      metalness: 0.85,
      roughness: 0.18,
      transparent: true,
      depthWrite: false,
      opacity: 0.0,
    });
    const gimbalA = new THREE.Mesh(new THREE.TorusGeometry(2.95, 0.028, 16, 108), gimbalMatA);
    gimbalA.visible = false;
    gimbalA.renderOrder = 12;
    effectsGroup.add(gimbalA);

    const gimbalMatB = new THREE.MeshStandardMaterial({
      color: 0xe0f2fe,
      emissive: 0x818cf8,
      emissiveIntensity: 1.1,
      metalness: 0.85,
      roughness: 0.18,
      transparent: true,
      depthWrite: false,
      opacity: 0.0,
    });
    const gimbalB = new THREE.Mesh(new THREE.TorusGeometry(3.28, 0.022, 16, 108), gimbalMatB);
    gimbalB.rotation.x = Math.PI / 2.2;
    gimbalB.visible = false;
    gimbalB.renderOrder = 12;
    effectsGroup.add(gimbalB);

    const debugDiscMat = new THREE.MeshBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const debugDisc = new THREE.Mesh(new THREE.RingGeometry(1.95, 2.95, 72), debugDiscMat);
    debugDisc.rotation.x = -Math.PI / 2;
    debugDisc.visible = false;
    debugDisc.renderOrder = 14;
    effectsGroup.add(debugDisc);

    const bugNodes = [];
    for (let bi = 0; bi < 3; bi++) {
      const m = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.16, 0),
        new THREE.MeshStandardMaterial({
          color: 0xf43f5e,
          emissive: 0xf43f5e,
          emissiveIntensity: 2.2,
          transparent: true,
          depthWrite: false,
          opacity: 0.0,
        })
      );
      m.visible = false;
      m.renderOrder = 15;
      effectsGroup.add(m);
      bugNodes.push(m);
    }

    const modBoxGeo = new RoundedBoxGeometry(1.42, 1.42, 1.42, 4, 0.14);
    const modWireGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.44, 1.44, 1.44));
    const modCoreGeo = new THREE.BoxGeometry(0.42, 0.42, 0.42);
    const modLabelGeo = new THREE.PlaneGeometry(1.36, 1.36);

    const modulesGroup = new THREE.Group();
    studioRoot.add(modulesGroup);

    // Non-overlapping 3 cols × 2 rows × 2 layers (12-slot) crystalline monolith
    const CORE_SLOTS = [
      // Front 6 slots (z = +0.66): upright, unobstructed, crystal-clear labels
      new THREE.Vector3(-1.24,  0.64,  0.66),
      new THREE.Vector3( 0.00,  0.64,  0.66),
      new THREE.Vector3( 1.24,  0.64,  0.66),
      new THREE.Vector3(-1.24, -0.64,  0.66),
      new THREE.Vector3( 0.00, -0.64,  0.66),
      new THREE.Vector3( 1.24, -0.64,  0.66),
      // Rear 6 slots (z = -0.66): visible in 3D behind front layer and when orbiting
      new THREE.Vector3(-1.24,  0.64, -0.66),
      new THREE.Vector3( 0.00,  0.64, -0.66),
      new THREE.Vector3( 1.24,  0.64, -0.66),
      new THREE.Vector3(-1.24, -0.64, -0.66),
      new THREE.Vector3( 0.00, -0.64, -0.66),
      new THREE.Vector3( 1.24, -0.64, -0.66),
    ];

    let partModules = [];

    function rebuildPartModules(partsObj) {
      partModules.forEach((m) => {
        if (m.labelMat) {
          if (m.labelMat.map) m.labelMat.map.dispose();
          m.labelMat.dispose();
        }
        if (m.backLabelMat) {
          m.backLabelMat.dispose();
        }
        if (m.glassMat) m.glassMat.dispose();
        if (m.barMat) m.barMat.dispose();
        if (m.edgeMat) m.edgeMat.dispose();
      });
      while (modulesGroup.children.length) modulesGroup.remove(modulesGroup.children[0]);
      partModules = [];

      const activeCats = [];
      CATEGORIES.forEach((cat, cIdx) => {
        const list = (partsObj && Array.isArray(partsObj[cat.key]) ? partsObj[cat.key] : []).slice(0, 4);
        const parsed = [];
        list.forEach((rawItem, rIdx) => {
          const item = typeof rawItem === "string"
            ? { name: rawItem, keep: true }
            : (rawItem && typeof rawItem === "object" ? rawItem : null);
          if (!item) return;
          const itemName = String(item.name || "Cube").trim() || "Cube";
          const keep = item.keep !== false;
          parsed.push({ cat, cIdx, rIdx, itemName, keep });
        });
        if (parsed.length) activeCats.push({ cat, items: parsed });
      });

      if (!activeCats.length) return;

      const flat = [];
      const useCategoryColumns = activeCats.length >= 3 && activeCats.every((g) => g.items.length <= 4);
      if (useCategoryColumns) {
        const numCols = activeCats.length;
        activeCats.forEach((g, colIdx) => {
          const maxRows = g.items.length;
          g.items.forEach((entry, rowIdx) => {
            flat.push({ ...entry, gridCol: colIdx, gridRow: rowIdx, numCols, numRows: maxRows });
          });
        });
      } else {
        const rawFlat = activeCats.flatMap((g) => g.items);
        const numCols = Math.min(4, Math.max(1, rawFlat.length));
        const numRows = Math.ceil(rawFlat.length / numCols);
        rawFlat.forEach((entry, idx) => {
          flat.push({ ...entry, gridCol: idx % numCols, gridRow: Math.floor(idx / numCols), numCols, numRows });
        });
      }

      const excludedEntries = flat.filter((e) => !e.keep);
      const keptPerColCounts = new Map();
      const keptSeenInCol = new Map();
      flat.forEach((e) => {
        if (e.keep) {
          keptPerColCounts.set(e.gridCol, (keptPerColCounts.get(e.gridCol) || 0) + 1);
        }
      });
      let keptIdx = 0;
      let exclIdx = 0;

      flat.forEach((entry, idx) => {
        const { cat, itemName, keep, gridCol, gridRow, numCols, numRows } = entry;
        const colX = (gridCol - (numCols - 1) / 2) * 1.80;
        const posY = ((numRows - 1) / 2 - gridRow) * 1.64;
        const curveZ = 0.25 - Math.abs(colX) * 0.05;
        const rotY = -colX * 0.03;

        const grp = new THREE.Group();

        const barMat = new THREE.MeshStandardMaterial({
          color: keep ? 0xe0f2fe : 0xfda4af,
          emissive: keep ? cat.color : 0xf43f5e,
          emissiveIntensity: keep ? 1.15 : 0.45,
          transparent: true,
          depthWrite: false,
          opacity: 0.85,
        });
        const barMesh = new THREE.Mesh(modCoreGeo, barMat);
        barMesh.renderOrder = 0;
        grp.add(barMesh);

        const glassMat = new THREE.MeshPhysicalMaterial({
          color: keep ? 0x0e2a54 : 0x3b0a18,
          emissive: keep ? cat.color : 0xe11d48,
          emissiveIntensity: keep ? 0.24 : 0.16,
          metalness: 0.18,
          roughness: 0.14,
          clearcoat: 1.0,
          clearcoatRoughness: 0.1,
          transparent: true,
          depthWrite: true,
          opacity: 0.93,
        });
        const glassMesh = new THREE.Mesh(modBoxGeo, glassMat);
        glassMesh.renderOrder = 1;
        grp.add(glassMesh);

        const edgeMat = new THREE.LineBasicMaterial({
          color: keep ? 0x7dd3fc : 0xfb7185,
          transparent: true,
          depthWrite: false,
          opacity: 0.9,
        });
        const edgeMesh = new THREE.LineSegments(modWireGeo, edgeMat);
        edgeMesh.renderOrder = 2;
        grp.add(edgeMesh);

        const tex = makeCubeLabelTexture(itemName, cat.label, cat.glyph, cat.hex, keep);
        const labelMat = new THREE.MeshBasicMaterial({
          map: tex,
          transparent: true,
          depthWrite: false,
          opacity: 0.99,
        });
        const frontLabel = new THREE.Mesh(modLabelGeo, labelMat);
        frontLabel.position.z = 0.73;
        frontLabel.renderOrder = 3;
        grp.add(frontLabel);

        // Also place label on back face so orbiting 180 degrees to inspect the rear layer is readable!
        const backLabelMat = new THREE.MeshBasicMaterial({
          map: tex,
          transparent: true,
          depthWrite: false,
          opacity: 0.99,
        });
        const backLabel = new THREE.Mesh(modLabelGeo, backLabelMat);
        backLabel.position.z = -0.73;
        backLabel.rotation.y = Math.PI;
        backLabel.renderOrder = 3;
        grp.add(backLabel);

        const homePos = new THREE.Vector3(colX, posY, curveZ);
        const spawnPos = new THREE.Vector3(colX * 1.35, posY + 1.8, -6.5);

        let planPos;
        let planRotY = rotY;
        if (keep) {
          // Keep category column order intact (zero path crossing!) while shifting left to leave a clean gap for excluded column
          const kRank = keptSeenInCol.get(gridCol) || 0;
          keptSeenInCol.set(gridCol, kRank + 1);
          const colTotal = keptPerColCounts.get(gridCol) || 1;
          const shiftLeft = excludedEntries.length > 0 ? -1.04 : 0.0;
          planPos = new THREE.Vector3(
            (gridCol - (numCols - 1) / 2) * 1.64 + shiftLeft,
            ((colTotal - 1) / 2 - kRank) * 1.62,
            0.35
          );
          planRotY = 0.02;
        } else {
          const eRows = Math.max(1, excludedEntries.length);
          planPos = new THREE.Vector3(
            3.42,
            ((eRows - 1) / 2 - exclIdx) * 1.58,
            -0.22
          );
          planRotY = -0.15;
          exclIdx++;
        }

        const slotIdx = keptIdx % CORE_SLOTS.length;
        const slotOffset = CORE_SLOTS[slotIdx];
        const exitPos = new THREE.Vector3(6.8, planPos.y - 0.5, -3.0);
        if (keep) keptIdx++;

        grp.position.copy(spawnPos);
        grp.rotation.y = rotY;
        modulesGroup.add(grp);

        partModules.push({
          catIdx: entry.cIdx,
          rowIdx: entry.rIdx,
          phase: idx * 0.65,
          order: idx * 0.08,
          keep,
          slotIdx,
          group: grp,
          glassMat,
          barMat,
          edgeMat,
          labelMat,
          backLabelMat,
          homePos,
          spawnPos,
          planPos,
          planRotY,
          exitPos,
          slotOffset,
          homeRotY: rotY,
        });
      });
    }

    rebuildPartModules({ oss: [], skill: [], lib: [], mcp: [] });

    // =========================================================================
    // VIEWPORT-SAFE AUTO-FRAMING & STICKY USER CAMERA CONTROLS
    // =========================================================================
    let openViewport = { fullW: initW, fullH: initH, openW: initW, openH: initH, cx: initW / 2, cy: initH / 2 };

    function computeFitDistanceForStage(stageIdx) {
      const preset = STAGE_CAM[stageIdx] || STAGE_CAM[0];
      const fovRad = THREE.MathUtils.degToRad(camera.fov);
      const tanHalf = Math.tan(fovRad * 0.5);
      const fullH = Math.max(1, openViewport.fullH);
      const openW = Math.max(160, openViewport.openW);
      const openH = Math.max(160, openViewport.openH);

      const distForH = (preset.needH * 0.5) / (tanHalf * (openH / fullH));
      const distForW = (preset.needW * 0.5) / (tanHalf * (openW / fullH));
      return THREE.MathUtils.clamp(Math.max(distForH, distForW), 6.2, 28.0);
    }

    function syncViewportLayout() {
      const rect = container.getBoundingClientRect();
      const fullW = Math.max(1, Math.round(rect.width || container.clientWidth || window.innerWidth || 1280));
      const fullH = Math.max(1, Math.round(rect.height || container.clientHeight || window.innerHeight || 720));
      const isMobile = window.innerWidth <= 768;

      // Measure actual open 3D space not occluded by #chatStage, .topbar, #cameraTools, or bottom HUD / demo guide
      let safeLeft = isMobile ? 6 : 16;
      let safeRight = fullW - (isMobile ? 6 : 16);
      let safeTop = isMobile ? 8 : 76;
      let safeBottom = fullH - (isMobile ? 8 : 84);

      const camToolsEl = document.getElementById("cameraTools");
      if (camToolsEl) {
        const ctr = camToolsEl.getBoundingClientRect();
        if (ctr.height > 0 && ctr.bottom - rect.top < fullH * 0.35) {
          safeTop = Math.max(safeTop, Math.round(ctr.bottom - rect.top) + (isMobile ? 8 : 12));
        }
      }

      if (!isMobile) {
        const chatEl = document.getElementById("chatStage");
        if (chatEl) {
          const cr = chatEl.getBoundingClientRect();
          if (cr.width > 0 && cr.right - rect.left < fullW * 0.72) {
            safeLeft = Math.max(safeLeft, Math.round(cr.right - rect.left) + 20);
          }
        }
      }

      const demoEl = document.getElementById("demoGuidePanel");
      if (demoEl && demoEl.classList.contains("open")) {
        const dr = demoEl.getBoundingClientRect();
        if (dr.height > 0 && dr.top > rect.top + 80) {
          safeBottom = Math.min(safeBottom, Math.round(dr.top - rect.top) - 10);
        }
      } else if (!isMobile) {
        const hudEl = document.getElementById("stageHud");
        if (hudEl) {
          const hr = hudEl.getBoundingClientRect();
          if (hr.height > 0 && hr.top > rect.top + 120) {
            safeBottom = Math.min(safeBottom, Math.round(hr.top - rect.top) - 10);
          }
        }
      }

      const openW = Math.max(180, safeRight - safeLeft);
      const openH = Math.max(150, safeBottom - safeTop);
      const cx = safeLeft + openW * 0.5;
      const cy = safeTop + openH * 0.5;

      openViewport = { fullW, fullH, openW, openH, cx, cy };

      camera.fov = isMobile ? 42 : 38;
      camera.aspect = fullW / fullH;
      camera.setViewOffset(fullW, fullH, fullW * 0.5 - cx, fullH * 0.5 - cy, fullW, fullH);
      camera.updateProjectionMatrix();

      renderer.setSize(fullW, fullH);
      if (composer) composer.setSize(fullW, fullH);
      if (bloomPass) bloomPass.setSize(fullW, fullH);
    }

    syncViewportLayout();
    window.addEventListener("resize", syncViewportLayout);
    if (typeof ResizeObserver === "function") {
      const ro = new ResizeObserver(() => syncViewportLayout());
      ro.observe(container);
    }

    const initPreset = STAGE_CAM[0];
    let camYaw = initPreset.yaw;
    let camPitch = initPreset.pitch;
    let camDist = computeFitDistanceForStage(0);
    let camPanX = 0;
    let camPanY = 0;

    function markUserModified() {
      const wasModified = userCameraModified;
      userCameraModified = true;
      if (!wasModified && typeof onUserInteract === "function") {
        onUserInteract();
      }
      notifyCameraState();
    }

    function resetUserCamera() {
      userCameraModified = false;
      userYawOffset = 0;
      userPitchOffset = 0;
      userZoomFactor = 1.0;
      userPanX = 0;
      userPanY = 0;
      notifyCameraState();
    }

    // Unified Pointer & Touch Gesture Controller (1-finger orbit, right/Shift/2-finger pan, wheel/pinch zoom)
    // NOTE: Double-click reset intentionally omitted so double-tapping/clicking never snaps user's view back!
    const activePointers = new Map();
    let gestureMode = "none";
    let dragAccumPx = 0;
    let prevMidX = 0;
    let prevMidY = 0;
    let prevPinchDist = 0;

    renderer.domElement.addEventListener("contextmenu", (ev) => ev.preventDefault());

    renderer.domElement.addEventListener("pointerdown", (ev) => {
      activePointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      try {
        renderer.domElement.setPointerCapture(ev.pointerId);
      } catch (_) {}

      if (activePointers.size === 1) {
        dragAccumPx = 0;
        const isPanBtn = ev.button === 1 || ev.button === 2 || ev.shiftKey;
        gestureMode = isPanBtn ? "pan" : "orbit";
        prevMidX = ev.clientX;
        prevMidY = ev.clientY;
      } else if (activePointers.size >= 2) {
        gestureMode = "pinch";
        const pts = [...activePointers.values()];
        prevMidX = (pts[0].x + pts[1].x) * 0.5;
        prevMidY = (pts[0].y + pts[1].y) * 0.5;
        prevPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      }
    });

    renderer.domElement.addEventListener("pointermove", (ev) => {
      if (!activePointers.has(ev.pointerId)) return;
      activePointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });

      if (activePointers.size === 1 && (gestureMode === "orbit" || gestureMode === "pan")) {
        const dx = ev.clientX - prevMidX;
        const dy = ev.clientY - prevMidY;
        prevMidX = ev.clientX;
        prevMidY = ev.clientY;
        dragAccumPx += Math.hypot(dx, dy);
        if (dragAccumPx < 3) return;

        if (gestureMode === "orbit") {
          userYawOffset -= dx * 0.0058;
          if (userYawOffset > Math.PI) userYawOffset -= Math.PI * 2;
          if (userYawOffset < -Math.PI) userYawOffset += Math.PI * 2;
          userPitchOffset = THREE.MathUtils.clamp(userPitchOffset + dy * 0.0045, -0.65, 0.72);
        } else {
          const panScale = camDist * 0.0014;
          userPanX = THREE.MathUtils.clamp(userPanX - dx * panScale, -4.8, 4.8);
          userPanY = THREE.MathUtils.clamp(userPanY + dy * panScale, -3.8, 3.8);
        }
        markUserModified();
      } else if (activePointers.size >= 2) {
        const pts = [...activePointers.values()];
        const midX = (pts[0].x + pts[1].x) * 0.5;
        const midY = (pts[0].y + pts[1].y) * 0.5;
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);

        const dx = midX - prevMidX;
        const dy = midY - prevMidY;
        const panScale = camDist * 0.0014;
        userPanX = THREE.MathUtils.clamp(userPanX - dx * panScale, -4.8, 4.8);
        userPanY = THREE.MathUtils.clamp(userPanY + dy * panScale, -3.8, 3.8);

        if (prevPinchDist > 12 && dist > 12) {
          const ratio = prevPinchDist / dist;
          userZoomFactor = THREE.MathUtils.clamp(userZoomFactor * ratio, 0.45, 2.25);
        }
        prevMidX = midX;
        prevMidY = midY;
        prevPinchDist = dist;
        markUserModified();
      }
    });

    function handlePointerEnd(ev) {
      activePointers.delete(ev.pointerId);
      if (activePointers.size === 1) {
        const pt = [...activePointers.values()][0];
        prevMidX = pt.x;
        prevMidY = pt.y;
        gestureMode = "orbit";
      } else if (activePointers.size === 0) {
        gestureMode = "none";
      }
    }
    renderer.domElement.addEventListener("pointerup", handlePointerEnd);
    renderer.domElement.addEventListener("pointercancel", handlePointerEnd);

    renderer.domElement.addEventListener("wheel", (ev) => {
      ev.preventDefault();
      const delta = THREE.MathUtils.clamp(ev.deltaY, -180, 180);
      userZoomFactor = THREE.MathUtils.clamp(userZoomFactor * Math.exp(delta * 0.0014), 0.45, 2.25);
      markUserModified();
    }, { passive: false });

    function setVisualStage(stageKey) {
      if (!STAGE_META[stageKey]) stageKey = "hearing";
      if (currentVisualStage !== stageKey) {
        stageEnteredAt = performance.now();
        // NOTE: Intentionally preserves userCameraModified / userYawOffset / userPitchOffset / userZoomFactor / userPan!
      }
      currentVisualStage = stageKey;
      requestAnimationFrame(syncViewportLayout);
    }

    function markStageEnteredNow() {
      stageEnteredAt = performance.now();
    }

    const tmpVec = new THREE.Vector3();
    const bugPosVec = new THREE.Vector3();
    const bugDirVec = new THREE.Vector3();
    const camRight = new THREE.Vector3();
    const camUp = new THREE.Vector3();
    const effectiveTarget = new THREE.Vector3();
    const yAxis = new THREE.Vector3(0, 1, 0);
    const sapphireColor = new THREE.Color(0x38bdf8);
    const violetColor = new THREE.Color(0x818cf8);
    const goldColor = new THREE.Color(0xf59e0b);
    const emeraldColor = new THREE.Color(0x34d399);
    const platinumColor = new THREE.Color(0xe2f8f3);
    const clock = new THREE.Clock();

    function damp(cur, target, lambda, dt) {
      return THREE.MathUtils.lerp(cur, target, 1 - Math.exp(-lambda * dt));
    }

    function animate() {
      if (document.hidden) {
        requestAnimationFrame(animate);
        return;
      }
      const dt = Math.min(clock.getDelta(), 0.22);
      const t = clock.elapsedTime;
      const stSec = (performance.now() - stageEnteredAt) / 1000;
      const idx = STAGE_META[currentVisualStage].idx;
      const isGridStage = idx === 2 || idx === 3;
      const isDebug = idx === 6;
      const isDone = idx === 7;

      const preset = STAGE_CAM[idx] || STAGE_CAM[0];
      const baseFitDist = computeFitDistanceForStage(idx);
      const gentleSweep = !userCameraModified && !isGridStage ? Math.sin(t * 0.35) * 0.05 : 0;

      const desiredYaw = preset.yaw + userYawOffset + gentleSweep;
      const desiredPitch = THREE.MathUtils.clamp(preset.pitch + userPitchOffset, -0.45, 0.85);
      const desiredDist = THREE.MathUtils.clamp(baseFitDist * userZoomFactor, 3.6, 36.0);

      camYaw = damp(camYaw, desiredYaw, 6.0, dt);
      camPitch = damp(camPitch, desiredPitch, 6.0, dt);
      camDist = damp(camDist, desiredDist, 5.8, dt);
      camPanX = damp(camPanX, userPanX, 6.5, dt);
      camPanY = damp(camPanY, userPanY, 6.5, dt);

      camRight.set(Math.cos(camYaw), 0, -Math.sin(camYaw));
      camUp.set(0, 1, 0);
      effectiveTarget.copy(lookTarget)
        .addScaledVector(camRight, camPanX)
        .addScaledVector(camUp, camPanY);

      camera.position.set(
        effectiveTarget.x + Math.sin(camYaw) * Math.cos(camPitch) * camDist,
        effectiveTarget.y + Math.sin(camPitch) * camDist,
        effectiveTarget.z + Math.cos(camYaw) * Math.cos(camPitch) * camDist
      );
      camera.lookAt(effectiveTarget);

      const stageCol = isDone ? emeraldColor : isDebug ? emeraldColor : idx === 2 ? violetColor : sapphireColor;
      const stageColB = isDone ? platinumColor : isDebug ? emeraldColor : idx === 4 ? goldColor : idx === 2 ? sapphireColor : violetColor;

      const wantAurora = [0.38, 0.46, 0.52, 0.58, 0.72, 0.68, 0.74, 0.88][idx];
      const wantVortex = [0.14, 0.22, 0.32, 0.38, 0.65, 0.42, 0.48, 0.36][idx];
      const wantFloor  = [0.35, 0.45, 0.50, 0.58, 0.78, 0.74, 0.80, 0.95][idx];
      const wantLight  = [4.2,  5.2,  3.2,  3.4,  6.2,  5.8,  6.2,  7.2][idx];
      const wantBloom  = [0.34, 0.38, 0.26, 0.28, 0.36, 0.35, 0.36, 0.42][idx];

      auroraUniforms.uTime.value = t;
      auroraUniforms.uColA.value.lerp(stageCol, 1 - Math.exp(-3.5 * dt));
      auroraUniforms.uColB.value.lerp(stageColB, 1 - Math.exp(-3.5 * dt));
      auroraUniforms.uIntensity.value = damp(auroraUniforms.uIntensity.value, wantAurora, 4.0, dt);

      sparkUniforms.uTime.value = t;
      sparkUniforms.uColor.value.lerp(isDone ? platinumColor : isDebug ? emeraldColor : idx === 4 ? goldColor : sapphireColor, 1 - Math.exp(-4.0 * dt));
      sparkUniforms.uVortex.value = damp(sparkUniforms.uVortex.value, wantVortex, 3.8, dt);

      const shockT = Math.min(stSec * 1.15, 1.0);
      shockRing.scale.setScalar(0.6 + shockT * 9.0);
      shockMat.color.copy(stageCol);
      shockMat.opacity = idx > 0 && stSec < 0.85 ? Math.pow(1.0 - shockT, 1.8) * 0.55 : 0.0;
      if (bloomPass) {
        bloomPass.strength = damp(bloomPass.strength, idx > 0 && stSec < 0.28 ? wantBloom + 0.12 : wantBloom, 5.5, dt);
      }

      floorUniforms.uTime.value = t;
      floorUniforms.uCoreColor.value.lerp(stageCol, 1 - Math.exp(-4 * dt));
      floorUniforms.uEnergy.value = damp(floorUniforms.uEnergy.value, wantFloor, 4.5, dt);
      coreLight.color.copy(floorUniforms.uCoreColor.value);
      coreLight.intensity = damp(coreLight.intensity, wantLight, 4.5, dt);

      // Central core visibility: prominent in Stages 1-2, completely hidden behind 16-cube grid in Stages 3-4,
      // and tucked neatly inside the 3x2x2 monolith in Stages 5-8!
      const hasParts = partModules.length > 0;
      const hideCoreForGrid = isGridStage && hasParts;
      const coreTargetScale = hideCoreForGrid ? 0.01 : (idx >= 4 && hasParts ? 0.42 : 1.0);
      coreGroup.scale.setScalar(damp(coreGroup.scale.x, coreTargetScale, 8.0, dt));
      coreGroup.visible = !(hideCoreForGrid && coreGroup.scale.x < 0.12);

      if (idx <= 1 || !hasParts) {
        coreGroup.rotation.y += dt * 0.24;
      } else {
        // Gentle bounded yaw oscillation in Stages 5-8 so front monolith labels stay upright & readable!
        const monolithYaw = userCameraModified ? 0 : Math.sin(t * 0.45) * 0.10;
        coreGroup.rotation.y = damp(coreGroup.rotation.y, monolithYaw, 4.5, dt);
      }

      heartMesh.rotation.x = t * 0.45;
      heartMesh.rotation.y = -t * 0.62;
      heartMat.emissive.lerp(isDone || isDebug ? emeraldColor : sapphireColor, 1 - Math.exp(-5 * dt));
      const wantHeartGlow = [1.5, 1.9, 0.2, 0.2, 1.5, 1.5, 1.7, 2.2][idx];
      heartMat.emissiveIntensity = damp(heartMat.emissiveIntensity, wantHeartGlow + 0.22 * Math.sin(t * 2.2), 5.0, dt);

      const latticeSpread = [0.92, 1.14, 0.5, 0.5, 0.62, 0.62, 0.62, 0.58][idx];
      const latticeScale  = [0.96, 1.04, 0.5, 0.5, 0.62, 0.62, 0.62, 0.62][idx];
      const latticeEmiss  = [0.62, 0.78, 0.1, 0.1, 0.50, 0.50, 0.60, 0.80][idx];
      coreSubCubes.forEach((sc) => {
        const pulse = 1.0 + 0.03 * Math.sin(t * 2.0 + sc.phase);
        tmpVec.copy(sc.rest).multiplyScalar(latticeSpread * pulse);
        sc.group.position.lerp(tmpVec, 1 - Math.exp(-5.0 * dt));
        const s = damp(sc.group.scale.x, latticeScale, 5.0, dt);
        sc.group.scale.setScalar(s);
        sc.mat.emissive.lerp(isDone || isDebug ? emeraldColor : sapphireColor, 1 - Math.exp(-5 * dt));
        sc.mat.emissiveIntensity = damp(sc.mat.emissiveIntensity, latticeEmiss, 5.0, dt);
      });

      // Outer orbital inspection rings (active in Stage 2 Requirements & Stage 6 Review; clean unobstructed view in Stage 8 Done)
      const keepModules = partModules.filter((m) => m.keep);
      const hasKeepParts = keepModules.length > 0;
      const wantGimbalScale = hasKeepParts ? 1.0 : 0.62;
      gimbalA.scale.setScalar(damp(gimbalA.scale.x, wantGimbalScale, 6.0, dt));
      gimbalB.scale.setScalar(damp(gimbalB.scale.x, wantGimbalScale, 6.0, dt));

      const wantGimbal = idx === 5 ? 0.92 : idx === 1 ? 0.45 : 0.0;
      gimbalMatA.opacity = damp(gimbalMatA.opacity, wantGimbal, 6.0, dt);
      gimbalMatB.opacity = damp(gimbalMatB.opacity, wantGimbal * 0.82, 6.0, dt);
      gimbalA.visible = gimbalMatA.opacity > 0.015;
      gimbalB.visible = gimbalMatB.opacity > 0.015;
      gimbalMatA.emissive.lerp(sapphireColor, 1 - Math.exp(-4 * dt));
      gimbalA.rotation.x = Math.PI * 0.43 + Math.sin(t * 0.9) * 0.18;
      gimbalA.rotation.z = Math.cos(t * 0.7) * 0.22;
      gimbalB.rotation.x = Math.PI * 0.56 + Math.cos(t * 0.8) * 0.18;
      gimbalB.rotation.z = -Math.sin(t * 0.65) * 0.24;

      const wantDiscScale = hasKeepParts ? 1.0 : 0.56;
      debugDisc.scale.setScalar(damp(debugDisc.scale.x, wantDiscScale, 6.5, dt));
      const scanAmp = hasKeepParts ? 1.35 : 0.92;
      const scanY = Math.sin(t * 2.1) * scanAmp;
      debugDiscMat.opacity = damp(debugDiscMat.opacity, isDebug ? 0.75 : 0.0, 6.5, dt);
      debugDisc.visible = debugDiscMat.opacity > 0.015;
      debugDisc.position.y = scanY;

      const coreBugIndices = [7, 4, 10];
      bugNodes.forEach((bn, bi) => {
        if (!isDebug || (hasKeepParts && bi >= keepModules.length)) {
          bn.material.opacity = damp(bn.material.opacity, 0.0, 8.0, dt);
          bn.visible = bn.material.opacity > 0.015;
          return;
        }
        if (hasKeepParts) {
          const mod = keepModules[bi];
          const offX = bi === 1 ? -0.56 : 0.56;
          const offY = bi === 0 ? 0.56 : -0.56;
          bugPosVec.set(offX, offY, 0.74).applyAxisAngle(yAxis, mod.group.rotation.y).add(mod.group.position);
          bn.position.copy(bugPosVec);
        } else {
          const sc = coreSubCubes[coreBugIndices[bi] % coreSubCubes.length];
          bugPosVec.copy(sc.group.position);
          bugDirVec.copy(bugPosVec).normalize();
          bugPosVec.addScaledVector(bugDirVec, 0.26);
          bugPosVec
            .multiplyScalar(coreGroup.scale.x)
            .applyAxisAngle(yAxis, coreGroup.rotation.y)
            .add(coreGroup.position);
          bn.position.copy(bugPosVec);
        }
        const cycle = (stSec * 0.42 + bi * 0.31) % 1.0;
        const nearScan = Math.abs(scanY - bn.position.y) < 0.25;
        const isRed = !nearScan && cycle < 0.46;
        bn.material.color.setHex(isRed ? 0xf43f5e : 0x34d399);
        bn.material.emissive.setHex(isRed ? 0xf43f5e : 0x34d399);
        bn.material.opacity = nearScan ? 1.0 : (isRed ? 0.98 : Math.max(0.2, 0.92 - (cycle - 0.46) * 1.3));
        const baseScale = hasKeepParts ? 1.0 : 0.82;
        bn.scale.setScalar(baseScale * (nearScan ? 1.24 : (isRed ? 1.05 + Math.sin(t * 12.0) * 0.14 : 0.8)));
        bn.rotation.y = t * 2.2 + bi;
        bn.visible = bn.material.opacity > 0.015;
      });

      const monolithYaw = coreGroup.rotation.y;
      partModules.forEach((m) => {
        let targetPos = m.homePos;
        let targetScale = 1.0;
        let targetGlassOp = 0.92;
        let targetLabelOp = 0.99;
        let targetRotY = m.homeRotY;
        let bobY = Math.sin(t * 1.5 + m.phase) * 0.035;

        if (idx <= 1) {
          targetPos = m.spawnPos;
          targetScale = 0.35;
          targetGlassOp = 0.0;
          targetLabelOp = 0.0;
          bobY = 0;
        } else if (idx === 2) {
          const arrived = stSec > m.order;
          targetPos = arrived ? m.homePos : m.spawnPos;
          targetScale = arrived ? 0.98 : 0.35;
          targetGlassOp = arrived ? 0.92 : 0.0;
          targetLabelOp = arrived ? 0.99 : 0.0;
          m.barMat.emissiveIntensity = arrived ? (m.keep ? 1.15 : 0.5) : 0.05;
        } else if (idx === 3) {
          targetPos = m.planPos;
          targetScale = m.keep ? 1.0 : 0.90;
          targetGlassOp = m.keep ? 0.95 : 0.76;
          targetLabelOp = m.keep ? 1.0 : 0.92;
          targetRotY = m.planRotY;
          m.barMat.emissiveIntensity = m.keep ? 1.35 : 0.35;
        } else {
          if (m.keep) {
            const tighten = isDone ? 0.95 : 1.0;
            const rotOff = m.slotOffset.clone().multiplyScalar(tighten).applyAxisAngle(yAxis, monolithYaw);
            targetPos = coreAnchor.clone().add(rotOff);
            targetScale = 0.78;
            targetGlassOp = 0.95;
            targetLabelOp = 0.99;
            targetRotY = monolithYaw;
            bobY = Math.sin(t * 1.6 + m.phase * 0.4) * 0.015;
            m.barMat.emissiveIntensity = isDone ? 1.65 : 1.25;
            if (isDone) {
              m.edgeMat.color.setHex(0x6ee7b7);
            } else {
              m.edgeMat.color.setHex(0x7dd3fc);
            }
          } else {
            // Excluded cubes cleanly dissolve and exit off-screen once Build begins (Stages 5-8)
            targetPos = m.exitPos;
            targetScale = 0.35;
            targetGlassOp = 0.0;
            targetLabelOp = 0.0;
            targetRotY = -0.45;
            bobY = 0;
            m.barMat.emissiveIntensity = 0.0;
          }
        }

        const posLambda = idx === 4 || isDone ? 4.8 : 6.4;
        tmpVec.copy(targetPos);
        tmpVec.y += bobY;
        m.group.position.lerp(tmpVec, 1 - Math.exp(-posLambda * dt));

        const s = damp(m.group.scale.x, targetScale, 6.0, dt);
        m.group.scale.setScalar(s);
        m.group.rotation.y = damp(m.group.rotation.y, targetRotY, 6.0, dt);
        m.glassMat.opacity = damp(m.glassMat.opacity, targetGlassOp, 6.5, dt);
        m.barMat.opacity = damp(m.barMat.opacity, targetGlassOp, 6.5, dt);
        m.edgeMat.opacity = damp(m.edgeMat.opacity, targetGlassOp * 0.92, 6.5, dt);
        m.labelMat.opacity = damp(m.labelMat.opacity, targetLabelOp, 6.5, dt);
        m.backLabelMat.opacity = damp(m.backLabelMat.opacity, targetLabelOp, 6.5, dt);
        m.group.visible = m.glassMat.opacity > 0.015 || targetGlassOp > 0.01;
      });

      if (composer) {
        composer.render();
        requestAnimationFrame(animate);
      } else {
        renderer.render(scene, camera);
        setTimeout(() => requestAnimationFrame(animate), 45);
      }
    }
    animate();

    return {
      webglActive: true,
      setVisualStage,
      markStageEnteredNow,
      rebuildPartModules,
      resetUserCamera,
      syncViewportLayout,
      getCameraState: () => ({
        modified: userCameraModified,
        yawOffset: userYawOffset,
        pitchOffset: userPitchOffset,
        zoomFactor: userZoomFactor,
        panX: userPanX,
        panY: userPanY,
        camYaw,
        camPitch,
        camDist,
        openViewport,
      }),
      adjustUserCameraForTest: ({ yawDelta = 0, pitchDelta = 0, zoomFactor = null, panX = null, panY = null } = {}) => {
        userYawOffset += yawDelta;
        userPitchOffset = THREE.MathUtils.clamp(userPitchOffset + pitchDelta, -0.65, 0.72);
        if (typeof zoomFactor === "number") userZoomFactor = THREE.MathUtils.clamp(zoomFactor, 0.45, 2.25);
        if (typeof panX === "number") userPanX = THREE.MathUtils.clamp(panX, -4.8, 4.8);
        if (typeof panY === "number") userPanY = THREE.MathUtils.clamp(panY, -3.8, 3.8);
        markUserModified();
      },
    };
  } catch (_) {
    // Graceful headless / WebGL-disabled fallback so UI, mechanical gates, camera persistence, and E2E tests work unconditionally
    return {
      webglActive: false,
      setVisualStage: (st) => {
        if (!STAGE_META[st]) st = "hearing";
        currentVisualStage = st;
      },
      markStageEnteredNow: () => {},
      rebuildPartModules: () => {},
      resetUserCamera: () => {
        userCameraModified = false;
        userYawOffset = 0;
        userPitchOffset = 0;
        userZoomFactor = 1.0;
        userPanX = 0;
        userPanY = 0;
        notifyCameraState();
      },
      syncViewportLayout: () => {},
      getCameraState: () => ({
        modified: userCameraModified,
        yawOffset: userYawOffset,
        pitchOffset: userPitchOffset,
        zoomFactor: userZoomFactor,
        panX: userPanX,
        panY: userPanY,
      }),
      adjustUserCameraForTest: ({ yawDelta = 0, pitchDelta = 0, zoomFactor = null, panX = null, panY = null } = {}) => {
        userYawOffset += yawDelta;
        userPitchOffset += pitchDelta;
        if (typeof zoomFactor === "number") userZoomFactor = zoomFactor;
        if (typeof panX === "number") userPanX = panX;
        if (typeof panY === "number") userPanY = panY;
        userCameraModified = true;
        notifyCameraState();
      },
    };
  }
}
