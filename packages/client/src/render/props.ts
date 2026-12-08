import * as THREE from 'three';
import type { BoxObstacle, CylinderObstacle, ItemKind, RectArea } from '@snowball/shared';
import { MeshBuilder, lumpy, prism, seeded } from './builder.ts';

/*
 * 场景道具的造型。每个函数都以障碍物的碰撞形状为准来建模：
 * 看得见的轮廓和实际能挡住人与雪球的范围保持一致。
 * 局部坐标的原点在障碍物底面中心。
 */

const SNOW = 0xf6fbff;
const SNOW_SHADE = 0xdfeaf5;
const WOOD = 0x9a6a45;
const WOOD_DARK = 0x6e4a30;
const STONE = 0x8d949c;
const PINE = 0x2f6b4f;
const PINE_DARK = 0x27584a;

/** 窗户、灯笼等自发光的部分 */
export const glowMaterial = new THREE.MeshBasicMaterial({ color: 0xffdf9a });
// 换地图时会清理旧场景的材质，带这个标记的是全局共用的，不能清掉
glowMaterial.userData.shared = true;

let glowTexture: THREE.Texture | null = null;

/** 柔和的光晕贴图，用在灯笼和营火周围 */
export function glowSprite(color: number, size: number): THREE.Sprite {
  if (!glowTexture) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.35, 'rgba(255,255,255,0.35)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    glowTexture = new THREE.CanvasTexture(canvas);
  }
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTexture,
      color,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  sprite.scale.setScalar(size);
  return sprite;
}

const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);

/** 一棵松树的几何体：树干加三层带积雪的树冠。所有松树共用它做实例化渲染。 */
export function pineGeometry(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  b.add(new THREE.CylinderGeometry(0.2, 0.32, 2.3, 7), 0x6b4a33, { pos: [0, 1.15, 0], flat: true });
  const tiers: [number, number, number, number][] = [
    [1.55, 1.9, 1.6, PINE_DARK],
    [1.2, 1.7, 2.7, PINE],
    [0.82, 1.5, 3.8, PINE],
  ];
  for (const [radius, height, base, color] of tiers) {
    b.add(new THREE.ConeGeometry(radius, height, 8), color, { pos: [0, base + height / 2, 0], flat: true });
    // 积雪盖住每层树冠靠上的部分
    const sh = height * 0.62;
    b.add(new THREE.ConeGeometry(radius * 0.66, sh, 8), SNOW, {
      pos: [0, base + height - sh / 2 + 0.05, 0],
      flat: true,
    });
  }
  return b.geometry();
}

export interface Prop {
  object: THREE.Object3D;
  /** 需要随时间变化的部分（火焰闪烁等） */
  animate?: (time: number) => void;
}

export function buildCabin(o: BoxObstacle, roofHeight: number): Prop {
  const group = new THREE.Group();
  const b = new MeshBuilder();
  const w = o.hx * 2;
  const d = o.hz * 2;
  const h = o.height;
  // 门朝向地图中心
  const face = o.cx < 0 ? 1 : -1;

  b.add(box(w + 0.3, 0.9, d + 0.3), STONE, { pos: [0, -0.3, 0] });
  const layers = 6;
  const lh = h / layers;
  for (let i = 0; i < layers; i++) {
    const odd = i % 2 === 1;
    b.add(box(w + (odd ? 0.14 : 0), lh, d + (odd ? 0 : 0.14)), odd ? 0x8a5d3b : WOOD, {
      pos: [0, lh * (i + 0.5), 0],
    });
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      b.add(box(0.3, h, 0.3), WOOD_DARK, { pos: [sx * o.hx, h / 2, sz * o.hz] });
    }
  }

  const roofW = w + 0.9;
  const roofL = d + 0.8;
  b.add(prism(roofW, roofHeight + 0.2, roofL), 0x5e3f2a, { pos: [0, h, 0] });
  b.add(prism(roofW + 0.25, roofHeight + 0.34, roofL - 0.3), SNOW, {
    pos: [0, h + 0.07, 0],
    tint: (_x, y) => (y < h + 0.45 ? SNOW_SHADE : null),
  });

  b.add(box(0.5, 1.3, 0.5), STONE, { pos: [-face * 0.95, h + 0.95, -o.hz * 0.45] });
  b.add(box(0.62, 0.14, 0.62), SNOW, { pos: [-face * 0.95, h + 1.67, -o.hz * 0.45] });

  const fx = face * (o.hx + 0.08);
  b.add(box(0.1, 1.75, 0.95), 0x4a3222, { pos: [fx, 0.9, 0] });
  b.add(box(0.14, 1.9, 0.12), WOOD_DARK, { pos: [fx, 0.95, 0.54] });
  b.add(box(0.14, 1.9, 0.12), WOOD_DARK, { pos: [fx, 0.95, -0.54] });
  b.add(box(0.14, 0.12, 1.2), WOOD_DARK, { pos: [fx, 1.86, 0] });
  b.add(new THREE.TorusGeometry(0.2, 0.06, 6, 12), PINE, {
    pos: [fx + face * 0.06, 1.3, 0],
    rot: [0, Math.PI / 2, 0],
  });
  b.add(box(0.8, 0.16, 1.7), STONE, { pos: [face * (o.hx + 0.45), 0.08, 0] });
  b.add(box(0.84, 0.06, 1.74), SNOW, { pos: [face * (o.hx + 0.45), 0.19, 0] });

  // 亮着灯的窗户：正面两扇，两端山墙各一扇
  const windows: [number, number, number, boolean][] = [
    [fx, 1.5, o.hz * 0.62, true],
    [fx, 1.5, -o.hz * 0.62, true],
    [0, 1.5, o.hz + 0.08, false],
    [0, 1.5, -(o.hz + 0.08), false],
  ];
  for (const [x, y, z, onSide] of windows) {
    const pane = new THREE.Mesh(onSide ? box(0.06, 0.7, 0.8) : box(0.9, 0.7, 0.06), glowMaterial);
    pane.position.set(x, y, z);
    group.add(pane);
    const out = onSide ? [face * 0.03, 0, 0] : [0, 0, Math.sign(z) * 0.03];
    const at = (dx: number, dy: number, dz: number): [number, number, number] => [
      x + out[0]! + dx,
      y + dy,
      z + out[2]! + dz,
    ];
    b.add(onSide ? box(0.06, 0.78, 0.07) : box(0.07, 0.78, 0.06), WOOD_DARK, { pos: at(0, 0, 0) });
    b.add(onSide ? box(0.06, 0.07, 0.9) : box(1, 0.07, 0.06), WOOD_DARK, { pos: at(0, 0, 0) });
    b.add(onSide ? box(0.12, 0.08, 0.96) : box(1.06, 0.08, 0.12), SNOW, { pos: at(0, -0.4, 0) });
  }

  group.add(b.build());
  return { object: group };
}

