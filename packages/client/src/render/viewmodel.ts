import * as THREE from 'three';
import type { SpecialKind } from '@snowball/shared';

/*
 * 第一人称视角下看到的自己的双手。
 * 单独放在一个小场景里，用固定的镜头在主画面之上再画一遍：
 * 这样手不会穿进墙里，也不受主镜头视野大小的影响。
 */

const THROW_TIME = 0.42;
/** 手臂模型按真实尺寸建的，放在镜头前这么近的地方要缩小一半才不挡视野 */
const ARM_SCALE = 0.5;
const REST_DEPTH = 0.6;
const CAMERA_FOV = 52;
const SPECIAL_COLORS: Record<SpecialKind, number> = {
  ice: 0x8fd6ff,
  burst: 0xffb27a,
  sticky: 0xcfe36a,
  triple: 0xd9a8ff,
};

export interface ViewModelState {
  ammo: number;
  /** 蓄力进度 0–1，没有在蓄力为 -1 */
  charge: number;
  /** 正在搓雪、筑墙或救人：两只手在面前忙活 */
  busy: boolean;
  /** 扑倒、起身时手收到画面外 */
  lowered: boolean;
  /** 移动速度相对正常跑速的比例，用来让手随脚步晃动 */
  moving: number;
  special: SpecialKind | null;
  ballRadius: number;
}

function arm(jacket: THREE.Material, mitten: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const sleeve = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.42, 4, 10), jacket);
  sleeve.rotation.x = Math.PI / 2;
  sleeve.position.z = 0.3;
  const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.078, 0.028, 8, 14), mitten);
  cuff.position.z = 0.05;
  const hand = new THREE.Mesh(new THREE.SphereGeometry(0.095, 14, 10), mitten);
  hand.scale.set(1, 0.85, 1.15);
  hand.position.z = -0.04;
  const thumb = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 6), mitten);
  thumb.position.set(-0.08, 0.02, -0.03);
  g.add(sleeve, cuff, hand, thumb);
  return g;
}

