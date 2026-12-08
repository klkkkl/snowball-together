import type * as THREE from 'three';
import { lookDir, sphereHitsObstacle } from '@snowball/shared';
import type { MapDef } from '@snowball/shared';

const PIVOT_HEIGHT = 1.5;
const SHOULDER_RIGHT = 0.9;
const SHOULDER_UP = 0.45;
const PROBE_RADIUS = 0.25;
const PROBE_STEPS = 12;

/** 第三人称越肩镜头：屏幕中心始终对着视线方向，被障碍物挡住时向角色拉近。 */
export function updateCamera(
  camera: THREE.PerspectiveCamera,
  px: number,
  py: number,
  pz: number,
  yaw: number,
  pitch: number,
  distance: number,
  map: MapDef,
): void {
  const dir = lookDir(yaw, pitch);
  const ox = px;
  const oy = py + PIVOT_HEIGHT;
  const oz = pz;
  const tx = ox + Math.cos(yaw) * SHOULDER_RIGHT - dir.x * distance;
  const ty = oy + SHOULDER_UP - dir.y * distance;
  const tz = oz - Math.sin(yaw) * SHOULDER_RIGHT - dir.z * distance;

  let k = 1;
  for (let i = 1; i <= PROBE_STEPS; i++) {
    const t = i / PROBE_STEPS;
    const x = ox + (tx - ox) * t;
    const y = oy + (ty - oy) * t;
    const z = oz + (tz - oz) * t;
    if (map.obstacles.some((o) => !o.ballOnly && sphereHitsObstacle(x, y, z, PROBE_RADIUS, o))) {
      k = (i - 1) / PROBE_STEPS;
      break;
    }
  }
  const cx = ox + (tx - ox) * k;
  const cz = oz + (tz - oz) * k;
  const cy = Math.max(oy + (ty - oy) * k, map.heightAt(cx, cz) + 0.35);
  camera.position.set(cx, cy, cz);
  camera.rotation.set(pitch, yaw, 0);
}

/** 第一人称镜头：眼睛的位置在角色头部，roll 用来表现被击中时的晃动 */
export function updateFirstPersonCamera(
  camera: THREE.PerspectiveCamera,
  px: number,
  py: number,
  pz: number,
  yaw: number,
  pitch: number,
  eyeHeight: number,
  roll: number,
): void {
  // 眼睛比身体中心略靠前，贴着掩体探头时视野不会被自己挡住
  camera.position.set(px - Math.sin(yaw) * 0.08, py + eyeHeight, pz - Math.cos(yaw) * 0.08);
  camera.rotation.set(pitch, yaw, roll);
}
