import * as THREE from 'three';
import { STALL, XMAS_TREE } from '@snowball/shared';
import type { MapDef, MapTheme, Vec3 } from '@snowball/shared';
import { MeshBuilder, litMaterial, lumpy, noise2, seeded } from './builder.ts';
import {
  buildBridge,
  buildCabin,
  buildCampfire,
  buildCandy,
  buildCrate,
  buildDecorSnowman,
  buildFence,
  buildFlag,
  buildGift,
  buildIceSpike,
  buildIgloo,
  buildLamp,
  buildPile,
  buildRock,
  buildSnowWall,
  buildStall,
  buildXmasTree,
  pineGeometry,
} from './props.ts';
import { clampPointSize, particleTexture } from './particle.ts';

/** 一种天色：天空、雾、太阳（或月亮）和环境光的颜色与强度 */
interface ThemeLook {
  skyTop: number;
  skyHorizon: number;
  fogColor: number;
  fogNear: number;
  fogFar: number;
  sunDir: [number, number, number];
  sunColor: number;
  sunIntensity: number;
  /** 天空里太阳或月亮光斑的颜色和大小 */
  discColor: number;
  discSize: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  stars: boolean;
}

const THEMES: Record<MapTheme, ThemeLook> = {
  day: {
    skyTop: 0x6fb0e6,
    skyHorizon: 0xdcecf7,
    fogColor: 0xdcecf7,
    fogNear: 60,
    fogFar: 270,
    sunDir: [-0.45, 0.72, 0.5],
    sunColor: 0xfff0d6,
    sunIntensity: 2.3,
    discColor: 0xffebbf,
    discSize: 1,
    hemiSky: 0xe6f1ff,
    hemiGround: 0x8fa9c8,
    hemiIntensity: 1.75,
    stars: false,
  },
  dusk: {
    skyTop: 0x47539e,
    skyHorizon: 0xffc3a0,
    fogColor: 0xeebfae,
    fogNear: 50,
    fogFar: 240,
    sunDir: [-0.2, 0.3, 0.93],
    sunColor: 0xffab73,
    sunIntensity: 2.5,
    discColor: 0xffb070,
    discSize: 1.8,
    hemiSky: 0xffd8cc,
    hemiGround: 0x8483b8,
    hemiIntensity: 1.3,
    stars: false,
  },
  night: {
    skyTop: 0x060a20,
    skyHorizon: 0x25376a,
    fogColor: 0x1c2a52,
    fogNear: 45,
    fogFar: 210,
    sunDir: [0.35, 0.78, -0.4],
    sunColor: 0xa9c4ff,
    sunIntensity: 1.25,
    discColor: 0xdfe9ff,
    discSize: 0.7,
    hemiSky: 0x9db2ec,
    hemiGround: 0x35447a,
    hemiIntensity: 1.35,
    stars: true,
  },
};
const SNOW_LIGHT = new THREE.Color(0xf4f9fe);
const SNOW_DARK = new THREE.Color(0xdbe8f4);
const GROUND_MARGIN = 34;
const SNOWFLAKES = 700;
const SNOW_BOX = { x: 46, y: 22, z: 46 };

export const TEAM_COLORS = [0xe0483a, 0x2f6fde] as const;

export interface SceneView {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  /** 是否开启了实时阴影；关闭时角色脚下改用圆形假阴影 */
  shadows: boolean;
  /** 当前地图上营火的位置，给音频用 */
  campfires: Vec3[];
  /** 当前天色下整体有多亮（白天为 1），第一人称的手部模型按它调暗 */
  brightness: number;
  /** 换一张地图：清掉旧场景，按新地图重建，并切换天色 */
  setMap(map: MapDef): void;
  update(dt: number, time: number): void;
}

const shadowGeometry = new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2);
const shadowMaterial = new THREE.MeshBasicMaterial({
  color: 0x24384d,
  transparent: true,
  opacity: 0.28,
  depthWrite: false,
});

/** 贴在地面上的圆形假阴影，用来让人看出雪球离地多高、落点在哪 */
export function makeBlobShadow(radius: number): THREE.Mesh {
  const mesh = new THREE.Mesh(shadowGeometry, shadowMaterial);
  mesh.scale.setScalar(radius);
  mesh.renderOrder = 1;
  return mesh;
}

