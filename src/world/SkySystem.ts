import * as THREE from 'three';

export interface SkyConfig {
  topColor: number;
  horizonColor: number;
  bottomColor: number;
  sunColor: number;
  sunDir: THREE.Vector3;
  starIntensity: number;
  cloudColor: number;
  cloudOpacity: number;
}

/**
 * Procedural 3D Atmospheric Sky Dome with glowing Sun/Moon disc,
 * horizon haze, night stars, and drifting stylized 3D clouds.
 */
export class SkySystem {
  public readonly group = new THREE.Group();
  private skyMat: THREE.ShaderMaterial;
  private cloudGroup = new THREE.Group();
  private cloudMat: THREE.MeshStandardMaterial;
  private clouds: Array<{ mesh: THREE.Object3D; speed: number; offset: number }> = [];

  constructor() {
    const skyGeo = new THREE.SphereGeometry(3800, 32, 20);
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTopColor: { value: new THREE.Color(0x3b82c4) },
        uHorizonColor: { value: new THREE.Color(0xdbeafe) },
        uBottomColor: { value: new THREE.Color(0xb7c2b0) },
        uSunColor: { value: new THREE.Color(0xffe4b5) },
        uSunDir: { value: new THREE.Vector3(0.5, 0.4, 0.3).normalize() },
        uStarIntensity: { value: 0.0 },
      },
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uTopColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uBottomColor;
        uniform vec3 uSunColor;
        uniform vec3 uSunDir;
        uniform float uStarIntensity;
        varying vec3 vWorldDir;

        float hash(vec3 p) {
          p = fract(p * 0.3183099 + 0.1);
          p *= 17.0;
          return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
        }

        void main() {
          vec3 dir = normalize(vWorldDir);
          float h = dir.y;

          vec3 col;
          if (h >= 0.0) {
            float t = pow(h, 0.55);
            col = mix(uHorizonColor, uTopColor, t);
          } else {
            col = mix(uHorizonColor, uBottomColor, clamp(-h * 4.0, 0.0, 1.0));
          }

          // Sun / Moon glow & crisp disc
          float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
          col += uSunColor * pow(sunDot, 10.0) * 0.32;
          col += uSunColor * smoothstep(0.9975, 0.9992, sunDot) * 1.4;

          // Subtle night stars above horizon
          if (uStarIntensity > 0.01 && h > 0.08) {
            vec3 grid = floor(dir * 240.0);
            float s = hash(grid);
            if (s > 0.9965) {
              float twinkle = smoothstep(0.08, 0.45, h) * uStarIntensity;
              col += vec3(0.85, 0.92, 1.0) * twinkle;
            }
          }

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    const skyDome = new THREE.Mesh(skyGeo, this.skyMat);
    skyDome.renderOrder = -10;
    this.group.add(skyDome);

    // Stylized drifting 3D cloud clusters high overhead
    this.cloudMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.95,
      metalness: 0.0,
      transparent: true,
      opacity: 0.85,
      fog: true,
    });

    const puffGeo = new THREE.IcosahedronGeometry(1, 1);
    for (let i = 0; i < 24; i++) {
      const cluster = new THREE.Group();
      const puffs = 3 + (i % 3);
      for (let p = 0; p < puffs; p++) {
        const m = new THREE.Mesh(puffGeo, this.cloudMat);
        const sx = 28 + ((i * 7 + p * 13) % 24);
        const sy = 10 + ((i + p * 5) % 8);
        const sz = 20 + ((i * 11 + p * 9) % 18);
        m.scale.set(sx, sy, sz);
        m.position.set((p - 1) * 24, (p % 2) * 5, ((p * 17) % 15) - 7);
        cluster.add(m);
      }

      const angle = (i / 24) * Math.PI * 2;
      const radius = 260 + ((i * 97) % 900);
      const altitude = 190 + ((i * 37) % 110);
      cluster.position.set(Math.cos(angle) * radius, altitude, Math.sin(angle) * radius);
      this.cloudGroup.add(cluster);
      this.clouds.push({ mesh: cluster, speed: 3.5 + (i % 5) * 1.4, offset: i * 19 });
    }
    this.group.add(this.cloudGroup);
  }

  public applyConfig(cfg: SkyConfig): void {
    this.skyMat.uniforms.uTopColor.value.setHex(cfg.topColor);
    this.skyMat.uniforms.uHorizonColor.value.setHex(cfg.horizonColor);
    this.skyMat.uniforms.uBottomColor.value.setHex(cfg.bottomColor);
    this.skyMat.uniforms.uSunColor.value.setHex(cfg.sunColor);
    this.skyMat.uniforms.uSunDir.value.copy(cfg.sunDir).normalize();
    this.skyMat.uniforms.uStarIntensity.value = cfg.starIntensity;
    this.cloudMat.color.setHex(cfg.cloudColor);
    this.cloudMat.opacity = cfg.cloudOpacity;
  }

  public update(playerX: number, playerY: number, playerZ: number, dt: number): void {
    this.group.position.set(playerX, playerY, playerZ);
    for (const c of this.clouds) {
      c.mesh.position.x += c.speed * dt;
      if (c.mesh.position.x > 1300) {
        c.mesh.position.x = -1300;
      }
    }
  }
}
