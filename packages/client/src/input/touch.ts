import { clamp } from '@snowball/shared';
import { applyLook } from './types.ts';
import type { Buttons, InputDevice, LookState } from './types.ts';

const TOUCH_RAD_PER_PIXEL = 0.005;
/** 按住投掷键拖动时用较低的灵敏度做微调 */
const AIM_WHILE_CHARGING = 0.5;
const STICK_RADIUS = 56;

interface PointerHandlers {
  down?: (e: PointerEvent) => void;
  move?: (e: PointerEvent, dx: number, dy: number) => void;
  up?: () => void;
}

/** 让一个元素只跟踪按在它上面的那一根手指，多指互不干扰 */
function trackPointer(el: HTMLElement, h: PointerHandlers): void {
  let id = -1;
  let lastX = 0;
  let lastY = 0;
  el.addEventListener('pointerdown', (e) => {
    if (id !== -1) return;
    id = e.pointerId;
    lastX = e.clientX;
    lastY = e.clientY;
    el.setPointerCapture(id);
    e.preventDefault();
    h.down?.(e);
  });
  el.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return;
    h.move?.(e, e.clientX - lastX, e.clientY - lastY);
    lastX = e.clientX;
    lastY = e.clientY;
  });
  const end = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    id = -1;
    h.up?.();
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}

export class TouchControls implements InputDevice {
  private moveX = 0;
  private moveZ = 0;
  private scoop = false;
  private charge = false;
  private chargeLatch = false;
  private dodgeLatch = false;
  private interact = false;
  private build = false;

  constructor(root: HTMLElement, look: LookState, sensitivity: () => number) {
    const q = (sel: string) => root.querySelector<HTMLElement>(sel)!;
    const stick = q('.stick');
    const knob = q('.knob');
    let originX = 0;
    let originY = 0;

    trackPointer(q('.zone-move'), {
      down: (e) => {
        originX = e.clientX;
        originY = e.clientY;
        stick.style.left = `${originX}px`;
        stick.style.top = `${originY}px`;
        stick.classList.add('active');
        knob.style.transform = 'translate(-50%, -50%)';
      },
      move: (e) => {
        let dx = e.clientX - originX;
        let dy = e.clientY - originY;
        const len = Math.hypot(dx, dy);
        if (len > STICK_RADIUS) {
          dx = (dx / len) * STICK_RADIUS;
          dy = (dy / len) * STICK_RADIUS;
        }
        this.moveX = clamp(dx / STICK_RADIUS, -1, 1);
        this.moveZ = clamp(-dy / STICK_RADIUS, -1, 1);
        knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
      },
      up: () => {
        this.moveX = 0;
        this.moveZ = 0;
        stick.classList.remove('active');
      },
    });

    trackPointer(q('.zone-look'), {
      move: (_e, dx, dy) => applyLook(look, dx, dy, TOUCH_RAD_PER_PIXEL * sensitivity()),
    });

    const throwBtn = q('.throw');
    trackPointer(throwBtn, {
      down: () => {
        this.charge = true;
        this.chargeLatch = true;
        throwBtn.classList.add('pressed');
      },
      move: (_e, dx, dy) =>
        applyLook(look, dx, dy, TOUCH_RAD_PER_PIXEL * AIM_WHILE_CHARGING * sensitivity()),
      up: () => {
        this.charge = false;
        throwBtn.classList.remove('pressed');
      },
    });

    const scoopBtn = q('.scoop');
    trackPointer(scoopBtn, {
      down: () => {
        this.scoop = true;
        scoopBtn.classList.add('pressed');
      },
      up: () => {
        this.scoop = false;
        scoopBtn.classList.remove('pressed');
      },
    });

    trackPointer(q('.dodge'), {
      down: () => {
        this.dodgeLatch = true;
      },
    });

    const hold = (sel: string, set: (on: boolean) => void) => {
      const btn = q(sel);
      trackPointer(btn, {
        down: () => {
          set(true);
          btn.classList.add('pressed');
        },
        up: () => {
          set(false);
          btn.classList.remove('pressed');
        },
      });
    };
    hold('.build', (on) => (this.build = on));
    hold('.interact', (on) => (this.interact = on));
  }

  sample(): Buttons {
    const buttons: Buttons = {
      moveX: this.moveX,
      moveZ: this.moveZ,
      scoop: this.scoop,
      charge: this.charge || this.chargeLatch,
      dodge: this.dodgeLatch,
      interact: this.interact,
      build: this.build,
    };
    this.chargeLatch = false;
    this.dodgeLatch = false;
    return buttons;
  }
}
