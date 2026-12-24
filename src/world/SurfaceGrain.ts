import * as THREE from 'three';

const SIZE = 256;

function createNoise(): THREE.DataTexture {
  // Soft blotches in red, fine grit in green, each averaging exactly one half so colors keep their brightness
  const random = (a: number, b: number) => Math.abs(Math.sin(a * 127.1 + b * 311.7) * 43758.5453) % 1;
  const layer = (cells: number) => {
    const at = (x: number, y: number) => random((x % cells) + cells * 7, (y % cells) + cells * 3);
    return Float32Array.from({ length: SIZE * SIZE }, (_, i) => {
      const x = ((i % SIZE) / SIZE) * cells;
      const y = (Math.floor(i / SIZE) / SIZE) * cells;
      const [x0, y0] = [Math.floor(x), Math.floor(y)];
      const [tx, ty] = [x - x0, y - y0].map((t) => t * t * (3 - 2 * t));
      const top = at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx;
      const bottom = at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx;
      return top * (1 - ty) + bottom * ty;
    });
  };
  const mix = (layers: Array<[Float32Array, number]>) => {
    const out = new Float32Array(SIZE * SIZE);
    for (const [values, weight] of layers) for (let i = 0; i < out.length; i++) out[i] += values[i] * weight;
    const mean = out.reduce((sum, v) => sum + v, 0) / out.length;
    return out.map((v) => v - mean + 0.5);
  };
  const soft = mix([[layer(5), 0.5], [layer(11), 0.3], [layer(23), 0.2]]);
  const fine = mix([[layer(64), 0.4], [layer(128), 0.35], [layer(256), 0.25]]);
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let i = 0; i < soft.length; i++) {
    data[i * 4] = Math.max(0, Math.min(255, soft[i] * 255));
    data[i * 4 + 1] = Math.max(0, Math.min(255, fine[i] * 255));
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, SIZE, SIZE);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

let noise: THREE.DataTexture | null = null;

interface GrainOptions {
  /** Largest change in brightness, 0 to 1 */
  amount: number;
  /** Size in meters of the whole picture, for walls. Without it the grain lies flat on the ground. */
  uvMeters?: [number, number];
  /** Road paint: wears through to the pavement in patches */
  wornPaint?: boolean;
}

/**
 * Adds fine grit and soft blotches on top of a material's own picture, so it stays crisp when seen from a few
 * meters. Mipmaps average it back to nothing in the distance.
 */
export function addGrain<T extends THREE.MeshStandardMaterial>(material: T, { amount, uvMeters, wornPaint }: GrainOptions): T {
  noise ??= createNoise();
  const map = noise;
  const num = (v: number) => v.toFixed(4);
  const coords = uvMeters ? `vMapUv * vec2(${num(uvMeters[0])}, ${num(uvMeters[1])})` : 'vGrainPos';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.grainMap = { value: map };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vGrainPos;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvGrainPos = (modelMatrix * vec4(transformed, 1.0)).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vGrainPos;\nuniform sampler2D grainMap;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec2 grainAt = ${coords};
        float grainFine = texture2D(grainMap, grainAt * 0.55).g - 0.5;
        float grainSoft = texture2D(grainMap, grainAt * 0.06).r - 0.5;
        ${wornPaint
          ? 'float worn = smoothstep(0.05, 0.3, grainFine + grainSoft * 0.9);\n        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.09, 0.09, 0.088), worn * 0.75);'
          : ''}
        diffuseColor.rgb *= 1.0 + ${num(amount * 2)} * (grainFine * 1.4 + grainSoft);`
      );
  };
  material.customProgramCacheKey = () => `grain ${amount} ${uvMeters?.join() ?? 'ground'} ${wornPaint ?? false}`;
  return material;
}