export function placeShadow(shadow: THREE.Mesh, x: number, z: number, map: MapDef): void {
  shadow.position.set(x, map.heightAt(x, z) + 0.05, z);
}

function buildSky(): THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial> {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      top: { value: new THREE.Color() },
      horizon: { value: new THREE.Color() },
      sunDir: { value: new THREE.Vector3(0, 1, 0) },
      disc: { value: new THREE.Color() },
      discSize: { value: 1 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 top;
      uniform vec3 horizon;
      uniform vec3 sunDir;
      uniform vec3 disc;
      uniform float discSize;
      varying vec3 vDir;
      void main() {
        vec3 dir = normalize(vDir);
        float h = clamp(dir.y, 0.0, 1.0);
        vec3 color = mix(horizon, top, pow(h, 0.5));
        float sun = max(dot(dir, sunDir), 0.0);
        color += disc * (pow(sun, 180.0 / discSize) * 0.9 + pow(sun, 10.0 / discSize) * 0.14 * discSize);
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(320, 24, 12), material);
  sky.renderOrder = -1;
  sky.frustumCulled = false;
  return sky;
}

/** 夜空里的星星：固定在一个跟着镜头走的大球面上 */
function buildStars(): THREE.Points {
  const rnd = seeded(404);
  const count = 420;
  const pos = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const a = rnd() * Math.PI * 2;
    const y = 0.06 + rnd() * 0.94;
    const r = Math.sqrt(1 - y * y);
    pos[i * 3] = Math.cos(a) * r * 300;
    pos[i * 3 + 1] = y * 300;
    pos[i * 3 + 2] = Math.sin(a) * r * 300;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const stars = new THREE.Points(
    geo,
    new THREE.PointsMaterial({ color: 0xdfe8ff, size: 1.7, sizeAttenuation: false, fog: false, depthWrite: false }),
  );
  stars.frustumCulled = false;
  return stars;
}

function buildGround(map: MapDef): THREE.Mesh {
  const w = (map.halfX + GROUND_MARGIN) * 2;
  const d = (map.halfZ + GROUND_MARGIN) * 2;
  const geo = new THREE.PlaneGeometry(w, d, Math.round(w), Math.round(d));
  geo.rotateX(-Math.PI / 2);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  const lakeBed = new THREE.Color(0x9ccbe6);
  // 有桥的地图：地面按不含桥面的地形来画，桥另外单独建模
  const terrain = (x: number, z: number) => (map.terrainAt ? map.terrainAt(x, z) : map.heightAt(x, z));
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, terrain(x, z));
    c.lerpColors(SNOW_LIGHT, SNOW_DARK, 0.5 + 0.5 * noise2(x, z));
    if (map.groundAt(x, z) === 'ice' || map.iceRects.some((r) => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1)) {
      c.lerp(lakeBed, 0.8);
    }
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, litMaterial());
  mesh.receiveShadow = true;
  return mesh;
}

