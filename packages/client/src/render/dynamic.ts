import * as THREE from 'three';
import type { SimWorld } from '@snowball/shared';
import { buildPickup, buildPlayerWall } from './props.ts';
import { TEAM_COLORS } from './scene.ts';

function dispose(object: THREE.Object3D): void {
  object.traverse((o) => {
    if (o instanceof THREE.Sprite) {
      // 光晕贴图是共用的，名字贴图是这个道具自己的
      if (o.material.map && o.material.blending !== THREE.AdditiveBlending) o.material.map.dispose();
      o.material.dispose();
    } else if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
    }
  });
}

/** 对局中会出现和消失的东西：地上的礼物盒、玩家筑的雪墙。每帧按对局状态增删。 */
export class WorldObjects {
  private readonly scene: THREE.Scene;
  private readonly pickups = new Map<number, { object: THREE.Group; box: THREE.Object3D; born: number }>();
  private readonly walls = new Map<number, { object: THREE.Object3D; hp: number; shake: number }>();
  private owner: unknown = null;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  /** 雪墙被打中时抖一下 */
  shakeWall(id: number): void {
    const wall = this.walls.get(id);
    if (wall) wall.shake = 0.2;
  }

  sync(world: SimWorld, time: number, dt: number): void {
    if (this.owner !== world) {
      for (const p of this.pickups.values()) {
        this.scene.remove(p.object);
        dispose(p.object);
      }
      for (const w of this.walls.values()) {
        this.scene.remove(w.object);
        dispose(w.object);
      }
      this.pickups.clear();
      this.walls.clear();
      this.owner = world;
    }

    for (const p of world.pickups) {
      let view = this.pickups.get(p.id);
      if (!view) {
        view = { ...buildPickup(p.kind), born: time };
        view.object.position.set(p.x, p.y, p.z);
        this.scene.add(view.object);
        this.pickups.set(p.id, view);
      }
      // 刚刷出来时从小变大；之后慢慢转动、上下浮动
      const grow = Math.min(1, (time - view.born) / 0.35);
      view.object.scale.setScalar(grow);
      view.box.rotation.y = time * 1.6 + p.id;
      view.box.position.y = 0.75 + Math.sin(time * 2.4 + p.id) * 0.1;
    }
    for (const [id, view] of this.pickups) {
      if (world.pickups.some((p) => p.id === id)) continue;
      this.scene.remove(view.object);
      dispose(view.object);
      this.pickups.delete(id);
    }

    for (const w of world.walls) {
      let view = this.walls.get(w.id);
      if (!view) {
        const o = w.obstacle;
        const object = buildPlayerWall(o, TEAM_COLORS[w.team === 0 ? 0 : 1]);
        object.position.set(o.cx, o.y0, o.cz);
        object.rotation.y = o.yaw ?? 0;
        object.scale.y = 0.1;
        this.scene.add(object);
        view = { object, hp: w.hp, shake: 0 };
        this.walls.set(w.id, view);
      }
      view.hp = w.hp;
      view.shake = Math.max(0, view.shake - dt);
      // 越残破越矮一点，让人看得出它快碎了
      const height = 0.72 + 0.28 * (w.hp / world.cfg.wallHits);
      view.object.scale.y += (height - view.object.scale.y) * (1 - Math.exp(-dt * 14));
      view.object.position.y = w.obstacle.y0 + Math.sin(view.shake * 60) * view.shake * 0.25;
    }
    for (const [id, view] of this.walls) {
      if (world.walls.some((w) => w.id === id)) continue;
      this.scene.remove(view.object);
      dispose(view.object);
      this.walls.delete(id);
    }
  }
}
