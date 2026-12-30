import * as THREE from 'three';
import { TABLE } from '../game/constants';
import { V3, clamp } from '../game/math';
import { InternalShot, extractSpinComponents } from '../game/ShotSystem';
import { MatchController } from '../game/MatchController';
import { BounceKickInfo, onTable } from '../game/PhysicsEngine';

interface TrailSample {
  pos: THREE.Vector3;
  age: number;
  r: number;
  g: number;
  b: number;
}

interface RingFX {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  life: number;
  maxScale: number;
}

interface KickFX {
  group: THREE.Group;
  skidMesh: THREE.Mesh;
  skidMat: THREE.MeshBasicMaterial;
  arcMesh: THREE.Mesh;
  arrowMesh: THREE.Mesh;
  arcMat: THREE.MeshBasicMaterial;
  originX: number;
  originZ: number;
  dirX: number;
  dirZ: number;
  slideDist: number;
  age: number;
  life: number;
}

interface BurstFX {
  points: THREE.Points;
  vels: Float32Array;
  mat: THREE.PointsMaterial;
  age: number;
  life: number;
}

const SHOT_COLORS: Record<InternalShot, number> = {
  HIT: 0x67e8f9, // crisp cyan-white
  CHOP: 0x38bdf8, // ice blue
  TOPSPIN: 0xf472b6, // vivid magenta
  SMASH: 0xfbbf24, // blazing gold
  DROP: 0x2dd4bf, // soft short-game teal
  PUSH: 0x38bdf8, // crisp backspin ice blue
  FLICK: 0xf472b6, // electric flick magenta
  LOB: 0xe2e8f0, // soft silver-white
};

const SPIN_COLORS = {
  pro: 0x2dd4bf, // cyan-teal (PRO 順側旋)
  rev: 0xff8438, // amber-coral (REV 逆側旋)
  top: 0xf472b6, // vivid magenta (TOPSPIN)
  chop: 0x38bdf8, // ice blue (CHOP / backspin)
  smash: 0xfbbf24, // blazing gold (SMASH)
} as const;

const MAX_TRAIL = 44;

/**
 * Renders the 40mm broadcast-scaled table tennis ball with high-contrast ITTF 3-star & dual-color
 * seam markings, true 3D quaternion angular-velocity integration (with Nyquist anti-aliasing cap),
 * projected contact shadow, spin-color-coded glowing curved trajectory ribbon trail,
 * directional sidespin bounce kick arc / skid ring, impact rings, particle sparks,
 * short/long table landing ring telegraph, and 3D curved serve spin-arrow indicator.
 */
export class BallFX {
  readonly group = new THREE.Group();
  private ballMesh: THREE.Mesh;
  private shadowMesh: THREE.Mesh;
  private targetRing: THREE.Mesh;
  private targetRingMat: THREE.MeshBasicMaterial;

  // Table landing ring telegraph (short = glowing amber/cyan double ring; long = clean white/blue ring)
  private landingGroup = new THREE.Group();
  private landingOuter: THREE.Mesh;
  private landingOuterMat: THREE.MeshBasicMaterial;
  private landingInner: THREE.Mesh;
  private landingInnerMat: THREE.MeshBasicMaterial;

  // 3D curved spin-arrow around the ball in hand during serve (PRO vs REV)
  private serveSpinGroup = new THREE.Group();
  private serveSpinArc: THREE.Mesh;
  private serveSpinArrow: THREE.Mesh;
  private serveSpinMat: THREE.MeshBasicMaterial;
  private spinPhase = 0;

  // Reusable math objects for zero-GC quaternion spin integration
  private tmpAxis = new THREE.Vector3();
  private tmpDeltaQuat = new THREE.Quaternion();
  private tossAxis = new THREE.Vector3(0.66, 0.36, 0.66).normalize();

  // Dynamic glowing ribbon trail
  private trailSamples: TrailSample[] = [];
  private trailGeo: THREE.BufferGeometry;
  private trailMat: THREE.MeshBasicMaterial;
  private trailMesh: THREE.Mesh;
  private trailPositions: Float32Array;
  private trailColors: Float32Array;
  private currentColor = new THREE.Color(0x67e8f9);

  private rings: RingFX[] = [];
  private kicks: KickFX[] = [];
  private bursts: BurstFX[] = [];
  private lastBallPos = new THREE.Vector3();