export function buildCampfire(o: CylinderObstacle): Prop & { light: THREE.PointLight } {
  const group = new THREE.Group();
  const rnd = seeded(Math.round(o.cx * 31 + o.cz * 17));
  const b = new MeshBuilder();
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    const r = 0.13 + rnd() * 0.07;
    b.add(lumpy(new THREE.IcosahedronGeometry(r, 0), 0.2, i), i % 2 ? STONE : 0x767d86, {
      pos: [Math.cos(a) * o.radius * 0.88, r * 0.6, Math.sin(a) * o.radius * 0.88],
      flat: true,
    });
  }
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    b.add(new THREE.CylinderGeometry(0.06, 0.07, 0.75, 6), i % 2 ? 0x4a3222 : 0x5a3d28, {
      pos: [Math.cos(a) * 0.14, 0.3, Math.sin(a) * 0.14],
      rot: [Math.sin(a) * 0.6, 0, -Math.cos(a) * 0.6],
      flat: true,
    });
  }
  group.add(b.build());

  const flames: THREE.Mesh[] = [];
  const flameColors = [0xff7a1f, 0xffa22e, 0xffd65a];
  flameColors.forEach((color, i) => {
    const flame = new THREE.Mesh(
      new THREE.ConeGeometry(0.26 - i * 0.07, 0.75 - i * 0.16, 6),
      new THREE.MeshBasicMaterial({ color, fog: false }),
    );
    flame.position.y = 0.52 - i * 0.05;
    flames.push(flame);
    group.add(flame);
  });
  const glow = glowSprite(0xff9a3c, 3.4);
  glow.position.y = 0.7;
  group.add(glow);

  const light = new THREE.PointLight(0xff9a45, 14, 13, 1.8);
  light.position.y = 0.9;
  group.add(light);

  const phase = rnd() * 10;
  return {
    object: group,
    light,
    animate: (time) => {
      const t = time + phase;
      const flicker = 0.5 + 0.5 * Math.sin(t * 11) * Math.sin(t * 7.3 + 1);
      flames.forEach((flame, i) => {
        flame.scale.set(
          1 + 0.12 * Math.sin(t * 9 + i * 2),
          1 + 0.22 * Math.sin(t * 13 + i * 1.7) + 0.1 * flicker,
          1 + 0.12 * Math.cos(t * 10 + i),
        );
        flame.rotation.y = t * (1.5 + i);
      });
      light.intensity = 12 + 5 * flicker;
      glow.material.opacity = 0.4 + 0.2 * flicker;
    },
  };
}

export function buildPile(o: CylinderObstacle): Prop {
  const b = new MeshBuilder();
  const r = o.radius;
  const shade = (_x: number, y: number) => (y < 0.18 ? SNOW_SHADE : null);
  b.add(lumpy(new THREE.IcosahedronGeometry(1, 2), 0.07, 3), SNOW, {
    pos: [0, 0.02, 0],
    scale: [r * 1.05, o.height * 1.12, r * 1.05],
    tint: shade,
  });
  b.add(lumpy(new THREE.IcosahedronGeometry(1, 1), 0.1, 5), SNOW, {
    pos: [r * 0.75, 0, r * 0.35],
    scale: [r * 0.5, o.height * 0.55, r * 0.5],
    tint: shade,
  });
  b.add(lumpy(new THREE.IcosahedronGeometry(1, 1), 0.1, 8), SNOW, {
    pos: [-r * 0.6, 0, -r * 0.6],
    scale: [r * 0.45, o.height * 0.5, r * 0.45],
    tint: shade,
  });
  // 插在雪堆上的小铲子，提示这里是补给点
  b.add(new THREE.CylinderGeometry(0.03, 0.03, 0.9, 6), WOOD, { pos: [0.15, 0.95, 0.1], rot: [0.15, 0, -0.3] });
  b.add(box(0.2, 0.08, 0.05), 0xd9483b, { pos: [0.28, 1.38, 0.17], rot: [0.15, 0, -0.3] });
  return { object: b.build() };
}

