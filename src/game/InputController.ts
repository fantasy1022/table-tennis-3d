import { ShotType } from './ShotSystem';
import { clamp } from './math';

export interface InputCallbacks {
  onShot: (shot: ShotType) => void;
  onCameraCycle: () => void;
  onToggleMute: () => void;
  onTogglePause: () => void;
  onToggleServeHand: () => void;
  onShiftServeSidespin: (delta: -1 | 1) => void;
  onToggleServeLength: () => void;
  onFirstGesture: () => void;
}

/**
 * Unified Desktop Keyboard + Mobile/Touch Virtual Joystick & Shot Buttons controller.
 * Keeps `moveX` (world left..right in [-1, 1]) and `moveY` (short..deep in [-1, 1]) smooth and responsive.
 */
export class InputController {
  moveX = 0;
  moveY = 0;

  private keys = new Set<string>();
  private joyActive = false;
  private joyPointerId: number | null = null;
  private joyX = 0;
  private joyY = 0;
  private joyBase: HTMLElement | null = null;
  private joyThumb: HTMLElement | null = null;
  private joyRadius = 46;
  private gestureUnlocked = false;

  constructor(private readonly cb: InputCallbacks) {
    window.addEventListener('keydown', this.handleKeyDown, { passive: false });
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
  }

  private markGesture(): void {
    if (!this.gestureUnlocked) {
      this.gestureUnlocked = true;
      this.cb.onFirstGesture();
    }
  }

  /** Bind the bottom-left virtual joystick DOM elements. */
  bindJoystick(base: HTMLElement, thumb: HTMLElement): void {
    this.joyBase = base;
    this.joyThumb = thumb;

    base.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.markGesture();
      if (this.joyPointerId !== null) return;
      this.joyPointerId = e.pointerId;
      this.joyActive = true;
      base.setPointerCapture(e.pointerId);
      base.classList.add('active');
      this.updateJoyFromEvent(e);
    });

    base.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.joyPointerId) return;
      e.preventDefault();
      this.updateJoyFromEvent(e);
    });

    const endJoy = (e: PointerEvent) => {
      if (e.pointerId !== this.joyPointerId) return;
      this.joyPointerId = null;
      this.joyActive = false;
      this.joyX = 0;
      this.joyY = 0;
      base.classList.remove('active');
      this.renderThumb(0, 0);
      this.recomputeMove();
    };

    base.addEventListener('pointerup', endJoy);
    base.addEventListener('pointercancel', endJoy);
  }

  /** Bind a circular shot button element (pointerdown fires immediately for crisp low-latency timing). */
  bindShotButton(el: HTMLElement, shot: ShotType): void {
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.markGesture();
      el.classList.add('pressed');
      this.cb.onShot(shot);
    });
    const release = () => el.classList.remove('pressed');
    el.addEventListener('pointerup', release);
    el.addEventListener('pointerleave', release);
    el.addEventListener('pointercancel', release);
  }

  private updateJoyFromEvent(e: PointerEvent): void {
    if (!this.joyBase) return;
    const rect = this.joyBase.getBoundingClientRect();
    this.joyRadius = Math.max(28, rect.width * 0.36);
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = e.clientX - cx;
    let dy = e.clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > this.joyRadius) {
      dx = (dx / dist) * this.joyRadius;
      dy = (dy / dist) * this.joyRadius;
    }
    this.joyX = clamp(dx / this.joyRadius, -1, 1);
    // Pushing joystick UP (-dy) aims deeper (+moveY); DOWN aims shorter (-moveY)
    this.joyY = clamp(-dy / this.joyRadius, -1, 1);
    this.renderThumb(dx, dy);
    this.recomputeMove();
  }

  private renderThumb(dx: number, dy: number): void {
    if (!this.joyThumb) return;
    this.joyThumb.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    this.markGesture();
    const code = e.code;
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(code)) {
      e.preventDefault();
    }
    if (e.repeat) return;

    this.keys.add(code);
    this.recomputeMove();

    if (code === 'KeyJ') this.cb.onShot('HIT');
    else if (code === 'KeyK') this.cb.onShot('CHOP');
    else if (code === 'KeyL') this.cb.onShot('TOPSPIN');
    else if (code === 'Space') this.cb.onShot('SMASH');
    else if (code === 'KeyF') this.cb.onToggleServeHand();
    else if (code === 'KeyQ') this.cb.onShiftServeSidespin(-1);
    else if (code === 'KeyE') this.cb.onShiftServeSidespin(1);
    else if (code === 'KeyR') this.cb.onToggleServeLength();
    else if (code === 'KeyC') this.cb.onCameraCycle();
    else if (code === 'KeyM') this.cb.onToggleMute();
    else if (code === 'Escape' || code === 'KeyP') this.cb.onTogglePause();
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
    this.recomputeMove();
  };

  private handleBlur = (): void => {
    this.keys.clear();
    this.joyActive = false;
    this.joyPointerId = null;
    this.joyX = 0;
    this.joyY = 0;
    this.renderThumb(0, 0);
    this.recomputeMove();
  };

  private recomputeMove(): void {
    const kx =
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
    const ky =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);

    if (this.joyActive) {
      this.moveX = this.joyX;
      this.moveY = this.joyY;
    } else {
      this.moveX = kx;
      this.moveY = ky;
      // Mirror keyboard input subtly on the joystick nub for live visual feedback
      this.renderThumb(kx * 22, -ky * 22);
    }
  }

  destroy(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
  }
}
