import * as THREE from 'three';
import { OpponentProfile } from '../game/AIController';

export type HairStyleId = 'SWEPT_MODERN' | 'PARTED_SPORT' | 'SHORT_CROP' | 'NORDIC_SWEPT';

export interface AthleteAppearance {
  backName: string;
  countryCode: string;
  jerseyPrimary: string;
  jerseySecondary: string;
  jerseyAccent: string;
  jerseyText: string;
  shortsColor: string;
  shortsStripe: string;
  shoeAccent: string;
  wristbandColor: string;
  skinHex: string;
  skinWarmHex: string;
  hairHex: string;
  hairHighlightHex: string;
  eyeColor: string;
  hairStyle: HairStyleId;
}

const ATHLETE_PRESETS: Record<string, AthleteAppearance> = {
  LIN: {
    backName: 'LIN',
    countryCode: 'TPE',
    jerseyPrimary: '#1d4ed8',
    jerseySecondary: '#102a78',
    jerseyAccent: '#dc2626',
    jerseyText: '#ffffff',
    shortsColor: '#0c1630',
    shortsStripe: '#dc2626',
    shoeAccent: '#2563eb',
    wristbandColor: '#dc2626',
    skinHex: '#c58f6c',
    skinWarmHex: '#ae7452',
    hairHex: '#15151b',
    hairHighlightHex: '#272834',
    eyeColor: '#241812',
    hairStyle: 'SWEPT_MODERN',
  },
  SATO: {
    backName: 'SATO',
    countryCode: 'JPN',
    jerseyPrimary: '#161f36',
    jerseySecondary: '#0c1120',
    jerseyAccent: '#e11d48',
    jerseyText: '#ffffff',
    shortsColor: '#0e1320',
    shortsStripe: '#f59e0b',
    shoeAccent: '#e11d48',
    wristbandColor: '#f1f5f9',
    skinHex: '#c99472',
    skinWarmHex: '#b27a58',
    hairHex: '#17161c',
    hairHighlightHex: '#2a2936',
    eyeColor: '#241812',
    hairStyle: 'PARTED_SPORT',
  },
  CHEN: {
    backName: 'CHEN',
    countryCode: 'CHN',
    jerseyPrimary: '#c81e2b',
    jerseySecondary: '#7f111b',
    jerseyAccent: '#f5c518',
    jerseyText: '#fffbeb',
    shortsColor: '#13161f',
    shortsStripe: '#f5c518',
    shoeAccent: '#dc2626',
    wristbandColor: '#f5c518',
    skinHex: '#be8562',
    skinWarmHex: '#a56c4a',
    hairHex: '#141418',
    hairHighlightHex: '#262630',
    eyeColor: '#1f1610',
    hairStyle: 'SHORT_CROP',
  },
  LINDHOLM: {
    backName: 'LINDHOLM',
    countryCode: 'SWE',
    jerseyPrimary: '#eab308',
    jerseySecondary: '#ca8a04',
    jerseyAccent: '#1d4ed8',
    jerseyText: '#0f2563',
    shortsColor: '#172e6e',
    shortsStripe: '#facc15',
    shoeAccent: '#1d4ed8',
    wristbandColor: '#1d4ed8',
    skinHex: '#d4a182',
    skinWarmHex: '#bc8464',
    hairHex: '#b89046',
    hairHighlightHex: '#d4b26a',
    eyeColor: '#2c5b84',
    hairStyle: 'NORDIC_SWEPT',
  },
};

function hexNumToCss(n: number): string {
  return '#' + n.toString(16).padStart(6, '0');
}

export function resolveAppearance(profile: OpponentProfile): AthleteAppearance {
  const preset = ATHLETE_PRESETS[profile.id.toUpperCase()];
  if (preset) return preset;
  return {
    backName: profile.id.toUpperCase().slice(0, 10),
    countryCode: profile.country.toUpperCase().slice(0, 3),
    jerseyPrimary: hexNumToCss(profile.kit[0]),
    jerseySecondary: hexNumToCss(profile.kit[1]),
    jerseyAccent: hexNumToCss(profile.kit[2]),
    jerseyText: '#ffffff',
    shortsColor: '#111827',
    shortsStripe: hexNumToCss(profile.kit[2]),
    shoeAccent: hexNumToCss(profile.kit[0]),
    wristbandColor: hexNumToCss(profile.kit[2]),
    skinHex: '#c58f6c',
    skinWarmHex: '#ae7452',
    hairHex: '#16161c',
    hairHighlightHex: '#282834',
    eyeColor: '#241812',
    hairStyle: 'SWEPT_MODERN',
  };
}

export interface HumanRigBones {
  hips: THREE.Bone;
  spine: THREE.Bone;
  spine1: THREE.Bone;
  spine2: THREE.Bone;
  neck: THREE.Bone;
  head: THREE.Bone;
  rightShoulder: THREE.Bone;
  rightArm: THREE.Bone;
  rightForeArm: THREE.Bone;
  rightHand: THREE.Bone;
  leftShoulder: THREE.Bone;
  leftArm: THREE.Bone;
  leftForeArm: THREE.Bone;
  leftHand: THREE.Bone;
  rightUpLeg: THREE.Bone;
  rightLeg: THREE.Bone;
  rightFoot: THREE.Bone;
  leftUpLeg: THREE.Bone;
  leftLeg: THREE.Bone;
  leftFoot: THREE.Bone;
}

export interface BuiltHumanAthlete {
  root: THREE.Group;
  bones: HumanRigBones;
  skeleton: THREE.Skeleton;
  hipsRestY: number;
  paddleAnchor: THREE.Group;
  applyAppearance: (profile: OpponentProfile) => void;
  dispose: () => void;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function packWeights(pairs: Array<[number, number]>): { idx: [number, number, number, number]; w: [number, number, number, number] } {
  const filtered = pairs.filter((p) => p[1] > 1e-4).sort((a, b) => b[1] - a[1]).slice(0, 4);
  let sum = 0;
  for (const p of filtered) sum += p[1];
  if (sum <= 1e-6) {
    return { idx: [0, 0, 0, 0], w: [1, 0, 0, 0] };
  }
  const idx: [number, number, number, number] = [0, 0, 0, 0];
  const w: [number, number, number, number] = [0, 0, 0, 0];
  for (let i = 0; i < filtered.length; i++) {
    idx[i] = filtered[i][0];
    w[i] = filtered[i][1] / sum;
  }
  return { idx, w };
}

function smoothLoftSeamNormals(geo: THREE.BufferGeometry, ringCount: number, radialSegs: number): void {
  geo.computeVertexNormals();
  const nAttr = geo.getAttribute('normal') as THREE.BufferAttribute;
  const stride = radialSegs + 1;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  for (let i = 0; i < ringCount; i++) {
    const i0 = i * stride;
    const i1 = i0 + radialSegs;
    a.fromBufferAttribute(nAttr, i0);
    b.fromBufferAttribute(nAttr, i1);
    a.add(b).normalize();
    nAttr.setXYZ(i0, a.x, a.y, a.z);
    nAttr.setXYZ(i1, a.x, a.y, a.z);
  }
  nAttr.needsUpdate = true;
}

// ============================================================================
// PROCEDURAL PBR CANVAS TEXTURES (MATTE SPORTSWEAR, SKIN, FACE, HAIR, SOCKS)
// ============================================================================

function drawFabricMicroWeave(ctx: CanvasRenderingContext2D, w: number, h: number, alpha = 0.025): void {
  ctx.save();
  ctx.fillStyle = `rgba(255,255,255,${alpha})`;
  for (let y = 0; y < h; y += 6) {
    ctx.fillRect(0, y, w, 1);
  }
  ctx.fillStyle = `rgba(0,0,0,${alpha * 0.9})`;
  for (let x = 0; x < w; x += 6) {
    ctx.fillRect(x, 0, 1, h);
  }
  ctx.restore();
}

/**
 * High-res 1024x1024 national team table tennis jersey texture.
 * UV layout on torso SkinnedMesh:
 *   u = 0.00 -> character right side seam (-X)
 *   u = 0.25 -> FRONT center (+Z), reading naturally left-to-right
 *   u = 0.50 -> character left side seam (+X)
 *   u = 0.75 -> BACK center (-Z), reading naturally left-to-right
 *   v = 1 (canvas y = 0) -> collar / shoulders
 *   v = 0 (canvas y = 1024) -> bottom hem
 */
function createJerseyTexture(app: AthleteAppearance): THREE.CanvasTexture {
  const W = 1024;
  const H = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, app.jerseyPrimary);
  bg.addColorStop(0.72, app.jerseyPrimary);
  bg.addColorStop(1, app.jerseySecondary);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Subtle side mesh ventilation panels at u=0, u=0.5, u=1.0
  ctx.fillStyle = app.jerseySecondary;
  ctx.globalAlpha = 0.36;
  ctx.fillRect(0, 180, 48, H - 180);
  ctx.fillRect(W * 0.5 - 48, 180, 96, H - 180);
  ctx.fillRect(W - 48, 180, 48, H - 180);
  ctx.globalAlpha = 1;

