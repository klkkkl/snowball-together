import * as THREE from 'three';
import type { BallKind, MapDef, SimBall, Vec3 } from '@snowball/shared';
import { clampPointSize, particleTexture } from './particle.ts';
import { makeBlobShadow, placeShadow } from './scene.ts';

const MAX_BALLS = 48;
const MAX_PREVIEW_DOTS = 28;
const MAX_PARTICLES = 480;
const MAX_SPLATS = 24;
const PARTICLE_GRAVITY = 14;
const SPLAT_LIFE = 4;
const HIDDEN_Y = -1000;
const MAX_RINGS = 6;
const RING_LIFE = 0.45;
/** 离镜头这么近的轨迹点不画：第一人称时它们会糊在准星上 */
const PREVIEW_MIN_DISTANCE = 2.4;

/** 特殊雪球的颜色和相对普通雪球的大小 */
const BALL_LOOK: Record<BallKind, { color: number; scale: number }> = {
  normal: { color: 0xffffff, scale: 1 },
  ice: { color: 0x8fd6ff, scale: 1 },
  burst: { color: 0xffb27a, scale: 1.35 },
  sticky: { color: 0xcfe36a, scale: 1.1 },
};

/** 雪球、轨迹预览、命中雪雾和地面雪渍。全部使用预先分配的对象池。 */
export class Effects {
  private map: MapDef;
  private readonly balls: THREE.Mesh[] = [];
  private readonly ballMaterials: Record<BallKind, THREE.MeshLambertMaterial>;
  private readonly rings: { mesh: THREE.Mesh; material: THREE.MeshBasicMaterial; life: number; radius: number }[] = [];
  private nextRing = 0;
  private readonly ballShadows: THREE.Mesh[] = [];
  private readonly dots: THREE.Mesh[] = [];
  private readonly splats: { mesh: THREE.Mesh; material: THREE.MeshBasicMaterial; life: number }[] = [];
  private nextSplat = 0;

  private readonly particlePos = new Float32Array(MAX_PARTICLES * 3);
  private readonly particleVel = new Float32Array(MAX_PARTICLES * 3);
  private readonly particleLife = new Float32Array(MAX_PARTICLES);
  private readonly particleAttr: THREE.BufferAttribute;
  private nextParticle = 0;

