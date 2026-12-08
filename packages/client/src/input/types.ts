import { clamp } from '@snowball/shared';

export interface LookState {
  yaw: number;
  pitch: number;
}

/** 键鼠和触屏都输出这同一种结构，后面的逻辑不关心输入来自哪种设备。 */
export interface Buttons {
  moveX: number;
  moveZ: number;
  scoop: boolean;
  charge: boolean;
  dodge: boolean;
  interact: boolean;
  build: boolean;
}

export interface InputDevice {
  /** 每个模拟步调用一次；两步之间发生的短按会保留到这次采样 */
  sample(): Buttons;
}

export const PITCH_MIN = -1.2;
export const PITCH_MAX = 1.3;

export function applyLook(look: LookState, dx: number, dy: number, radPerPixel: number): void {
  let yaw = look.yaw - dx * radPerPixel;
  if (yaw > Math.PI) yaw -= Math.PI * 2;
  else if (yaw < -Math.PI) yaw += Math.PI * 2;
  look.yaw = yaw;
  look.pitch = clamp(look.pitch - dy * radPerPixel, PITCH_MIN, PITCH_MAX);
}