  // Dynamic modern WTT diagonal graphic slashes across FRONT (u: 0..0.5) & lower BACK (u: 0.5..1)
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(40, 620);
  ctx.lineTo(475, 290);
  ctx.lineTo(475, 420);
  ctx.lineTo(40, 760);
  ctx.closePath();
  ctx.fillStyle = app.jerseySecondary;
  ctx.globalAlpha = 0.48;
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(55, 675);
  ctx.lineTo(465, 355);
  ctx.lineTo(465, 398);
  ctx.lineTo(55, 720);
  ctx.closePath();
  ctx.fillStyle = app.jerseyAccent;
  ctx.globalAlpha = 0.92;
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(85, 755);
  ctx.lineTo(455, 465);
  ctx.lineTo(455, 484);
  ctx.lineTo(85, 774);
  ctx.closePath();
  ctx.fillStyle = app.countryCode === 'JPN' ? '#f59e0b' : '#ffffff';
  ctx.globalAlpha = 0.85;
  ctx.fill();

  if (app.countryCode === 'CHN') {
    ctx.strokeStyle = 'rgba(245, 197, 24, 0.35)';
    ctx.lineWidth = 6;
    for (let k = 0; k < 5; k++) {
      ctx.beginPath();
      ctx.moveTo(110 + k * 28, 860 - k * 22);
      ctx.lineTo(256, 760 - k * 22);
      ctx.lineTo(402 - k * 28, 860 - k * 22);
      ctx.stroke();
    }
  } else if (app.countryCode === 'JPN') {
    ctx.fillStyle = 'rgba(245, 158, 11, 0.25)';
    ctx.beginPath();
    ctx.moveTo(560, 880);
    ctx.lineTo(960, 680);
    ctx.lineTo(960, 745);
    ctx.lineTo(560, 945);
    ctx.closePath();
    ctx.fill();
  }

  // Lower back subtle athletic chevron/stripe (well below back nameplate)
  ctx.beginPath();
  ctx.moveTo(548, 760);
  ctx.lineTo(988, 630);
  ctx.lineTo(988, 695);
  ctx.lineTo(548, 830);
  ctx.closePath();
  ctx.fillStyle = app.jerseyAccent;
  ctx.globalAlpha = 0.88;
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(548, 845);
  ctx.lineTo(988, 715);
  ctx.lineTo(988, 738);
  ctx.lineTo(548, 868);
  ctx.closePath();
  ctx.fillStyle = app.countryCode === 'JPN' ? '#f59e0b' : '#ffffff';
  ctx.globalAlpha = 0.78;
  ctx.fill();
  ctx.restore();

  // Crisp V-neck collar trim on FRONT (centered x = 256)
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(174, 0);
  ctx.lineTo(256, 138);
  ctx.lineTo(338, 0);
  ctx.lineWidth = 24;
  ctx.strokeStyle = app.jerseyAccent;
  ctx.lineJoin = 'round';
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(182, 0);
  ctx.lineTo(256, 124);
  ctx.lineTo(330, 0);
  ctx.lineWidth = 9;
  ctx.strokeStyle = app.countryCode === 'SWE' ? '#1d4ed8' : '#ffffff';
  ctx.stroke();

  // Clean back collar trim (centered x = 768)
  ctx.fillStyle = app.jerseyAccent;
  ctx.fillRect(656, 0, 224, 30);
  ctx.fillStyle = app.countryCode === 'SWE' ? '#1d4ed8' : '#ffffff';
  ctx.fillRect(670, 22, 196, 8);
  ctx.restore();

  // FRONT: National team shield crest on left chest (x ≈ 338)
  ctx.save();
  const cx = 338;
  const cy = 244;
  ctx.fillStyle = app.jerseyAccent;
  ctx.beginPath();
  ctx.moveTo(cx - 25, cy - 26);
  ctx.lineTo(cx + 25, cy - 26);
  ctx.lineTo(cx + 25, cy + 7);
  ctx.lineTo(cx, cy + 30);
  ctx.lineTo(cx - 25, cy + 7);
  ctx.closePath();
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 17px "Inter", "Arial Black", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(app.countryCode, cx, cy - 1);

  // Subtle athletic brand mark on right chest (x ≈ 176)
  ctx.fillStyle = app.jerseyText;
  ctx.globalAlpha = 0.9;
  ctx.font = '900 22px "Inter", system-ui, sans-serif';
  ctx.fillText('WTT', 176, 240);
  ctx.fillStyle = app.jerseyAccent;
  ctx.fillRect(152, 256, 48, 5);
  ctx.globalAlpha = 1;

  // Center chest country code wordmark
  ctx.fillStyle = app.jerseyText;
  ctx.globalAlpha = 0.92;
  ctx.font = '800 32px "Inter", system-ui, sans-serif';
  ctx.fillText(app.countryCode, 256, 348);
  ctx.globalAlpha = 1;
  ctx.restore();

  // BACK: High-contrast readable Athlete Nameplate + Country Code (centered at x = 768)
  ctx.save();
  const bx = 768;
  const nameFontSize = app.backName.length > 6 ? 62 : app.backName.length > 4 ? 78 : 88;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.font = `900 ${nameFontSize}px "Inter", "Helvetica Neue", Arial, sans-serif`;
  ctx.lineWidth = 10;
  ctx.strokeStyle = 'rgba(8, 12, 24, 0.45)';
  ctx.strokeText(app.backName, bx, 282);
  ctx.fillStyle = app.jerseyText;
  ctx.fillText(app.backName, bx, 282);

  ctx.fillStyle = app.jerseyAccent;
  ctx.fillRect(bx - 115, 340, 230, 10);
  if (app.countryCode === 'TPE') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(bx - 115, 352, 230, 5);
  } else if (app.countryCode === 'JPN') {
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(bx - 115, 352, 230, 5);
  }

  ctx.font = '900 58px "Inter", "Helvetica Neue", Arial, sans-serif';
  ctx.lineWidth = 8;
  ctx.strokeStyle = 'rgba(8, 12, 24, 0.42)';
  ctx.strokeText(app.countryCode, bx, 414);
  ctx.fillStyle = app.jerseyText;
  ctx.fillText(app.countryCode, bx, 414);

  ctx.globalAlpha = 0.72;
  ctx.font = '800 22px "Inter", system-ui, sans-serif';
  ctx.fillStyle = app.jerseyText;
  ctx.fillText('WTT GRAND SMASH', bx, 508);
  ctx.globalAlpha = 1;
  ctx.restore();

  ctx.fillStyle = 'rgba(0,0,0,0.20)';
  ctx.fillRect(0, H - 18, W, 18);

  drawFabricMicroWeave(ctx, W, H, 0.022);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

/**
 * Sleeve texture: matches torso jerseyPrimary seamlessly at shoulder (v=0) with crisp cuff band at v=1.
 */
