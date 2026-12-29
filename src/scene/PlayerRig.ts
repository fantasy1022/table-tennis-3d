import * as THREE from 'three';
import { GLTFLoader, GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { AthleteState, SwingKind } from '../game/MatchController';
import { OpponentProfile } from '../game/AIController';
import { Side } from '../game/constants';
import { clamp, damp, lerp } from '../game/math';

/**
 * Drop-in Mixamo / humanoid GLB replacement contract.
 * Replace `url` with any Mixamo-rigged `.glb` stored in `public/models/`
 * (standard `mixamorig:*` bone names or unprefixed Mixamo names are both supported).
 *
 * Bundled default asset: `public/models/Xbot.glb`
 * Source: Three.js official examples (`examples/models/gltf/Xbot.glb`)
 * License: MIT License (Three.js / Mixamo sample character).
 */
export interface PlayerModelConfig {
  url: string;
  /** Optional uniform scale override if a custom GLB is not ~1.8m tall. */
  scale?: number;
}

export const DEFAULT_PLAYER_MODEL: PlayerModelConfig = {
  url: './models/Xbot.glb',
};

interface RigBones {
  hips?: THREE.Object3D;
  spine?: THREE.Object3D;
  spine1?: THREE.Object3D;
  spine2?: THREE.Object3D;
  neck?: THREE.Object3D;
  head?: THREE.Object3D;
  rightShoulder?: THREE.Object3D;
  rightArm?: THREE.Object3D;
  rightForeArm?: THREE.Object3D;
  rightHand?: THREE.Object3D;
  leftShoulder?: THREE.Object3D;
  leftArm?: THREE.Object3D;
  leftForeArm?: THREE.Object3D;
  leftHand?: THREE.Object3D;
  rightUpLeg?: THREE.Object3D;
  rightLeg?: THREE.Object3D;
  rightFoot?: THREE.Object3D;
  leftUpLeg?: THREE.Object3D;
  leftLeg?: THREE.Object3D;
  leftFoot?: THREE.Object3D;
}

let cachedGLTF: Promise<GLTF> | null = null;
let cachedUrl = '';

/** Load and cache the bundled GLB once so both players share one HTTP 200 fetch. */
export function loadPlayerModel(config: PlayerModelConfig = DEFAULT_PLAYER_MODEL): Promise<GLTF> {
  if (cachedGLTF && cachedUrl === config.url) return cachedGLTF;
  cachedUrl = config.url;
  const loader = new GLTFLoader();
  cachedGLTF = new Promise<GLTF>((resolve, reject) => {
    loader.load(config.url, resolve, undefined, reject);
  });
  return cachedGLTF;
}

/** Build a detailed ITTF shakehand table tennis paddle (red & black rubbers, flared wooden handle). */
function createPaddleMesh(): THREE.Group {
  const paddle = new THREE.Group();

  // Blade wood core (oval 15.2cm x 15.8cm, 6mm thick)
  const woodMat = new THREE.MeshStandardMaterial({ color: 0xd4a373, roughness: 0.55, metalness: 0.05 });
  const edgeMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4, metalness: 0.2 });
  const redRubberMat = new THREE.MeshStandardMaterial({
    color: 0xdc2626,
    emissive: 0x7f1d1d,
    emissiveIntensity: 0.14,
    roughness: 0.32,
    metalness: 0.06,
  });
  const blackRubberMat = new THREE.MeshStandardMaterial({
    color: 0x111827,
    roughness: 0.34,
    metalness: 0.08,
  });

  // Slightly oversized ~1.22x for clean broadcast camera readability
  const bladeRadius = 0.094;
  const bladeGeo = new THREE.CylinderGeometry(bladeRadius, bladeRadius, 0.008, 28);
  bladeGeo.rotateX(Math.PI / 2); // flat faces along +/-Z
  bladeGeo.scale(0.95, 1.05, 1);

  const bladeCore = new THREE.Mesh(bladeGeo, edgeMat);
  bladeCore.position.set(0, 0.135, 0);
  bladeCore.castShadow = true;
  paddle.add(bladeCore);

  // Red rubber (+Z forehand side)
  const rubberGeo = new THREE.CylinderGeometry(bladeRadius * 0.985, bladeRadius * 0.985, 0.003, 28);
  rubberGeo.rotateX(Math.PI / 2);
  rubberGeo.scale(0.95, 1.05, 1);
  const redFace = new THREE.Mesh(rubberGeo, redRubberMat);
  redFace.position.set(0, 0.135, 0.005);
  paddle.add(redFace);

  // Black rubber (-Z backhand side)
  const blackFace = new THREE.Mesh(rubberGeo, blackRubberMat);
  blackFace.position.set(0, 0.135, -0.005);
  paddle.add(blackFace);

  // Flared ergonomic wooden handle with colored stripe
  const handleGeo = new THREE.CylinderGeometry(0.014, 0.019, 0.105, 14);
  handleGeo.scale(1.1, 1, 0.72);
  const handle = new THREE.Mesh(handleGeo, woodMat);
  handle.position.set(0, 0.018, 0);
  handle.castShadow = true;
  paddle.add(handle);

  const gripBand = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0155, 0.0175, 0.036, 14),
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.6 }),
  );
  gripBand.scale.set(1.12, 1, 0.75);
  gripBand.position.set(0, 0.018, 0);
  paddle.add(gripBand);

  return paddle;
}