  constructor(scene: THREE.Scene, map: MapDef) {
    this.map = map;
    const ballGeo = new THREE.SphereGeometry(1, 14, 10);
    const material = (kind: BallKind) =>
      new THREE.MeshLambertMaterial({
        color: BALL_LOOK[kind].color,
        emissive: kind === 'normal' ? 0x000000 : BALL_LOOK[kind].color,
        emissiveIntensity: 0.35,
      });
    this.ballMaterials = {
      normal: material('normal'),
      ice: material('ice'),
      burst: material('burst'),
      sticky: material('sticky'),
    };
    for (let i = 0; i < MAX_BALLS; i++) {
      const ball = new THREE.Mesh(ballGeo, this.ballMaterials.normal);
      const shadow = makeBlobShadow(1);
      ball.visible = false;
      shadow.visible = false;
      scene.add(ball, shadow);
      this.balls.push(ball);
      this.ballShadows.push(shadow);
    }

    const dotGeo = new THREE.SphereGeometry(0.07, 8, 6);
    for (let i = 0; i < MAX_PREVIEW_DOTS; i++) {
      const material = new THREE.MeshBasicMaterial({ color: 0xff7a2f, transparent: true });
      const dot = new THREE.Mesh(dotGeo, material);
      dot.visible = false;
      scene.add(dot);
      this.dots.push(dot);
    }

    const splatGeo = new THREE.CircleGeometry(1, 16).rotateX(-Math.PI / 2);
    for (let i = 0; i < MAX_SPLATS; i++) {
      const material = new THREE.MeshBasicMaterial({
        color: 0xa9c1d9,
        transparent: true,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(splatGeo, material);
      mesh.visible = false;
      scene.add(mesh);
      this.splats.push({ mesh, material, life: 0 });
    }

    // 雪崩球炸开时向外扩散的一圈雪雾
    const ringGeo = new THREE.SphereGeometry(1, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2);
    for (let i = 0; i < MAX_RINGS; i++) {
      const ringMaterial = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(ringGeo, ringMaterial);
      mesh.visible = false;
      scene.add(mesh);
      this.rings.push({ mesh, material: ringMaterial, life: 0, radius: 1 });
    }

    this.particlePos.fill(HIDDEN_Y);
    this.particleAttr = new THREE.BufferAttribute(this.particlePos, 3);
    this.particleAttr.setUsage(THREE.DynamicDrawUsage);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', this.particleAttr);
    const particleMaterial = new THREE.PointsMaterial({
      color: 0xffffff,
      size: 0.16,
      sizeAttenuation: true,
      map: particleTexture(),
      alphaTest: 0.4,
    });
    clampPointSize(particleMaterial, 90);
    const points = new THREE.Points(geo, particleMaterial);
    points.frustumCulled = false;
    scene.add(points);
  }

  /** 换地图后，假阴影和雪渍要贴着新地图的地面 */
  setMap(map: MapDef): void {
    this.map = map;
    for (const s of this.splats) {
      s.life = 0;
      s.mesh.visible = false;
    }
  }

  syncBalls(balls: readonly SimBall[], alpha: number, radius: number): void {
    for (let i = 0; i < MAX_BALLS; i++) {
      const mesh = this.balls[i]!;
      const shadow = this.ballShadows[i]!;
      const b = balls[i];
      mesh.visible = shadow.visible = b !== undefined;
      if (!b) continue;
      const x = b.prevX + (b.x - b.prevX) * alpha;
      const y = b.prevY + (b.y - b.prevY) * alpha;
      const z = b.prevZ + (b.z - b.prevZ) * alpha;
      const look = BALL_LOOK[b.kind];
      mesh.material = this.ballMaterials[b.kind];
      mesh.position.set(x, y, z);
      mesh.scale.setScalar(radius * look.scale);
      shadow.scale.setScalar(radius * 1.3 * look.scale);
      // 特殊雪球身后拖一点雪雾，飞行中就能认出来
      if (b.kind !== 'normal' && Math.random() < 0.6) this.burst(x, y, z, 1, 0.5);
      placeShadow(shadow, x, z, this.map);
    }
  }

  /** 只显示轨迹的前一部分（fraction），落点仍需玩家自己判断。eye 是镜头位置，太靠近它的点不画 */
  showPreview(points: readonly Vec3[] | null, fraction: number, eye?: Vec3): void {
    const last = points ? Math.max(1, Math.floor((points.length - 1) * fraction)) : 0;
    // 轨迹点比圆点多时隔点取样
    const stride = Math.max(1, Math.ceil(last / MAX_PREVIEW_DOTS));
    for (let i = 0; i < MAX_PREVIEW_DOTS; i++) {
      const dot = this.dots[i]!;
      const idx = (i + 1) * stride;
      const p = points && idx <= last ? points[idx] : undefined;
      const tooNear = p && eye && Math.hypot(p.x - eye.x, p.y - eye.y, p.z - eye.z) < PREVIEW_MIN_DISTANCE;
      dot.visible = p !== undefined && !tooNear;
      if (!p) continue;
      dot.position.set(p.x, p.y, p.z);
      (dot.material as THREE.MeshBasicMaterial).opacity = 1 - (idx / last) * 0.75;
    }
  }

  burst(x: number, y: number, z: number, count: number, speed: number): void {
    for (let n = 0; n < count; n++) {
      const i = this.nextParticle;
      this.nextParticle = (i + 1) % MAX_PARTICLES;
      const a = Math.random() * Math.PI * 2;
      const up = Math.random();
      const s = speed * (0.4 + Math.random() * 0.6);
      this.particlePos[i * 3] = x;
      this.particlePos[i * 3 + 1] = y;
      this.particlePos[i * 3 + 2] = z;
      this.particleVel[i * 3] = Math.cos(a) * s * (1 - up * 0.5);
      this.particleVel[i * 3 + 1] = s * (0.3 + up);
      this.particleVel[i * 3 + 2] = Math.sin(a) * s * (1 - up * 0.5);
      this.particleLife[i] = 0.35 + Math.random() * 0.3;
    }
  }

  /** 以 (x, y, z) 为中心、向外扩散到 radius 的半球形雪雾 */
  ring(x: number, y: number, z: number, radius: number): void {
    const r = this.rings[this.nextRing]!;
    this.nextRing = (this.nextRing + 1) % MAX_RINGS;
    r.life = RING_LIFE;
    r.radius = radius;
    r.mesh.visible = true;
    r.mesh.position.set(x, Math.max(y - 0.2, this.map.heightAt(x, z)), z);
  }

  splat(x: number, z: number, radius: number): void {
    const s = this.splats[this.nextSplat]!;
    this.nextSplat = (this.nextSplat + 1) % MAX_SPLATS;
    s.life = SPLAT_LIFE;
    s.mesh.visible = true;
    s.mesh.scale.setScalar(radius);
    s.mesh.position.set(x, this.map.heightAt(x, z) + 0.02, z);
  }

  update(dt: number): void {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (this.particleLife[i]! <= 0) continue;
      this.particleLife[i]! -= dt;
      const o = i * 3;
      if (this.particleLife[i]! <= 0) {
        this.particlePos[o + 1] = HIDDEN_Y;
        continue;
      }
      this.particleVel[o + 1]! -= PARTICLE_GRAVITY * dt;
      this.particlePos[o]! += this.particleVel[o]! * dt;
      this.particlePos[o + 1]! += this.particleVel[o + 1]! * dt;
      this.particlePos[o + 2]! += this.particleVel[o + 2]! * dt;
    }
    this.particleAttr.needsUpdate = true;

    for (const s of this.splats) {
      if (s.life <= 0) continue;
      s.life -= dt;
      s.mesh.visible = s.life > 0;
      s.material.opacity = Math.min(1, s.life) * 0.8;
    }

    for (const r of this.rings) {
      if (r.life <= 0) continue;
      r.life -= dt;
      r.mesh.visible = r.life > 0;
      const t = 1 - Math.max(0, r.life) / RING_LIFE;
      r.mesh.scale.setScalar(r.radius * (0.25 + 0.75 * Math.sqrt(t)));
      r.material.opacity = 0.5 * (1 - t);
    }
  }
}