function buildGroundDetails(map: MapDef): THREE.Group {
  const group = new THREE.Group();

  // 冰面：比雪地更光滑，颜色更蓝，边缘压一圈积雪
  const iceMaterial = new THREE.MeshStandardMaterial({ color: 0xbfe6f8, roughness: 0.16, metalness: 0.05 });
  for (const e of map.iceAreas) {
    const ice = new THREE.Mesh(new THREE.CircleGeometry(1, 56).rotateX(-Math.PI / 2), iceMaterial);
    ice.scale.set(e.rx, 1, e.rz);
    ice.position.set(e.x, map.heightAt(e.x, e.z) + 0.03, e.z);
    ice.receiveShadow = true;
    group.add(ice);

    const rim = new MeshBuilder();
    const rnd = seeded(77);
    for (let i = 0; i < 40; i++) {
      const a = (i / 40) * Math.PI * 2;
      const r = 0.35 + rnd() * 0.3;
      rim.add(lumpy(new THREE.IcosahedronGeometry(1, 1), 0.15, i), 0xf6fbff, {
        pos: [e.x + Math.cos(a) * (e.rx + 0.15), 0, e.z + Math.sin(a) * (e.rz + 0.15)],
        scale: [r * 1.6, 0.16 + rnd() * 0.08, r * 1.6],
      });
    }
    group.add(rim.build());
  }

  // 结冰的河：一长条冰面，两岸压着积雪
  for (const r of map.iceRects) {
    const cx = (r.x0 + r.x1) / 2;
    const cz = (r.z0 + r.z1) / 2;
    const y = (map.terrainAt ? map.terrainAt(cx, cz) : map.heightAt(cx, cz)) + 0.04;
    const ice = new THREE.Mesh(new THREE.PlaneGeometry(r.x1 - r.x0 + 0.5, r.z1 - r.z0).rotateX(-Math.PI / 2), iceMaterial);
    ice.position.set(cx, y, cz);
    ice.receiveShadow = true;
    group.add(ice);

    const rim = new MeshBuilder();
    const rnd = seeded(61);
    const z0 = Math.max(r.z0, -map.halfZ - GROUND_MARGIN + 2);
    const z1 = Math.min(r.z1, map.halfZ + GROUND_MARGIN - 2);
    let n = 0;
    for (let z = z0; z <= z1; z += 1.1) {
      for (const x of [r.x0, r.x1]) {
        const s = 0.4 + rnd() * 0.3;
        rim.add(lumpy(new THREE.IcosahedronGeometry(1, 1), 0.15, n++), 0xf6fbff, {
          pos: [x + (rnd() - 0.5) * 0.3, y - 0.02, z + (rnd() - 0.5) * 0.5],
          scale: [s * 1.4, 0.14 + rnd() * 0.08, s * 1.6],
        });
      }
    }
    group.add(rim.build());
  }

  // 桥
  for (const b of map.bridges) {
    const cx = (b.x0 + b.x1) / 2;
    const cz = (b.z0 + b.z1) / 2;
    const bed = map.terrainAt ? map.terrainAt(cx, cz) : 0;
    group.add(buildBridge(b, map.heightAt(cx, cz), bed));
  }

  // 硬地：木屋门前、广场上铺的石板（桥面已经单独画了）
  const paved = map.hardAreas.filter((r) => !map.bridges.includes(r));
  if (paved.length > 0) {
    const slabs = new MeshBuilder();
    const rnd = seeded(5);
    for (const r of paved) {
      const nx = Math.max(1, Math.round((r.x1 - r.x0) / 0.8));
      const nz = Math.max(1, Math.round((r.z1 - r.z0) / 0.8));
      const sx = (r.x1 - r.x0) / nx;
      const sz = (r.z1 - r.z0) / nz;
      for (let i = 0; i < nx; i++) {
        for (let j = 0; j < nz; j++) {
          const x = r.x0 + (i + 0.5) * sx;
          const z = r.z0 + (j + 0.5) * sz;
          slabs.add(new THREE.BoxGeometry(sx * 0.92, 0.08, sz * 0.92), rnd() < 0.5 ? 0x9aa1a8 : 0x878e96, {
            pos: [x, map.heightAt(x, z) + 0.02, z],
          });
        }
      }
    }
    group.add(slabs.build());
  }

  // 雪堆周围的浅蓝色圆圈，标出搓雪加速的范围；圆圈贴着地形起伏
  const ringMaterial = new THREE.MeshBasicMaterial({
    color: 0x58a6e0,
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
  });
  for (const p of map.snowPiles) {
    const segments = 64;
    const pts: number[] = [];
    const index: number[] = [];
    for (let i = 0; i <= segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      for (const r of [p.radius - 0.1, p.radius]) {
        const x = p.x + Math.cos(a) * r;
        const z = p.z + Math.sin(a) * r;
        pts.push(x, map.heightAt(x, z) + 0.05, z);
      }
      if (i < segments) index.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts), 3));
    geo.setIndex(index);
    group.add(new THREE.Mesh(geo, ringMaterial));
  }
  return group;
}

interface Built {
  group: THREE.Group;
  animators: ((time: number) => void)[];
  campfires: Vec3[];
}