export function buildSnowWall(o: BoxObstacle): Prop {
  const b = new MeshBuilder();
  const rnd = seeded(Math.round(o.cx * 13 + o.cz * 7));
  const alongZ = o.hz >= o.hx;
  const length = (alongZ ? o.hz : o.hx) * 2;
  const thick = (alongZ ? o.hx : o.hz) * 2;
  const rows = 2;
  const rh = o.height / rows;
  for (let row = 0; row < rows; row++) {
    const count = row === 0 ? 3 : 2;
    const bl = (length - (row === 0 ? 0 : length / 6)) / count;
    for (let i = 0; i < count; i++) {
      const along = (i - (count - 1) / 2) * bl;
      const size: [number, number, number] = alongZ
        ? [thick * (0.94 + rnd() * 0.1), rh * 0.98, bl * 0.97]
        : [bl * 0.97, rh * 0.98, thick * (0.94 + rnd() * 0.1)];
      b.add(box(...size), (i + row) % 2 ? 0xe6eff8 : SNOW, {
        pos: alongZ ? [0, rh * (row + 0.5), along] : [along, rh * (row + 0.5), 0],
        rot: [0, (rnd() - 0.5) * 0.08, 0],
      });
    }
  }
  for (let i = 0; i < 3; i++) {
    const along = (i - 1) * length * 0.3;
    b.add(lumpy(new THREE.IcosahedronGeometry(1, 1), 0.12, i + 2), SNOW, {
      pos: alongZ ? [0, o.height - 0.05, along] : [along, o.height - 0.05, 0],
      scale: alongZ ? [thick * 0.5, 0.14, length * 0.2] : [length * 0.2, 0.14, thick * 0.5],
    });
  }
  return { object: b.build() };
}

export function buildCrate(o: BoxObstacle): Prop {
  const b = new MeshBuilder();
  const w = o.hx * 2;
  const d = o.hz * 2;
  const h = o.height - 0.1;
  b.add(box(w - 0.08, h, d - 0.08), 0xb98a55, { pos: [0, h / 2, 0] });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      b.add(box(0.12, h, 0.12), 0x8a6238, { pos: [sx * (o.hx - 0.06), h / 2, sz * (o.hz - 0.06)] });
    }
  }
  for (const y of [0.06, h - 0.06]) {
    for (const s of [-1, 1]) {
      b.add(box(w, 0.12, 0.12), 0x8a6238, { pos: [0, y, s * (o.hz - 0.06)] });
      b.add(box(0.12, 0.12, d), 0x8a6238, { pos: [s * (o.hx - 0.06), y, 0] });
    }
  }
  b.add(box(w + 0.04, 0.12, d + 0.04), SNOW, { pos: [0, h + 0.05, 0] });
  b.add(lumpy(new THREE.IcosahedronGeometry(1, 1), 0.12, 4), SNOW, {
    pos: [0.1, h + 0.1, -0.05],
    scale: [o.hx * 0.6, 0.12, o.hz * 0.55],
  });
  return { object: b.build() };
}

export function buildRock(o: CylinderObstacle): Prop {
  const b = new MeshBuilder();
  const seed = Math.round(o.cx * 5 + o.cz * 3);
  b.add(lumpy(new THREE.IcosahedronGeometry(1, 1), 0.16, seed), 0x7f8894, {
    pos: [0, o.height * 0.42, 0],
    scale: [o.radius * 1.08, o.height * 0.68, o.radius * 1.08],
    flat: true,
    tint: (_x, _y, _z, ny) => (ny > 0.6 ? SNOW : ny < -0.1 ? 0x6b7480 : null),
  });
  return { object: b.build() };
}

export function buildFence(o: BoxObstacle): Prop {
  const b = new MeshBuilder();
  const alongX = o.hx >= o.hz;
  const half = alongX ? o.hx : o.hz;
  const place = (along: number, y: number): [number, number, number] => (alongX ? [along, y, 0] : [0, y, along]);
  const posts = Math.max(4, Math.round((half * 2) / 1.6) + 1);
  for (let i = 0; i < posts; i++) {
    const along = -half + 0.1 + (i / (posts - 1)) * (half * 2 - 0.2);
    b.add(box(0.15, o.height + 0.05, 0.15), 0x7a5638, { pos: place(along, (o.height + 0.05) / 2) });
    b.add(box(0.2, 0.08, 0.2), SNOW, { pos: place(along, o.height + 0.09) });
  }
  for (const y of [o.height * 0.4, o.height * 0.78]) {
    b.add(alongX ? box(half * 2, 0.1, 0.07) : box(0.07, 0.1, half * 2), 0x8a6238, { pos: place(0, y) });
  }
  b.add(alongX ? box(half * 2 - 0.3, 0.05, 0.09) : box(0.09, 0.05, half * 2 - 0.3), SNOW, {
    pos: place(0, o.height * 0.78 + 0.07),
  });
  return { object: b.build() };
}