export class ViewModel {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.02, 5);
  private readonly hemi = new THREE.HemisphereLight(0xffffff, 0x9fb4d0, 1.9);
  private readonly sun = new THREE.DirectionalLight(0xfff2dd, 1.6);
  private readonly right: THREE.Group;
  private readonly left: THREE.Group;
  private readonly ball: THREE.Mesh;
  private readonly ballMaterial = new THREE.MeshLambertMaterial({ color: 0xf6fbff });
  private throwTimer = 0;
  private bob = 0;
  private lower = 0;
  private busy = 0;
  private chargeShown = 0;

  constructor(jacketColor: number) {
    const jacket = new THREE.MeshLambertMaterial({ color: jacketColor });
    const mitten = new THREE.MeshLambertMaterial({ color: 0xfff3dc });
    this.right = arm(jacket, mitten);
    this.left = arm(jacket, mitten);
    this.resize(1.78);
    this.ball = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), this.ballMaterial);
    this.right.add(this.ball);
    this.sun.position.set(-0.5, 1, 0.6);
    this.scene.add(this.hemi, this.sun, this.right, this.left);
  }

  /** brightness 是当前地图天色的亮度，夜里手也要暗一些才不突兀 */
  setBrightness(brightness: number): void {
    this.hemi.intensity = 1.9 * brightness;
    this.sun.intensity = 1.6 * brightness;
  }

  /** 竖屏时画面很窄，手要再缩小一些，不然一只手就占了半个屏幕 */
  private resize(aspect: number): void {
    const k = ARM_SCALE * Math.min(1, Math.max(0.5, aspect / 1.2));
    this.right.scale.setScalar(k);
    this.left.scale.set(-k, k, k);
  }

  playThrow(): void {
    this.throwTimer = THROW_TIME;
  }

  update(dt: number, time: number, s: ViewModelState, aspect: number): void {
    if (this.camera.aspect !== aspect) {
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
      this.resize(aspect);
    }
    const ease = 1 - Math.exp(-dt * 14);
    this.throwTimer = Math.max(0, this.throwTimer - dt);
    this.bob += dt * (4 + 7 * s.moving);
    this.lower += ((s.lowered ? 1 : 0) - this.lower) * ease;
    this.busy += ((s.busy ? 1 : 0) - this.busy) * ease;
    const charge = Math.max(0, s.charge);
    this.chargeShown += (charge - this.chargeShown) * (1 - Math.exp(-dt * 20));
    const c = this.chargeShown;

    const sway = Math.sin(this.bob) * 0.012 * (0.3 + s.moving);
    const lift = Math.abs(Math.cos(this.bob)) * 0.014 * s.moving;
    // 窄屏（竖着拿手机）时把手往中间收，免得跑出画面
    const halfWidth = REST_DEPTH * Math.tan((CAMERA_FOV * Math.PI) / 360) * aspect;
    const side = Math.min(0.29, halfWidth * 0.6);

    // 右手：平时托着雪球在右下角；蓄力时举到耳边往后拉；出手时向前甩出去再收回来
    let rx = side + sway;
    let ry = -0.22 + lift - this.lower * 0.5;
    let rz = -REST_DEPTH;
    let pitch = 0.45;
    let yaw = 0.2;
    if (this.throwTimer > 0) {
      const t = 1 - this.throwTimer / THROW_TIME;
      if (t < 0.3) {
        // 甩出去
        const k = t / 0.3;
        rx += 0.04 * (1 - k) - 0.1 * k;
        ry += 0.13 * (1 - k) + 0.1 * k;
        rz += 0.07 * (1 - k) - 0.3 * k;
        pitch = -0.5 + 1.4 * k;
      } else {
        // 手落下去，再托着下一个雪球抬上来
        const k = (t - 0.3) / 0.7;
        const dip = Math.sin(k * Math.PI);
        rx -= 0.1 * (1 - k);
        ry += 0.1 * (1 - k) - 0.3 * dip;
        rz -= 0.3 * (1 - k);
        pitch = 0.9 * (1 - k) + 0.45 * k;
      }
    } else if (c > 0.001) {
      const shake = c >= 0.98 ? Math.sin(time * 55) * 0.004 : 0;
      rx += 0.04 * c + shake;
      ry += 0.13 * c + shake;
      rz += 0.07 * c;
      pitch = 0.45 - 0.95 * c;
      yaw = 0.2 - 0.1 * c;
    }

    // 两只手在面前忙活（搓雪、筑墙、救人）
    const dig = Math.sin(time * 15);
    const bx = Math.min(0.09, side * 0.6);
    const by = -0.17 + dig * 0.025;
    const bz = -0.5;
    const b = this.busy;
    this.right.position.set(rx + (bx - rx) * b, ry + (by - ry) * b, rz + (bz - rz) * b);
    this.right.rotation.set(pitch + (0.9 - pitch) * b, yaw + (-0.4 - yaw) * b, 0);

    // 左手：平时在画面外，忙活时伸进来；蓄力时抬起来指向前方帮助瞄准
    const aim = this.throwTimer > 0 ? 0 : c;
    const lx = -side - 0.06 + aim * 0.08;
    const ly = -0.5 + aim * 0.3 - this.lower * 0.3;
    const lz = -0.55 - aim * 0.1;
    this.left.position.set(lx + (-bx - lx) * b, ly + (-0.17 - dig * 0.025 - ly) * b, lz + (bz - lz) * b);
    this.left.rotation.set(0.45 + (0.9 - 0.45) * b - aim * 0.3, -0.2 + (0.4 + 0.2) * b, 0);

    // 出手后的头一小段，雪球已经飞出去了，手里是空的
    const justThrown = this.throwTimer > THROW_TIME * 0.55;
    this.ball.visible = s.ammo > 0 && !justThrown && this.busy < 0.5;
    const r = s.ballRadius * 0.62 * (s.special === 'burst' ? 1.3 : 1) * (1 + c * 0.12);
    this.ball.scale.setScalar(r);
    this.ball.position.set(-0.01, 0.07 + r * 0.5, -0.06);
    this.ballMaterial.color.setHex(s.special ? SPECIAL_COLORS[s.special] : 0xf6fbff);
    this.ballMaterial.emissive.setHex(s.special ? SPECIAL_COLORS[s.special] : 0x000000);
    this.ballMaterial.emissiveIntensity = s.special ? 0.3 : 0;
  }

  /** 在已经画好的主画面上再画双手：只清深度，不清颜色 */
  render(renderer: THREE.WebGLRenderer): void {
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
    renderer.autoClear = autoClear;
  }
}