  constructor() {
    const r = MatchController.ballVisualRadius;

    // Crisp high-contrast procedural tournament ball texture (ITTF 3-star + dual-color seam arcs)
    const ballTex = this.createBallTexture();
    const ballGeo = new THREE.SphereGeometry(r, 28, 20);
    const ballMat = new THREE.MeshStandardMaterial({
      map: ballTex,
      emissiveMap: ballTex,
      color: 0xffffff,
      emissive: 0xfff8ee,
      emissiveIntensity: 0.18,
      roughness: 0.38,
      metalness: 0.02,
    });
    this.ballMesh = new THREE.Mesh(ballGeo, ballMat);
    this.ballMesh.castShadow = true;
    // Slight initial tilt so both the ITTF stamp and equatorial dual-color band read immediately
    this.ballMesh.quaternion.setFromEuler(new THREE.Euler(0.32, 0.45, -0.18));
    this.group.add(this.ballMesh);

    // Crisp radial contact shadow projected directly below the ball onto table or floor
    const sc = document.createElement('canvas');
    sc.width = 128;
    sc.height = 128;
    const sctx = sc.getContext('2d')!;
    const sg = sctx.createRadialGradient(64, 64, 6, 64, 64, 60);
    sg.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
    sg.addColorStop(0.55, 'rgba(0, 0, 0, 0.28)');
    sg.addColorStop(1, 'rgba(0, 0, 0, 0)');
    sctx.fillStyle = sg;
    sctx.fillRect(0, 0, 128, 128);
    const shadowTex = new THREE.CanvasTexture(sc);

    this.shadowMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.16, 0.16),
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }),
    );
    this.shadowMesh.rotation.x = -Math.PI / 2;
    this.group.add(this.shadowMesh);

    // Incoming table landing ring telegraph
    this.landingOuterMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.landingOuter = new THREE.Mesh(new THREE.RingGeometry(0.085, 0.118, 32), this.landingOuterMat);
    this.landingOuter.rotation.x = -Math.PI / 2;

    this.landingInnerMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.landingInner = new THREE.Mesh(new THREE.RingGeometry(0.032, 0.056, 28), this.landingInnerMat);
    this.landingInner.rotation.x = -Math.PI / 2;
    this.landingGroup.add(this.landingOuter, this.landingInner);
    this.group.add(this.landingGroup);

    // Subtle incoming contact/smash ring
    this.targetRingMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.targetRing = new THREE.Mesh(new THREE.RingGeometry(0.055, 0.082, 28), this.targetRingMat);
    this.targetRing.rotation.x = -Math.PI / 2;
    this.group.add(this.targetRing);

    // 3D curved glowing spin-arrow orbiting the held ball during serve
    this.serveSpinMat = new THREE.MeshBasicMaterial({
      color: SPIN_COLORS.pro,
      transparent: true,
      opacity: 0.94,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const arcRadius = 0.115;
    const arcAngle = Math.PI * 1.48;
    const arcGeo = new THREE.TorusGeometry(arcRadius, 0.011, 12, 36, arcAngle);
    arcGeo.rotateX(Math.PI / 2); // lay in horizontal XZ plane
    this.serveSpinArc = new THREE.Mesh(arcGeo, this.serveSpinMat);

    const arrowGeo = new THREE.ConeGeometry(0.028, 0.065, 14);
    this.serveSpinArrow = new THREE.Mesh(arrowGeo, this.serveSpinMat);
    this.serveSpinArrow.position.set(
      Math.cos(arcAngle) * arcRadius,
      0,
      -Math.sin(arcAngle) * arcRadius,
    );
    this.serveSpinArrow.rotation.order = 'YXZ';
    this.serveSpinArrow.rotation.y = arcAngle;
    this.serveSpinArrow.rotation.x = -Math.PI / 2;

    this.serveSpinGroup.add(this.serveSpinArc, this.serveSpinArrow);
    this.serveSpinGroup.visible = false;
    this.group.add(this.serveSpinGroup);

    // Ribbon trail geometry (2 vertices per sample -> triangle strip indexed)
    this.trailPositions = new Float32Array(MAX_TRAIL * 2 * 3);
    this.trailColors = new Float32Array(MAX_TRAIL * 2 * 3);
    const indices: number[] = [];
    for (let i = 0; i < MAX_TRAIL - 1; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }
    this.trailGeo = new THREE.BufferGeometry();
    this.trailGeo.setAttribute('position', new THREE.BufferAttribute(this.trailPositions, 3));
    this.trailGeo.setAttribute('color', new THREE.BufferAttribute(this.trailColors, 3));
    this.trailGeo.setIndex(indices);
    this.trailGeo.setDrawRange(0, 0);

    this.trailMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.86,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.trailMesh = new THREE.Mesh(this.trailGeo, this.trailMat);
    this.trailMesh.frustumCulled = false;
    this.group.add(this.trailMesh);
  }

  /**
   * Procedural 512x256 equirectangular tournament ball texture:
   * - Authentic matte warm-white ABS 40+ base
   * - Crisp ITTF-style 3-star emblem stamps on opposite hemispheres
   * - High-contrast dual-color equatorial spin arcs (vibrant orange vs deep navy)
   *   plus subtle mid-latitude meridian ticks so both topspin/backspin and sidespin
   *   rotation axes read cleanly from BROADCAST, WTT_SIDE, and OVER_SHOULDER cameras.
   */
  private createBallTexture(): THREE.CanvasTexture {
    const w = 512;
    const h = 256;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;

    // Subtle matte tournament warm-white base
    const baseGrad = ctx.createLinearGradient(0, 0, 0, h);
    baseGrad.addColorStop(0, '#ede8dd');
    baseGrad.addColorStop(0.22, '#faf7f0');
    baseGrad.addColorStop(0.5, '#fffef9');
    baseGrad.addColorStop(0.78, '#faf7f0');
    baseGrad.addColorStop(1, '#ede8dd');
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, w, h);

    // Subtle authentic molded equatorial seam hairline
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.34)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();

    // Helper for crisp pill-ended equatorial arc segments
    const drawSeamArc = (x0: number, x1: number, yCenter: number, thickness: number, fill: string, edge: string) => {
      const r = thickness / 2;
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.roundRect(x0, yCenter - r, x1 - x0, thickness, r);
      ctx.fill();
      ctx.strokeStyle = edge;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    };

    // Hemisphere A (x = 18..238): Vibrant tournament orange equatorial spin arc + directional ticks
    drawSeamArc(18, 238, h / 2, 24, '#f97316', '#c2410c');
    // Clean white inner speed-notch cuts along the orange arc so rotation phase pops
    ctx.fillStyle = '#fffef9';
    ctx.fillRect(72, h / 2 - 4, 22, 8);
    ctx.fillRect(162, h / 2 - 4, 22, 8);

    // Hemisphere B (x = 274..494): Deep navy contrasting equatorial spin arc
    drawSeamArc(274, 494, h / 2, 24, '#0c1e4a', '#1d4ed8');
    ctx.fillStyle = '#e0f2fe';
    ctx.fillRect(332, h / 2 - 3.5, 20, 7);
    ctx.fillRect(422, h / 2 - 3.5, 20, 7);

    // Asymmetric mid-latitude meridian accent arcs (critical for reading topspin/backspin & pole-on views!)
    drawSeamArc(44, 212, 44, 15, '#0c1e4a', '#1d4ed8');
    drawSeamArc(300, 468, h - 44, 15, '#f97316', '#c2410c');

    // Opposite-hemisphere secondary accent arcs (ensure high-contrast markings read from every viewing angle)
    drawSeamArc(88, 168, h - 46, 12, '#f97316', '#c2410c');
    drawSeamArc(344, 424, 46, 12, '#0c1e4a', '#1d4ed8');

    // Hemisphere A stamp (upper-center, x = 128, y = 88): Authentic ITTF-style 3-star logo
    ctx.save();
    ctx.translate(128, 88);
    ctx.fillStyle = 'rgba(255, 254, 249, 0.92)';
    ctx.strokeStyle = '#0c1e4a';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(-58, -23, 116, 46, 11);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ea580c';
    ctx.font = '900 20px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('★★★', 0, -6);

    ctx.fillStyle = '#0c1e4a';
    ctx.font = '900 14px system-ui, -apple-system, sans-serif';
    ctx.fillText('ITTF 40+', 0, 12);
    ctx.restore();

    // Hemisphere B stamp (lower-center, x = 384, y = 168): Contrasting WTT PRO 3-star emblem
    ctx.save();
    ctx.translate(384, 168);
    ctx.fillStyle = '#0c1e4a';
    ctx.beginPath();
    ctx.roundRect(-56, -22, 112, 44, 11);
    ctx.fill();

    ctx.fillStyle = '#fb923c';
    ctx.font = '900 18px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('★★★', 0, -6);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '900 13px system-ui, -apple-system, sans-serif';
    ctx.fillText('WTT PRO', 0, 11);
    ctx.restore();

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = 4;
    return tex;
  }

  clearTrail(): void {
    this.trailSamples.length = 0;
    this.trailGeo.setDrawRange(0, 0);
  }

  spawnBounceRing(pos: V3, isSmash = false, kick?: BounceKickInfo | null): void {
    const hasSideKick = !!kick && Math.abs(kick.spinY) >= 45;
    const isPro = hasSideKick && kick!.spinY > 0;
    const color = isSmash
      ? SPIN_COLORS.smash
      : hasSideKick
        ? isPro
          ? SPIN_COLORS.pro
          : SPIN_COLORS.rev
        : 0x67e8f9;

    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(new THREE.RingGeometry(0.024, 0.052, 26), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(pos.x, TABLE.height + 0.004, pos.z);
    this.group.add(mesh);
    this.rings.push({ mesh, mat, age: 0, life: hasSideKick ? 0.42 : 0.34, maxScale: isSmash ? 4.4 : hasSideKick ? 3.5 : 3.0 });

    // Directional sideways bounce kick arc + skid ring for high-sidespin bounces
    if (hasSideKick && kick) {
      const kickGroup = new THREE.Group();
      kickGroup.position.set(pos.x, TABLE.height + 0.0055, pos.z);
      // Orient local +Z along the exact world-space sideways kick direction (kick.x, kick.z)
      kickGroup.rotation.y = Math.atan2(kick.x, kick.z);

      const skidMat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const skidGeo = new THREE.RingGeometry(0.032, 0.054, 24);
      skidGeo.rotateX(-Math.PI / 2);
      const skidMesh = new THREE.Mesh(skidGeo, skidMat);
      // Elongate along local +Z (kick direction) to look like a directional rubber skid mark
      skidMesh.scale.set(0.72, 1, 1.65);

      const arcMat = new THREE.MeshBasicMaterial({
        color: isPro ? 0x5eead4 : 0xfdba74,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      // Curved leading kick wave arc centered around local +Z (in RingGeometry after rotateX(-PI/2), angle -PI/2 maps to +Z)
      const arcGeo = new THREE.RingGeometry(0.072, 0.104, 20, 1, -Math.PI / 2 - 0.72, 1.44);
      arcGeo.rotateX(-Math.PI / 2);
      const arcMesh = new THREE.Mesh(arcGeo, arcMat);

      // Crisp directional chevron arrowhead pointing along local +Z (kick direction)
      const chevronShape = new THREE.Shape();
      chevronShape.moveTo(0, 0.056);
      chevronShape.lineTo(0.044, -0.02);
      chevronShape.lineTo(0.018, -0.02);
      chevronShape.lineTo(0, 0.014);
      chevronShape.lineTo(-0.018, -0.02);
      chevronShape.lineTo(-0.044, -0.02);
      chevronShape.closePath();
      const arrowGeo = new THREE.ShapeGeometry(chevronShape);
      arrowGeo.rotateX(Math.PI / 2); // maps shape +Y -> local +Z
      const arrowMesh = new THREE.Mesh(arrowGeo, arcMat);
      arrowMesh.position.set(0, 0.001, 0.115);

      kickGroup.add(skidMesh, arcMesh, arrowMesh);
      this.group.add(kickGroup);

      const slideDist = clamp(0.11 + kick.mag * 0.06, 0.12, 0.24);
      this.kicks.push({
        group: kickGroup,
        skidMesh,
        skidMat,
        arcMesh,
        arrowMesh,
        arcMat,
        originX: pos.x,
        originZ: pos.z,
        dirX: kick.x,
        dirZ: kick.z,
        slideDist,
        age: 0,
        life: 0.56,
      });
    }
  }

  spawnHitBurst(pos: V3, shot: InternalShot, perfect: boolean): void {
    const color = shot === 'SMASH' ? SPIN_COLORS.smash : perfect ? 0xfef08a : SHOT_COLORS[shot];
    const ringMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ringMesh = new THREE.Mesh(new THREE.RingGeometry(0.03, 0.062, 24), ringMat);
    ringMesh.position.set(pos.x, pos.y, pos.z);
    this.group.add(ringMesh);
    this.rings.push({
      mesh: ringMesh,
      mat: ringMat,
      age: 0,
      life: shot === 'SMASH' || perfect ? 0.32 : 0.22,
      maxScale: shot === 'SMASH' ? 5.2 : perfect ? 4.0 : 2.5,
    });

    const count = shot === 'SMASH' ? 22 : perfect ? 16 : shot === 'DROP' ? 6 : 9;
    const positions = new Float32Array(count * 3);
    const vels = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = pos.x;
      positions[i * 3 + 1] = pos.y;
      positions[i * 3 + 2] = pos.z;
      const a = Math.random() * Math.PI * 2;
      const elev = (Math.random() - 0.3) * Math.PI * 0.6;
      const spd = (shot === 'SMASH' ? 3.2 : shot === 'DROP' ? 1.1 : 1.9) * (0.5 + Math.random() * 0.8);
      vels[i * 3] = Math.cos(a) * Math.cos(elev) * spd;
      vels[i * 3 + 1] = Math.sin(elev) * spd + 0.5;
      vels[i * 3 + 2] = Math.sin(a) * Math.cos(elev) * spd;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color,
      size: shot === 'SMASH' ? 0.065 : 0.046,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const points = new THREE.Points(geo, mat);
    this.group.add(points);
    this.bursts.push({ points, vels, mat, age: 0, life: shot === 'SMASH' ? 0.36 : 0.24 });
  }

  /**
   * Integrate the ball mesh quaternion from the real 3D physical angular velocity vector ω = (x, y, z).
   * Applies a smooth monotonic visual anti-aliasing cap well below Nyquist so high-RPM spin
   * always rolls clearly in the exact true physical spin direction rather than strobing backwards.
   */
  private integrateBallSpin(dt: number, mc: MatchController): void {
    const b = mc.physics.ball;
    if ((mc.phase === 'rally' || mc.phase === 'point') && mc.physics.active) {
      const omegaMag = Math.hypot(b.spin.x, b.spin.y, b.spin.z);
      if (omegaMag > 0.25) {
        this.tmpAxis.set(b.spin.x / omegaMag, b.spin.y / omegaMag, b.spin.z / omegaMag);
        const rawStep = omegaMag * dt;
        // Cap well below PI/2 (180-deg hemisphere symmetry Nyquist) so direction never aliases backwards
        const maxStep = Math.PI * 0.34;
        const visualStep =
          rawStep <= maxStep * 0.5
            ? rawStep
            : maxStep * (0.5 + 0.5 * Math.tanh((rawStep / maxStep - 0.5) * 1.4));
        this.tmpDeltaQuat.setFromAxisAngle(this.tmpAxis, visualStep);
        this.ballMesh.quaternion.premultiply(this.tmpDeltaQuat).normalize();
      } else {
        // Subtle natural flight tumble even on near-flat lobs
        this.tmpDeltaQuat.setFromAxisAngle(this.tossAxis, 2.2 * dt);
        this.ballMesh.quaternion.premultiply(this.tmpDeltaQuat).normalize();
      }
    } else if (mc.phase === 'toss') {
      // Subtle natural hand-release spin during serve toss
      this.tmpDeltaQuat.setFromAxisAngle(this.tossAxis, 5.4 * dt);
      this.ballMesh.quaternion.premultiply(this.tmpDeltaQuat).normalize();
    } else if (mc.phase === 'serve') {
      // Gentle spin-preview rotation in server's hand matching selected sidespin direction
      const spinMode = mc.athletes[mc.server].serveSidespin;
      if (spinMode === 'PRO') {
        this.tmpAxis.set(0, 1, 0);
        this.tmpDeltaQuat.setFromAxisAngle(this.tmpAxis, 2.6 * dt);
      } else if (spinMode === 'REV') {
        this.tmpAxis.set(0, -1, 0);
        this.tmpDeltaQuat.setFromAxisAngle(this.tmpAxis, 2.6 * dt);
      } else {
        this.tmpDeltaQuat.setFromAxisAngle(this.tossAxis, 1.1 * dt);
      }
      this.ballMesh.quaternion.premultiply(this.tmpDeltaQuat).normalize();
    }
  }

  private resolveTrailColor(mc: MatchController): number {
    const b = mc.physics.ball;
    const shot = mc.ballShot ?? 'HIT';
    if (shot === 'SMASH') return SPIN_COLORS.smash;
    if (Math.abs(b.spin.y) >= 45) return b.spin.y > 0 ? SPIN_COLORS.pro : SPIN_COLORS.rev;
    const { topspin } = extractSpinComponents(b.vel, b.spin);
    if (topspin >= 85 || shot === 'TOPSPIN' || shot === 'FLICK') return SPIN_COLORS.top;
    if (topspin <= -65 || shot === 'CHOP' || shot === 'PUSH') return SPIN_COLORS.chop;
    return SHOT_COLORS[shot];
  }

  update(dt: number, mc: MatchController, camera: THREE.Camera): void {
    this.spinPhase += dt;
    const b = mc.physics.ball;
    this.ballMesh.position.set(b.pos.x, b.pos.y, b.pos.z);

    // Real 3D quaternion spin integration from physical angular velocity
    this.integrateBallSpin(dt, mc);

    // 3D curved spin-arrow around the held ball during player's serve
    const showServeSpin = !mc.demo && mc.phase === 'serve' && mc.server === 'near' && mc.serveOptions.sidespin !== 'NONE';
    this.serveSpinGroup.visible = showServeSpin;
    if (showServeSpin) {
      const isPro = mc.serveOptions.sidespin === 'PRO';
      this.serveSpinGroup.position.set(b.pos.x, b.pos.y + 0.01, b.pos.z);
      // Mirror on X to flip arrowhead direction between CCW (PRO) and CW (REV)
      this.serveSpinGroup.scale.set(isPro ? 1 : -1, 1, 1);
      this.serveSpinGroup.rotation.y = this.spinPhase * (isPro ? 3.2 : -3.2);
      this.serveSpinMat.color.setHex(isPro ? SPIN_COLORS.pro : SPIN_COLORS.rev);
      this.serveSpinMat.opacity = 0.72 + Math.sin(this.spinPhase * 6) * 0.2;
    }

    // Contact shadow snaps to table surface when over the table, otherwise floor
    const overTable = onTable(b.pos.x, b.pos.z) && b.pos.y >= TABLE.height - 0.01;
    const surfY = overTable ? TABLE.height + 0.003 : 0.004;
    const hAbove = Math.max(0, b.pos.y - surfY);
    this.shadowMesh.position.set(b.pos.x, surfY, b.pos.z);
    const sScale = clamp(1.0 + hAbove * 0.55, 0.85, 2.1);
    this.shadowMesh.scale.setScalar(sScale);
    (this.shadowMesh.material as THREE.MeshBasicMaterial).opacity = clamp(0.82 - hAbove * 0.42, 0.14, 0.82);

    // Landing ring telegraph + contact/smash ring on near player's half
    const nearPlan = !mc.demo ? mc.planOf('near') : null;
    if (mc.phase === 'rally' && nearPlan && mc.referee.awaiting !== 'far') {
      const rem = nearPlan.absT - mc.now;
      const bounceRem = nearPlan.absBounce - mc.now;
      const ballCrossedOrHeadingNear = b.pos.z > -0.35 || bounceRem < 0.75;

      // 1. Table landing ring at bouncePos (short = glowing amber/cyan double pulse; long = clean white/blue)
      if (ballCrossedOrHeadingNear && rem > -0.15 && bounceRem > -0.45) {
        const bp = nearPlan.plan.bouncePos;
        this.landingGroup.position.set(bp.x, TABLE.height + 0.006, bp.z);
        const pulse = 0.5 + 0.5 * Math.sin(this.spinPhase * 11);
        if (nearPlan.plan.isShortBall) {
          this.landingOuterMat.color.setHex(0x22d3ee);
          this.landingOuterMat.opacity = 0.65 + pulse * 0.3;
          this.landingOuter.scale.setScalar(0.95 + pulse * 0.28);
          this.landingInnerMat.color.setHex(0xfbbf24);
          this.landingInnerMat.opacity = 0.88;
          this.landingInner.scale.setScalar(1.0 + (1 - pulse) * 0.15);
        } else {
          this.landingOuterMat.color.setHex(0x93c5fd);
          this.landingOuterMat.opacity = clamp(0.62 - Math.max(0, -bounceRem) * 1.4, 0.12, 0.62);
          this.landingOuter.scale.setScalar(0.9 + clamp(Math.max(0, bounceRem), 0, 0.6) * 0.5);
          this.landingInnerMat.color.setHex(0xf8fafc);
          this.landingInnerMat.opacity = clamp(0.55 - Math.max(0, -bounceRem) * 1.2, 0.08, 0.55);
          this.landingInner.scale.setScalar(0.85);
        }
      } else {
        this.landingOuterMat.opacity = 0;
        this.landingInnerMat.opacity = 0;
      }

      // 2. Ideal contact timing / smash cue ring
      if (rem > -0.18 && rem < 1.1) {
        const overNearTable = onTable(nearPlan.plan.pos.x, nearPlan.plan.pos.z);
        this.targetRing.position.set(
          nearPlan.plan.pos.x,
          overNearTable ? TABLE.height + 0.008 : 0.008,
          nearPlan.plan.pos.z,
        );
        const pulse = clamp(1 - Math.abs(rem) * 1.1, 0.2, 1);
        this.targetRingMat.color.setHex(
          nearPlan.plan.smashable
            ? 0xfbbf24
            : nearPlan.plan.isShortBall
              ? 0x2dd4bf
              : Math.abs(rem) < 0.09
                ? 0x4ade80
                : 0x38bdf8,
        );
        this.targetRingMat.opacity = pulse * (nearPlan.plan.smashable ? 0.88 : 0.5);
        const ringScale = 0.72 + clamp(Math.abs(rem), 0, 0.8) * 1.1;
        this.targetRing.scale.setScalar(ringScale);
      } else {
        this.targetRingMat.opacity = 0;
      }
    } else {
      this.landingOuterMat.opacity = 0;
      this.landingInnerMat.opacity = 0;
      this.targetRingMat.opacity = 0;
    }

    // Update trajectory ribbon trail (color-coded by spin type & shot)
    if (mc.phase === 'rally' && mc.physics.active) {
      this.currentColor.setHex(this.resolveTrailColor(mc));
      const p = new THREE.Vector3(b.pos.x, b.pos.y, b.pos.z);
      if (this.trailSamples.length === 0 || p.distanceToSquared(this.lastBallPos) > 0.00028) {
        this.trailSamples.unshift({
          pos: p,
          age: 0,
          r: this.currentColor.r,
          g: this.currentColor.g,
          b: this.currentColor.b,
        });
        this.lastBallPos.copy(p);
        if (this.trailSamples.length > MAX_TRAIL) this.trailSamples.pop();
      }
    } else if (mc.phase === 'serve') {
      this.trailSamples.length = 0;
    }

    const hasHeavySidespin = Math.abs(b.spin.y) >= 45;
    const maxAge = mc.ballShot === 'SMASH' ? 0.4 : hasHeavySidespin ? 0.46 : 0.28;
    for (let i = this.trailSamples.length - 1; i >= 0; i--) {
      this.trailSamples[i].age += dt;
      if (this.trailSamples[i].age >= maxAge) this.trailSamples.splice(i, 1);
    }

    this.rebuildTrailRibbon(
      camera,
      maxAge,
      mc.ballShot === 'SMASH' ? 0.046 : hasHeavySidespin ? 0.041 : 0.03,
    );

    // Update bounce/hit rings
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const rf = this.rings[i];
      rf.age += dt;
      if (rf.age >= rf.life) {
        this.group.remove(rf.mesh);
        rf.mesh.geometry.dispose();
        rf.mat.dispose();
        this.rings.splice(i, 1);
        continue;
      }
      const p = rf.age / rf.life;
      const sc = 1 + (rf.maxScale - 1) * (1 - Math.pow(1 - p, 2));
      rf.mesh.scale.setScalar(sc);
      rf.mat.opacity = (1 - p) * 0.9;
    }

    // Update directional sidespin bounce kick arcs & skid rings
    for (let i = this.kicks.length - 1; i >= 0; i--) {
      const kf = this.kicks[i];
      kf.age += dt;
      if (kf.age >= kf.life) {
        this.group.remove(kf.group);
        kf.skidMesh.geometry.dispose();
        kf.arcMesh.geometry.dispose();
        kf.arrowMesh.geometry.dispose();
        kf.skidMat.dispose();
        kf.arcMat.dispose();
        this.kicks.splice(i, 1);
        continue;
      }
      const p = kf.age / kf.life;
      const ease = 1 - Math.pow(1 - p, 2.2);
      // Slide the directional arc + chevron outward along the sideways kick vector
      kf.group.position.set(
        kf.originX + kf.dirX * kf.slideDist * ease * 0.45,
        TABLE.height + 0.0055,
        kf.originZ + kf.dirZ * kf.slideDist * ease * 0.45,
      );
      kf.skidMesh.scale.set(0.72 + ease * 0.8, 1, 1.65 + ease * 1.35);
      kf.arcMesh.scale.setScalar(1 + ease * 1.35);
      kf.arrowMesh.position.z = 0.115 + kf.slideDist * ease * 0.95;
      const fade = Math.pow(1 - p, 1.25);
      kf.skidMat.opacity = fade * 0.72;
      kf.arcMat.opacity = fade * 0.95;
    }

    // Update spark bursts
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const bf = this.bursts[i];
      bf.age += dt;
      if (bf.age >= bf.life) {
        this.group.remove(bf.points);
        bf.points.geometry.dispose();
        bf.mat.dispose();
        this.bursts.splice(i, 1);
        continue;
      }
      const posAttr = bf.points.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      for (let k = 0; k < arr.length; k += 3) {
        bf.vels[k + 1] -= 6.5 * dt;
        arr[k] += bf.vels[k] * dt;
        arr[k + 1] += bf.vels[k + 1] * dt;
        arr[k + 2] += bf.vels[k + 2] * dt;
      }
      posAttr.needsUpdate = true;
      bf.mat.opacity = (1 - bf.age / bf.life) * 0.95;
    }
  }

  private rebuildTrailRibbon(camera: THREE.Camera, maxAge: number, halfWidth: number): void {
    const n = this.trailSamples.length;
    if (n < 2) {
      this.trailGeo.setDrawRange(0, 0);
      return;
    }
    const camPos = camera.position;
    const tangent = new THREE.Vector3();
    const toCam = new THREE.Vector3();
    const side = new THREE.Vector3();

    for (let i = 0; i < n; i++) {
      const s = this.trailSamples[i];
      const prev = this.trailSamples[Math.max(0, i - 1)].pos;
      const next = this.trailSamples[Math.min(n - 1, i + 1)].pos;
      tangent.subVectors(prev, next);
      if (tangent.lengthSq() < 1e-6) tangent.set(0, 0, 1);
      else tangent.normalize();

      toCam.subVectors(camPos, s.pos).normalize();
      side.crossVectors(tangent, toCam);
      if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
      else side.normalize();

      const fade = clamp(1 - s.age / maxAge, 0, 1) * (1 - i / n);
      const w = halfWidth * (0.22 + 0.78 * fade);

      const vi = i * 6;
      this.trailPositions[vi] = s.pos.x + side.x * w;
      this.trailPositions[vi + 1] = s.pos.y + side.y * w;
      this.trailPositions[vi + 2] = s.pos.z + side.z * w;

      this.trailPositions[vi + 3] = s.pos.x - side.x * w;
      this.trailPositions[vi + 4] = s.pos.y - side.y * w;
      this.trailPositions[vi + 5] = s.pos.z - side.z * w;

      const cr = s.r * fade;
      const cg = s.g * fade;
      const cb = s.b * fade;
      this.trailColors[vi] = cr;
      this.trailColors[vi + 1] = cg;
      this.trailColors[vi + 2] = cb;
      this.trailColors[vi + 3] = cr;
      this.trailColors[vi + 4] = cg;
      this.trailColors[vi + 5] = cb;
    }

    (this.trailGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.trailGeo.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    this.trailGeo.setDrawRange(0, (n - 1) * 6);
  }
}