export function buildLamp(o: CylinderObstacle): Prop {
  const group = new THREE.Group();
  const b = new MeshBuilder();
  const h = o.height;
  // 灯臂伸向地图中心一侧
  const side = o.cx < 0 ? 1 : -1;
  const dark = 0x3b3f4a;
  b.add(new THREE.CylinderGeometry(0.06, 0.1, h, 8), dark, { pos: [0, h / 2, 0] });
  b.add(new THREE.CylinderGeometry(0.16, 0.2, 0.25, 8), dark, { pos: [0, 0.12, 0] });
  b.add(box(0.55, 0.06, 0.06), dark, { pos: [side * 0.25, h - 0.12, 0] });
  b.add(new THREE.ConeGeometry(0.22, 0.16, 6), dark, { pos: [side * 0.48, h - 0.26, 0] });
  b.add(new THREE.ConeGeometry(0.2, 0.1, 6), SNOW, { pos: [side * 0.48, h - 0.17, 0] });
  group.add(b.build());

  const lantern = new THREE.Mesh(box(0.22, 0.3, 0.22), glowMaterial);
  lantern.position.set(side * 0.48, h - 0.5, 0);
  const glow = glowSprite(0xffcf80, 2.6);
  glow.position.copy(lantern.position);
  group.add(lantern, glow);
  return { object: group };
}

/** 插在基地后方的队旗，纯装饰 */
export function buildFlag(color: number, facing: number): THREE.Object3D {
  const b = new MeshBuilder();
  b.add(new THREE.CylinderGeometry(0.05, 0.07, 5.2, 6), 0x5a4a3a, { pos: [0, 2.6, 0] });
  b.add(new THREE.SphereGeometry(0.1, 8, 6), 0xffd23f, { pos: [0, 5.25, 0] });
  b.add(box(1.5, 0.95, 0.04), color, { pos: [facing * 0.8, 4.55, 0] });
  b.add(box(0.5, 0.95, 0.05), 0xffffff, { pos: [facing * 0.45, 4.55, 0] });
  return b.build();
}

/** 场边的装饰雪人 */
export function buildDecorSnowman(scarf: number): THREE.Object3D {
  const b = new MeshBuilder();
  b.add(new THREE.SphereGeometry(0.55, 12, 10), SNOW, { pos: [0, 0.45, 0] });
  b.add(new THREE.SphereGeometry(0.4, 12, 10), SNOW, { pos: [0, 1.15, 0] });
  b.add(new THREE.SphereGeometry(0.29, 12, 10), SNOW, { pos: [0, 1.7, 0] });
  b.add(new THREE.ConeGeometry(0.05, 0.28, 6), 0xff8a1f, { pos: [0, 1.7, 0.4], rot: [Math.PI / 2, 0, 0] });
  for (const sx of [-1, 1]) {
    b.add(new THREE.SphereGeometry(0.035, 6, 6), 0x23262d, { pos: [sx * 0.1, 1.79, 0.26] });
    b.add(new THREE.CylinderGeometry(0.02, 0.02, 0.7, 5), 0x5a3d28, {
      pos: [sx * 0.6, 1.3, 0],
      rot: [0, 0, sx * -1.1],
    });
  }
  b.add(new THREE.TorusGeometry(0.27, 0.07, 6, 14), scarf, { pos: [0, 1.46, 0], rot: [Math.PI / 2, 0, 0] });
  b.add(new THREE.CylinderGeometry(0.22, 0.26, 0.3, 10), 0x2b2f3a, { pos: [0, 2.05, 0] });
  b.add(new THREE.CylinderGeometry(0.36, 0.36, 0.04, 12), 0x2b2f3a, { pos: [0, 1.92, 0] });
  return b.build();
}

/** 冰屋：雪砖砌成的圆顶，门洞朝向地图中心 */
export function buildIgloo(o: CylinderObstacle): Prop {
  const b = new MeshBuilder();
  const r = o.radius;
  const face = o.cx < 0 ? 1 : -1;
  const dome = new THREE.SphereGeometry(1, 12, 5, 0, Math.PI * 2, 0, Math.PI / 2);
  b.add(dome, SNOW, {
    scale: [r * 1.03, o.height * 1.03, r * 1.03],
    flat: true,
    // 一圈一圈深浅相间，看起来像砌起来的雪砖
    tint: (_x, y) => (Math.floor((y / o.height) * 5) % 2 === 0 ? SNOW_SHADE : null),
  });
  b.add(new THREE.CylinderGeometry(0.62, 0.62, 0.9, 8, 1, false, 0, Math.PI), SNOW_SHADE, {
    pos: [face * (r + 0.1), 0, 0],
    rot: [Math.PI / 2, 0, (face * Math.PI) / 2],
    flat: true,
  });
  b.add(new THREE.CircleGeometry(0.46, 8, 0, Math.PI), 0x2b3340, {
    pos: [face * (r + 0.56), 0, 0],
    rot: [0, (face * Math.PI) / 2, 0],
  });
  b.add(lumpy(new THREE.IcosahedronGeometry(1, 1), 0.12, 6), SNOW, {
    pos: [0, o.height * 0.98, 0],
    scale: [r * 0.45, 0.14, r * 0.45],
  });
  return { object: b.build() };
}

