import { applyLook } from './types.ts';
import type { Buttons, InputDevice, LookState } from './types.ts';

const MOUSE_RAD_PER_PIXEL = 0.0025;

export class KeyboardMouse implements InputDevice {
  locked = false;
  onLockChange: (locked: boolean) => void = () => {};

  private readonly keys = new Set<string>();
  private mouseCharge = false;
  private mouseScoop = false;
  private chargeLatch = false;
  private dodgeLatch = false;

  constructor(canvas: HTMLCanvasElement, look: LookState, sensitivity: () => number) {
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) this.dodgeLatch = true;
      }
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.releaseAll());

    canvas.addEventListener('mousedown', (e) => {
      if (!this.locked) return;
      if (e.button === 0) {
        this.mouseCharge = true;
        this.chargeLatch = true;
      } else if (e.button === 2) {
        this.mouseScoop = true;
      }
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouseCharge = false;
      else if (e.button === 2) this.mouseScoop = false;
    });
    window.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      applyLook(look, e.movementX, e.movementY, MOUSE_RAD_PER_PIXEL * sensitivity());
    });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === canvas;
      if (!this.locked) {
        this.mouseCharge = false;
        this.mouseScoop = false;
      }
      this.onLockChange(this.locked);
    });
  }

  private releaseAll(): void {
    this.keys.clear();
    this.mouseCharge = false;
    this.mouseScoop = false;
  }

  private axis(positive: string[], negative: string[]): number {
    const has = (codes: string[]) => codes.some((c) => this.keys.has(c));
    return (has(positive) ? 1 : 0) - (has(negative) ? 1 : 0);
  }

  sample(): Buttons {
    const buttons: Buttons = {
      moveX: this.axis(['KeyD', 'ArrowRight'], ['KeyA', 'ArrowLeft']),
      moveZ: this.axis(['KeyW', 'ArrowUp'], ['KeyS', 'ArrowDown']),
      scoop: this.mouseScoop || this.keys.has('KeyE'),
      charge: this.mouseCharge || this.chargeLatch,
      dodge: this.keys.has('Space') || this.dodgeLatch,
      interact: this.keys.has('KeyF'),
      build: this.keys.has('KeyQ'),
    };
    this.chargeLatch = false;
    this.dodgeLatch = false;
    return buttons;
  }
}
