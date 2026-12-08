import * as THREE from 'three';

let texture: THREE.Texture | null = null;

/** 雪粒、雪花共用的圆形贴图。不用贴图的话粒子是方块，贴着镜头时很难看 */
export function particleTexture(): THREE.Texture {
  if (texture) return texture;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const ctx = canvas.getContext('2d')!;
  const gradient = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.7, 'rgba(255,255,255,1)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 32, 32);
  texture = new THREE.CanvasTexture(canvas);
  return texture;
}

/**
 * 限制粒子在屏幕上的最大尺寸（设备像素）。
 * 粒子的大小和到镜头的距离成反比，不加限制的话，飘到眼前的一片雪花会盖住半个屏幕。
 */
export function clampPointSize(material: THREE.PointsMaterial, maxPixels: number): void {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <fog_vertex>',
      `gl_PointSize = min(gl_PointSize, ${maxPixels.toFixed(1)});\n#include <fog_vertex>`,
    );
  };
}