/** 冰柱：几根高低不一的六棱冰晶 */
export function buildIceSpike(o: CylinderObstacle): Prop {
  const b = new MeshBuilder();
  const rnd = seeded(Math.round(o.cx * 23 + o.cz * 11));
  const crystal = (x: number, z: number, radius: number, height: number, lean: number, color: number) => {
    const rot: [number, number, number] = [lean * (rnd() - 0.5), rnd() * 3, lean * (rnd() - 0.5)];
    b.add(new THREE.CylinderGeometry(radius * 0.72, radius, height * 0.78, 6), color, {
      pos: [x, height * 0.39 - 0.05, z],
      rot,
      flat: true,
    });
    b.add(new THREE.ConeGeometry(radius * 0.72, height * 0.24, 6), 0xe6f6ff, {
      pos: [x, height * 0.89 - 0.05, z],
      rot,
      flat: true,
    });
  };
  crystal(0, 0, o.radius * 0.72, o.height, 0.1, 0x9fd6f2);
  for (let i = 0; i < 3; i++) {
    const a = rnd() * Math.PI * 2;
    const d = o.radius * (0.5 + rnd() * 0.25);
    crystal(Math.cos(a) * d, Math.sin(a) * d, o.radius * (0.3 + rnd() * 0.15), o.height * (0.4 + rnd() * 0.3), 0.5, 0xb9e4f8);
  }
  b.add(lumpy(new THREE.IcosahedronGeometry(1, 1), 0.14, 9), SNOW, {
    scale: [o.radius * 1.15, 0.16, o.radius * 1.15],
  });
  return { object: b.build() };
}

const STALL_STRIPES = [0xd9483b, 0x2f8f5b, 0x3b6fd9, 0xd98a2b];

/** 集市摊位：整个木亭子都是实心的，正面开一个亮着灯的售货窗；awningHeight 是上面雨棚的厚度 */
export function buildStall(o: BoxObstacle, awningHeight: number): Prop {
  const group = new THREE.Group();
  const b = new MeshBuilder();
  const w = o.hx * 2;
  const d = o.hz * 2;
  const h = o.height;
  const alongX = o.hx >= o.hz;
  // 售货窗朝向地图的东西中线
  const face = (alongX ? o.cz : o.cx) < 0 ? 1 : -1;
  b.add(box(w, h, d), 0x9a6a45, { pos: [0, h / 2, 0] });
  b.add(box(w + 0.1, 0.5, d + 0.1), 0x7a5234, { pos: [0, 0.25, 0] });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      b.add(box(0.16, h, 0.16), WOOD_DARK, { pos: [sx * (o.hx - 0.02), h / 2, sz * (o.hz - 0.02)] });
    }
  }
  const front = (alongX ? o.hz : o.hx) + 0.03;
  const span = (alongX ? w : d) - 0.7;
  const at = (along: number, y: number, out: number): [number, number, number] =>
    alongX ? [along, y, face * (front + out)] : [face * (front + out), y, along];
  const size = (along: number, y: number, thick: number): [number, number, number] =>
    alongX ? [along, y, thick] : [thick, y, along];
  const pane = new THREE.Mesh(box(...size(span, 0.85, 0.05)), glowMaterial);
  pane.position.set(...at(0, 1.45, 0));
  group.add(pane);
  b.add(box(...size(span + 0.3, 0.1, 0.34)), 0xc79a62, { pos: at(0, 0.98, 0.14) });
  b.add(box(...size(span + 0.34, 0.05, 0.38)), SNOW, { pos: at(0, 1.05, 0.14) });

  // 红白（或绿白、蓝白）相间的条纹雨棚，朝售货窗一侧向下倾斜
  const color = STALL_STRIPES[Math.abs(Math.round(o.cx * 3 + o.cz * 5)) % STALL_STRIPES.length]!;
  const stripes = 6;
  const overW = w + 0.7;
  const overD = d + 0.7;
  for (let i = 0; i < stripes; i++) {
    const along = (i - (stripes - 1) / 2) * ((alongX ? overW : overD) / stripes);
    const tilt = face * 0.16;
    b.add(box(...size((alongX ? overW : overD) / stripes, 0.1, alongX ? overD : overW)), i % 2 ? 0xf6f1e6 : color, {
      pos: alongX ? [along, h + awningHeight * 0.55, 0] : [0, h + awningHeight * 0.55, along],
      rot: alongX ? [tilt, 0, 0] : [0, 0, -tilt],
    });
  }
  b.add(lumpy(new THREE.IcosahedronGeometry(1, 1), 0.1, 7), SNOW, {
    pos: [0, h + awningHeight * 0.75, 0],
    scale: [overW * 0.36, 0.14, overD * 0.36],
  });
  group.add(b.build());

  const lantern = glowSprite(0xffcf80, 2.2);
  lantern.position.set(...at(0, 1.6, 0.3));
  group.add(lantern);
  return { object: group };
}

