import type { GameConfig } from './constants.ts';
import { sphereHitsObstacle } from './collision.ts';
import type { HitTarget, MapDef, Obstacle, ObstacleLook, Vec3 } from './types.ts';
import { clamp, lookDir } from './types.ts';

export interface ThrowSpec {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** 蓄力比例 0–1 */
  charge: number;
}

export interface Snowball extends ThrowSpec {
  id: number;
  ownerId: number;
  age: number;
}

export type SnowballHitKind = 'ground' | 'obstacle' | 'target' | 'expired';

export interface SnowballHit {
  kind: SnowballHitKind;
  x: number;
  y: number;
  z: number;
  targetId?: number;
  /** 撞上障碍物时，该障碍物的外观类型 */
  look?: ObstacleLook;
  /** 撞上的那个障碍物，用来判断是不是玩家筑的雪墙 */
  obstacle?: Obstacle;
}

export interface BallisticsWorld {
  map: MapDef;
  targets: readonly HitTarget[];
}

/** 沿飞行路径做碰撞检测的最大采样间距，小于最薄的障碍物即可避免穿透 */
const SWEEP_STEP = 0.15;
const GROUND_CLEARANCE = 0.1;

export function throwSpeed(charge: number, cfg: GameConfig): number {
  return cfg.throwSpeedMin + (cfg.throwSpeedMax - cfg.throwSpeedMin) * clamp(charge, 0, 1);
}

export function freezeForCharge(charge: number, cfg: GameConfig): number {
  return cfg.freezeHitMin + (cfg.freezeHitMax - cfg.freezeHitMin) * clamp(charge, 0, 1);
}

/** 由投掷者的位置、朝向和蓄力比例算出雪球的出手位置与初速度 */
export function computeThrow(
  px: number,
  py: number,
  pz: number,
  yaw: number,
  pitch: number,
  charge: number,
  cfg: GameConfig,
): ThrowSpec {
  const c = clamp(charge, 0, 1);
  const lift = (cfg.throwLiftDeg * Math.PI) / 180;
  const dir = lookDir(yaw, clamp(pitch + lift, -Math.PI / 2, Math.PI / 2));
  const speed = throwSpeed(c, cfg);
  const sin = Math.sin(yaw);
  const cos = Math.cos(yaw);
  return {
    x: px - sin * cfg.throwForward + cos * cfg.throwSide,
    y: py + cfg.throwHeight,
    z: pz - cos * cfg.throwForward - sin * cfg.throwSide,
    vx: dir.x * speed,
    vy: dir.y * speed,
    vz: dir.z * speed,
    charge: c,
  };
}

/**
 * 以给定初速度命中水平距离 d、高度差 h 处的目标所需的出手仰角（弧度）。
 * high 为 true 时取高抛的那条弧线。速度不够、打不到时返回 null。
 */
export function solveLaunchPitch(
  d: number,
  h: number,
  speed: number,
  gravity: number,
  high = false,
): number | null {
  if (d < 1e-6) return h >= 0 ? Math.PI / 2 : -Math.PI / 2;
  const v2 = speed * speed;
  const disc = v2 * v2 - gravity * (gravity * d * d + 2 * h * v2);
  if (disc < 0) return null;
  const root = Math.sqrt(disc);
  return Math.atan2(v2 + (high ? root : -root), gravity * d);
}

/**
 * 把雪球推进一个固定步长（会修改传入的雪球）。
 * 返回命中信息表示雪球到此结束，返回 null 表示继续飞行。
 */
export function stepSnowball(
  ball: Snowball,
  world: BallisticsWorld,
  cfg: GameConfig,
  dt: number,
): SnowballHit | null {
  const { map, targets } = world;
  const r = cfg.snowballRadius;

  ball.vy -= cfg.gravity * dt;
  const dx = ball.vx * dt;
  const dy = ball.vy * dt;
  const dz = ball.vz * dt;
  const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const steps = Math.max(1, Math.ceil(len / SWEEP_STEP));
  const sx = ball.x;
  const sy = ball.y;
  const sz = ball.z;

  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const x = sx + dx * t;
    const y = sy + dy * t;
    const z = sz + dz * t;

    for (const tg of targets) {
      if (tg.id === ball.ownerId) continue;
      if (y + r < tg.y || y - r > tg.y + tg.height) continue;
      const ex = x - tg.x;
      const ez = z - tg.z;
      const min = r + tg.radius;
      if (ex * ex + ez * ez < min * min) {
        ball.x = x;
        ball.y = y;
        ball.z = z;
        return { kind: 'target', x, y, z, targetId: tg.id };
      }
    }

    for (const o of map.obstacles) {
      if (sphereHitsObstacle(x, y, z, r, o)) {
        ball.x = x;
        ball.y = y;
        ball.z = z;
        return o.look
          ? { kind: 'obstacle', x, y, z, look: o.look, obstacle: o }
          : { kind: 'obstacle', x, y, z, obstacle: o };
      }
    }

    const ground = map.heightAt(x, z);
    const outOfBounds = Math.abs(x) > map.halfX || Math.abs(z) > map.halfZ;
    if (y <= ground + GROUND_CLEARANCE || outOfBounds) {
      ball.x = x;
      ball.y = Math.max(y, ground);
      ball.z = z;
      return { kind: 'ground', x, y: ball.y, z };
    }
  }

  ball.x = sx + dx;
  ball.y = sy + dy;
  ball.z = sz + dz;
  ball.age += dt;
  if (ball.age >= cfg.snowballLifetime) {
    return { kind: 'expired', x: ball.x, y: ball.y, z: ball.z };
  }
  return null;
}

export interface Trajectory {
  points: Vec3[];
  hit: SnowballHit | null;
}

/** 用与实际飞行完全相同的步进函数预演一次投掷，用于轨迹预览和机器人判断弹道是否被挡。 */
export function predictTrajectory(
  spec: ThrowSpec,
  world: BallisticsWorld,
  cfg: GameConfig,
  dt: number,
  ownerId = -1,
): Trajectory {
  const ball: Snowball = { ...spec, id: -1, ownerId, age: 0 };
  const points: Vec3[] = [{ x: ball.x, y: ball.y, z: ball.z }];
  const maxSteps = Math.ceil(cfg.snowballLifetime / dt) + 1;
  for (let i = 0; i < maxSteps; i++) {
    const hit = stepSnowball(ball, world, cfg, dt);
    points.push({ x: ball.x, y: ball.y, z: ball.z });
    if (hit) return { points, hit };
  }
  return { points, hit: null };
}