function buildObstacles(map: MapDef, realLights: boolean): Built {
  const group = new THREE.Group();
  const animators: ((time: number) => void)[] = [];
  const campfires: Vec3[] = [];
  const plain = new MeshBuilder();
  let plainCount = 0;
  const trees: { x: number; y: number; z: number }[] = [];
  const roofs = map.obstacles.filter((o) => o.look === 'roof');
  const awnings = map.obstacles.filter((o) => o.look === 'awning');

  for (const o of map.obstacles) {
    if (o.look === 'foliage' || o.look === 'roof' || o.look === 'awning') continue;
    if (o.look === 'tree') {
      trees.push({ x: o.cx, y: o.y0, z: o.cz });
      continue;
    }
    let prop: { object: THREE.Object3D; animate?: (time: number) => void } | null = null;
    if (o.kind === 'box') {
      if (o.look === 'cabin') {
        const roof = roofs.find((r) => r.cx === o.cx && r.cz === o.cz);
        prop = buildCabin(o, roof ? roof.height : 1.3);
      } else if (o.look === 'snowwall') prop = buildSnowWall(o);
      else if (o.look === 'crate') prop = buildCrate(o);
      else if (o.look === 'fence') prop = buildFence(o);
      else if (o.look === 'gift') prop = buildGift(o);
      else if (o.look === 'stall') {
        const awning = awnings.find((a) => a.cx === o.cx && a.cz === o.cz);
        prop = buildStall(o, awning ? awning.height : STALL.awning);
      }
    } else if (o.look === 'xmastree') {
      const tree = buildXmasTree(o, XMAS_TREE.height);
      if (!realLights) tree.light.visible = false;
      prop = tree;
    } else if (o.look === 'igloo') prop = buildIgloo(o);
    else if (o.look === 'icespike') prop = buildIceSpike(o);
    else if (o.look === 'candy') prop = buildCandy(o);
    else if (o.look === 'campfire') {
      const fire = buildCampfire(o);
      if (!realLights) fire.light.visible = false;
      campfires.push({ x: o.cx, y: o.y0 + 0.5, z: o.cz });
      prop = fire;
    } else if (o.look === 'pile') prop = buildPile(o);
    else if (o.look === 'rock') prop = buildRock(o);
    else if (o.look === 'lamp') prop = buildLamp(o);

    if (prop) {
      prop.object.position.set(o.cx, o.y0, o.cz);
      group.add(prop.object);
      if (prop.animate) animators.push(prop.animate);
      continue;
    }
    // 没有指定外观的障碍物按碰撞形状原样画出来
    const geo =
      o.kind === 'box'
        ? new THREE.BoxGeometry(o.hx * 2, o.height + 1, o.hz * 2)
        : new THREE.CylinderGeometry(o.radius, o.radius, o.height + 1, 16);
    plain.add(geo, o.kind === 'box' ? 0x8195ad : 0x7a5a42, { pos: [o.cx, o.y0 + (o.height - 1) / 2, o.cz] });
    plainCount++;
  }
  if (plainCount > 0) group.add(plain.build());

  // 场外一圈装饰用的松林，离得越远越高大
  const rnd = seeded(2024);
  const outer: { x: number; y: number; z: number; scale: number }[] = [];
  for (let i = 0; i < 400 && outer.length < 70; i++) {
    const x = (rnd() * 2 - 1) * (map.halfX + 24);
    const z = (rnd() * 2 - 1) * (map.halfZ + 24);
    const outside = Math.max(Math.abs(x) - map.halfX, Math.abs(z) - map.halfZ);
    if (outside < 2.6 || map.groundAt(x, z) !== 'snow') continue;
    if (outer.some((t) => Math.hypot(t.x - x, t.z - z) < 3)) continue;
    outer.push({ x, y: map.heightAt(x, z), z, scale: 1 + outside * 0.035 + rnd() * 0.4 });
  }

  const pines = new THREE.InstancedMesh(pineGeometry(), litMaterial(), trees.length + outer.length);
  pines.castShadow = true;
  pines.receiveShadow = true;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const tint = new THREE.Color();
  [...trees.map((t) => ({ ...t, scale: 1 })), ...outer].forEach((t, i) => {
    q.setFromAxisAngle(up, rnd() * Math.PI * 2);
    // 场内的树大小固定，和碰撞形状保持一致；只让高度有一点变化
    const s = t.scale;
    m.compose(new THREE.Vector3(t.x, t.y - 0.1, t.z), q, new THREE.Vector3(s, s * (0.95 + rnd() * 0.12), s));
    pines.setMatrixAt(i, m);
    pines.setColorAt(i, tint.setScalar(0.88 + rnd() * 0.12));
  });
  pines.instanceMatrix.needsUpdate = true;
  group.add(pines);

  return { group, animators, campfires };
}

