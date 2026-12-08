export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type GroundType = 'snow' | 'ice' | 'hard';

/** 障碍物的外观类型。只影响客户端画成什么样和撞上去的声音，不影响碰撞。 */
export type ObstacleLook =
  | 'crate'
  | 'tree'
  | 'foliage'
  | 'cabin'
  | 'roof'
  | 'pile'
  | 'snowwall'
  | 'rock'
  | 'fence'
  | 'campfire'
  | 'lamp'
  | 'igloo'
  | 'icespike'
  | 'stall'
  | 'awning'
  | 'xmastree'
  | 'gift'
  | 'candy'
  /** 玩家筑起来的雪墙 */
  | 'wall';

interface ObstacleBase {
  cx: number;
  cz: number;
  y0: number;
  height: number;
  look?: ObstacleLook;
  /** 只挡雪球、不挡角色，用于树冠和屋顶这类悬在头顶的部分 */
  ballOnly?: boolean;
}

export interface BoxObstacle extends ObstacleBase {
  kind: 'box';
  /** 半宽（局部 x 方向）与半深（局部 z 方向） */
  hx: number;
  hz: number;
  /** 绕 +Y 轴的旋转，省略表示轴对齐。目前只有玩家筑的雪墙会用到 */
  yaw?: number;
}

export interface CylinderObstacle extends ObstacleBase {
  kind: 'cylinder';
  radius: number;
}

export type Obstacle = BoxObstacle | CylinderObstacle;

export interface SnowPile {
  x: number;
  z: number;
  /** 在此半径内搓雪加速 */
  radius: number;
}

export interface Spawn {
  x: number;
  z: number;
  yaw: number;
}

export interface EllipseArea {
  x: number;
  z: number;
  rx: number;
  rz: number;
}

export interface RectArea {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

/** 决定天空、光照和雾的颜色，只影响客户端 */
export type MapTheme = 'day' | 'dusk' | 'night';

/** 基地范围：己方在里面冻结值快速消退，对方进来会持续被冻 */
export interface BaseZone {
  x: number;
  z: number;
  radius: number;
}

export interface Point2 {
  x: number;
  z: number;
}

export interface MapDef {
  id: string;
  name: string;
  theme: MapTheme;
  /** 地图范围为 x ∈ [-halfX, halfX]，z ∈ [-halfZ, halfZ] */
  halfX: number;
  halfZ: number;
  heightAt(x: number, z: number): number;
  groundAt(x: number, z: number): GroundType;
  iceAreas: readonly EllipseArea[];
  /** 长条形的冰面（结冰的河） */
  iceRects: readonly RectArea[];
  hardAreas: readonly RectArea[];
  /** 架在低处上方的桥面；桥面高度已经包含在 heightAt 里，这里只供客户端画桥 */
  bridges: readonly RectArea[];
  /** 不含桥面的地形高度，供客户端画地面；省略表示与 heightAt 相同 */
  terrainAt?(x: number, z: number): number;
  obstacles: Obstacle[];
  snowPiles: SnowPile[];
  spawn: Spawn;
  /** 两支队伍各自的出生点，下标为队伍编号 */
  teamSpawns: readonly [readonly Spawn[], readonly Spawn[]];
  /** 两队的基地范围，下标为队伍编号 */
  bases: readonly [BaseZone, BaseZone];
  /** 礼物盒（道具）的刷新点 */
  itemSpawns: readonly Point2[];
  /** "守护雪人"模式里两队大雪人的位置 */
  guardians: readonly [Point2, Point2];
}

/** 可以被雪球命中的竖直圆柱体 */
export interface HitTarget {
  id: number;
  x: number;
  y: number;
  z: number;
  radius: number;
  height: number;
}

export function groundFromAreas(
  ice: readonly EllipseArea[],
  hard: readonly RectArea[],
  iceRects: readonly RectArea[] = [],
): (x: number, z: number) => GroundType {
  return (x, z) => {
    // 硬地优先：桥架在冰河上方时，桥面算硬地
    for (const r of hard) {
      if (x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) return 'hard';
    }
    for (const r of iceRects) {
      if (x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) return 'ice';
    }
    for (const e of ice) {
      const ex = (x - e.x) / e.rx;
      const ez = (z - e.z) / e.rz;
      if (ex * ex + ez * ez <= 1) return 'ice';
    }
    return 'snow';
  };
}

/**
 * 朝向约定：yaw 为绕 +Y 轴的旋转，yaw = 0 时面朝 -Z；pitch 向上为正。
 */
export function lookDir(yaw: number, pitch: number): Vec3 {
  const c = Math.cos(pitch);
  return { x: -Math.sin(yaw) * c, y: Math.sin(pitch), z: -Math.cos(yaw) * c };
}

/** 面朝水平方向 (dx, dz) 时的 yaw */
export function yawToward(dx: number, dz: number): number {
  return Math.atan2(-dx, -dz);
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function wrapAngle(a: number): number {
  let r = a % (Math.PI * 2);
  if (r > Math.PI) r -= Math.PI * 2;
  else if (r < -Math.PI) r += Math.PI * 2;
  return r;
}

/** 从 from 转到 to 的最短有符号角度 */
export function angleDiff(from: number, to: number): number {
  return wrapAngle(to - from);
}
