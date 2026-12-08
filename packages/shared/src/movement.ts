import { computeThrow } from './ballistics.ts';
import type { ThrowSpec } from './ballistics.ts';
import { collideCircle } from './collision.ts';
import type { GameConfig } from './constants.ts';
import type { MapDef, Spawn } from './types.ts';
import { clamp } from './types.ts';

export type PlayerAction = 'normal' | 'scooping' | 'dodging' | 'recovering';

export interface PlayerState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  pitch: number;
  action: PlayerAction;
  /** 扑倒或起身动作的剩余时间 */
  actionTime: number;
  ammo: number;
  scoopProgress: number;
  charging: boolean;
  chargeTime: number;
  throwCooldown: number;
  dodgeCooldown: number;
  dodgeDirX: number;
  dodgeDirZ: number;
  /** 上一步闪避键是否按着，用于只在按下瞬间触发 */
  dodgeHeld: boolean;
}

export interface PlayerInput {
  seq: number;
  /** 相对自身朝向：moveX 向右为正，moveZ 向前为正，范围 -1 到 1 */
  moveX: number;
  moveZ: number;
  yaw: number;
  pitch: number;
  scoop: boolean;
  charge: boolean;
  dodge: boolean;
  /** 互动键：按住救起身边变成雪人的队友 */
  interact: boolean;
  /** 筑墙键：按住在面前筑一面雪墙 */
  build: boolean;
}

export interface StepEvents {
  thrown: ThrowSpec | null;
  scooped: boolean;
  dodged: boolean;
}

export interface StepResult {
  state: PlayerState;
  events: StepEvents;
}

const EPS = 1e-6;

export function createPlayerState(map: MapDef, ammo = 0): PlayerState {
  return createPlayerStateAt(map.spawn, map, ammo);
}

export function createPlayerStateAt(spawn: Spawn, map: MapDef, ammo = 0): PlayerState {
  const { x, z, yaw } = spawn;
  return {
    x,
    y: map.heightAt(x, z),
    z,
    vx: 0,
    vz: 0,
    yaw,
    pitch: 0,
    action: 'normal',
    actionTime: 0,
    ammo,
    scoopProgress: 0,
    charging: false,
    chargeTime: 0,
    throwCooldown: 0,
    dodgeCooldown: 0,
    dodgeDirX: 0,
    dodgeDirZ: 0,
    dodgeHeld: false,
  };
}

function nearSnowPile(x: number, z: number, map: MapDef): boolean {
  for (const p of map.snowPiles) {
    const dx = x - p.x;
    const dz = z - p.z;
    if (dx * dx + dz * dz <= p.radius * p.radius) return true;
  }
  return false;
}

/**
 * 角色的一步模拟：相同的状态和输入必须得到相同的结果，客户端预测与服务器权威模拟共用这一个函数。
 * 不修改传入的状态。
 */
export function stepPlayer(
  prev: PlayerState,
  input: PlayerInput,
  map: MapDef,
  cfg: GameConfig,
  dt: number,
  /** 移动速度倍率：穿着雪地靴时大于 1，被黏雪球打中时小于 1 */
  speedMult = 1,
): StepResult {
  const s: PlayerState = { ...prev };
  const events: StepEvents = { thrown: null, scooped: false, dodged: false };

  s.yaw = input.yaw;
  s.pitch = input.pitch;
  s.throwCooldown = Math.max(0, s.throwCooldown - dt);
  s.dodgeCooldown = Math.max(0, s.dodgeCooldown - dt);

  let mx = clamp(input.moveX, -1, 1);
  let mz = clamp(input.moveZ, -1, 1);
  const mlen = Math.hypot(mx, mz);
  if (mlen > 1) {
    mx /= mlen;
    mz /= mlen;
  }
  const sin = Math.sin(s.yaw);
  const cos = Math.cos(s.yaw);
  const wishX = mx * cos - mz * sin;
  const wishZ = -mx * sin - mz * cos;

  const dodgePressed = input.dodge && !s.dodgeHeld;
  s.dodgeHeld = input.dodge;
  if (dodgePressed && s.dodgeCooldown <= 0 && (s.action === 'normal' || s.action === 'scooping')) {
    if (mlen > 0.01) {
      const wl = Math.hypot(wishX, wishZ);
      s.dodgeDirX = wishX / wl;
      s.dodgeDirZ = wishZ / wl;
    } else {
      s.dodgeDirX = -sin;
      s.dodgeDirZ = -cos;
    }
    s.action = 'dodging';
    s.actionTime = cfg.dodgeDuration;
    s.dodgeCooldown = cfg.dodgeCooldown;
    s.charging = false;
    s.chargeTime = 0;
    s.scoopProgress = 0;
    events.dodged = true;
  }

  const ground = map.groundAt(s.x, s.z);

  if (s.action === 'dodging') {
    const speed = cfg.dodgeDistance / cfg.dodgeDuration;
    s.vx = s.dodgeDirX * speed;
    s.vz = s.dodgeDirZ * speed;
  } else {
    let targetSpeed = 0;
    if (s.action !== 'recovering') {
      const scooping = input.scoop && ground === 'snow' && s.ammo < cfg.maxAmmo;
      if (scooping) {
        s.action = 'scooping';
        s.charging = false;
        s.chargeTime = 0;
        s.scoopProgress += dt * (nearSnowPile(s.x, s.z, map) ? cfg.pileScoopMult : 1);
        if (s.scoopProgress >= cfg.scoopTime - EPS) {
          s.scoopProgress = 0;
          s.ammo += 1;
          events.scooped = true;
        }
      } else {
        s.action = 'normal';
        s.scoopProgress = 0;
        if (input.charge) {
          if (s.charging) {
            s.chargeTime = Math.min(cfg.maxChargeTime, s.chargeTime + dt);
          } else if (s.ammo > 0 && s.throwCooldown <= 0) {
            s.charging = true;
            s.chargeTime = 0;
          }
        } else if (s.charging) {
          const charge = cfg.maxChargeTime > 0 ? s.chargeTime / cfg.maxChargeTime : 1;
          events.thrown = computeThrow(s.x, s.y, s.z, s.yaw, s.pitch, charge, cfg);
          s.ammo -= 1;
          s.throwCooldown = cfg.throwInterval;
          s.charging = false;
          s.chargeTime = 0;
        }
      }
      targetSpeed = cfg.moveSpeed * speedMult * (s.action === 'scooping' ? cfg.scoopMoveMult : 1);
    }
    const accel = ground === 'ice' ? cfg.accelIce : cfg.accelSnow;
    const dvx = wishX * targetSpeed - s.vx;
    const dvz = wishZ * targetSpeed - s.vz;
    const dv = Math.hypot(dvx, dvz);
    const maxDv = accel * dt;
    if (dv <= maxDv) {
      s.vx += dvx;
      s.vz += dvz;
    } else {
      s.vx += (dvx / dv) * maxDv;
      s.vz += (dvz / dv) * maxDv;
    }
  }

  s.x += s.vx * dt;
  s.z += s.vz * dt;
  collideCircle(s, cfg.playerRadius, map);
  s.y = map.heightAt(s.x, s.z);

  if (s.action === 'dodging') {
    s.actionTime -= dt;
    if (s.actionTime <= EPS) {
      s.action = 'recovering';
      s.actionTime = cfg.dodgeRecover;
    }
  } else if (s.action === 'recovering') {
    s.actionTime -= dt;
    if (s.actionTime <= EPS) {
      s.action = 'normal';
      s.actionTime = 0;
    }
  }

  return { state: s, events };
}