function createSleeveTexture(app: AthleteAppearance): THREE.CanvasTexture {
  const W = 256;
  const H = 256;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = app.jerseyPrimary;
  ctx.fillRect(0, 0, W, H);

  // Crisp accent band near sleeve cuff (canvas top = v=1 = cuff end)
  ctx.fillStyle = app.jerseyAccent;
  ctx.fillRect(0, 0, W, 30);
  ctx.fillStyle = app.countryCode === 'SWE' ? '#1d4ed8' : app.countryCode === 'JPN' ? '#f59e0b' : '#ffffff';
  ctx.fillRect(0, 30, W, 9);

  drawFabricMicroWeave(ctx, W, H, 0.022);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

function createShortsTexture(app: AthleteAppearance, sideSign: -1 | 1): THREE.CanvasTexture {
  const W = 256;
  const H = 256;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = app.shortsColor;
  ctx.fillRect(0, 0, W, H);

  const stripeX = sideSign < 0 ? 0 : W * 0.5;
  ctx.fillStyle = app.shortsStripe;
  if (sideSign < 0) {
    ctx.fillRect(0, 36, 15, H - 36);
    ctx.fillRect(W - 15, 36, 15, H - 36);
    ctx.fillStyle = '#ffffff';
    ctx.globalAlpha = 0.72;
    ctx.fillRect(17, 36, 4, H - 36);
    ctx.fillRect(W - 21, 36, 4, H - 36);
  } else {
    ctx.fillRect(stripeX - 15, 36, 30, H - 36);
    ctx.fillStyle = '#ffffff';
    ctx.globalAlpha = 0.72;
    ctx.fillRect(stripeX - 21, 36, 4, H - 36);
    ctx.fillRect(stripeX + 17, 36, 4, H - 36);
  }
  ctx.globalAlpha = 1;

  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  ctx.fillRect(0, H - 14, W, 4);

  drawFabricMicroWeave(ctx, W, H, 0.022);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

function createSockTexture(app: AthleteAppearance): THREE.CanvasTexture {
  const W = 256;
  const H = 256;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#edf1f5';
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = 'rgba(15,23,42,0.045)';
  for (let x = 0; x < W; x += 8) {
    ctx.fillRect(x, 0, 2, H);
  }

  ctx.fillStyle = app.jerseyPrimary;
  ctx.fillRect(0, 28, W, 16);
  ctx.fillStyle = app.jerseyAccent;
  ctx.fillRect(0, 54, W, 10);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

/**
 * Clean sculpted human face CanvasTexture (512x512).
 * UV: u = 0.50 -> exact front center (+Z), v = 1 (y = 0) -> crown, v = 0 (y = 512) -> chin.
 * Keep jaw/cheeks 100% clean natural skin — ZERO dark jaw masks!
 */
function createFaceTexture(app: AthleteAppearance): THREE.CanvasTexture {
  const W = 512;
  const H = 512;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  // Even, warm, matte human skin base
  ctx.fillStyle = app.skinHex;
  ctx.fillRect(0, 0, W, H);

  // Subtle organic cheek & nose warmth (soft, healthy athletic tone)
  const drawSoftRadial = (cx: number, cy: number, r: number, color: string, alpha: number) => {
    ctx.save();
    ctx.globalAlpha = alpha;
    const g = ctx.createRadialGradient(cx, cy, r * 0.1, cx, cy, r);
    g.addColorStop(0, color);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  drawSoftRadial(214, 294, 34, '#c06a50', 0.14);
  drawSoftRadial(298, 294, 34, '#c06a50', 0.14);
  drawSoftRadial(256, 286, 18, app.skinWarmHex, 0.16);
  drawSoftRadial(226, 250, 20, app.skinWarmHex, 0.18);
  drawSoftRadial(286, 250, 20, app.skinWarmHex, 0.18);

  // Softly tapered back-of-head & crown hairline ONLY (stays cleanly behind ears & well above nape!)
  ctx.save();
  ctx.fillStyle = app.hairHex;
  ctx.fillRect(0, 0, W, 148);

  // Tapered athletic fade on back of skull (x < 96 and x > 416 ONLY -> strictly behind the ears!)
  const napeGradL = ctx.createLinearGradient(0, 140, 0, 310);
  napeGradL.addColorStop(0, app.hairHex);
  napeGradL.addColorStop(0.68, app.hairHex);
  napeGradL.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = napeGradL;
  ctx.beginPath();
  ctx.moveTo(0, 140);
  ctx.lineTo(106, 140);
  ctx.quadraticCurveTo(96, 230, 74, 298);
  ctx.lineTo(0, 304);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(W, 140);
  ctx.lineTo(W - 106, 140);
  ctx.quadraticCurveTo(W - 96, 230, W - 74, 298);
  ctx.lineTo(W, 304);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Focused athletic eyebrows
  ctx.strokeStyle = app.hairHex;
  ctx.lineCap = 'round';
  ctx.lineWidth = 6.5;
  ctx.beginPath();
  ctx.moveTo(204, 224);
  ctx.quadraticCurveTo(226, 217, 245, 226);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(308, 224);
  ctx.quadraticCurveTo(286, 217, 267, 226);
  ctx.stroke();

  // Natural focused athletic eyes
  const drawEye = (ex: number) => {
    ctx.fillStyle = '#f3eee9';
    ctx.beginPath();
    ctx.ellipse(ex, 248, 13.5, 6.0, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = app.eyeColor;
    ctx.beginPath();
    ctx.arc(ex, 248, 5.6, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#09090d';
    ctx.beginPath();
    ctx.arc(ex, 248, 2.7, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    ctx.beginPath();
    ctx.arc(ex - 1.8, 246.2, 1.3, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#241813';
    ctx.lineWidth = 3.0;
    ctx.beginPath();
    ctx.moveTo(ex - 14.5, 248);
    ctx.quadraticCurveTo(ex, 239.5, ex + 14.5, 248);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(92, 54, 38, 0.22)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(ex - 10, 254);
    ctx.quadraticCurveTo(ex, 256.5, ex + 10, 254);
    ctx.stroke();
  };
  drawEye(227);
  drawEye(285);

  // Subtle nose bridge & nostril shading
  ctx.fillStyle = 'rgba(110, 62, 42, 0.22)';
  ctx.beginPath();
  ctx.ellipse(250, 294, 4.2, 2.3, 0.2, 0, Math.PI * 2);
  ctx.ellipse(262, 294, 4.2, 2.3, -0.2, 0, Math.PI * 2);
  ctx.fill();

  // Natural closed athletic mouth (clean warm lip tone)
  ctx.fillStyle = 'rgba(154, 86, 68, 0.44)';
  ctx.beginPath();
  ctx.ellipse(256, 326, 17, 4.8, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(104, 54, 42, 0.56)';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(238, 326);
  ctx.quadraticCurveTo(256, 329, 274, 326);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createHairTexture(app: AthleteAppearance): THREE.CanvasTexture {
  const W = 256;
  const H = 256;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = app.hairHex;
  ctx.fillRect(0, 0, W, H);

  for (let i = 0; i < 480; i++) {
    const x = (i * 37) % W;
    const len = 30 + ((i * 73) % 130);
    const y = (i * 53) % H;
    ctx.strokeStyle = i % 3 === 0 ? app.hairHighlightHex : 'rgba(0,0,0,0.34)';
    ctx.globalAlpha = i % 3 === 0 ? 0.28 : 0.24;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (i % 5) - 2, y + len);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

// ============================================================================
// SMOOTH ANATOMICAL SKINNED GEOMETRY BUILDERS
// ============================================================================

interface BoneIndexMap {
  hips: number;
  spine: number;
  spine1: number;
  spine2: number;
  neck: number;
  head: number;
  rightShoulder: number;
  rightArm: number;
  rightForeArm: number;
  rightHand: number;
  leftShoulder: number;
  leftArm: number;
  leftForeArm: number;
  leftHand: number;
  rightUpLeg: number;
  rightLeg: number;
  rightFoot: number;
  leftUpLeg: number;
  leftLeg: number;
  leftFoot: number;
}

/**
 * Smooth anatomical torso jersey SkinnedMesh (y = 0.87..1.50).
 * Rounded natural athletic shoulders that blend cleanly into short sleeves (ZERO shoulder pads!).
 */
function buildTorsoJerseyGeometry(bi: BoneIndexMap): THREE.BufferGeometry {
  const radialSegs = 36;
  const profiles: Array<{ y: number; rx: number; rz: number; zc: number; chest?: number; backFlat?: number }> = [
    { y: 0.868, rx: 0.152, rz: 0.102, zc: 0.002 },
    { y: 0.885, rx: 0.165, rz: 0.112, zc: 0.004 },
    { y: 0.935, rx: 0.162, rz: 0.111, zc: 0.005 },
    { y: 0.990, rx: 0.156, rz: 0.107, zc: 0.006 },
    { y: 1.050, rx: 0.160, rz: 0.110, zc: 0.007 },
    { y: 1.115, rx: 0.168, rz: 0.116, zc: 0.009 },
    { y: 1.180, rx: 0.179, rz: 0.123, zc: 0.010, chest: 0.004, backFlat: 0.004 },
    { y: 1.245, rx: 0.192, rz: 0.128, zc: 0.010, chest: 0.008, backFlat: 0.006 },
    { y: 1.310, rx: 0.204, rz: 0.128, zc: 0.008, chest: 0.010, backFlat: 0.008 },
    { y: 1.368, rx: 0.214, rz: 0.120, zc: 0.004, chest: 0.006, backFlat: 0.006 },
    { y: 1.418, rx: 0.208, rz: 0.108, zc: -0.002, backFlat: 0.004 },
    { y: 1.454, rx: 0.172, rz: 0.095, zc: -0.003 },
    { y: 1.482, rx: 0.116, rz: 0.082, zc: -0.002 },
    { y: 1.500, rx: 0.074, rz: 0.073, zc: -0.001 }, // clean collar rim hugging neck
  ];

  const ringCount = profiles.length;
  const stride = radialSegs + 1;
  const pos: number[] = [];
  const uvs: number[] = [];
  const sIdx: number[] = [];
  const sWgt: number[] = [];
  const indices: number[] = [];

  const yMin = 0.885;
  const yMax = 1.500;

  for (let i = 0; i < ringCount; i++) {
    const p = profiles[i];
    const v = Math.max(0, Math.min(1, (p.y - yMin) / (yMax - yMin)));

    const wHips = 1 - smoothstep(0.91, 1.04, p.y);
    const wSpine = smoothstep(0.91, 1.03, p.y) * (1 - smoothstep(1.07, 1.21, p.y));
    const wSpine1 = smoothstep(1.07, 1.19, p.y) * (1 - smoothstep(1.24, 1.36, p.y));
    const wSpine2 = smoothstep(1.24, 1.35, p.y) * (1 - smoothstep(1.47, 1.52, p.y));
    const wNeck = smoothstep(1.47, 1.515, p.y);
    const packed = packWeights([
      [bi.hips, wHips],
      [bi.spine, wSpine],
      [bi.spine1, wSpine1],
      [bi.spine2, wSpine2],
      [bi.neck, wNeck],
    ]);

    for (let j = 0; j <= radialSegs; j++) {
      const u = j / radialSegs;
      const theta = -Math.PI / 2 + u * Math.PI * 2;
      const sx = Math.sin(theta);
      const cz = Math.cos(theta);

      let rx = p.rx;
      let rz = p.rz;

      if (p.chest && cz > 0) {
        const pec = Math.sin(Math.abs(sx) * Math.PI) * cz;
        rz += p.chest * pec;
      }
      if (p.backFlat && cz < 0) {
        rz -= p.backFlat * Math.pow(-cz, 2);
      }

      let y = p.y;
      if (i >= ringCount - 2 && cz > 0.3) {
        y -= 0.024 * Math.pow((cz - 0.3) / 0.7, 1.6);
      }

      pos.push(rx * sx, y, p.zc + rz * cz);
      uvs.push(u, v);
      sIdx.push(...packed.idx);
      sWgt.push(...packed.w);
    }
  }

  for (let i = 0; i < ringCount - 1; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const c = (i + 1) * stride + j;
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(sIdx, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sWgt, 4));
  geo.setIndex(indices);
  smoothLoftSeamNormals(geo, ringCount, radialSegs);
  return geo;
}

/**
 * Natural athletic human neck connecting collar (y=1.47) smoothly into skull base (y=1.575).
 */
function buildNeckGeometry(bi: BoneIndexMap): THREE.BufferGeometry {
  const radialSegs = 24;
  const rings = [
    { y: 1.465, rx: 0.072, rz: 0.068, zc: -0.002 },
    { y: 1.495, rx: 0.063, rz: 0.062, zc: 0.000 },
    { y: 1.525, rx: 0.058, rz: 0.059, zc: 0.002 },
    { y: 1.555, rx: 0.057, rz: 0.060, zc: 0.004 },
    { y: 1.580, rx: 0.059, rz: 0.062, zc: 0.005 },
  ];
  const stride = radialSegs + 1;
  const pos: number[] = [];
  const uvs: number[] = [];
  const sIdx: number[] = [];
  const sWgt: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < rings.length; i++) {
    const r = rings[i];
    const v = i / (rings.length - 1);
    const wSpine2 = 1 - smoothstep(1.465, 1.505, r.y);
    const wNeck = smoothstep(1.465, 1.505, r.y) * (1 - smoothstep(1.520, 1.565, r.y));
    const wHead = smoothstep(1.520, 1.565, r.y);
    const packed = packWeights([
      [bi.spine2, wSpine2],
      [bi.neck, wNeck],
      [bi.head, wHead],
    ]);
    for (let j = 0; j <= radialSegs; j++) {
      const u = j / radialSegs;
      const theta = u * Math.PI * 2;
      pos.push(r.rx * Math.sin(theta), r.y, r.zc + r.rz * Math.cos(theta));
      uvs.push(u, v);
      sIdx.push(...packed.idx);
      sWgt.push(...packed.w);
    }
  }
  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const c = (i + 1) * stride + j;
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(sIdx, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sWgt, 4));
  geo.setIndex(indices);
  smoothLoftSeamNormals(geo, rings.length, radialSegs);
  return geo;
}

/**
 * Continuous multi-material SkinnedMesh for one arm:
 *   Group 0: Fitted short jersey sleeve (inner rings at t<=0 are 100% spine2 so ZERO lifting shoulder pads!)
 *   Group 1: Exposed bicep, organic elbow & tapered forearm skin
 *   Group 2: Matte cloth athletic wrist sweatband
 */
function buildArmGeometry(sx: -1 | 1, bi: BoneIndexMap): THREE.BufferGeometry {
  const radialSegs = 24;
  const shoulderX = sx * 0.195;
  const shoulderY = 1.415;
  const shoulderZ = -0.004;

  const armBone = sx < 0 ? bi.rightArm : bi.leftArm;
  const foreBone = sx < 0 ? bi.rightForeArm : bi.leftForeArm;
  const handBone = sx < 0 ? bi.rightHand : bi.leftHand;

  interface ArmRing {
    t: number;
    ry: number;
    rz: number;
    yc?: number;
    zc?: number;
    v: number;
  }

  const sleeveRings: ArmRing[] = [
    { t: -0.045, ry: 0.064, rz: 0.064, yc: -0.012, v: 0.0 }, // 100% spine2, tucked cleanly inside torso shoulder!
    { t: -0.010, ry: 0.066, rz: 0.066, yc: -0.008, v: 0.16 }, // 100% spine2, flush with rounded shoulder contour
    { t: 0.024, ry: 0.065, rz: 0.064, yc: -0.004, v: 0.34 },
    { t: 0.065, ry: 0.063, rz: 0.061, yc: -0.001, v: 0.56 },
    { t: 0.115, ry: 0.061, rz: 0.059, yc: 0.0, v: 0.78 },
    { t: 0.162, ry: 0.060, rz: 0.058, yc: 0.0, v: 1.0 }, // sleeve cuff rim
    { t: 0.160, ry: 0.050, rz: 0.048, yc: 0.0, v: 1.0 }, // inner cuff tuck
  ];

  const skinRings: ArmRing[] = [
    { t: 0.142, ry: 0.049, rz: 0.047, v: 0.0 },
    { t: 0.192, ry: 0.048, rz: 0.046, v: 0.14 },
    { t: 0.240, ry: 0.044, rz: 0.042, v: 0.26 },
    { t: 0.275, ry: 0.042, rz: 0.040, v: 0.36 }, // smooth organic elbow
    { t: 0.315, ry: 0.044, rz: 0.042, zc: 0.002, v: 0.47 },
    { t: 0.365, ry: 0.043, rz: 0.040, zc: 0.002, v: 0.60 },
    { t: 0.425, ry: 0.038, rz: 0.035, v: 0.75 },
    { t: 0.480, ry: 0.033, rz: 0.029, v: 0.89 },
    { t: 0.525, ry: 0.030, rz: 0.024, v: 0.96 },
    { t: 0.556, ry: 0.027, rz: 0.021, v: 1.0 }, // extends cleanly into palm -> zero wrist gap!
  ];

  const bandRings: ArmRing[] = [
    { t: 0.456, ry: 0.035, rz: 0.031, v: 0.0 },
    { t: 0.460, ry: 0.040, rz: 0.036, v: 0.15 },
    { t: 0.504, ry: 0.037, rz: 0.033, v: 0.85 },
    { t: 0.508, ry: 0.032, rz: 0.028, v: 1.0 },
  ];

  const pos: number[] = [];
  const uvs: number[] = [];
  const sIdx: number[] = [];
  const sWgt: number[] = [];
  const indices: number[] = [];
  const groups: Array<{ start: number; count: number; materialIndex: number }> = [];

  const weightForT = (t: number) => {
    // Inner shoulder vertices (t <= 0) stay 100% anchored to spine2 -> ZERO upward-levering shoulder pads!
    const armRamp = smoothstep(-0.002, 0.078, t);
    const wSpine2 = 1 - armRamp;
    const elbowT = smoothstep(0.22, 0.33, t);
    const wArm = armRamp * (1 - elbowT);
    const wristT = smoothstep(0.505, 0.54, t);
    const wFore = armRamp * elbowT * (1 - wristT);
    const wHand = armRamp * elbowT * wristT;
    return packWeights([
      [bi.spine2, wSpine2],
      [armBone, wArm],
      [foreBone, wFore],
      [handBone, wHand],
    ]);
  };

  const sections: Array<{ rings: ArmRing[]; matIdx: number }> = [
    { rings: sleeveRings, matIdx: 0 },
    { rings: skinRings, matIdx: 1 },
    { rings: bandRings, matIdx: 2 },
  ];

  const stride = radialSegs + 1;
  const sectionVertexRanges: Array<{ baseVert: number; ringCount: number }> = [];

  for (const sec of sections) {
    const baseVert = pos.length / 3;
    const indexStart = indices.length;
    sectionVertexRanges.push({ baseVert, ringCount: sec.rings.length });

    for (let i = 0; i < sec.rings.length; i++) {
      const r = sec.rings[i];
      const packed = weightForT(r.t);
      const x = shoulderX + sx * r.t;

      for (let j = 0; j <= radialSegs; j++) {
        const u = j / radialSegs;
        const theta = u * Math.PI * 2;
        const y = shoulderY + (r.yc ?? 0) + r.ry * Math.cos(theta);
        const z = shoulderZ + (r.zc ?? 0) + r.rz * Math.sin(theta);
        pos.push(x, y, z);
        uvs.push(u, r.v);
        sIdx.push(...packed.idx);
        sWgt.push(...packed.w);
      }
    }

    for (let i = 0; i < sec.rings.length - 1; i++) {
      for (let j = 0; j < radialSegs; j++) {
        const a = baseVert + i * stride + j;
        const b = a + 1;
        const c = baseVert + (i + 1) * stride + j;
        const d = c + 1;
        if (sx > 0) {
          indices.push(a, b, d, a, d, c);
        } else {
          indices.push(a, c, d, a, d, b);
        }
      }
    }

    groups.push({ start: indexStart, count: indices.length - indexStart, materialIndex: sec.matIdx });
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(sIdx, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sWgt, 4));
  geo.setIndex(indices);
  for (const g of groups) geo.addGroup(g.start, g.count, g.materialIndex);

  geo.computeVertexNormals();
  const nAttr = geo.getAttribute('normal') as THREE.BufferAttribute;
  const va = new THREE.Vector3();
  const vb = new THREE.Vector3();
  for (const sr of sectionVertexRanges) {
    for (let i = 0; i < sr.ringCount; i++) {
      const i0 = sr.baseVert + i * stride;
      const i1 = i0 + radialSegs;
      va.fromBufferAttribute(nAttr, i0);
      vb.fromBufferAttribute(nAttr, i1);
      va.add(vb).normalize();
      nAttr.setXYZ(i0, va.x, va.y, va.z);
      nAttr.setXYZ(i1, va.x, va.y, va.z);
    }
  }
  nAttr.needsUpdate = true;
  return geo;
}

/**
 * Pelvis / shorts waistband & trunk (y = 0.76..0.97), weighted to hips.
 */
function buildPelvisShortsGeometry(bi: BoneIndexMap): THREE.BufferGeometry {
  const radialSegs = 32;
  const rings = [
    { y: 0.765, rx: 0.140, rz: 0.092, zc: -0.002 },
    { y: 0.810, rx: 0.168, rz: 0.114, zc: -0.002 },
    { y: 0.875, rx: 0.174, rz: 0.119, zc: 0.000 },
    { y: 0.935, rx: 0.166, rz: 0.114, zc: 0.002 },
    { y: 0.972, rx: 0.156, rz: 0.106, zc: 0.003 },
  ];
  const stride = radialSegs + 1;
  const pos: number[] = [];
  const uvs: number[] = [];
  const sIdx: number[] = [];
  const sWgt: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < rings.length; i++) {
    const r = rings[i];
    const v = i / (rings.length - 1);
    const wSpine = smoothstep(0.93, 0.98, r.y) * 0.35;
    const packed = packWeights([
      [bi.hips, 1 - wSpine],
      [bi.spine, wSpine],
    ]);
    for (let j = 0; j <= radialSegs; j++) {
      const u = j / radialSegs;
      const theta = -Math.PI / 2 + u * Math.PI * 2;
      pos.push(r.rx * Math.sin(theta), r.y, r.zc + r.rz * Math.cos(theta));
      uvs.push(u, v);
      sIdx.push(...packed.idx);
      sWgt.push(...packed.w);
    }
  }
  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const c = (i + 1) * stride + j;
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(sIdx, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sWgt, 4));
  geo.setIndex(indices);
  smoothLoftSeamNormals(geo, rings.length, radialSegs);
  return geo;
}

/**
 * Continuous multi-material SkinnedMesh for one leg:
 *   Group 0: Athletic shorts leg (top rings y >= 0.89 are 100% hips so ZERO hip-wing flare!)
 *   Group 1: Exposed lower thigh, smooth sculpted knee & athletic calf skin
 *   Group 2: Ribbed white athletic crew sock
 */
function buildLegGeometry(sx: -1 | 1, bi: BoneIndexMap): THREE.BufferGeometry {
  const radialSegs = 26;
  const hipX = sx * 0.102;
  const upBone = sx < 0 ? bi.rightUpLeg : bi.leftUpLeg;
  const legBone = sx < 0 ? bi.rightLeg : bi.leftLeg;
  const footBone = sx < 0 ? bi.rightFoot : bi.leftFoot;

  interface LegRing {
    y: number;
    rx: number;
    rz: number;
    xc?: number;
    zc?: number;
    v: number;
  }

  const shortsRings: LegRing[] = [
    { y: 0.915, rx: 0.082, rz: 0.094, xc: -sx * 0.022, v: 1.0 }, // 100% hips, tucked cleanly inside pelvis!
    { y: 0.865, rx: 0.090, rz: 0.098, xc: -sx * 0.010, v: 0.82 },
    { y: 0.805, rx: 0.094, rz: 0.099, xc: -sx * 0.002, v: 0.58 },
    { y: 0.725, rx: 0.091, rz: 0.094, v: 0.28 },
    { y: 0.645, rx: 0.087, rz: 0.089, v: 0.0 }, // athletic shorts hem
    { y: 0.648, rx: 0.070, rz: 0.072, v: 0.0 }, // tucked hem lip
  ];

  const skinRings: LegRing[] = [
    { y: 0.670, rx: 0.074, rz: 0.078, v: 1.0 },
    { y: 0.600, rx: 0.068, rz: 0.071, zc: 0.003, v: 0.85 },
    { y: 0.535, rx: 0.060, rz: 0.063, zc: 0.004, v: 0.71 },
    { y: 0.490, rx: 0.056, rz: 0.059, zc: 0.005, v: 0.61 },
    { y: 0.440, rx: 0.052, rz: 0.054, zc: 0.001, v: 0.50 },
    { y: 0.370, rx: 0.058, rz: 0.063, zc: -0.009, v: 0.35 },
    { y: 0.300, rx: 0.052, rz: 0.056, zc: -0.008, v: 0.20 },
    { y: 0.210, rx: 0.041, rz: 0.045, zc: -0.003, v: 0.0 },
  ];

  const sockRings: LegRing[] = [
    { y: 0.220, rx: 0.041, rz: 0.045, zc: -0.003, v: 1.0 },
    { y: 0.216, rx: 0.045, rz: 0.049, zc: -0.003, v: 0.98 },
    { y: 0.165, rx: 0.042, rz: 0.046, zc: -0.002, v: 0.68 },
    { y: 0.115, rx: 0.040, rz: 0.044, zc: -0.001, v: 0.38 },
    { y: 0.058, rx: 0.040, rz: 0.045, zc: 0.000, v: 0.0 },
  ];

  const pos: number[] = [];
  const uvs: number[] = [];
  const sIdx: number[] = [];
  const sWgt: number[] = [];
  const indices: number[] = [];
  const groups: Array<{ start: number; count: number; materialIndex: number }> = [];

  const weightForY = (y: number) => {
    // Upper shorts (y >= 0.89) anchored 100% to hips, smoothly transferring to upLeg below y=0.89
    const wHips = smoothstep(0.79, 0.895, y);
    const kneeT = 1 - smoothstep(0.43, 0.55, y);
    const ankleT = 1 - smoothstep(0.06, 0.125, y);
    const wUp = (1 - wHips) * (1 - kneeT);
    const wLeg = (1 - wHips) * kneeT * (1 - ankleT);
    const wFoot = (1 - wHips) * kneeT * ankleT;
    return packWeights([
      [bi.hips, wHips],
      [upBone, wUp],
      [legBone, wLeg],
      [footBone, wFoot],
    ]);
  };

  const sections: Array<{ rings: LegRing[]; matIdx: number }> = [
    { rings: shortsRings, matIdx: 0 },
    { rings: skinRings, matIdx: 1 },
    { rings: sockRings, matIdx: 2 },
  ];

  const stride = radialSegs + 1;
  const sectionVertexRanges: Array<{ baseVert: number; ringCount: number }> = [];

  for (const sec of sections) {
    const baseVert = pos.length / 3;
    const indexStart = indices.length;
    sectionVertexRanges.push({ baseVert, ringCount: sec.rings.length });

    for (let i = 0; i < sec.rings.length; i++) {
      const r = sec.rings[i];
      const packed = weightForY(r.y);
      for (let j = 0; j <= radialSegs; j++) {
        const u = j / radialSegs;
        const theta = -Math.PI / 2 + u * Math.PI * 2;
        pos.push(
          hipX + (r.xc ?? 0) + r.rx * Math.sin(theta),
          r.y,
          (r.zc ?? 0) + r.rz * Math.cos(theta),
        );
        uvs.push(u, r.v);
        sIdx.push(...packed.idx);
        sWgt.push(...packed.w);
      }
    }

    for (let i = 0; i < sec.rings.length - 1; i++) {
      for (let j = 0; j < radialSegs; j++) {
        const a = baseVert + i * stride + j;
        const b = a + 1;
        const c = baseVert + (i + 1) * stride + j;
        const d = c + 1;
        indices.push(a, c, d, a, d, b);
      }
    }

    groups.push({ start: indexStart, count: indices.length - indexStart, materialIndex: sec.matIdx });
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(sIdx, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sWgt, 4));
  geo.setIndex(indices);
  for (const g of groups) geo.addGroup(g.start, g.count, g.materialIndex);

  geo.computeVertexNormals();
  const nAttr = geo.getAttribute('normal') as THREE.BufferAttribute;
  const va = new THREE.Vector3();
  const vb = new THREE.Vector3();
  for (const sr of sectionVertexRanges) {
    for (let i = 0; i < sr.ringCount; i++) {
      const i0 = sr.baseVert + i * stride;
      const i1 = i0 + radialSegs;
      va.fromBufferAttribute(nAttr, i0);
      vb.fromBufferAttribute(nAttr, i1);
      va.add(vb).normalize();
      nAttr.setXYZ(i0, va.x, va.y, va.z);
      nAttr.setXYZ(i1, va.x, va.y, va.z);
    }
  }
  nAttr.needsUpdate = true;
  return geo;
}

// ============================================================================
// SCULPTED HUMAN HEAD, EARS, COHESIVE ATHLETIC HAIR, HANDS & COURT SNEAKERS
// ============================================================================

/**
 * Smooth anatomically proportioned human head mesh.
 * Gentle jawline contour (keeps face plane evenly lit with ZERO harsh under-chin mask crease!).
 * UV: u = 0.5 is exact front center (+Z), v = 1 is crown, v = 0 is bottom chin.
 */
function createSculptedHeadGeometry(): THREE.BufferGeometry {
  const segU = 36;
  const segV = 28;
  const pos: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iv = 0; iv <= segV; iv++) {
    const v = iv / segV;
    const phi = (1 - v) * Math.PI; // 0 = top (+Y), PI = bottom (-Y)
    const sinP = Math.sin(phi);
    const cosP = Math.cos(phi);

    for (let iu = 0; iu <= segU; iu++) {
      const u = iu / segU;
      const theta = (u - 0.5) * Math.PI * 2; // 0 = +Z front
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);

      // Balanced natural athletic male skull proportions with vertical human face plane
      // (keeps cheeks, mouth & jaw facing forward instead of plunging into overhead shadow!)
      let rx = 0.080;
      let ry = 0.106;
      let rz = 0.091;

      // Full vertical cheek/jaw profile from eyes (cosP=0.2) down to chin (cosP=-0.55)
      const faceVertical = Math.exp(-Math.pow((cosP + 0.28) / 0.34, 2));
      const sinPFull = Math.min(1, sinP + 0.14 * faceVertical * Math.max(0, cosT + 0.25));

      // Gentle smooth masculine jawline taper
      const jawT = smoothstep(0.05, -0.88, cosP);
      rx *= 1 - jawT * 0.16;
      if (cosT < 0) {
        rz *= 1 - jawT * 0.22;
      } else {
        rz *= 1 - jawT * 0.02;
      }

      if (cosP > 0.08 && cosT < 0) {
        rz += 0.007 * Math.max(0, -cosT) * sinP;
      }

      let x = rx * sinPFull * sinT;
      let y = 0.100 + ry * cosP;
      let z = 0.004 + rz * sinPFull * cosT;

      if (cosT > 0) {
        const brow = Math.exp(-Math.pow((cosP - 0.18) / 0.13, 2)) * Math.exp(-Math.pow(sinT / 0.62, 2));
        z += 0.003 * brow;

        const eyeL = Math.exp(-Math.pow((cosP - 0.02) / 0.095, 2) - Math.pow((sinT - 0.33) / 0.20, 2));
        const eyeR = Math.exp(-Math.pow((cosP - 0.02) / 0.095, 2) - Math.pow((sinT + 0.33) / 0.20, 2));
        z -= 0.003 * (eyeL + eyeR);

        const noseW = Math.exp(-Math.pow(sinT / 0.155, 2));
        const noseV = Math.exp(-Math.pow((cosP + 0.13) / 0.145, 2));
        z += 0.012 * noseV * noseW * cosT;

        const chin = Math.exp(-Math.pow((cosP + 0.58) / 0.20, 2)) * Math.exp(-Math.pow(sinT / 0.38, 2));
        z += 0.005 * chin;
      }

      pos.push(x, y, z);
      uvs.push(u, v);
    }
  }

  const stride = segU + 1;
  for (let iv = 0; iv < segV; iv++) {
    for (let iu = 0; iu < segU; iu++) {
      const a = iv * stride + iu;
      const b = a + 1;
      const c = (iv + 1) * stride + iu;
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  smoothLoftSeamNormals(geo, segV + 1, segU);
  return geo;
}

/**
 * Cohesive unified sculpted 3D athletic hairstyle (NO blobby stacked spheres, NO glossy sheen!).
 * Shapes the hairstyle directly into the organic cranial hair volume with swept front fringe,
 * subtle side part / crown lift, and clean tapered athletic nape fade.
 */
function buildAthleticHairGroup(style: HairStyleId, hairMat: THREE.MeshStandardMaterial): THREE.Group {
  const hairGroup = new THREE.Group();

  const capSegU = 36;
  const capSegV = 22;
  const pos: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const vol = style === 'SHORT_CROP' ? 0.78 : style === 'NORDIC_SWEPT' ? 1.25 : 1.04;

  for (let iv = 0; iv <= capSegV; iv++) {
    const v = iv / capSegV; // 0 = hairline edge, 1 = top crown
    for (let iu = 0; iu <= capSegU; iu++) {
      const u = iu / capSegU;
      const theta = (u - 0.5) * Math.PI * 2; // 0 = front (+Z), +-PI = back (-Z)
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);

      // Clean organic athletic hairline:
      // Front forehead: ~0.92 rad, dips slightly around temples, sweeps down nicely at back nape (~1.74 rad)
      const backness = (1 - cosT) * 0.5; // 0 front, 1 back
      const sideArch = Math.exp(-Math.pow((Math.abs(sinT) - 0.94) / 0.24, 2)); // arch neatly above ears
      let maxPhi = 0.90 + backness * 0.84 - sideArch * 0.14;

      // Style-specific fringe contour at forehead
      if (cosT > 0.25) {
        const frontMask = smoothstep(0.25, 0.85, cosT);
        if (style === 'SWEPT_MODERN') {
          // Subtle modern asymmetric swept fringe across brow
          maxPhi += (0.10 + 0.08 * sinT) * frontMask;
        } else if (style === 'PARTED_SPORT') {
          // Side-parted athletic cut (higher on left part, swept across right)
          const partNotch = Math.exp(-Math.pow((sinT - 0.35) / 0.18, 2));
          maxPhi += (0.09 - 0.14 * partNotch) * frontMask;
        } else if (style === 'NORDIC_SWEPT') {
          maxPhi += 0.06 * frontMask;
        }
      }

      const phi = (1 - v) * maxPhi;
      const sinP = Math.sin(phi);
      const cosP = Math.cos(phi);

      // Smooth feather taper at hairline edge AND smooth pole damping near crown (ZERO pointy spire!)
      const edgeTaper = smoothstep(0.0, 0.32, v);
      const poleSmooth = smoothstep(0.0, 0.32, sinP);
      const topMask = smoothstep(0.15, 0.85, cosP);

      // Base hair thickness (clean close-cropped sides & nape, fuller sculpted crown)
      let thickness = (0.004 + 0.011 * topMask) * vol * edgeTaper;

      // Style-specific sculpted silhouette damped smoothly near crown pole
      if (style === 'SWEPT_MODERN') {
        const quiff = Math.exp(-Math.pow((cosP - 0.72) / 0.24, 2)) * Math.max(0, cosT) * poleSmooth;
        thickness += 0.013 * quiff;
      } else if (style === 'PARTED_SPORT') {
        const partFurrow = Math.exp(-Math.pow((sinT - 0.32) / 0.11, 2)) * smoothstep(0.2, 0.8, cosP) * poleSmooth;
        const sweep = Math.exp(-Math.pow((sinT + 0.22) / 0.48, 2)) * smoothstep(0.35, 0.88, cosP) * poleSmooth;
        thickness += 0.011 * sweep - 0.005 * partFurrow;
      } else if (style === 'SHORT_CROP') {
        const frontLift = Math.exp(-Math.pow((cosP - 0.76) / 0.18, 2)) * Math.max(0, cosT) * poleSmooth;
        thickness += 0.008 * frontLift;
      } else {
        const sweepBack = smoothstep(0.2, 0.85, cosP) * (0.65 + 0.35 * (1 - cosT) * poleSmooth);
        thickness += 0.014 * sweepBack;
      }

      const strandWave = (Math.sin(theta * 11 + v * 4.5) * 0.6 + Math.cos(theta * 7 - v * 3.0) * 0.4) * 0.0016 * topMask * vol * poleSmooth;

      const rx = 0.081 + thickness * 0.78 + strandWave;
      const ry = 0.107 + thickness * 1.12 + strandWave;
      const rz = 0.093 + thickness * 0.88 + strandWave + (cosT < 0 ? 0.005 * edgeTaper * poleSmooth : 0);

      const x = rx * sinP * sinT;
      const y = 0.101 + ry * cosP;
      const z = 0.003 + rz * sinP * cosT;

      pos.push(x, y, z);
      uvs.push(u * 2.5, v * 2.5);
    }
  }

  const stride = capSegU + 1;
  for (let iv = 0; iv < capSegV; iv++) {
    for (let iu = 0; iu < capSegU; iu++) {
      const a = iv * stride + iu;
      const b = a + 1;
      const c = (iv + 1) * stride + iu;
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  const capGeo = new THREE.BufferGeometry();
  capGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  capGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  capGeo.setIndex(indices);
  smoothLoftSeamNormals(capGeo, capSegV + 1, capSegU);

  const capMesh = new THREE.Mesh(capGeo, hairMat);
  capMesh.castShadow = true;
  capMesh.receiveShadow = false;
  hairGroup.add(capMesh);

  return hairGroup;
}

function buildSculptedHand(sx: -1 | 1, skinMat: THREE.MeshStandardMaterial): THREE.Group {
  const hand = new THREE.Group();

  const palmGeo = new THREE.SphereGeometry(1, 14, 12);
  const palm = new THREE.Mesh(palmGeo, skinMat);
  palm.scale.set(0.044, 0.016, 0.036);
  palm.position.set(sx * 0.038, -0.002, 0.004);
  palm.castShadow = true;
  hand.add(palm);

  const addFinger = (
    px: number,
    py: number,
    pz: number,
    len: number,
    rad: number,
    rotY: number,
    rotZ: number,
  ) => {
    const f = new THREE.Mesh(new THREE.CapsuleGeometry(rad, len, 6, 10), skinMat);
    f.position.set(px, py, pz);
    f.rotation.set(0, rotY, rotZ);
    f.castShadow = true;
    hand.add(f);
  };

  if (sx < 0) {
    addFinger(-0.072, -0.012, 0.022, 0.032, 0.0085, 0.25, Math.PI / 2 + 0.45);
    addFinger(-0.068, -0.022, 0.006, 0.030, 0.0082, 0.15, Math.PI / 2 + 0.95);
    addFinger(-0.064, -0.024, -0.009, 0.028, 0.0078, 0.1, Math.PI / 2 + 1.05);
    addFinger(-0.058, -0.022, -0.022, 0.024, 0.0072, 0.05, Math.PI / 2 + 1.05);
    addFinger(-0.042, 0.005, 0.034, 0.026, 0.0095, -0.55, Math.PI / 2 + 0.2);
  } else {
    addFinger(0.088, -0.006, 0.021, 0.034, 0.008, -0.08, Math.PI / 2 - 0.28);
    addFinger(0.092, -0.008, 0.007, 0.038, 0.0082, -0.02, Math.PI / 2 - 0.34);
    addFinger(0.088, -0.008, -0.008, 0.035, 0.0078, 0.04, Math.PI / 2 - 0.38);
    addFinger(0.080, -0.007, -0.021, 0.028, 0.007, 0.1, Math.PI / 2 - 0.42);
    addFinger(0.056, -0.004, 0.036, 0.028, 0.0095, -0.68, Math.PI / 2 - 0.15);
  }

  return hand;
}

function buildCourtSneaker(
  upperMat: THREE.MeshStandardMaterial,
  accentMat: THREE.MeshStandardMaterial,
  midsoleMat: THREE.MeshStandardMaterial,
  gumSoleMat: THREE.MeshStandardMaterial,
): THREE.Group {
  const shoe = new THREE.Group();

  const soleShape = new THREE.Shape();
  soleShape.moveTo(-0.042, -0.052);
  soleShape.quadraticCurveTo(-0.049, 0.02, -0.051, 0.115);
  soleShape.quadraticCurveTo(-0.048, 0.188, 0.0, 0.198);
  soleShape.quadraticCurveTo(0.048, 0.188, 0.051, 0.115);
  soleShape.quadraticCurveTo(0.049, 0.02, 0.042, -0.052);
  soleShape.quadraticCurveTo(0.0, -0.068, -0.042, -0.052);

  const gumGeo = new THREE.ExtrudeGeometry(soleShape, {
    depth: 0.011,
    bevelEnabled: true,
    bevelThickness: 0.002,
    bevelSize: 0.002,
    bevelSegments: 2,
  });
  gumGeo.rotateX(Math.PI / 2);
  const gumMesh = new THREE.Mesh(gumGeo, gumSoleMat);
  gumMesh.position.set(0, -0.067, 0);
  gumMesh.castShadow = true;
  gumMesh.receiveShadow = true;
  shoe.add(gumMesh);

  const midGeo = new THREE.ExtrudeGeometry(soleShape, {
    depth: 0.020,
    bevelEnabled: true,
    bevelThickness: 0.003,
    bevelSize: 0.002,
    bevelSegments: 2,
  });
  midGeo.rotateX(Math.PI / 2);
  const midMesh = new THREE.Mesh(midGeo, midsoleMat);
  midMesh.position.set(0, -0.047, 0);
  midMesh.scale.set(0.97, 1, 0.985);
  midMesh.castShadow = true;
  shoe.add(midMesh);

  const toeBox = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), upperMat);
  toeBox.scale.set(0.048, 0.032, 0.112);
  toeBox.position.set(0, -0.042, 0.086);
  toeBox.castShadow = true;
  shoe.add(toeBox);

  const heelUpper = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.046, 0.062, 16), upperMat);
  heelUpper.scale.set(0.96, 1, 1.15);
  heelUpper.position.set(0, -0.026, -0.005);
  heelUpper.castShadow = true;
  shoe.add(heelUpper);

  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.043, 0.011, 10, 20), accentMat);
  collar.rotation.x = Math.PI / 2 + 0.15;
  collar.scale.set(0.95, 1.1, 1);
  collar.position.set(0, 0.002, -0.004);
  shoe.add(collar);

  for (const sx of [-1, 1]) {
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.015, 0.115), accentMat);
    stripe.position.set(sx * 0.044, -0.036, 0.055);
    stripe.rotation.set(0.12, sx * 0.04, 0);
    shoe.add(stripe);
  }

  const tongue = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.014, 0.072), accentMat);
  tongue.position.set(0, -0.016, 0.055);
  tongue.rotation.x = 0.42;
  shoe.add(tongue);

  return shoe;
}