const ORNAMENTS = [0xe5483a, 0xffc93c, 0x3b8fe0, 0xf2f2f2, 0xb45ad8];

/** 集市中央的大圣诞树：挂满彩球和小灯，树顶一颗发光的星星 */
export function buildXmasTree(o: CylinderObstacle, totalHeight: number): Prop & { light: THREE.PointLight } {
  const group = new THREE.Group();
  const b = new MeshBuilder();
  const rnd = seeded(12);
  b.add(new THREE.CylinderGeometry(o.radius * 0.8, o.radius, o.height + 0.2, 8), 0x6b4a33, {
    pos: [0, (o.height + 0.2) / 2, 0],
    flat: true,
  });
  const tiers: [number, number, number][] = [
    [2.7, 2.6, 1.6],
    [2.0, 2.4, 3.5],
    [1.3, 2.2, 5.3],
  ];
  const lights: THREE.Mesh[] = [];
  const bulb = new THREE.SphereGeometry(0.07, 6, 5);
  for (const [radius, height, base] of tiers) {
    b.add(new THREE.ConeGeometry(radius, height, 10), PINE, { pos: [0, base + height / 2, 0], flat: true });
    b.add(new THREE.ConeGeometry(radius * 0.62, height * 0.55, 10), SNOW, {
      pos: [0, base + height - (height * 0.55) / 2 + 0.06, 0],
      flat: true,
    });
    const count = Math.round(radius * 6);
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + rnd();
      // 彩球挂在树冠表面：越往上离树干越近
      const up = 0.12 + rnd() * 0.3;
      const rr = radius * (1 - up) * 1.02;
      const pos: [number, number, number] = [Math.cos(a) * rr, base + height * up, Math.sin(a) * rr];
      if (i % 2 === 0) {
        b.add(new THREE.SphereGeometry(0.13, 8, 6), ORNAMENTS[Math.floor(rnd() * ORNAMENTS.length)]!, { pos });
      } else {
        const light = new THREE.Mesh(bulb, new THREE.MeshBasicMaterial({ color: 0xffe08a, fog: false }));
        light.position.set(...pos);
        lights.push(light);
        group.add(light);
      }
    }
  }
  group.add(b.build());

  const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), glowMaterial);
  star.position.y = totalHeight - 0.1;
  star.scale.set(1, 1.5, 0.5);
  const halo = glowSprite(0xffe08a, 5);
  halo.position.y = totalHeight - 0.1;
  const light = new THREE.PointLight(0xffd9a0, 22, 20, 1.6);
  light.position.set(0, 3.2, 0);
  group.add(star, halo, light);

  return {
    object: group,
    light,
    animate: (time) => {
      star.rotation.y = time * 0.8;
      halo.material.opacity = 0.45 + 0.15 * Math.sin(time * 2.3);
      lights.forEach((l, i) => {
        const on = Math.sin(time * 2 + i * 1.9) > -0.3;
        (l.material as THREE.MeshBasicMaterial).color.setHex(on ? (i % 3 === 0 ? 0xff7a6b : i % 3 === 1 ? 0xffe08a : 0x8fd0ff) : 0x4a4a4a);
      });
    },
  };
}

const GIFT_COLORS: [number, number][] = [
  [0xd9483b, 0xffd23f],
  [0x2f8f5b, 0xf6f1e6],
  [0x3b6fd9, 0xffd23f],
  [0x9a4fc4, 0xf6f1e6],
];

/** 当掩体用的大礼物盒 */
export function buildGift(o: BoxObstacle): Prop {
  const b = new MeshBuilder();
  const w = o.hx * 2;
  const d = o.hz * 2;
  const h = o.height;
  const [color, ribbon] = GIFT_COLORS[Math.abs(Math.round(o.cx * 7 + o.cz * 3)) % GIFT_COLORS.length]!;
  b.add(box(w - 0.04, h - 0.12, d - 0.04), color, { pos: [0, (h - 0.12) / 2, 0] });
  b.add(box(w + 0.04, 0.16, d + 0.04), color, { pos: [0, h - 0.1, 0] });
  b.add(box(w * 0.2, h + 0.02, d + 0.06), ribbon, { pos: [0, h / 2, 0] });
  b.add(box(w + 0.06, h + 0.02, d * 0.2), ribbon, { pos: [0, h / 2, 0] });
  for (const s of [-1, 1]) {
    b.add(new THREE.TorusGeometry(0.16, 0.05, 6, 10), ribbon, { pos: [s * 0.15, h + 0.12, 0], rot: [0, 0, s * 0.5] });
  }
  b.add(lumpy(new THREE.IcosahedronGeometry(1, 1), 0.12, 3), SNOW, {
    pos: [-0.1, h + 0.02, 0.1],
    scale: [o.hx * 0.6, 0.09, o.hz * 0.55],
  });
  return { object: b.build() };
}

