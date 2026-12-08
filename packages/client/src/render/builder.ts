import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export interface PartOptions {
  pos?: readonly [number, number, number];
  rot?: readonly [number, number, number];
  scale?: readonly [number, number, number] | number;
  /** 重新计算成每个面一个法线，得到棱角分明的低多边形质感 */
  flat?: boolean;
  /** 按顶点位置单独上色，返回 null 时使用整体颜色。用来给石头、山顶盖上积雪 */
  tint?: (x: number, y: number, z: number, normalY: number) => number | null;
}

const lit = new THREE.MeshLambertMaterial({ vertexColors: true });
// 换地图时会清理旧场景的材质，带这个标记的是全局共用的，不能清掉
lit.userData.shared = true;

/** 所有用顶点色的场景物体共用这一个材质 */
export function litMaterial(): THREE.MeshLambertMaterial {
  return lit;
}

/** 确定性的伪随机数，让同一张地图每次生成的装饰都一样 */
export function seeded(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 平滑的二维噪声，范围约 -1 到 1，用于地面的色彩起伏 */
export function noise2(x: number, z: number): number {
  return (
    Math.sin(x * 0.31 + z * 0.17) * 0.5 +
    Math.sin(x * 0.11 - z * 0.37 + 1.7) * 0.3 +
    Math.sin(x * 0.73 + z * 0.59 + 4.1) * 0.2
  );
}

/** 把顶点沿法线随机推拉一点，让球体变成不规则的雪块或石头 */
export function lumpy(geo: THREE.BufferGeometry, amount: number, seed: number): THREE.BufferGeometry {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    // 用位置算偏移量，保证重合的顶点得到相同的结果，不会裂开
    const h = Math.sin(v.x * 12.9898 + v.y * 78.233 + v.z * 37.719 + seed) * 43758.5453;
    const k = 1 + (h - Math.floor(h) - 0.5) * 2 * amount;
    pos.setXYZ(i, v.x * k, v.y * k, v.z * k);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * 把许多带颜色的小零件合并成一个网格。
 * 一个道具不管由多少零件组成，最后只占一次绘制调用。
 */
export class MeshBuilder {
  private readonly parts: THREE.BufferGeometry[] = [];

  add(source: THREE.BufferGeometry, color: number, opts: PartOptions = {}): this {
    let geo = source.index ? source.toNonIndexed() : source.clone();
    geo.deleteAttribute('uv');
    const scale = opts.scale ?? 1;
    const s = typeof scale === 'number' ? ([scale, scale, scale] as const) : scale;
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(...(opts.pos ?? [0, 0, 0])),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...(opts.rot ?? [0, 0, 0]))),
      new THREE.Vector3(s[0], s[1], s[2]),
    );
    geo.applyMatrix4(m);
    if (opts.flat) {
      geo = geo.clone();
      geo.computeVertexNormals();
    }
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const normal = geo.getAttribute('normal') as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const base = new THREE.Color(color);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const custom = opts.tint?.(pos.getX(i), pos.getY(i), pos.getZ(i), normal.getY(i)) ?? null;
      if (custom === null) c.copy(base);
      else c.set(custom);
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.parts.push(geo);
    return this;
  }

  geometry(): THREE.BufferGeometry {
    const merged = mergeGeometries(this.parts);
    for (const p of this.parts) p.dispose();
    return merged;
  }

  build(shadows = true): THREE.Mesh {
    const mesh = new THREE.Mesh(this.geometry(), lit);
    mesh.castShadow = shadows;
    mesh.receiveShadow = shadows;
    return mesh;
  }
}

/** 三角柱（人字形屋顶）：底边宽 width、高 height、沿 z 方向长 length，底面中心在原点 */
export function prism(width: number, height: number, length: number): THREE.BufferGeometry {
  const w = width / 2;
  const l = length / 2;
  const a = [-w, 0, -l];
  const b = [w, 0, -l];
  const c = [0, height, -l];
  const d = [-w, 0, l];
  const e = [w, 0, l];
  const f = [0, height, l];
  const tris = [
    [b, a, c],
    [d, e, f],
    [a, d, f],
    [a, f, c],
    [e, b, c],
    [e, c, f],
    [a, b, e],
    [a, e, d],
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(tris.flat(2)), 3));
  geo.computeVertexNormals();
  return geo;
}
