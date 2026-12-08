import * as THREE from 'three';
import { angleDiff, clamp, yawToward } from '@snowball/shared';
import type { Actor, GameConfig, MapDef, SpecialKind } from '@snowball/shared';
import { makeBlobShadow, placeShadow, TEAM_COLORS } from './scene.ts';

/*
 * Q 版角色：约 2.5 头身，圆滚滚的羽绒服、毛线帽、围巾、连指手套和雪地靴。
 * 没有骨骼，四肢是挂在关节位置的独立零件，所有动作都由对局状态实时算出来。
 * 朝向约定与模拟一致：角色面朝 -Z。
 */

const SKIN = 0xffd9b8;
const WHITE = new THREE.Color(0xffffff);
const STICKY = new THREE.Color(0xcfe36a);
/** 手里特殊雪球的颜色 */
const SPECIAL_COLORS: Record<SpecialKind, number> = {
  ice: 0x8fd6ff,
  burst: 0xffb27a,
  sticky: 0xcfe36a,
  triple: 0xd9a8ff,
};
/** 第一人称时用它替换自己身上的材质：画面里看不见，但仍然会投下影子 */
const invisible = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
const HIP_Y = 0.36;
const THROW_TIME = 0.24;
const HIT_TIME = 0.28;
const POP_TIME = 0.45;

const geo = {
  sphere: new THREE.SphereGeometry(1, 16, 12),
  sphereLow: new THREE.SphereGeometry(1, 10, 8),
  leg: new THREE.CapsuleGeometry(0.105, 0.13, 4, 8),
  arm: new THREE.CapsuleGeometry(0.095, 0.2, 4, 8),
  hatDome: new THREE.SphereGeometry(0.318, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.54),
  ring: new THREE.TorusGeometry(1, 0.26, 8, 18),
  cone: new THREE.ConeGeometry(1, 1, 8),
  stick: new THREE.CylinderGeometry(0.02, 0.025, 1, 5),
  box: new THREE.BoxGeometry(1, 1, 1),
};

const shared = {
  skin: new THREE.MeshLambertMaterial({ color: SKIN }),
  dark: new THREE.MeshLambertMaterial({ color: 0x2b2f3a }),
  boot: new THREE.MeshLambertMaterial({ color: 0x5a3d28 }),
  cheek: new THREE.MeshLambertMaterial({ color: 0xff9d8a }),
  snow: new THREE.MeshLambertMaterial({ color: 0xf6fbff }),
  carrot: new THREE.MeshLambertMaterial({ color: 0xff8a1f }),
  wood: new THREE.MeshLambertMaterial({ color: 0x5a3d28 }),
  mitten: new THREE.MeshLambertMaterial({ color: 0xfff3dc }),
};

function part(
  parent: THREE.Object3D,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  pos: [number, number, number],
  scale: [number, number, number] | number = 1,
): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(...pos);
  if (typeof scale === 'number') mesh.scale.setScalar(scale);
  else mesh.scale.set(...scale);
  parent.add(mesh);
  return mesh;
}

function group(parent: THREE.Object3D, pos: [number, number, number]): THREE.Group {
  const g = new THREE.Group();
  g.position.set(...pos);
  parent.add(g);
  return g;
}

/** 帽子：红队是带绒球的毛线帽，蓝队是带两只圆耳朵的小熊帽。除了颜色，轮廓也不一样，照顾色觉障碍玩家。 */
function buildHat(parent: THREE.Object3D, team: number, material: THREE.Material): void {
  part(parent, geo.hatDome, material, [0, 0.03, 0]);
  part(parent, geo.ring, shared.mitten, [0, 0.06, 0], [0.3, 0.3, 0.22]).rotation.x = Math.PI / 2;
  if (team === 0) {
    part(parent, geo.sphereLow, shared.mitten, [0, 0.38, 0.02], 0.11);
  } else {
    part(parent, geo.sphereLow, material, [-0.2, 0.3, 0], [0.1, 0.1, 0.07]);
    part(parent, geo.sphereLow, material, [0.2, 0.3, 0], [0.1, 0.1, 0.07]);
  }
}

