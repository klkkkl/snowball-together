import type { Obstacle, Point2, RectArea, SnowPile, Spawn } from '../types.ts';

/*
 * 搭地图用的小工具。地图都以 x = 0 为轴左右镜像：只写左半边（红队一侧），右半边由 mirror 生成。
 */

type Look = NonNullable<Obstacle['look']>;

export interface MapKit {
  box(look: Look, cx: number, cz: number, hx: number, hz: number, height: number): Obstacle;
  cyl(look: Look, cx: number, cz: number, radius: number, height: number): Obstacle;
  /** 一棵松树：树干挡人也挡雪球，两层树冠只挡雪球 */
  tree(cx: number, cz: number): Obstacle[];
  /** 集市摊位：柜台是实心的，上面的雨棚只挡雪球 */
  stall(cx: number, cz: number, hx: number, hz: number): Obstacle[];
}

export const TREE_TRUNK = { radius: 0.32, height: 2 };
export const STALL = { counter: 2.2, awning: 0.55 };

export function makeKit(heightAt: (x: number, z: number) => number): MapKit {
  const box: MapKit['box'] = (look, cx, cz, hx, hz, height) => ({
    kind: 'box',
    look,
    cx,
    cz,
    hx,
    hz,
    y0: heightAt(cx, cz),
    height,
  });
  const cyl: MapKit['cyl'] = (look, cx, cz, radius, height) => ({
    kind: 'cylinder',
    look,
    cx,
    cz,
    radius,
    y0: heightAt(cx, cz),
    height,
  });
  return {
    box,
    cyl,
    tree(cx, cz) {
      const y = heightAt(cx, cz);
      return [
        cyl('tree', cx, cz, TREE_TRUNK.radius, TREE_TRUNK.height),
        { kind: 'cylinder', look: 'foliage', ballOnly: true, cx, cz, radius: 1.2, y0: y + 1.6, height: 1.6 },
        { kind: 'cylinder', look: 'foliage', ballOnly: true, cx, cz, radius: 0.75, y0: y + 3.2, height: 1.5 },
      ];
    },
    stall(cx, cz, hx, hz) {
      const y = heightAt(cx, cz);
      return [
        box('stall', cx, cz, hx, hz, STALL.counter),
        {
          kind: 'box',
          look: 'awning',
          ballOnly: true,
          cx,
          cz,
          hx: hx + 0.35,
          hz: hz + 0.35,
          y0: y + STALL.counter,
          height: STALL.awning,
        },
      ];
    },
  };
}

export function mirror(o: Obstacle): Obstacle {
  return { ...o, cx: -o.cx };
}

export function mirrorAll(left: readonly Obstacle[], center: readonly Obstacle[] = []): Obstacle[] {
  return [...left, ...left.map(mirror), ...center];
}

/** 由红队（左侧）的出生点得到两队的出生点 */
export function teamSpawns(red: ReadonlyArray<readonly [number, number]>): [Spawn[], Spawn[]] {
  const left = red.map(([x, z]) => ({ x, z, yaw: -Math.PI / 2 }));
  return [left, left.map((s) => ({ x: -s.x, z: s.z, yaw: Math.PI / 2 }))];
}

export function mirrorPiles(left: ReadonlyArray<readonly [number, number]>, radius = 2.5): SnowPile[] {
  return [...left, ...left.map(([x, z]) => [-x, z] as const)].map(([x, z]) => ({ x, z, radius }));
}

export function mirrorRects(left: readonly RectArea[]): RectArea[] {
  return [...left, ...left.map((r) => ({ ...r, x0: -r.x1, x1: -r.x0 }))];
}

/** 道具刷新点：中轴线上的照原样，其余的镜像一份 */
export function mirrorPoints(points: ReadonlyArray<readonly [number, number]>): Point2[] {
  const out: Point2[] = [];
  for (const [x, z] of points) {
    out.push({ x, z });
    if (x !== 0) out.push({ x: -x, z });
  }
  return out;
}

/** 若干个高斯形状的缓坡叠加：[|x|, z, 高度, 范围]。对 x 取绝对值所以天然左右对称 */
export function bumps(list: ReadonlyArray<readonly [number, number, number, number]>): (x: number, z: number) => number {
  return (x, z) => {
    const ax = Math.abs(x);
    let h = 0;
    for (const [bx, bz, height, sigma] of list) {
      const dx = ax - bx;
      const dz = z - bz;
      h += height * Math.exp(-(dx * dx + dz * dz) / (2 * sigma * sigma));
    }
    return h;
  };
}