function buildSurroundings(map: MapDef): THREE.Group {
  const group = new THREE.Group();
  const rnd = seeded(99);

  // 场地四周的雪埂，标出边界
  const bank = new MeshBuilder();
  const lump = (x: number, z: number, i: number) => {
    const r = 1.5 + rnd() * 0.9;
    // 河道流出场外的地方不堆雪埂
    if (map.groundAt(x, z) === 'ice') return;
    bank.add(lumpy(new THREE.IcosahedronGeometry(1, 1), 0.14, i), 0xf2f8fd, {
      pos: [x, map.heightAt(x, z) - 0.15, z],
      scale: [r, 0.75 + rnd() * 0.5, r],
      tint: (_x, y) => (y < 0.25 ? 0xdbe8f4 : null),
    });
  };
  let n = 0;
  for (let x = -map.halfX - 1; x <= map.halfX + 1; x += 2.4) {
    lump(x + rnd() * 0.6, -map.halfZ - 1.5, n++);
    lump(x + rnd() * 0.6, map.halfZ + 1.5, n++);
  }
  for (let z = -map.halfZ + 1; z <= map.halfZ - 1; z += 2.4) {
    lump(-map.halfX - 1.5, z + rnd() * 0.6, n++);
    lump(map.halfX + 1.5, z + rnd() * 0.6, n++);
  }
  group.add(bank.build());

  // 远山
  const mountains = new MeshBuilder();
  const count = 13;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + rnd() * 0.3;
    const dist = 175 + rnd() * 55;
    const radius = 42 + rnd() * 38;
    const height = 34 + rnd() * 40;
    const snowLine = height * (0.42 + rnd() * 0.12);
    mountains.add(new THREE.ConeGeometry(radius, height, 5 + Math.floor(rnd() * 3), 3), 0x7f97b6, {
      pos: [Math.cos(a) * dist, height / 2 - 4, Math.sin(a) * dist],
      rot: [0, rnd() * Math.PI, 0],
      flat: true,
      tint: (_x, y) => (y > snowLine ? 0xf2f7fc : null),
    });
  }
  group.add(mountains.build(false));

  // 两队基地后方的队旗和装饰雪人，放在边界外，不影响走位
  for (const team of [0, 1] as const) {
    const side = team === 0 ? -1 : 1;
    const flag = buildFlag(TEAM_COLORS[team], -side);
    flag.position.set(side * (map.halfX + 0.6), map.heightAt(side * map.halfX, 0), 0);
    const snowman = buildDecorSnowman(TEAM_COLORS[team]);
    snowman.position.set(side * (map.halfX + 0.9), map.heightAt(side * map.halfX, 7), 7);
    snowman.rotation.y = (-side * Math.PI) / 2 + 0.3;
    group.add(flag, snowman);
  }
  return group;
}

function buildSnowfall(): { points: THREE.Points; update: (dt: number, camera: THREE.Camera) => void } {
  const pos = new Float32Array(SNOWFLAKES * 3);
  const speed = new Float32Array(SNOWFLAKES);
  const rnd = seeded(31);
  for (let i = 0; i < SNOWFLAKES; i++) {
    pos[i * 3] = (rnd() - 0.5) * SNOW_BOX.x;
    pos[i * 3 + 1] = rnd() * SNOW_BOX.y;
    pos[i * 3 + 2] = (rnd() - 0.5) * SNOW_BOX.z;
    speed[i] = 1.1 + rnd() * 1.3;
  }
  const attr = new THREE.BufferAttribute(pos, 3);
  attr.setUsage(THREE.DynamicDrawUsage);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', attr);
  const material = new THREE.PointsMaterial({
    color: 0xffffff,
    size: 0.11,
    sizeAttenuation: true,
    map: particleTexture(),
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
  });
  clampPointSize(material, 22);
  const points = new THREE.Points(geo, material);
  points.frustumCulled = false;
  let time = 0;
  const wrap = (v: number, size: number) => ((((v + size / 2) % size) + size) % size) - size / 2;
  return {
    points,
    update: (dt, camera) => {
      time += dt;
      // 雪花在一个跟着镜头走的盒子里循环，看上去就像整个场地都在下雪
      points.position.set(camera.position.x, 0, camera.position.z);
      for (let i = 0; i < SNOWFLAKES; i++) {
        const o = i * 3;
        pos[o] = wrap(pos[o]! + Math.sin(time * 0.7 + i) * 0.35 * dt + 0.5 * dt, SNOW_BOX.x);
        pos[o + 1] = pos[o + 1]! - speed[i]! * dt;
        if (pos[o + 1]! < 0) pos[o + 1]! += SNOW_BOX.y;
      }
      attr.needsUpdate = true;
    },
  };
}