export function makeLabel(name: string, team: number): { sprite: THREE.Sprite; draw: (freeze: number) => void } {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 80;
  const ctx = canvas.getContext('2d')!;
  const texture = new THREE.CanvasTexture(canvas);
  const color = `#${TEAM_COLORS[team === 0 ? 0 : 1].toString(16).padStart(6, '0')}`;
  const draw = (freeze: number) => {
    ctx.clearRect(0, 0, 256, 80);
    ctx.font = 'bold 34px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 7;
    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.strokeText(name, 128, 28);
    ctx.fillStyle = color;
    ctx.fillText(name, 128, 28);
    // 冻结值条
    ctx.fillStyle = 'rgba(29,43,58,0.55)';
    ctx.beginPath();
    ctx.roundRect(48, 56, 160, 14, 7);
    ctx.fill();
    if (freeze > 0) {
      ctx.fillStyle = '#eaf6ff';
      ctx.beginPath();
      ctx.roundRect(50, 58, Math.max(10, 156 * freeze), 10, 5);
      ctx.fill();
    }
    texture.needsUpdate = true;
  };
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }));
  sprite.scale.set(1.5, 0.47, 1);
  return { sprite, draw };
}

export interface CharacterFrame {
  /** 这一帧脚刚好落地，用来播放脚步声 */
  stepped: boolean;
  x: number;
  y: number;
  z: number;
}

export class CharacterView {
  readonly root = new THREE.Group();
  private readonly pose: THREE.Group;
  private readonly body: THREE.Group;
  private readonly torso: THREE.Group;
  private readonly head: THREE.Group;
  private readonly legL: THREE.Group;
  private readonly legR: THREE.Group;
  private readonly armL: THREE.Group;
  private readonly armR: THREE.Group;
  private readonly handBall: THREE.Mesh;
  private readonly snowLumps: THREE.Mesh[] = [];
  private readonly snowman: THREE.Group;
  private readonly shield: THREE.Mesh;
  private readonly shieldMaterial: THREE.MeshBasicMaterial;
  private readonly jacket: THREE.MeshLambertMaterial;
  private readonly hat: THREE.MeshLambertMaterial;
  private readonly ballMaterial = new THREE.MeshLambertMaterial({ color: 0xf6fbff });
  private readonly bodyMeshes: { mesh: THREE.Mesh; material: THREE.Material | THREE.Material[] }[] = [];
  private hidden = false;
  private readonly jacketBase: THREE.Color;
  private readonly hatBase: THREE.Color;
  private readonly label: ReturnType<typeof makeLabel> | null;
  private readonly blob: THREE.Mesh | null;

  private walkPhase = 0;
  private throwTimer = 0;
  private hitTimer = 0;
  private popTimer = 0;
  private tilt = 0;
  private crouch = 0;
  private wasSnowman = false;
  private labelFreeze = -1;
  private x = 0;
  private y = 0;
  private z = 0;

