import type * as THREE from 'three';
import type { Actor, GameConfig, MapDef } from '@snowball/shared';
import { CharacterView } from './character.ts';
import type { CharacterFrame } from './character.ts';
import { GuardianView } from './guardian.ts';

export interface ActorFrame extends CharacterFrame {
  actor: Actor;
}

/** 管理场上所有角色的模型：有人加入就创建，对局重置时全部重建。 */
export class ActorsView {
  private readonly views = new Map<number, CharacterView | GuardianView>();
  private readonly frames: ActorFrame[] = [];
  private readonly scene: THREE.Scene;
  private readonly shadows: boolean;
  private owner: unknown = null;

  constructor(scene: THREE.Scene, shadows: boolean) {
    this.scene = scene;
    this.shadows = shadows;
  }

  get(id: number): CharacterView | GuardianView | undefined {
    return this.views.get(id);
  }

  /**
   * world 换了一个新对象（对局重置）时丢弃旧模型。
   * 返回每个角色这一帧的显示位置和是否刚迈出一步。
   */
  update(
    world: { actors: Actor[] },
    localId: number,
    alpha: number,
    dt: number,
    time: number,
    lookYaw: number,
    cfg: GameConfig,
    map: MapDef,
  ): readonly ActorFrame[] {
    if (this.owner !== world) {
      for (const view of this.views.values()) view.dispose(this.scene);
      this.views.clear();
      this.owner = world;
    }
    this.frames.length = 0;
    for (const actor of world.actors) {
      const isLocal = actor.id === localId;
      let view = this.views.get(actor.id);
      if (!view) {
        view = actor.guardian
          ? new GuardianView(this.scene, actor, this.shadows)
          : new CharacterView(this.scene, actor, isLocal, this.shadows);
        this.views.set(actor.id, view);
      }
      // 自己的角色直接跟随当前视角，不等模拟步，转动才跟手
      const frame = view.update(actor, alpha, dt, time, isLocal ? lookYaw : null, cfg, map);
      this.frames.push({ ...frame, actor });
    }
    return this.frames;
  }
}