/** 释放一组场景物体占用的显存；全局共用的材质和贴图不动 */
function disposeGroup(group: THREE.Object3D): void {
  group.traverse((o) => {
    if (o instanceof THREE.Sprite) {
      o.material.dispose();
      return;
    }
    if (!(o instanceof THREE.Mesh || o instanceof THREE.Points)) return;
    o.geometry.dispose();
    const materials: THREE.Material[] = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of materials) if (!m.userData.shared) m.dispose();
    if (o instanceof THREE.InstancedMesh) o.dispose();
  });
}

export function createScene(canvas: HTMLCanvasElement, highQuality: boolean): SceneView {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, highQuality ? 2 : 1.5));
  renderer.shadowMap.enabled = highQuality;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const background = new THREE.Color();
  const fog = new THREE.Fog(0xffffff, 60, 270);
  scene.background = background;
  scene.fog = fog;
  const sky = buildSky();
  const stars = buildStars();
  sky.add(stars);
  scene.add(sky);

  const hemi = new THREE.HemisphereLight(0xffffff, 0xffffff, 1);
  const sun = new THREE.DirectionalLight(0xffffff, 1);
  if (highQuality) {
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.06;
  }
  scene.add(hemi, sun, sun.target);

  const snowfall = buildSnowfall();
  scene.add(snowfall.points);

  const camera = new THREE.PerspectiveCamera(65, 1, 0.1, 500);
  camera.rotation.order = 'YXZ';

  const resize = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', resize);
  resize();

  let content: THREE.Group | null = null;
  let animators: ((time: number) => void)[] = [];

  const view: SceneView = {
    scene,
    camera,
    renderer,
    shadows: highQuality,
    campfires: [],
    brightness: 1,
    setMap(map) {
      if (content) {
        scene.remove(content);
        disposeGroup(content);
      }
      const look = THEMES[map.theme];
      const dir = new THREE.Vector3(...look.sunDir).normalize();
      background.setHex(look.skyHorizon);
      fog.color.setHex(look.fogColor);
      fog.near = look.fogNear;
      fog.far = look.fogFar;
      sky.material.uniforms.top!.value.setHex(look.skyTop);
      sky.material.uniforms.horizon!.value.setHex(look.skyHorizon);
      sky.material.uniforms.sunDir!.value.copy(dir);
      sky.material.uniforms.disc!.value.setHex(look.discColor);
      sky.material.uniforms.discSize!.value = look.discSize;
      stars.visible = look.stars;
      hemi.color.setHex(look.hemiSky);
      hemi.groundColor.setHex(look.hemiGround);
      hemi.intensity = look.hemiIntensity;
      sun.color.setHex(look.sunColor);
      sun.intensity = look.sunIntensity;
      sun.position.copy(dir).multiplyScalar(80);
      if (highQuality) {
        // 太阳越低，影子拉得越长，阴影相机要罩住的范围也越大
        const reach = Math.hypot(map.halfX, map.halfZ) + 10;
        const cam = sun.shadow.camera;
        cam.left = -reach;
        cam.right = reach;
        cam.top = reach;
        cam.bottom = -reach;
        cam.near = 10;
        cam.far = 80 + reach + 30;
        cam.updateProjectionMatrix();
      }
      view.brightness = map.theme === 'night' ? 0.62 : map.theme === 'dusk' ? 0.88 : 1;

      const obstacles = buildObstacles(map, highQuality);
      content = new THREE.Group();
      content.add(buildGround(map), buildGroundDetails(map), obstacles.group, buildSurroundings(map));
      scene.add(content);
      animators = obstacles.animators;
      view.campfires = obstacles.campfires;
    },
    update(dt, time) {
      sky.position.copy(camera.position);
      for (const animate of animators) animate(time);
      snowfall.update(dt, camera);
    },
  };
  return view;
}