  constructor(scene: THREE.Scene, actor: Actor, isLocal: boolean, shadows: boolean) {
    const team = actor.team === 0 ? 0 : 1;
    this.jacketBase = new THREE.Color(TEAM_COLORS[team]).offsetHSL((actor.id % 3) * 0.012 - 0.012, 0, 0);
    this.hatBase = this.jacketBase.clone().offsetHSL(0, 0, -0.1);
    this.jacket = new THREE.MeshLambertMaterial({ color: this.jacketBase });
    this.hat = new THREE.MeshLambertMaterial({ color: this.hatBase });
    // 自己的围巾是黄色的，在一群角色里一眼能找到
    const scarf = new THREE.MeshLambertMaterial({ color: isLocal ? 0xffd23f : team === 0 ? 0xfff0c9 : 0xc9ecff });

    this.pose = group(this.root, [0, 0, 0]);
    this.body = group(this.pose, [0, 0, 0]);

    this.legL = group(this.body, [-0.14, HIP_Y, 0]);
    this.legR = group(this.body, [0.14, HIP_Y, 0]);
    for (const leg of [this.legL, this.legR]) {
      part(leg, geo.leg, shared.dark, [0, -0.13, 0]);
      part(leg, geo.sphereLow, shared.boot, [0, -0.28, -0.035], [0.125, 0.085, 0.17]);
    }

    this.torso = group(this.body, [0, HIP_Y, 0]);
    part(this.torso, geo.sphere, this.jacket, [0, 0.3, 0], [0.37, 0.36, 0.33]);
    part(this.torso, geo.ring, this.hat, [0, 0.03, 0], [0.27, 0.27, 0.2]).rotation.x = Math.PI / 2;
    part(this.torso, geo.ring, scarf, [0, 0.64, 0], [0.19, 0.19, 0.3]).rotation.x = Math.PI / 2;
    part(this.torso, geo.box, scarf, [0.13, 0.47, 0.2], [0.11, 0.32, 0.05]).rotation.x = -0.25;

    this.armL = group(this.torso, [-0.35, 0.5, 0]);
    this.armR = group(this.torso, [0.35, 0.5, 0]);
    for (const arm of [this.armL, this.armR]) {
      part(arm, geo.arm, this.jacket, [0, -0.17, 0]);
      part(arm, geo.sphereLow, shared.mitten, [0, -0.38, 0], 0.115);
    }
    this.handBall = part(this.armR, geo.sphereLow, this.ballMaterial, [0, -0.5, -0.06], 0.16);

    this.head = group(this.torso, [0, 0.92, 0]);
    part(this.head, geo.sphere, shared.skin, [0, 0, 0], 0.3);
    for (const sx of [-1, 1]) {
      part(this.head, geo.sphereLow, shared.dark, [sx * 0.11, 0.02, -0.268], [0.042, 0.058, 0.03]);
      part(this.head, geo.sphereLow, shared.cheek, [sx * 0.19, -0.075, -0.225], [0.055, 0.04, 0.03]);
    }
    buildHat(this.head, team, this.hat);

    // 身上的积雪：随冻结值变大
    this.snowLumps.push(
      part(this.head, geo.sphereLow, shared.snow, [0.04, 0.33, 0.03], [0.2, 0.09, 0.2]),
      part(this.torso, geo.sphereLow, shared.snow, [-0.27, 0.56, 0.02], [0.15, 0.08, 0.15]),
      part(this.torso, geo.sphereLow, shared.snow, [0.27, 0.56, 0.02], [0.15, 0.08, 0.15]),
      part(this.torso, geo.sphereLow, shared.snow, [0, 0.25, -0.3], [0.2, 0.2, 0.08]),
    );

    this.body.traverse((o) => {
      if (o instanceof THREE.Mesh) this.bodyMeshes.push({ mesh: o, material: o.material });
    });

    this.snowman = this.buildSnowman(team, scarf);
    this.pose.add(this.snowman);

    this.shieldMaterial = new THREE.MeshBasicMaterial({
      color: 0xfff2b0,
      transparent: true,
      opacity: 0.2,
      depthWrite: false,
    });
    this.shield = part(this.root, geo.sphere, this.shieldMaterial, [0, 0.85, 0], [0.8, 1.05, 0.8]);

    this.label = isLocal ? null : makeLabel(actor.name, team);
    if (this.label) {
      this.label.sprite.position.y = 2.15;
      this.root.add(this.label.sprite);
    }

    if (shadows) {
      this.root.traverse((o) => {
        if (o instanceof THREE.Mesh && o !== this.shield) o.castShadow = true;
      });
      this.blob = null;
    } else {
      this.blob = makeBlobShadow(0.45);
      scene.add(this.blob);
    }
    scene.add(this.root);
  }

  private buildSnowman(team: number, scarf: THREE.Material): THREE.Group {
    const g = new THREE.Group();
    part(g, geo.sphere, shared.snow, [0, 0.43, 0], [0.5, 0.45, 0.5]);
    part(g, geo.sphere, shared.snow, [0, 1, 0], 0.37);
    const head = group(g, [0, 1.46, 0]);
    part(head, geo.sphere, shared.snow, [0, 0, 0], 0.28);
    const nose = part(head, geo.cone, shared.carrot, [0, -0.01, -0.38], [0.05, 0.26, 0.05]);
    nose.rotation.x = -Math.PI / 2;
    for (const sx of [-1, 1]) {
      part(head, geo.sphereLow, shared.dark, [sx * 0.1, 0.08, -0.25], 0.035);
      const arm = part(g, geo.stick, shared.wood, [sx * 0.55, 1.12, 0], [1, 0.62, 1]);
      arm.rotation.z = sx * -1.05;
    }
    for (const y of [0.88, 1.06]) part(g, geo.sphereLow, shared.dark, [0, y, -0.35], 0.035);
    part(g, geo.ring, scarf, [0, 1.25, 0], [0.24, 0.24, 0.3]).rotation.x = Math.PI / 2;
    // 变成雪人后仍然戴着原来的帽子，看得出是哪一队的谁
    const hat = group(head, [0, -0.03, 0]);
    hat.scale.setScalar(0.94);
    buildHat(hat, team, this.hat);
    g.visible = false;
    return g;
  }

