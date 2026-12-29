import * as THREE from 'three';
import { V3, damp, clamp } from '../game/math';

export type CameraMode = 'BROADCAST' | 'WTT_SIDE' | 'OVER_SHOULDER';

export interface CameraModeMeta {
  id: CameraMode;
  label: string;
  labelZh: string;
}

export const CAMERA_MODES: CameraModeMeta[] = [
  { id: 'BROADCAST', label: 'BROADCAST', labelZh: '電視轉播' },
  { id: 'WTT_SIDE', label: 'WTT SIDE', labelZh: '側面轉播' },
  { id: 'OVER_SHOULDER', label: 'SHOULDER', labelZh: '越肩視角' },
];

/**
 * Smooth damped 3D broadcast camera controller with 3 instant-switch views
 * plus subtle impact punch/shake for PERFECT & SMASH hits.
 */
export class CameraDirector {
  mode: CameraMode = 'BROADCAST';
  private desiredPos = new THREE.Vector3(0, 2.75, 4.75);
  private desiredLook = new THREE.Vector3(0, 0.72, -0.35);
  private currentPos = new THREE.Vector3(0, 2.75, 4.75);
  private currentLook = new THREE.Vector3(0, 0.72, -0.35);
  private shakeMag = 0;
  private punchFov = 0;
  private stepInPush = 0;
  private baseFov = 45;
  private orbitPhase = 0;

  constructor(readonly camera: THREE.PerspectiveCamera) {
    this.camera.fov = this.baseFov;
    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLook);
    this.camera.updateProjectionMatrix();
  }

  cycleMode(): CameraMode {
    const idx = CAMERA_MODES.findIndex((m) => m.id === this.mode);
    this.mode = CAMERA_MODES[(idx + 1) % CAMERA_MODES.length].id;
    return this.mode;
  }

  setMode(mode: CameraMode, instant = false): void {
    this.mode = mode;
    if (instant) {
      this.computeTargets({ x: 0, y: 0.9, z: 0 }, 0, false, 0);
      this.currentPos.copy(this.desiredPos);
      this.currentLook.copy(this.desiredLook);
      this.camera.position.copy(this.currentPos);
      this.camera.lookAt(this.currentLook);
    }
  }

  get meta(): CameraModeMeta {
    return CAMERA_MODES.find((m) => m.id === this.mode) ?? CAMERA_MODES[0];
  }

  triggerImpact(intensity: number): void {
    this.shakeMag = Math.max(this.shakeMag, intensity * 0.055);
    this.punchFov = Math.max(this.punchFov, intensity * 2.2);
  }

  private computeTargets(ballPos: V3, playerX: number, lobbyMode: boolean, aspect: number, stepIn = 0): void {
    // Slightly pull camera back on narrow portrait viewports so full table stays visible
    const portraitPull = aspect < 1 ? (1 - aspect) * 2.1 : 0;
    const bx = clamp(ballPos.x, -1.6, 1.6);
    const bz = clamp(ballPos.z, -2.0, 2.0);
    const px = clamp(playerX, -1.4, 1.4);
    // Subtle damped forward push-in (~0.32m) when stepping into the table for a short ball
    const pushZ = stepIn * 0.34;
    const pushY = stepIn * 0.08;

    if (lobbyMode) {
      // Gentle broadcast framing over live attract match
      const swayX = Math.sin(this.orbitPhase * 0.28) * 0.75;
      const swayY = Math.sin(this.orbitPhase * 0.19) * 0.12;
      this.desiredPos.set(swayX, 2.65 + swayY + portraitPull * 0.4, 4.7 + portraitPull);
      this.desiredLook.set(bx * 0.12, 0.84, -0.35);
      this.baseFov = aspect < 1 ? 52 : 44;
      return;
    }

    switch (this.mode) {
      case 'BROADCAST':
        // Elevated behind-near-player TV broadcast view: full athletic stance, full table, both players & TAIPEI ARENA backdrop
        this.desiredPos.set(px * 0.2 + bx * 0.1, 3.05 - pushY + portraitPull * 0.45, 5.25 - pushZ + portraitPull);
        this.desiredLook.set(bx * 0.15, 0.78, -0.35 + stepIn * 0.18);
        this.baseFov = aspect < 1 ? 52 : 43;
        break;

      case 'WTT_SIDE':
        // Classic WTT diagonal side-rear TV broadcast camera showcasing ball arc and Magnus curve
        this.desiredPos.set(2.85 - pushZ * 0.35 + portraitPull * 0.4, 2.38 - pushY * 0.6 + portraitPull * 0.25, 3.65 - pushZ * 0.6 + portraitPull * 0.5);
        this.desiredLook.set(-0.08 + bx * 0.12, 0.82, -0.18 + bz * 0.08 + stepIn * 0.12);
        this.baseFov = aspect < 1 ? 50 : 42;
        break;

      case 'OVER_SHOULDER':
        // Closer lower athletic over-the-shoulder angle behind the near player
        this.desiredPos.set(px * 0.58 + 0.48, 1.92 - pushY + portraitPull * 0.22, 3.42 - pushZ + portraitPull * 0.55);
        this.desiredLook.set(bx * 0.22, 0.86, -1.05 + stepIn * 0.28);
        this.baseFov = aspect < 1 ? 56 : 47;
        break;
    }
  }

  update(dt: number, ballPos: V3, playerX: number, lobbyMode: boolean, stepIn = 0): void {
    this.orbitPhase += dt;
    this.stepInPush = damp(this.stepInPush, lobbyMode ? 0 : clamp(stepIn, 0, 1), 6.5, dt);
    this.computeTargets(ballPos, playerX, lobbyMode, this.camera.aspect, this.stepInPush);

    const smooth = lobbyMode ? 3.5 : 7.5;
    this.currentPos.x = damp(this.currentPos.x, this.desiredPos.x, smooth, dt);
    this.currentPos.y = damp(this.currentPos.y, this.desiredPos.y, smooth, dt);
    this.currentPos.z = damp(this.currentPos.z, this.desiredPos.z, smooth, dt);

    this.currentLook.x = damp(this.currentLook.x, this.desiredLook.x, smooth + 2, dt);
    this.currentLook.y = damp(this.currentLook.y, this.desiredLook.y, smooth + 2, dt);
    this.currentLook.z = damp(this.currentLook.z, this.desiredLook.z, smooth + 2, dt);

    // Impact micro-shake & FOV punch decay
    let sx = 0;
    let sy = 0;
    if (this.shakeMag > 0.0005) {
      sx = (Math.random() - 0.5) * 2 * this.shakeMag;
      sy = (Math.random() - 0.5) * 2 * this.shakeMag;
      this.shakeMag = damp(this.shakeMag, 0, 14, dt);
    }
    this.punchFov = damp(this.punchFov, 0, 10, dt);

    const targetFov = this.baseFov - this.punchFov;
    if (Math.abs(this.camera.fov - targetFov) > 0.02) {
      this.camera.fov = damp(this.camera.fov, targetFov, 14, dt);
      this.camera.updateProjectionMatrix();
    }

    this.camera.position.set(this.currentPos.x + sx, this.currentPos.y + sy, this.currentPos.z);
    this.camera.lookAt(this.currentLook);
  }
}