/** 红白条纹的拐杖糖 */
export function buildCandy(o: CylinderObstacle): Prop {
  const b = new MeshBuilder();
  const segments = 9;
  const straight = o.height - 0.45;
  const sh = straight / segments;
  for (let i = 0; i < segments; i++) {
    b.add(new THREE.CylinderGeometry(o.radius * 0.75, o.radius * 0.75, sh, 8), i % 2 ? 0xf6f1e6 : 0xd9483b, {
      pos: [0, sh * (i + 0.5), 0],
    });
  }
  const side = o.cx < 0 ? 1 : -1;
  const arc = 6;
  for (let i = 0; i < arc; i++) {
    const a = ((i + 0.5) / arc) * Math.PI;
    b.add(new THREE.CylinderGeometry(o.radius * 0.75, o.radius * 0.75, 0.25, 8), (i + segments) % 2 ? 0xf6f1e6 : 0xd9483b, {
      pos: [side * (0.36 - Math.cos(a) * 0.36), straight + Math.sin(a) * 0.36, 0],
      rot: [0, 0, -side * a],
    });
  }
  b.add(lumpy(new THREE.IcosahedronGeometry(1, 1), 0.14, 2), SNOW, { scale: [0.4, 0.1, 0.4] });
  return { object: b.build() };
}

/** 木桥：桥面木板、两侧横梁和立在河床里的桥墩。bed 是河床的高度 */
export function buildBridge(r: RectArea, deck: number, bed: number): THREE.Object3D {
  const b = new MeshBuilder();
  const length = r.x1 - r.x0;
  const width = r.z1 - r.z0;
  const cx = (r.x0 + r.x1) / 2;
  const cz = (r.z0 + r.z1) / 2;
  const planks = Math.round(length / 0.55);
  const pl = length / planks;
  for (let i = 0; i < planks; i++) {
    b.add(box(pl * 0.94, 0.12, width), i % 2 ? 0x9a6a45 : 0x8a5d3b, { pos: [r.x0 + (i + 0.5) * pl, deck - 0.06, cz] });
  }
  for (const s of [-1, 1]) {
    b.add(box(length, 0.22, 0.2), WOOD_DARK, { pos: [cx, deck - 0.2, cz + s * (width / 2 - 0.1)] });
    for (const x of [r.x0 + length * 0.3, cx, r.x1 - length * 0.3]) {
      const h = deck - bed;
      b.add(box(0.26, h, 0.26), 0x5e3f2a, { pos: [x, bed + h / 2 - 0.1, cz + s * (width / 2 - 0.12)] });
    }
  }
  // 桥面上踩实的一点积雪
  b.add(lumpy(new THREE.IcosahedronGeometry(1, 1), 0.1, 4), SNOW, {
    pos: [cx - length * 0.2, deck, cz + 0.3],
    scale: [0.9, 0.04, 0.6],
  });
  b.add(lumpy(new THREE.IcosahedronGeometry(1, 1), 0.1, 8), SNOW, {
    pos: [cx + length * 0.25, deck, cz - 0.4],
    scale: [0.7, 0.04, 0.5],
  });
  return b.build();
}

/** 玩家筑的雪墙：比地图自带的雪墙矮一些、粗糙一些。局部 x 方向是墙的长度方向 */
export function buildPlayerWall(o: BoxObstacle, teamColor: number): THREE.Object3D {
  const b = new MeshBuilder();
  const rnd = seeded(Math.round(o.cx * 17 + o.cz * 29));
  const length = o.hx * 2;
  const thick = o.hz * 2;
  const count = 4;
  const bl = length / count;
  for (let i = 0; i < count; i++) {
    const along = (i - (count - 1) / 2) * bl;
    const h = o.height * (0.9 + rnd() * 0.12);
    b.add(lumpy(new THREE.IcosahedronGeometry(1, 1), 0.1, i + 1), i % 2 ? 0xe6eff8 : SNOW, {
      pos: [along, h * 0.45, 0],
      scale: [bl * 0.62, h * 0.58, thick * 0.75],
      tint: (_x, y) => (y < 0.2 ? SNOW_SHADE : null),
    });
  }
  // 插一面小旗，标明是哪一队筑的
  b.add(new THREE.CylinderGeometry(0.02, 0.02, 0.5, 5), 0x5a4a3a, { pos: [length * 0.3, o.height + 0.2, 0] });
  b.add(box(0.26, 0.16, 0.02), teamColor, { pos: [length * 0.3 + 0.14, o.height + 0.36, 0] });
  return b.build();
}

export const ITEM_INFO: Record<ItemKind, { name: string; color: number; hint: string }> = {
  ice: { name: '冰球', color: 0x6fc8ff, hint: '下一个雪球飞得更快、冻得更狠' },
  burst: { name: '雪崩球', color: 0xff8a3c, hint: '下一个雪球落地溅射，能打到掩体后面' },
  sticky: { name: '黏雪球', color: 0xb7d94a, hint: '下一个雪球命中后让对方减速' },
  triple: { name: '三连发', color: 0xc77dff, hint: '下一次扔出三个雪球' },
  cocoa: { name: '热可可', color: 0xb5713c, hint: '冻结值清零' },
  boots: { name: '雪地靴', color: 0x3fd0b0, hint: '跑得更快' },
  shield: { name: '护盾', color: 0xffe066, hint: '挡下一次命中' },
  bag: { name: '补给包', color: 0xf2f2f2, hint: '雪球补满' },
};