  playThrow(): void {
    this.throwTimer = THROW_TIME;
  }

  /** 第一人称时把自己的身体藏起来（影子保留）；变成雪人后镜头会拉远，这时要重新显示 */
  setHidden(hidden: boolean): void {
    if (hidden === this.hidden) return;
    this.hidden = hidden;
    for (const { mesh, material } of this.bodyMeshes) mesh.material = hidden ? invisible : material;
  }

  playHit(): void {
    this.hitTimer = HIT_TIME;
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.root);
    if (this.blob) scene.remove(this.blob);
    this.jacket.dispose();
    this.hat.dispose();
    this.ballMaterial.dispose();
    this.shieldMaterial.dispose();
    if (this.label) {
      this.label.sprite.material.map?.dispose();
      this.label.sprite.material.dispose();
    }
  }

  update(
    actor: Actor,
    alpha: number,
    dt: number,
    time: number,
    lookYaw: number | null,
    cfg: GameConfig,
    map: MapDef,
  ): CharacterFrame {
    const s = actor.state;
    const p = actor.prev;
    const teleported = Math.hypot(s.x - p.x, s.z - p.z) > 3;
    const k = teleported ? 1 : alpha;
    this.x = p.x + (s.x - p.x) * k;
    this.y = p.y + (s.y - p.y) * k;
    this.z = p.z + (s.z - p.z) * k;
    this.root.position.set(this.x, this.y, this.z);

    const isSnowman = actor.snowmanTime > 0;
    const diving = s.action === 'dodging' || s.action === 'recovering';
    let yaw = lookYaw ?? p.yaw + angleDiff(p.yaw, s.yaw) * k;
    if (diving && !isSnowman) yaw = yawToward(s.dodgeDirX, s.dodgeDirZ);
    this.root.rotation.y = yaw;

    if (isSnowman !== this.wasSnowman) {
      this.wasSnowman = isSnowman;
      this.popTimer = POP_TIME;
      this.body.visible = !isSnowman;
      this.snowman.visible = isSnowman;
    }
    this.throwTimer = Math.max(0, this.throwTimer - dt);
    this.hitTimer = Math.max(0, this.hitTimer - dt);
    this.popTimer = Math.max(0, this.popTimer - dt);

    const ease = 1 - Math.exp(-dt * 16);
    const pop = this.popTimer > 0 ? Math.sin((1 - this.popTimer / POP_TIME) * Math.PI) * 0.28 : 0;
    let stepped = false;

    if (isSnowman) {
      this.pose.rotation.set(0, 0, Math.sin(time * 9 + actor.id) * 0.06);
      this.pose.position.y = 0;
      this.pose.scale.set(1 + pop, 1 - pop * 0.5, 1 + pop);
    } else {
      const speed = Math.hypot(s.vx, s.vz);
      const moveFrac = clamp(speed / cfg.moveSpeed, 0, 1.2);
      // 筑墙和救人时的姿势和搓雪一样：蹲下来两只手忙活
      const scooping = s.action === 'scooping' || actor.channel !== null;
      const before = Math.floor(this.walkPhase / Math.PI);
      this.walkPhase += speed * dt * 2.9;
      stepped = !diving && moveFrac > 0.25 && Math.floor(this.walkPhase / Math.PI) !== before;
      const swing = Math.sin(this.walkPhase) * Math.min(1, moveFrac);

      this.tilt += ((s.action === 'dodging' ? -1.3 : s.action === 'recovering' ? -0.55 : 0) - this.tilt) * ease;
      this.crouch += ((scooping ? 1 : 0) - this.crouch) * ease;
      const hit = this.hitTimer / HIT_TIME;
      const charge = s.charging && cfg.maxChargeTime > 0 ? s.chargeTime / cfg.maxChargeTime : 0;
      const throwing = this.throwTimer > 0 ? 1 - this.throwTimer / THROW_TIME : -1;

      this.pose.rotation.set(this.tilt, 0, 0);
      this.pose.position.y = Math.abs(Math.sin(this.walkPhase)) * 0.045 * moveFrac - this.crouch * 0.13 - this.tilt * 0.12;
      this.pose.scale.set(1 + hit * 0.12 + pop, 1 - hit * 0.12 + pop, 1 + hit * 0.12 + pop);

      this.legL.rotation.x = swing * 0.95 + this.crouch * 0.5;
      this.legR.rotation.x = -swing * 0.95 - this.crouch * 0.35;

      let twist = -0.4 * charge;
      let armR = -swing * 0.7;
      let armL = swing * 0.7;
      if (scooping) {
        // 弯腰，两只手在地上来回扒雪
        armR = 1 + Math.sin(time * 15) * 0.35;
        armL = 1 - Math.sin(time * 15) * 0.35;
      } else if (diving) {
        armR = armL = 2.7;
      } else if (throwing >= 0) {
        // 手臂从身后甩到身前
        const t = 1 - (1 - throwing) * (1 - throwing);
        armR = -2.8 + t * 4.3;
        twist = -0.4 + t * 0.85;
        armL = 0.6 - t * 1.1;
      } else if (charge > 0 || s.charging) {
        // 蓄力：右手举到身后，左手指向前方
        armR = -0.5 - 2.3 * charge;
        armL = 1.25;
      }
      this.armR.rotation.x += (armR - this.armR.rotation.x) * (throwing >= 0 ? 1 : ease);
      this.armL.rotation.x += (armL - this.armL.rotation.x) * ease;
      this.torso.rotation.set(-0.75 * this.crouch + hit * 0.4, twist, 0);
      this.torso.scale.y = 1 + Math.sin(time * 2.4 + actor.id) * 0.015;
      this.head.rotation.x = clamp(s.pitch * 0.5, -0.4, 0.5) + this.crouch * 0.5;

      this.handBall.visible = s.ammo > 0 && !diving && !scooping && throwing < 0;
      this.handBall.scale.setScalar(cfg.snowballRadius * (0.8 + charge * 0.3) * (actor.special === 'burst' ? 1.3 : 1));
      this.ballMaterial.color.setHex(actor.special ? SPECIAL_COLORS[actor.special] : 0xf6fbff);

      const frozen = clamp(actor.freeze / cfg.freezeMax, 0, 1);
      this.jacket.color.lerpColors(this.jacketBase, WHITE, frozen * 0.55 + hit * 0.4);
      // 被黏雪球打中：衣服上糊着一层黄绿色的雪
      if (actor.slowTime > 0) this.jacket.color.lerp(STICKY, 0.45);
      this.hat.color.lerpColors(this.hatBase, WHITE, frozen * 0.55);
      for (const lump of this.snowLumps) lump.visible = frozen > 0.05;
      if (frozen > 0.05) {
        const grow = 0.45 + frozen * 0.9;
        this.snowLumps[0]!.scale.set(0.2 * grow, 0.09 * grow, 0.2 * grow);
        this.snowLumps[1]!.scale.set(0.15 * grow, 0.08 * grow, 0.15 * grow);
        this.snowLumps[2]!.scale.set(0.15 * grow, 0.08 * grow, 0.15 * grow);
        this.snowLumps[3]!.scale.set(0.2 * grow, 0.2 * grow, 0.08);
      }
    }
    if (isSnowman) {
      this.jacket.color.copy(this.jacketBase);
      this.hat.color.copy(this.hatBase);
    }

    // 重生保护是淡黄色的罩子，护盾道具是蓝色的
    const guarded = actor.protectTime > 0 || actor.shieldTime > 0;
    this.shield.visible = guarded && !isSnowman && !this.hidden;
    if (this.shield.visible) {
      this.shieldMaterial.color.setHex(actor.protectTime > 0 ? 0xfff2b0 : 0x8fd0ff);
      this.shieldMaterial.opacity = (actor.protectTime > 0 ? 0.14 : 0.2) + 0.08 * Math.sin(time * 8);
    }

    if (this.label) {
      const shown = isSnowman ? 1 : Math.round((actor.freeze / cfg.freezeMax) * 20) / 20;
      if (shown !== this.labelFreeze) {
        this.labelFreeze = shown;
        this.label.draw(shown);
      }
    }
    if (this.blob) placeShadow(this.blob, this.x, this.z, map);
    return { stepped, x: this.x, y: this.y, z: this.z };
  }
}
