import * as THREE from 'three';
import type { Actor, GameConfig, MapDef } from '@snowball/shared';
import type { CharacterFrame } from './character.ts';
import { buildGuardian } from './props.ts';
import { makeBlobShadow, placeShadow, TEAM_COLORS } from './scene.ts';

const HIT_TIME = 0.3;

/** "守护雪人"模式里的大雪人。接口和普通角色的模型一致，方便放在一起管理。 */
export class GuardianView {
  readonly root = new THREE.Group();
  private readonly model: THREE.Object3D;
  private readonly sprite: THREE.Sprite;
  private readonly canvas = document.createElement('canvas');
  private readonly texture: THREE.CanvasTexture;
  private readonly blob: THREE.Mesh | null;
  private readonly name: string;
  private readonly color: string;
  private hitTimer = 0;
  private shown = -1;

  constructor(scene: THREE.Scene, actor: Actor, shadows: boolean) {
    const team = actor.team === 0 ? 0 : 1;
    this.name = actor.name;
    this.color = `#${TEAM_COLORS[team].toString(16).padStart(6, '0')}`;
    this.model = buildGuardian(TEAM_COLORS[team]);
    this.model.castShadow = shadows;
    this.root.add(this.model);

    this.canvas.width = 320;
    this.canvas.height = 96;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: this.texture, transparent: true, depthWrite: false }),
    );
    this.sprite.scale.set(2.6, 0.78, 1);
    this.sprite.position.y = 3.75;
    this.root.add(this.sprite);

    this.blob = shadows ? null : makeBlobShadow(1);
    if (this.blob) scene.add(this.blob);
    scene.add(this.root);
  }

  private draw(fraction: number, hp: number): void {
    const ctx = this.canvas.getContext('2d')!;
    ctx.clearRect(0, 0, 320, 96);
    ctx.font = 'bold 34px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 7;
    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.strokeText(`${this.name} ${hp}`, 160, 30);
    ctx.fillStyle = this.color;
    ctx.fillText(`${this.name} ${hp}`, 160, 30);
    ctx.fillStyle = 'rgba(29,43,58,0.6)';
    ctx.beginPath();
    ctx.roundRect(30, 62, 260, 20, 10);
    ctx.fill();
    if (fraction > 0) {
      ctx.fillStyle = fraction > 0.3 ? this.color : '#ffb020';
      ctx.beginPath();
      ctx.roundRect(33, 65, Math.max(14, 254 * fraction), 14, 7);
      ctx.fill();
    }
    this.texture.needsUpdate = true;
  }

  playThrow(): void {}

  playHit(): void {
    this.hitTimer = HIT_TIME;
  }

  setHidden(_hidden: boolean): void {}

  dispose(scene: THREE.Scene): void {
    scene.remove(this.root);
    if (this.blob) scene.remove(this.blob);
    (this.model as THREE.Mesh).geometry.dispose();
    this.texture.dispose();
    this.sprite.material.dispose();
  }

  update(
    actor: Actor,
    _alpha: number,
    dt: number,
    time: number,
    _lookYaw: number | null,
    cfg: GameConfig,
    map: MapDef,
  ): CharacterFrame {
    const { x, y, z } = actor.state;
    this.root.position.set(x, y, z);
    this.root.rotation.y = actor.state.yaw;
    this.hitTimer = Math.max(0, this.hitTimer - dt);
    const hit = this.hitTimer / HIT_TIME;
    const fraction = Math.max(0, actor.hp / cfg.guardianHp);
    // 被砸得越惨越歪、越矮；挨打的瞬间整个晃一下
    const wobble = Math.sin(time * 40) * hit * 0.06;
    this.model.rotation.set(0, 0, (1 - fraction) * 0.14 + wobble);
    this.model.scale.set(1 + hit * 0.06, (0.86 + 0.14 * fraction) * (1 - hit * 0.05), 1 + hit * 0.06);
    this.model.visible = actor.hp > 0;

    const hp = Math.ceil(actor.hp);
    if (hp !== this.shown) {
      this.shown = hp;
      this.draw(fraction, hp);
    }
    if (this.blob) placeShadow(this.blob, x, z, map);
    return { stepped: false, x, y, z };
  }
}