/**
 * Rigged 3D table tennis athlete backed by the bundled MIT-licensed `Xbot.glb`
 * with procedural skeletal strokes, footwork lean, ready bounce, team kits, and paddle attachment.
 */
export class PlayerRig {
  readonly group = new THREE.Group();
  readonly side: Side;
  loadedGLB = false;

  private modelRoot = new THREE.Group();
  private bones: RigBones = {};
  private hipsRestY = 104;
  private surfaceMat: THREE.MeshStandardMaterial | null = null;
  private jointsMat: THREE.MeshStandardMaterial | null = null;
  private accentMat: THREE.MeshStandardMaterial | null = null;
  private kitMaterials: THREE.MeshStandardMaterial[] = [];
  private paddleGroup: THREE.Group;
  private shadowBlob: THREE.Mesh;

  // Smoothed animation state
  private phase = 0;
  private leanX = 0;
  private leanZ = 0;
  private stridePhase = 0;
  private currentKit: [number, number, number];
  private isFallback = false;

  constructor(side: Side, profile: OpponentProfile) {
    this.side = side;
    this.currentKit = [...profile.kit];
    this.paddleGroup = createPaddleMesh();

    // Near player stands at +Z and faces -Z; far player stands at -Z and faces +Z.
    // Xbot.glb faces +Z by default.
    this.modelRoot.rotation.y = side === 'near' ? Math.PI : 0;
    this.group.add(this.modelRoot);

    // Subtle grounded contact shadow beneath athlete's feet
    const sc = document.createElement('canvas');
    sc.width = 128;
    sc.height = 128;
    const ctx = sc.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 58);
    g.addColorStop(0, 'rgba(0,0,0,0.52)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    this.shadowBlob = new THREE.Mesh(
      new THREE.PlaneGeometry(0.95, 0.72),
      new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false }),
    );
    this.shadowBlob.rotation.x = -Math.PI / 2;
    this.shadowBlob.position.y = 0.005;
    this.group.add(this.shadowBlob);
  }

  async init(config: PlayerModelConfig = DEFAULT_PLAYER_MODEL): Promise<void> {
    try {
      const gltf = await loadPlayerModel(config);
      this.mountGLB(gltf, config.scale ?? 1.0);
      this.loadedGLB = true;
    } catch (err) {
      console.warn('[PlayerRig] GLB load failed, activating fallback articulated rig:', err);
      this.buildFallbackRig();
      this.loadedGLB = false;
    }
  }

  private mountGLB(gltf: GLTF, scaleOverride: number): void {
    this.clearModelRoot();
    this.isFallback = false;

    const clone = SkeletonUtils.clone(gltf.scene);
    clone.scale.multiplyScalar(scaleOverride);

    // Team kit PBR materials: crisp, readable under stadium spotlights
    const [primaryHex, secondaryHex, accentHex] = this.currentKit;
    this.surfaceMat = new THREE.MeshStandardMaterial({
      color: primaryHex,
      emissive: new THREE.Color(primaryHex).multiplyScalar(0.14),
      roughness: 0.42,
      metalness: 0.14,
    });
    this.jointsMat = new THREE.MeshStandardMaterial({
      color: secondaryHex,
      emissive: new THREE.Color(secondaryHex).multiplyScalar(0.1),
      roughness: 0.52,
      metalness: 0.22,
    });
    this.accentMat = new THREE.MeshStandardMaterial({
      color: accentHex,
      emissive: new THREE.Color(accentHex).multiplyScalar(0.28),
      roughness: 0.35,
      metalness: 0.15,
    });
    this.kitMaterials = [this.surfaceMat, this.jointsMat, this.accentMat];

    clone.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        const name = mesh.name.toLowerCase();
        if (name.includes('joint')) {
          mesh.material = this.jointsMat!;
        } else {
          mesh.material = this.surfaceMat!;
        }
      }
    });

    this.modelRoot.add(clone);
    this.bindBones(clone);

    if (this.bones.hips) {
      this.hipsRestY = this.bones.hips.position.y;
    }

    // Attach athletic accent gear (wristband, headband, chest/back stripe) + 3D paddle
    this.attachGearToSkeleton();
  }

  private bindBones(root: THREE.Object3D): void {
    const map = new Map<string, THREE.Object3D>();
    root.traverse((obj) => {
      if (obj.name) {
        const clean = obj.name.replace(/^mixamorig:?/i, '').toLowerCase();
        map.set(clean, obj);
      }
    });
    this.bones = {
      hips: map.get('hips'),
      spine: map.get('spine'),
      spine1: map.get('spine1'),
      spine2: map.get('spine2'),
      neck: map.get('neck'),
      head: map.get('head'),
      rightShoulder: map.get('rightshoulder'),
      rightArm: map.get('rightarm'),
      rightForeArm: map.get('rightforearm'),
      rightHand: map.get('righthand'),
      leftShoulder: map.get('leftshoulder'),
      leftArm: map.get('leftarm'),
      leftForeArm: map.get('leftforearm'),
      leftHand: map.get('lefthand'),
      rightUpLeg: map.get('rightupleg'),
      rightLeg: map.get('rightleg'),
      rightFoot: map.get('rightfoot'),
      leftUpLeg: map.get('leftupleg'),
      leftLeg: map.get('leftleg'),
      leftFoot: map.get('leftfoot'),
    };
  }

  private attachGearToSkeleton(): void {
    // Compute world scale on rightHand so meter-scale accessories render at true size
    // (Mixamo Armature uses 0.01 cm->m scale, so inverse scale is ~100).
    this.modelRoot.updateMatrixWorld(true);
    const invScale = (bone: THREE.Object3D): number => {
      const ws = new THREE.Vector3();
      bone.getWorldScale(ws);
      return ws.x > 1e-4 ? 1 / ws.x : 1;
    };

    if (this.bones.rightHand) {
      const holder = new THREE.Group();
      const s = invScale(this.bones.rightHand);
      holder.scale.setScalar(s);
      // RightHand extends along -X in T-pose. Orient shakehand grip naturally outward & slightly forward.
      holder.position.set(-0.07 * s, -0.005 * s, 0.02 * s);
      holder.rotation.set(0.15, 0.12, Math.PI / 2 - 0.18);
      holder.add(this.paddleGroup);
      this.bones.rightHand.add(holder);
    }

    // Athletic wristband on right forearm
    if (this.bones.rightForeArm && this.accentMat) {
      const s = invScale(this.bones.rightForeArm);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.042, 0.062, 18), this.accentMat);
      band.scale.setScalar(s);
      band.rotation.z = Math.PI / 2;
      band.position.set(-0.22 * s, 0, 0);
      this.bones.rightForeArm.add(band);
    }

    // Athletic wristband on left forearm (subtle symmetry)
    if (this.bones.leftForeArm && this.accentMat) {
      const s = invScale(this.bones.leftForeArm);
      const bandL = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.041, 0.052, 18), this.accentMat);
      bandL.scale.setScalar(s);
      bandL.rotation.z = Math.PI / 2;
      bandL.position.set(0.22 * s, 0, 0);
      this.bones.leftForeArm.add(bandL);
    }

    // Cleanly fitted athletic headband around brow (sized to avoid head clipping)
    if (this.bones.head && this.accentMat) {
      const s = invScale(this.bones.head);
      const headband = new THREE.Mesh(new THREE.TorusGeometry(0.108, 0.013, 12, 28), this.accentMat);
      headband.scale.set(0.92 * s, 1.04 * s, s);
      headband.rotation.x = Math.PI / 2 + 0.1;
      headband.position.set(0, 0.145 * s, 0.008 * s);
      this.bones.head.add(headband);
    }
  }

  /** Clean fallback articulated humanoid rig used ONLY if GLB loading ever fails. */
  private buildFallbackRig(): void {
    this.clearModelRoot();
    this.isFallback = true;
    const [primaryHex, secondaryHex, accentHex] = this.currentKit;

    this.surfaceMat = new THREE.MeshStandardMaterial({ color: primaryHex, roughness: 0.45, metalness: 0.1 });
    this.jointsMat = new THREE.MeshStandardMaterial({ color: secondaryHex, roughness: 0.55 });
    this.accentMat = new THREE.MeshStandardMaterial({ color: accentHex, roughness: 0.35 });
    this.kitMaterials = [this.surfaceMat, this.jointsMat, this.accentMat];

    const hips = new THREE.Group();
    hips.position.y = 0.96;
    this.hipsRestY = 0.96;
    this.modelRoot.add(hips);

    const spine = new THREE.Group();
    spine.position.y = 0.08;
    hips.add(spine);

    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.5, 0.22), this.surfaceMat);
    torso.position.y = 0.26;
    torso.castShadow = true;
    spine.add(torso);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.115, 16, 14), this.jointsMat);
    head.position.y = 0.63;
    head.castShadow = true;
    spine.add(head);

    const makeArm = (sx: number) => {
      const arm = new THREE.Group();
      arm.position.set(sx * 0.24, 0.46, 0);
      const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.04, 0.28, 10), this.surfaceMat!);
      upper.rotation.z = Math.PI / 2;
      upper.position.x = sx * 0.14;
      arm.add(upper);

      const fore = new THREE.Group();
      fore.position.set(sx * 0.28, 0, 0);
      const lower = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.032, 0.26, 10), this.jointsMat!);
      lower.rotation.z = Math.PI / 2;
      lower.position.x = sx * 0.13;
      fore.add(lower);
      arm.add(fore);
      spine.add(arm);
      return { arm, fore };
    };

    const r = makeArm(-1);
    const l = makeArm(1);
    const hand = new THREE.Group();
    hand.position.set(-0.26, 0, 0);
    const holder = new THREE.Group();
    holder.rotation.set(0.15, 0.12, Math.PI / 2 - 0.18);
    holder.add(this.paddleGroup);
    hand.add(holder);
    r.fore.add(hand);

    const makeLeg = (sx: number) => {
      const up = new THREE.Group();
      up.position.set(sx * 0.11, -0.04, 0);
      const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.052, 0.44, 10), this.jointsMat!);
      thigh.position.y = -0.22;
      up.add(thigh);
      const leg = new THREE.Group();
      leg.position.y = -0.44;
      const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.038, 0.44, 10), this.surfaceMat!);
      shin.position.y = -0.22;
      leg.add(shin);
      up.add(leg);
      hips.add(up);
      return { up, leg };
    };
    const rl = makeLeg(-1);
    const ll = makeLeg(1);

    this.bones = {
      hips,
      spine,
      head,
      rightArm: r.arm,
      rightForeArm: r.fore,
      rightHand: hand,
      leftArm: l.arm,
      leftForeArm: l.fore,
      rightUpLeg: rl.up,
      rightLeg: rl.leg,
      leftUpLeg: ll.up,
      leftLeg: ll.leg,
    };
  }

  private clearModelRoot(): void {
    while (this.modelRoot.children.length > 0) {
      this.modelRoot.remove(this.modelRoot.children[0]);
    }
  }

  setKit(profile: OpponentProfile): void {
    this.currentKit = [...profile.kit];
    const [primaryHex, secondaryHex, accentHex] = this.currentKit;
    if (this.surfaceMat) {
      this.surfaceMat.color.setHex(primaryHex);
      this.surfaceMat.emissive.setHex(primaryHex).multiplyScalar(0.14);
    }
    if (this.jointsMat) {
      this.jointsMat.color.setHex(secondaryHex);
      this.jointsMat.emissive.setHex(secondaryHex).multiplyScalar(0.1);
    }
    if (this.accentMat) {
      this.accentMat.color.setHex(accentHex);
      this.accentMat.emissive.setHex(accentHex).multiplyScalar(0.28);
    }
  }

  update(dt: number, state: AthleteState): void {
    this.phase += dt;
    this.group.position.set(state.x, 0, state.z);

    // Local velocity in character's facing frame (+Z forward, +X character left, -X character right)
    const dirSign = this.side === 'near' ? -1 : 1;
    const localVx = state.vx * dirSign; // positive => moving to character's left
    const localVz = state.vz * dirSign; // positive => moving forward
    const moveSpeed = Math.hypot(state.vx, state.vz);

    this.leanX = damp(this.leanX, clamp(localVx * 0.065, -0.22, 0.22), 10, dt);
    this.leanZ = damp(this.leanZ, clamp(localVz * 0.06, -0.15, 0.18), 10, dt);
    this.stridePhase += dt * (2.5 + moveSpeed * 2.8);

    // Base athletic table tennis crouch & lively split-step ready bounce
    const readyBounce = Math.sin(this.phase * 5.2 + (this.side === 'far' ? 1.7 : 0)) * 0.5 + 0.5;
    const crouchScale = this.isFallback ? 0.01 : 1; // Hips translation is in cm for Xbot.glb

    // Default athletic ready pose values
    let spineTwistY = 0;
    let spineBendX = 0.2 + readyBounce * 0.025;
    let rArmZ = 0.88; // lower right arm from T-pose
    let rArmY = 0.45; // bring right arm slightly forward
    let rArmX = 0.18;
    let rForeY = 1.05; // bend right elbow forward
    let rForeZ = -0.22;
    let rHandX = 0;
    let rHandY = 0.15;
    let rHandZ = 0;

    let lArmZ = -0.95; // lower left arm from T-pose
    let lArmY = -0.5; // bring left arm forward for balance
    let lForeY = -0.95;

    // Subtle anticipation posture when expecting forehand vs backhand
    if (state.forehand) {
      spineTwistY -= 0.14;
      rArmY -= 0.16;
      rForeY = 0.92;
    } else {
      spineTwistY += 0.16;
      rArmY += 0.46;
      rArmZ = 0.78;
      rForeY = 1.28;
    }

    // Holding ball / serve toss pose (authentic FH sideways vs BH squared stances)
    if (state.holdingBall) {
      if (state.serveHand === 'BH') {
        // Backhand serve: squared torso, paddle compact across chest, ball held centrally
        spineTwistY = 0.1;
        spineBendX = 0.28;
        lArmZ = -0.78;
        lArmY = -0.95;
        lForeY = -0.92;
        rArmZ = 0.82;
        rArmY = 1.05;
        rArmX = -0.18;
        rForeY = 1.48;
        rHandY = state.serveSidespin === 'REV' ? 0.32 : -0.25;
      } else {
        // Forehand serve: deep sideways torso twist, ball held out on left side
        spineTwistY = -0.62;
        spineBendX = 0.26;
        lArmZ = -0.62;
        lArmY = -0.78;
        lForeY = -0.72;
        rArmZ = 0.92;
        rArmY = -0.22;
        rArmX = state.serveSidespin === 'REV' ? -0.28 : 0.25;
        rForeY = 0.96;
        rHandX = state.serveSidespin === 'REV' ? -0.22 : 0.2;
      }
    } else if (state.tossT !== null) {
      const tt = clamp(state.tossT / 0.38, 0, 1);
      const lift = Math.sin(tt * Math.PI);
      if (state.serveHand === 'BH') {
        spineTwistY = 0.14;
        spineBendX = 0.28;
        lArmZ = -0.72 + lift * 0.58;
        lArmY = -0.95;
        lForeY = -0.72 + lift * 0.24;
        rArmZ = 0.78;
        rArmY = 1.18;
        rForeY = 1.56;
      } else {
        spineTwistY = -0.7;
        spineBendX = 0.24;
        lArmZ = -0.62 + lift * 0.64;
        lArmY = -0.82;
        lForeY = -0.48 + lift * 0.22;
        rArmZ = 0.88;
        rArmY = -0.35;
        rForeY = 0.88;
      }
    }

    // Over-the-table step-in lunge pose (forward lean + extended reaching right arm)
    const stepIn = clamp(state.stepIn, 0, 1);
    if (stepIn > 0.02 && !state.holdingBall && state.tossT === null) {
      spineBendX = lerp(spineBendX, 0.48, stepIn);
      rArmZ = lerp(rArmZ, 0.62, stepIn);
      rArmY = lerp(rArmY, 0.95, stepIn);
      rForeY = lerp(rForeY, 0.58, stepIn); // extended reach over table
      lArmZ = lerp(lArmZ, -1.1, stepIn);
      lArmY = lerp(lArmY, -0.15, stepIn);
    }

    // Active stroke animations
    if (state.swing) {
      const sw = this.computeSwingPose(
        state.swing.kind,
        state.swing.forehand,
        state.swing.t,
        state.swing.serveHand,
        state.swing.serveSidespin,
      );
      spineTwistY = lerp(spineTwistY, sw.spineY, sw.blend);
      spineBendX = lerp(spineBendX, sw.spineX, sw.blend);
      rArmZ = lerp(rArmZ, sw.rArmZ, sw.blend);
      rArmY = lerp(rArmY, sw.rArmY, sw.blend);
      rArmX = lerp(rArmX, sw.rArmX, sw.blend);
      rForeY = lerp(rForeY, sw.rForeY, sw.blend);
      rForeZ = lerp(rForeZ, sw.rForeZ, sw.blend);
      rHandX = lerp(rHandX, sw.rHandX, sw.blend);
      rHandY = lerp(rHandY, sw.rHandY, sw.blend);
      rHandZ = lerp(rHandZ, sw.rHandZ, sw.blend);
      lArmZ = lerp(lArmZ, sw.lArmZ, sw.blend);
      lArmY = lerp(lArmY, sw.lArmY, sw.blend);
    }

    // Point celebration fist pump
    if (state.celebrate > 0) {
      const c = clamp(state.celebrate / 0.4, 0, 1);
      const pump = Math.sin(this.phase * 14) * 0.14;
      spineBendX = lerp(spineBendX, -0.05, c);
      rArmZ = lerp(rArmZ, -0.75 + pump, c);
      rArmY = lerp(rArmY, 0.35, c);
      rForeY = lerp(rForeY, 1.35, c);
      lArmZ = lerp(lArmZ, 0.55 - pump, c);
      lArmY = lerp(lArmY, -0.25, c);
      lForeY = lerp(lForeY, -1.25, c);
    }

    // Apply skeletal transforms cleanly
    const b = this.bones;
    const stride = clamp(moveSpeed * 0.22, 0, 0.42);
    const legSwing = Math.sin(this.stridePhase) * stride;
    const kneeBendBase = 0.46 + readyBounce * 0.06 + stepIn * 0.22;

    if (b.hips) {
      const drop = (9.5 + readyBounce * 2.2 + stepIn * 11.0 + (state.celebrate > 0 ? -7 : 0)) * crouchScale;
      b.hips.position.y = this.hipsRestY - drop;
      b.hips.rotation.set(this.leanZ * 0.4 + stepIn * 0.16, spineTwistY * 0.28, -this.leanX * 0.65);
    }
    if (b.spine) b.spine.rotation.set(spineBendX * 0.52, spineTwistY * 0.42, this.leanX * 0.35);
    if (b.spine1) b.spine1.rotation.set(spineBendX * 0.48, spineTwistY * 0.38, 0);
    if (b.spine2) b.spine2.rotation.set(spineBendX * 0.32, spineTwistY * 0.3, 0);
    if (b.neck) b.neck.rotation.set(-spineBendX * 0.45, -spineTwistY * 0.35, 0);
    if (b.head) b.head.rotation.set(-spineBendX * 0.35, -spineTwistY * 0.3, 0);

    // Legs (wide athletic stance + forward lunge when stepping into the table)
    const lungeFwd = stepIn * 0.48;
    if (b.rightUpLeg) b.rightUpLeg.rotation.set(-kneeBendBase * 0.65 - lungeFwd + legSwing, 0.08, -0.17);
    if (b.rightLeg) b.rightLeg.rotation.set(kneeBendBase * 1.15 + lungeFwd * 0.7 - Math.min(0, legSwing * 0.5), 0, 0);
    if (b.rightFoot) b.rightFoot.rotation.set(-kneeBendBase * 0.45, 0, 0.12);

    if (b.leftUpLeg) b.leftUpLeg.rotation.set(-kneeBendBase * 0.65 + lungeFwd * 0.55 - legSwing, -0.08, 0.17);
    if (b.leftLeg) b.leftLeg.rotation.set(kneeBendBase * 1.15 - lungeFwd * 0.2 + Math.max(0, legSwing * 0.5), 0, 0);
    if (b.leftFoot) b.leftFoot.rotation.set(-kneeBendBase * 0.45, 0, -0.12);

    // Arms & paddle wrist
    if (b.rightArm) b.rightArm.rotation.set(rArmX, rArmY, rArmZ);
    if (b.rightForeArm) b.rightForeArm.rotation.set(0, rForeY, rForeZ);
    if (b.rightHand) b.rightHand.rotation.set(rHandX, rHandY, rHandZ);

    if (b.leftArm) b.leftArm.rotation.set(0.12, lArmY, lArmZ);
    if (b.leftForeArm) b.leftForeArm.rotation.set(0, lForeY, 0.15);
  }

  private computeSwingPose(
    kind: SwingKind,
    forehand: boolean,
    t: number,
    serveHand?: 'FH' | 'BH',
    serveSidespin?: 'PRO' | 'NONE' | 'REV',
  ) {
    // Smooth athletic swing arc: quick explosive strike (0..0.18s) -> follow-through (0.18..0.42s) -> recovery
    const dur = kind === 'SMASH' ? 0.62 : kind === 'SERVE' && serveHand === 'BH' ? 0.42 : 0.54;
    const u = clamp(t / dur, 0, 1);
    const blend = u < 0.72 ? 1 : clamp(1 - (u - 0.72) / 0.28, 0, 1);
    const p = u < 0.22 ? lerp(-1, 0.35, u / 0.22) : lerp(0.35, 1.0, (u - 0.22) / 0.78);
    const s = (p + 1) * 0.5;

    if (kind === 'SERVE') {
      if (serveHand === 'BH') {
        // Compact backhand flick serve across chest
        const isRev = serveSidespin === 'REV';
        return {
          blend,
          spineY: lerp(0.28, -0.22, s),
          spineX: 0.28,
          rArmZ: lerp(0.84, 0.56, s),
          rArmY: lerp(1.22, 0.14, s),
          rArmX: isRev ? 0.25 : -0.24,
          rForeY: lerp(1.58, 0.46, s),
          rForeZ: isRev ? -0.28 : 0.25,
          rHandX: 0.12,
          rHandY: lerp(isRev ? -0.35 : 0.35, isRev ? 0.45 : -0.45, s),
          rHandZ: isRev ? 0.28 : -0.28,
          lArmZ: -0.92,
          lArmY: -0.45,
        };
      }
      // Forehand pendulum (PRO) vs reverse pendulum (REV) serve
      const isRev = serveSidespin === 'REV';
      return {
        blend,
        spineY: lerp(-0.68, isRev ? 0.12 : 0.45, s),
        spineX: lerp(0.26, 0.32, s),
        rArmZ: lerp(0.95, isRev ? 0.52 : 0.68, s),
        rArmY: isRev ? lerp(0.22, -0.38, s) : lerp(-0.35, 0.98, s),
        rArmX: isRev ? -0.32 : 0.28,
        rForeY: isRev ? lerp(1.38, 0.58, s) : lerp(0.82, 1.42, s),
        rForeZ: isRev ? lerp(0.22, -0.35, s) : lerp(-0.1, 0.3, s),
        rHandX: isRev ? -0.35 : 0.32,
        rHandY: lerp(isRev ? -0.4 : 0.4, isRev ? 0.42 : -0.42, s),
        rHandZ: isRev ? -0.38 : 0.38,
        lArmZ: -0.88,
        lArmY: -0.5,
      };
    }

    if (kind === 'DROP') {
      // Soft over-the-table touch (擺短): extended arm reaching forward, subtle cushioned wrist drop
      return {
        blend,
        spineY: forehand ? lerp(-0.22, 0.14, s) : lerp(0.22, -0.12, s),
        spineX: 0.5,
        rArmZ: lerp(0.55, 0.72, s),
        rArmY: forehand ? lerp(0.42, 0.88, s) : lerp(1.05, 0.62, s),
        rArmX: -0.35,
        rForeY: lerp(0.65, 0.42, s),
        rForeZ: 0.08,
        rHandX: -0.35,
        rHandY: forehand ? 0.14 : -0.14,
        rHandZ: 0.05,
        lArmZ: -1.05,
        lArmY: -0.18,
      };
    }

    if (kind === 'PUSH') {
      // Fast deep backspin push (劈長): extended reach driving forward & down
      return {
        blend,
        spineY: forehand ? lerp(-0.34, 0.28, s) : lerp(0.32, -0.24, s),
        spineX: lerp(0.42, 0.54, s),
        rArmZ: lerp(0.48, 0.96, s),
        rArmY: forehand ? lerp(0.2, 0.96, s) : lerp(1.12, 0.38, s),
        rArmX: -0.48,
        rForeY: lerp(0.88, 0.36, s),
        rForeZ: 0.18,
        rHandX: -0.48,
        rHandY: forehand ? 0.16 : -0.18,
        rHandZ: 0.1,
        lArmZ: -1.02,
        lArmY: -0.25,
      };
    }

    if (kind === 'FLICK') {
      // Explosive over-the-table flick / banana chiquita (挑打 / 擰拉)
      return forehand
        ? {
            blend,
            spineY: lerp(-0.36, 0.42, s),
            spineX: lerp(0.48, 0.34, s),
            rArmZ: lerp(0.82, 0.25, s),
            rArmY: lerp(0.32, 1.05, s),
            rArmX: 0.35,
            rForeY: lerp(0.75, 1.15, s),
            rForeZ: lerp(0.12, -0.38, s),
            rHandX: lerp(-0.15, 0.48, s),
            rHandY: 0.24,
            rHandZ: -0.28,
            lArmZ: -1.0,
            lArmY: -0.2,
          }
        : {
            blend,
            spineY: lerp(0.42, -0.34, s),
            spineX: lerp(0.5, 0.34, s),
            rArmZ: lerp(0.86, 0.28, s),
            rArmY: lerp(1.18, 0.28, s),
            rArmX: -0.3,
            rForeY: lerp(1.42, 0.38, s),
            rForeZ: lerp(0.28, -0.44, s),
            rHandX: lerp(-0.25, 0.52, s),
            rHandY: lerp(0.35, -0.42, s),
            rHandZ: 0.32,
            lArmZ: -1.0,
            lArmY: -0.22,
          };
    }

    if (kind === 'SMASH') {
      // High explosive smash: arm raised high, snapping down & across with full torso rotation
      return {
        blend,
        spineY: lerp(-0.68, 0.72, (p + 1) * 0.5),
        spineX: lerp(0.05, 0.36, (p + 1) * 0.5),
        rArmZ: lerp(-0.48, 0.85, (p + 1) * 0.5),
        rArmY: lerp(-0.45, 1.15, (p + 1) * 0.5),
        rArmX: lerp(-0.2, 0.5, (p + 1) * 0.5),
        rForeY: lerp(0.75, 1.45, (p + 1) * 0.5),
        rForeZ: lerp(-0.3, 0.18, (p + 1) * 0.5),
        rHandX: lerp(-0.25, 0.45, (p + 1) * 0.5),
        rHandY: 0.2,
        rHandZ: 0.15,
        lArmZ: -0.75,
        lArmY: lerp(-0.85, -0.2, (p + 1) * 0.5),
      };
    }

    if (kind === 'TOPSPIN') {
      // Low-to-high topspin loop: brush upward aggressively with torso whip
      const s = (p + 1) * 0.5;
      return forehand
        ? {
            blend,
            spineY: lerp(-0.58, 0.58, s),
            spineX: lerp(0.34, 0.12, s),
            rArmZ: lerp(1.18, 0.08, s),
            rArmY: lerp(-0.38, 1.02, s),
            rArmX: lerp(0.15, 0.45, s),
            rForeY: lerp(0.72, 1.48, s),
            rForeZ: lerp(0.1, -0.42, s),
            rHandX: 0.35,
            rHandY: 0.18,
            rHandZ: -0.2,
            lArmZ: -0.82,
            lArmY: -0.4,
          }
        : {
            blend,
            spineY: lerp(0.45, -0.35, s),
            spineX: lerp(0.32, 0.14, s),
            rArmZ: lerp(1.05, 0.22, s),
            rArmY: lerp(1.15, 0.12, s),
            rArmX: -0.25,
            rForeY: lerp(1.55, 0.45, s),
            rForeZ: lerp(0.15, -0.35, s),
            rHandX: 0.3,
            rHandY: -0.2,
            rHandZ: 0.15,
            lArmZ: -0.88,
            lArmY: -0.35,
          };
    }

    if (kind === 'CHOP') {
      // High-to-low defensive backspin chop with open paddle face
      const s = (p + 1) * 0.5;
      return forehand
        ? {
            blend,
            spineY: lerp(-0.36, 0.25, s),
            spineX: lerp(0.16, 0.32, s),
            rArmZ: lerp(0.45, 1.18, s),
            rArmY: lerp(-0.15, 0.78, s),
            rArmX: -0.48,
            rForeY: lerp(1.15, 0.65, s),
            rForeZ: lerp(-0.25, 0.22, s),
            rHandX: -0.45,
            rHandY: 0.1,
            rHandZ: 0.12,
            lArmZ: -0.88,
            lArmY: -0.5,
          }
        : {
            blend,
            spineY: lerp(0.35, -0.25, s),
            spineX: lerp(0.18, 0.32, s),
            rArmZ: lerp(0.48, 1.15, s),
            rArmY: lerp(1.08, 0.25, s),
            rArmX: -0.42,
            rForeY: lerp(1.38, 0.55, s),
            rForeZ: 0.18,
            rHandX: -0.45,
            rHandY: -0.15,
            rHandZ: 0.1,
            lArmZ: -0.9,
            lArmY: -0.45,
          };
    }

    // HIT / LOB crisp forehand or backhand drive
    if (forehand) {
      return {
        blend,
        spineY: lerp(-0.46, 0.44, s),
        spineX: lerp(0.24, 0.18, s),
        rArmZ: lerp(0.95, 0.45, s),
        rArmY: lerp(-0.32, 0.92, s),
        rArmX: 0.22,
        rForeY: lerp(0.82, 1.32, s),
        rForeZ: lerp(0.05, -0.25, s),
        rHandX: 0.12,
        rHandY: 0.18,
        rHandZ: 0,
        lArmZ: -0.9,
        lArmY: -0.45,
      };
    }
    return {
      blend,
      spineY: lerp(0.38, -0.28, s),
      spineX: 0.22,
      rArmZ: lerp(0.88, 0.52, s),
      rArmY: lerp(1.12, 0.18, s),
      rArmX: -0.18,
      rForeY: lerp(1.48, 0.52, s),
      rForeZ: -0.18,
      rHandX: 0.12,
      rHandY: -0.2,
      rHandZ: 0,
      lArmZ: -0.92,
      lArmY: -0.4,
    };
  }

  dispose(): void {
    this.kitMaterials.forEach((m) => m.dispose());
  }
}
