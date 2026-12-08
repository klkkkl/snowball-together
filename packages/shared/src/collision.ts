import type { BoxObstacle, MapDef, Obstacle } from './types.ts';
import { clamp } from './types.ts';

/**
 * 点 (dx, dz)（相对盒子中心）到盒子的最近点之差，以及盒子局部坐标下的位置。
 * 带旋转的盒子先把点转到盒子的局部坐标系里算，再把结果转回来。
 */
function boxOffset(o: BoxObstacle, dx: number, dz: number): { nx: number; nz: number; lx: number; lz: number } {
  const yaw = o.yaw ?? 0;
  if (yaw === 0) {
    return { nx: dx - clamp(dx, -o.hx, o.hx), nz: dz - clamp(dz, -o.hz, o.hz), lx: dx, lz: dz };
  }
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const lx = dx * cos - dz * sin;
  const lz = dx * sin + dz * cos;
  const ox = lx - clamp(lx, -o.hx, o.hx);
  const oz = lz - clamp(lz, -o.hz, o.hz);
  return { nx: ox * cos + oz * sin, nz: -ox * sin + oz * cos, lx, lz };
}

/** 水平面上点 (x, z) 到障碍物表面的距离，点在障碍物内部时为 0 */
export function distanceToObstacle(o: Obstacle, x: number, z: number): number {
  const dx = x - o.cx;
  const dz = z - o.cz;
  if (o.kind === 'cylinder') return Math.max(0, Math.hypot(dx, dz) - o.radius);
  const { nx, nz } = boxOffset(o, dx, dz);
  return Math.hypot(nx, nz);
}

export interface CircleBody {
  x: number;
  z: number;
  vx: number;
  vz: number;
}

function pushOut(body: CircleBody, nx: number, nz: number, depth: number): void {
  body.x += nx * depth;
  body.z += nz * depth;
  const vn = body.vx * nx + body.vz * nz;
  if (vn < 0) {
    body.vx -= vn * nx;
    body.vz -= vn * nz;
  }
}

function collideObstacle(body: CircleBody, r: number, o: Obstacle): void {
  const dx = body.x - o.cx;
  const dz = body.z - o.cz;
  if (o.kind === 'cylinder') {
    const min = r + o.radius;
    const d2 = dx * dx + dz * dz;
    if (d2 >= min * min) return;
    if (d2 < 1e-12) {
      pushOut(body, 1, 0, min);
      return;
    }
    const d = Math.sqrt(d2);
    pushOut(body, dx / d, dz / d, min - d);
    return;
  }
  const { nx, nz, lx, lz } = boxOffset(o, dx, dz);
  const d2 = nx * nx + nz * nz;
  if (d2 >= r * r) return;
  if (d2 > 1e-12) {
    const d = Math.sqrt(d2);
    pushOut(body, nx / d, nz / d, r - d);
    return;
  }
  // 圆心已在盒子内部：沿穿透最浅的轴推出
  const px = o.hx - Math.abs(lx);
  const pz = o.hz - Math.abs(lz);
  const yaw = o.yaw ?? 0;
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  if (px < pz) {
    const s = lx >= 0 ? 1 : -1;
    pushOut(body, s * cos, -s * sin, px + r);
  } else {
    const s = lz >= 0 ? 1 : -1;
    pushOut(body, s * sin, s * cos, pz + r);
  }
}

/** 把水平面上的圆形角色推出障碍物和地图边界，并消去撞向障碍物的速度分量，实现贴墙滑动。 */
export function collideCircle(body: CircleBody, r: number, map: MapDef): void {
  // 两遍处理，解决被夹在两个障碍物之间的情况
  for (let pass = 0; pass < 2; pass++) {
    for (const o of map.obstacles) {
      if (!o.ballOnly) collideObstacle(body, r, o);
    }
  }
  const maxX = map.halfX - r;
  const maxZ = map.halfZ - r;
  if (body.x > maxX) {
    body.x = maxX;
    if (body.vx > 0) body.vx = 0;
  } else if (body.x < -maxX) {
    body.x = -maxX;
    if (body.vx < 0) body.vx = 0;
  }
  if (body.z > maxZ) {
    body.z = maxZ;
    if (body.vz > 0) body.vz = 0;
  } else if (body.z < -maxZ) {
    body.z = -maxZ;
    if (body.vz < 0) body.vz = 0;
  }
}

/** 半径为 r 的角色站在 (x, z) 是否会与障碍物重叠或越出地图 */
export function circleBlocked(map: MapDef, x: number, z: number, r: number): boolean {
  if (Math.abs(x) > map.halfX - r || Math.abs(z) > map.halfZ - r) return true;
  for (const o of map.obstacles) {
    if (o.ballOnly) continue;
    const dx = x - o.cx;
    const dz = z - o.cz;
    if (o.kind === 'cylinder') {
      const min = r + o.radius;
      if (dx * dx + dz * dz < min * min) return true;
    } else {
      const { nx, nz } = boxOffset(o, dx, dz);
      if (nx * nx + nz * nz < r * r) return true;
    }
  }
  return false;
}

/** 半径为 r 的球是否与障碍物重叠 */
export function sphereHitsObstacle(x: number, y: number, z: number, r: number, o: Obstacle): boolean {
  if (y - r > o.y0 + o.height || y + r < o.y0) return false;
  const dx = x - o.cx;
  const dz = z - o.cz;
  if (o.kind === 'cylinder') {
    const min = r + o.radius;
    return dx * dx + dz * dz < min * min;
  }
  const { nx, nz } = boxOffset(o, dx, dz);
  return nx * nx + nz * nz < r * r;
}