// ============================================================================
// MAIN HUMAN ATHLETE FACTORY
// ============================================================================

export function buildHumanAthlete(profile: OpponentProfile): BuiltHumanAthlete {
  const root = new THREE.Group();
  const app = resolveAppearance(profile);

  // 1. Clean meter-scale T-pose human Skeleton (natural neck length & balanced shoulder line)
  const hips = new THREE.Bone();
  hips.name = 'hips';
  hips.position.set(0, 0.94, 0);

  const spine = new THREE.Bone();
  spine.name = 'spine';
  spine.position.set(0, 0.09, 0);
  hips.add(spine);

  const spine1 = new THREE.Bone();
  spine1.name = 'spine1';
  spine1.position.set(0, 0.15, 0);
  spine.add(spine1);

  const spine2 = new THREE.Bone();
  spine2.name = 'spine2';
  spine2.position.set(0, 0.16, 0);
  spine1.add(spine2);

  const neck = new THREE.Bone();
  neck.name = 'neck';
  neck.position.set(0, 0.14, 0);
  spine2.add(neck);

  // Short, realistic athletic neck (world y = 1.535 instead of 1.56)
  const head = new THREE.Bone();
  head.name = 'head';
  head.position.set(0, 0.055, 0.004);
  neck.add(head);

  // Right arm (-X in T-pose)
  const rightShoulder = new THREE.Bone();
  rightShoulder.name = 'rightShoulder';
  rightShoulder.position.set(-0.07, 0.080, -0.004);
  spine2.add(rightShoulder);

  const rightArm = new THREE.Bone();
  rightArm.name = 'rightArm';
  rightArm.position.set(-0.125, -0.005, 0);
  rightShoulder.add(rightArm);

  const rightForeArm = new THREE.Bone();
  rightForeArm.name = 'rightForeArm';
  rightForeArm.position.set(-0.275, 0, 0);
  rightArm.add(rightForeArm);

  const rightHand = new THREE.Bone();
  rightHand.name = 'rightHand';
  rightHand.position.set(-0.255, 0, 0);
  rightForeArm.add(rightHand);

  // Left arm (+X in T-pose)
  const leftShoulder = new THREE.Bone();
  leftShoulder.name = 'leftShoulder';
  leftShoulder.position.set(0.07, 0.080, -0.004);
  spine2.add(leftShoulder);

  const leftArm = new THREE.Bone();
  leftArm.name = 'leftArm';
  leftArm.position.set(0.125, -0.005, 0);
  leftShoulder.add(leftArm);

  const leftForeArm = new THREE.Bone();
  leftForeArm.name = 'leftForeArm';
  leftForeArm.position.set(0.275, 0, 0);
  leftArm.add(leftForeArm);

  const leftHand = new THREE.Bone();
  leftHand.name = 'leftHand';
  leftHand.position.set(0.255, 0, 0);
  leftForeArm.add(leftHand);

  // Legs (-Y in T-pose)
  const rightUpLeg = new THREE.Bone();
  rightUpLeg.name = 'rightUpLeg';
  rightUpLeg.position.set(-0.102, -0.02, 0);
  hips.add(rightUpLeg);

  const rightLeg = new THREE.Bone();
  rightLeg.name = 'rightLeg';
  rightLeg.position.set(0, -0.43, 0);
  rightUpLeg.add(rightLeg);

  const rightFoot = new THREE.Bone();
  rightFoot.name = 'rightFoot';
  rightFoot.position.set(0, -0.41, 0);
  rightLeg.add(rightFoot);

  const leftUpLeg = new THREE.Bone();
  leftUpLeg.name = 'leftUpLeg';
  leftUpLeg.position.set(0.102, -0.02, 0);
  hips.add(leftUpLeg);

  const leftLeg = new THREE.Bone();
  leftLeg.name = 'leftLeg';
  leftLeg.position.set(0, -0.43, 0);
  leftUpLeg.add(leftLeg);

  const leftFoot = new THREE.Bone();
  leftFoot.name = 'leftFoot';
  leftFoot.position.set(0, -0.41, 0);
  leftLeg.add(leftFoot);

  const bones: HumanRigBones = {
    hips,
    spine,
    spine1,
    spine2,
    neck,
    head,
    rightShoulder,
    rightArm,
    rightForeArm,
    rightHand,
    leftShoulder,
    leftArm,
    leftForeArm,
    leftHand,
    rightUpLeg,
    rightLeg,
    rightFoot,
    leftUpLeg,
    leftLeg,
    leftFoot,
  };

  const boneList: THREE.Bone[] = [
    hips,
    spine,
    spine1,
    spine2,
    neck,
    head,
    rightShoulder,
    rightArm,
    rightForeArm,
    rightHand,
    leftShoulder,
    leftArm,
    leftForeArm,
    leftHand,
    rightUpLeg,
    rightLeg,
    rightFoot,
    leftUpLeg,
    leftLeg,
    leftFoot,
  ];
  const bi: BoneIndexMap = {
    hips: 0,
    spine: 1,
    spine1: 2,
    spine2: 3,
    neck: 4,
    head: 5,
    rightShoulder: 6,
    rightArm: 7,
    rightForeArm: 8,
    rightHand: 9,
    leftShoulder: 10,
    leftArm: 11,
    leftForeArm: 12,
    leftHand: 13,
    rightUpLeg: 14,
    rightLeg: 15,
    rightFoot: 16,
    leftUpLeg: 17,
    leftLeg: 18,
    leftFoot: 19,
  };

  root.add(hips);
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(boneList);

  // 2. Matte PBR Materials (ZERO metallic / plastic sheen!)
  const jerseyMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.84,
    metalness: 0.0,
  });
  const sleeveMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.84,
    metalness: 0.0,
  });
  const pelvisShortsMat = new THREE.MeshStandardMaterial({
    color: app.shortsColor,
    roughness: 0.86,
    metalness: 0.0,
  });
  const rightShortsMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.86,
    metalness: 0.0,
  });
  const leftShortsMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.86,
    metalness: 0.0,
  });
  const skinMat = new THREE.MeshStandardMaterial({
    color: app.skinHex,
    roughness: 0.72,
    metalness: 0.0,
  });
  const faceMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.70,
    metalness: 0.0,
  });
  const hairMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.88,
    metalness: 0.0,
  });
  const wristbandMat = new THREE.MeshStandardMaterial({
    color: app.wristbandColor,
    roughness: 0.92,
    metalness: 0.0,
  });
  const sockMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.90,
    metalness: 0.0,
  });
  const shoeUpperMat = new THREE.MeshStandardMaterial({
    color: 0xf0f3f7,
    roughness: 0.78,
    metalness: 0.0,
  });
  const shoeAccentMat = new THREE.MeshStandardMaterial({
    color: app.shoeAccent,
    roughness: 0.70,
    metalness: 0.0,
  });
  const shoeMidsoleMat = new THREE.MeshStandardMaterial({
    color: 0xeef2f6,
    roughness: 0.74,
    metalness: 0.0,
  });
  const gumSoleMat = new THREE.MeshStandardMaterial({
    color: 0xc2894b,
    roughness: 0.68,
    metalness: 0.0,
  });

  const allMaterials = [
    jerseyMat,
    sleeveMat,
    pelvisShortsMat,
    rightShortsMat,
    leftShortsMat,
    skinMat,
    faceMat,
    hairMat,
    wristbandMat,
    sockMat,
    shoeUpperMat,
    shoeAccentMat,
    shoeMidsoleMat,
    gumSoleMat,
  ];
  const ownedGeos: THREE.BufferGeometry[] = [];
  let ownedTextures: THREE.CanvasTexture[] = [];

  const bindSkinned = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material | THREE.Material[],
    receiveShadow = true,
  ): THREE.SkinnedMesh => {
    ownedGeos.push(geo);
    const mesh = new THREE.SkinnedMesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = receiveShadow;
    mesh.frustumCulled = false;
    mesh.bind(skeleton);
    root.add(mesh);
    return mesh;
  };

  // 3. Build continuous SkinnedMeshes (Torso, Neck, Both Arms, Pelvis, Both Legs)
  bindSkinned(buildTorsoJerseyGeometry(bi), jerseyMat);
  bindSkinned(buildNeckGeometry(bi), skinMat, false);
  bindSkinned(buildArmGeometry(-1, bi), [sleeveMat, skinMat, wristbandMat]);
  bindSkinned(buildArmGeometry(1, bi), [sleeveMat, skinMat, wristbandMat]);
  bindSkinned(buildPelvisShortsGeometry(bi), pelvisShortsMat);
  bindSkinned(buildLegGeometry(-1, bi), [rightShortsMat, skinMat, sockMat]);
  bindSkinned(buildLegGeometry(1, bi), [leftShortsMat, skinMat, sockMat]);

  // 4. Sculpted Human Head + Ears + Cohesive Athletic Hair
  const headGeo = createSculptedHeadGeometry();
  ownedGeos.push(headGeo);
  const headMesh = new THREE.Mesh(headGeo, faceMat);
  headMesh.castShadow = true;
  headMesh.receiveShadow = false; // prevents harsh overhead self-shadow mask on chin/jaw!
  head.add(headMesh);

  const earGeo = new THREE.SphereGeometry(1, 10, 8);
  ownedGeos.push(earGeo);
  for (const sx of [-1, 1]) {
    const ear = new THREE.Mesh(earGeo, skinMat);
    ear.scale.set(0.011, 0.024, 0.015);
    ear.position.set(sx * 0.078, 0.094, -0.006);
    ear.rotation.set(0.08, sx * -0.26, sx * -0.1);
    ear.castShadow = true;
    head.add(ear);
  }

  let hairSlot: THREE.Group | null = null;
  let currentHairStyle: HairStyleId | null = null;

  // 5. Sculpted Human Hands + Natural Shakehand Paddle Anchor
  rightHand.add(buildSculptedHand(-1, skinMat));
  leftHand.add(buildSculptedHand(1, skinMat));

  const paddleAnchor = new THREE.Group();
  paddleAnchor.position.set(-0.068, -0.006, 0.018);
  paddleAnchor.rotation.set(0.14, 0.12, Math.PI / 2 - 0.18);
  rightHand.add(paddleAnchor);

  // 6. Sculpted Indoor Court Sneakers
  rightFoot.add(buildCourtSneaker(shoeUpperMat, shoeAccentMat, shoeMidsoleMat, gumSoleMat));
  leftFoot.add(buildCourtSneaker(shoeUpperMat, shoeAccentMat, shoeMidsoleMat, gumSoleMat));

  // 7. Apply National Kit, Skin Tone, Face & Hair Style
  const applyAppearance = (nextProfile: OpponentProfile): void => {
    const next = resolveAppearance(nextProfile);

    for (const t of ownedTextures) t.dispose();
    ownedTextures = [];

    const jerseyTex = createJerseyTexture(next);
    const sleeveTex = createSleeveTexture(next);
    const rShortsTex = createShortsTexture(next, -1);
    const lShortsTex = createShortsTexture(next, 1);
    const sockTex = createSockTexture(next);
    const faceTex = createFaceTexture(next);
    const hairTex = createHairTexture(next);
    ownedTextures.push(jerseyTex, sleeveTex, rShortsTex, lShortsTex, sockTex, faceTex, hairTex);

    jerseyMat.map = jerseyTex;
    jerseyMat.emissive.set(next.countryCode === 'JPN' ? '#0c1222' : '#000000');
    jerseyMat.emissiveIntensity = next.countryCode === 'JPN' ? 0.32 : 0;
    jerseyMat.needsUpdate = true;

    sleeveMat.map = sleeveTex;
    sleeveMat.emissive.set(next.countryCode === 'JPN' ? '#0c1222' : '#000000');
    sleeveMat.emissiveIntensity = next.countryCode === 'JPN' ? 0.32 : 0;
    sleeveMat.needsUpdate = true;

    pelvisShortsMat.color.set(next.shortsColor);
    rightShortsMat.map = rShortsTex;
    rightShortsMat.needsUpdate = true;
    leftShortsMat.map = lShortsTex;
    leftShortsMat.needsUpdate = true;

    skinMat.color.set(next.skinHex);
    skinMat.emissive.set(next.skinWarmHex);
    skinMat.emissiveIntensity = 0.14;
    skinMat.needsUpdate = true;

    faceMat.map = faceTex;
    faceMat.emissive.set(next.skinWarmHex);
    faceMat.emissiveIntensity = 0.24; // warm subsurface bounce prevents dark under-chin shadow under overhead spots
    faceMat.needsUpdate = true;
    hairMat.map = hairTex;
    hairMat.needsUpdate = true;

    wristbandMat.color.set(next.wristbandColor);
    sockMat.map = sockTex;
    sockMat.needsUpdate = true;
    shoeAccentMat.color.set(next.shoeAccent);

    if (currentHairStyle !== next.hairStyle) {
      if (hairSlot) {
        head.remove(hairSlot);
        hairSlot.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
        });
      }
      hairSlot = buildAthleticHairGroup(next.hairStyle, hairMat);
      head.add(hairSlot);
      currentHairStyle = next.hairStyle;
    }
  };

  applyAppearance(profile);

  return {
    root,
    bones,
    skeleton,
    hipsRestY: 0.94,
    paddleAnchor,
    applyAppearance,
    dispose: () => {
      for (const t of ownedTextures) t.dispose();
      for (const g of ownedGeos) g.dispose();
      for (const m of allMaterials) m.dispose();
      if (hairSlot) {
        hairSlot.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
        });
      }
    },
  };
}
