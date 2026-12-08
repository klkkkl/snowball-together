import { clamp } from '@snowball/shared';
import type { PlayerInput } from '@snowball/shared';
import { KeyboardMouse } from './keyboard.ts';
import { TouchControls } from './touch.ts';
import type { LookState } from './types.ts';

export interface Sensitivity {
  mouseSens: number;
  touchSens: number;
}

export class Controls {
  readonly look: LookState;
  readonly keyboard: KeyboardMouse;
  readonly touch: TouchControls;
  touchMode = false;
  private readonly touchRoot: HTMLElement;

  constructor(canvas: HTMLCanvasElement, touchRoot: HTMLElement, look: LookState, sens: Sensitivity) {
    this.look = look;
    this.touchRoot = touchRoot;
    this.keyboard = new KeyboardMouse(canvas, look, () => sens.mouseSens);
    this.touch = new TouchControls(touchRoot, look, () => sens.touchSens);
  }

  enableTouch(): void {
    this.touchMode = true;
    this.touchRoot.hidden = false;
  }

  sample(seq: number): PlayerInput {
    const k = this.keyboard.sample();
    const t = this.touch.sample();
    return {
      seq,
      moveX: clamp(k.moveX + t.moveX, -1, 1),
      moveZ: clamp(k.moveZ + t.moveZ, -1, 1),
      yaw: this.look.yaw,
      pitch: this.look.pitch,
      scoop: k.scoop || t.scoop,
      charge: k.charge || t.charge,
      dodge: k.dodge || t.dodge,
      interact: k.interact || t.interact,
      build: k.build || t.build,
    };
  }
}