function textSprite(text: string, color: number): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 192;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.font = 'bold 34px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 8;
  ctx.strokeStyle = 'rgba(29,43,58,0.9)';
  ctx.strokeText(text, 96, 32);
  ctx.fillStyle = `#${new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.35).getHexString()}`;
  ctx.fillText(text, 96, 32);
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false }),
  );
  sprite.scale.set(0.84, 0.28, 1);
  return sprite;
}

/** 地上的礼物盒（道具）：缎带颜色和头顶的名字标明里面是什么 */
export function buildPickup(kind: ItemKind): { object: THREE.Group; box: THREE.Object3D } {
  const info = ITEM_INFO[kind];
  const group = new THREE.Group();
  const b = new MeshBuilder();
  b.add(box(0.46, 0.4, 0.46), 0xf6f1e6, { pos: [0, 0, 0] });
  b.add(box(0.5, 0.1, 0.5), info.color, { pos: [0, 0.2, 0] });
  b.add(box(0.12, 0.42, 0.48), info.color, { pos: [0, 0, 0] });
  b.add(box(0.48, 0.42, 0.12), info.color, { pos: [0, 0, 0] });
  for (const s of [-1, 1]) {
    b.add(new THREE.TorusGeometry(0.09, 0.03, 5, 8), info.color, { pos: [s * 0.08, 0.3, 0], rot: [0, 0, s * 0.5] });
  }
  const mesh = b.build();
  mesh.receiveShadow = false;
  const glow = glowSprite(info.color, 1.9);
  const label = textSprite(info.name, info.color);
  label.position.y = 1.3;
  mesh.position.y = 0.75;
  glow.position.y = 0.75;
  group.add(mesh, glow, label);
  return { object: group, box: mesh };
}

/** "守护雪人"模式里的大雪人，高约 2.6 米 */
export function buildGuardian(teamColor: number): THREE.Object3D {
  const b = new MeshBuilder();
  b.add(lumpy(new THREE.IcosahedronGeometry(1, 3), 0.025, 1), SNOW, {
    pos: [0, 0.72, 0],
    scale: [0.9, 0.82, 0.9],
    tint: (_x, y) => (y < 0.3 ? SNOW_SHADE : null),
  });
  b.add(lumpy(new THREE.IcosahedronGeometry(1, 3), 0.025, 2), SNOW, { pos: [0, 1.62, 0], scale: 0.62 });
  b.add(lumpy(new THREE.IcosahedronGeometry(1, 3), 0.02, 3), SNOW, { pos: [0, 2.26, 0], scale: 0.44 });
  // 面朝 -Z，和角色的朝向约定一致
  b.add(new THREE.ConeGeometry(0.08, 0.42, 6), 0xff8a1f, { pos: [0, 2.26, -0.6], rot: [-Math.PI / 2, 0, 0] });
  for (const sx of [-1, 1]) {
    b.add(new THREE.SphereGeometry(0.055, 6, 6), 0x23262d, { pos: [sx * 0.16, 2.38, -0.39] });
    b.add(new THREE.CylinderGeometry(0.035, 0.03, 1.1, 5), 0x5a3d28, {
      pos: [sx * 0.95, 1.85, 0],
      rot: [0, 0, sx * -1.05],
    });
    b.add(new THREE.SphereGeometry(0.11, 6, 6), 0xfff3dc, { pos: [sx * 1.42, 2.13, 0] });
  }
  for (let i = 0; i < 5; i++) {
    const a = ((i - 2) / 2) * 0.5;
    b.add(new THREE.SphereGeometry(0.04, 5, 5), 0x23262d, { pos: [Math.sin(a) * 0.3, 2.12 - Math.cos(a) * 0.02 + Math.abs(a) * 0.12, -0.4] });
  }
  for (const y of [1.45, 1.7, 1.95]) b.add(new THREE.SphereGeometry(0.06, 6, 6), 0x23262d, { pos: [0, y, -0.6] });
  b.add(new THREE.TorusGeometry(0.42, 0.12, 6, 16), teamColor, { pos: [0, 1.98, 0], rot: [Math.PI / 2, 0, 0] });
  b.add(box(0.2, 0.6, 0.08), teamColor, { pos: [0.25, 1.68, -0.45], rot: [0.15, 0, -0.15] });
  b.add(new THREE.CylinderGeometry(0.33, 0.36, 0.42, 12), 0x2b2f3a, { pos: [0, 2.82, 0] });
  b.add(new THREE.CylinderGeometry(0.52, 0.52, 0.05, 14), 0x2b2f3a, { pos: [0, 2.62, 0] });
  b.add(new THREE.CylinderGeometry(0.345, 0.365, 0.12, 12), teamColor, { pos: [0, 2.7, 0] });
  return b.build();
}
