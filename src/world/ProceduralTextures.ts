import * as THREE from 'three';
import { BuildingKind } from './BuildingClassifier';

export interface FacadeMaterialSet {
  byKind: Record<BuildingKind, THREE.MeshStandardMaterial>;
  flatRoof: THREE.MeshStandardMaterial;
  pitchedRoof: THREE.MeshStandardMaterial;
  road: THREE.MeshStandardMaterial;
  sidewalk: THREE.MeshStandardMaterial;
  curb: THREE.MeshStandardMaterial;
  ground: THREE.MeshStandardMaterial;
  billboard: THREE.MeshStandardMaterial;
  gantrySign: THREE.MeshStandardMaterial;
  water: THREE.MeshStandardMaterial;
  waterNormal: THREE.CanvasTexture;
  lampGlow: THREE.MeshBasicMaterial;
  beaconMat: THREE.MeshBasicMaterial;
  setNightFactor: (factor: number) => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1,
  srgb = true
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function hash2(a: number, b: number): number {
  return Math.abs(Math.sin(a * 127.1 + b * 311.7) * 43758.5453123) % 1;
}

function buildMat(
  albedoC: HTMLCanvasElement,
  emissiveC: HTMLCanvasElement,
  roughC: HTMLCanvasElement,
  bumpC: HTMLCanvasElement,
  roughness: number,
  metalness: number,
  bumpScale: number,
  emissiveHex = 0xffffff
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    map: finalizeTexture(albedoC, 1, 1, true),
    emissiveMap: finalizeTexture(emissiveC, 1, 1, true),
    emissive: new THREE.Color(emissiveHex),
    emissiveIntensity: 0.04,
    roughnessMap: finalizeTexture(roughC, 1, 1, false),
    bumpMap: finalizeTexture(bumpC, 1, 1, false),
    bumpScale,
    roughness,
    metalness,
    vertexColors: true,
    side: THREE.DoubleSide,
  });
}

/** Paint a realistic glowing interior room window on the emissive canvas (ceiling glow + blinds) */
function paintOrganicLitWindow(
  e: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  seed: number
): void {
  const grad = e.createLinearGradient(x, y, x, y + h);
  if (seed > 0.86) {
    grad.addColorStop(0, '#e0f2fe');
    grad.addColorStop(0.55, '#9ec5e6');
    grad.addColorStop(1, '#4b6885');
  } else if (seed > 0.68) {
    grad.addColorStop(0, '#ffe6b0');
    grad.addColorStop(0.52, '#e6b264');
    grad.addColorStop(1, '#754e24');
  } else {
    grad.addColorStop(0, '#ffd080');
    grad.addColorStop(0.6, '#b87b3c');
    grad.addColorStop(1, '#4a2e16');
  }
  e.fillStyle = grad;
  e.fillRect(x, y, w, h);

  if (seed > 0.74) {
    e.fillStyle = 'rgba(0, 0, 0, 0.36)';
    e.fillRect(x, y, w, h * 0.24);
  }
}

/** 1. 1024px Glass Curtain-Wall Skyscraper (BGC / Makati towers with sky sheen, spandrels & interior depth) */
function createSkyscraperMaterial(): THREE.MeshStandardMaterial {
  const W = 1024, H = 1024;
  const [ac, a] = makeCanvas(W, H);
  const [ec, e] = makeCanvas(W, H);
  const [rc, r] = makeCanvas(W, H);
  const [bc, b] = makeCanvas(W, H);

  a.fillStyle = '#7590a8';
  a.fillRect(0, 0, W, H);
  e.fillStyle = '#000';
  e.fillRect(0, 0, W, H);
  r.fillStyle = '#888888';
  r.fillRect(0, 0, W, H);
  b.fillStyle = '#d8d8d8';
  b.fillRect(0, 0, W, H);

  const cols = 8, rows = 8;
  const cw = W / cols, rh = H / rows;

  for (let row = 0; row < rows; row++) {
    // Structural spandrel panel + metallic horizontal louvre trim
    a.fillStyle = '#4a6278';
    a.fillRect(0, row * rh, W, 22);
    a.fillStyle = '#a9c1d6';
    a.fillRect(0, row * rh + 22, W, 5);
    a.fillStyle = '#33485c';
    a.fillRect(0, row * rh + 27, W, 3);
    b.fillStyle = '#ffffff';
    b.fillRect(0, row * rh, W, 25);

    const floorActive = hash2(row * 17, 31) > 0.34;

    for (let col = 0; col < cols; col++) {
      const x = col * cw + 7;
      const y = row * rh + 31;
      const pw = cw - 14;
      const ph = rh - 37;
      const h = hash2(col + row * 13, row * 7);

      // Realistic reflective office glass (softer sky-blue depth, never pitch-black holes)
      const grad = a.createLinearGradient(x, y, x + pw * 0.35, y + ph);
      grad.addColorStop(0, h > 0.62 ? '#8ab8de' : '#6b97bd');
      grad.addColorStop(0.5, '#4b7294');
      grad.addColorStop(1, '#314f6b');
      a.fillStyle = grad;
      a.fillRect(x, y, pw, ph);

      // Subtle interior room ceiling & vertical partition silhouettes behind the glass
      a.fillStyle = 'rgba(205, 228, 248, 0.14)';
      a.fillRect(x + 3, y + 3, pw - 6, ph * 0.24);
      if (h > 0.45) {
        a.fillStyle = 'rgba(15, 28, 42, 0.25)';
        a.fillRect(x + pw * (0.25 + (h % 0.4)), y, 6, ph);
      }

      // Crisp diagonal sky glint reflection
      a.fillStyle = 'rgba(225, 242, 255, 0.16)';
      a.beginPath();
      a.moveTo(x, y);
      a.lineTo(x + pw * 0.62, y);
      a.lineTo(x, y + ph * 0.58);
      a.closePath();
      a.fill();

      // Secondary inner transom divider
      a.fillStyle = 'rgba(160, 185, 208, 0.42)';
      a.fillRect(x, y + ph * 0.68, pw, 3);
      a.fillRect(x + pw * 0.5 - 1, y, 2, ph);

      r.fillStyle = '#181818';
      r.fillRect(x, y, pw, ph);
      b.fillStyle = '#484848';
      b.fillRect(x, y, pw, ph);

      if ((floorActive && h > 0.56) || h > 0.84) {
        paintOrganicLitWindow(e, x + 4, y + 4, pw - 8, ph - 8, h);
      }
    }
  }
  return buildMat(ac, ec, rc, bc, 0.38, 0.56, 0.42);
}

/** 2. 1024px Modern Condo / Residential Tower (Concrete Piers, Recessed Glass Balconies & AC Units) */
function createCondoMaterial(): THREE.MeshStandardMaterial {
  const W = 1024, H = 1024;
  const [ac, a] = makeCanvas(W, H);
  const [ec, e] = makeCanvas(W, H);
  const [rc, r] = makeCanvas(W, H);
  const [bc, b] = makeCanvas(W, H);

  a.fillStyle = '#e7eaee';
  a.fillRect(0, 0, W, H);
  e.fillStyle = '#000';
  e.fillRect(0, 0, W, H);
  r.fillStyle = '#d4d4d4';
  r.fillRect(0, 0, W, H);
  b.fillStyle = '#c8c8c8';
  b.fillRect(0, 0, W, H);

  // Fine architectural concrete texture
  for (let i = 0; i < 4500; i++) {
    const gx = hash2(i, 4) * W;
    const gy = hash2(i, 8) * H;
    a.fillStyle = i % 2 === 0 ? 'rgba(0,0,0,0.03)' : 'rgba(255,255,255,0.04)';
    a.fillRect(gx, gy, 4, 4);
  }

  const cols = 6, rows = 6;
  const cw = W / cols, rh = H / rows;

  for (let row = 0; row < rows; row++) {
    // Crisp projecting concrete floor slab + cast shadow underneath
    a.fillStyle = '#f8fafc';
    a.fillRect(0, row * rh, W, 12);
    a.fillStyle = 'rgba(25, 35, 50, 0.28)';
    a.fillRect(0, row * rh + 12, W, 10);
    b.fillStyle = '#ffffff';
    b.fillRect(0, row * rh, W, 14);

    for (let col = 0; col < cols; col++) {
      const x = col * cw + 20;
      const y = row * rh + 28;
      const pw = cw - 40;
      const ph = rh - 48;
      const h = hash2(col * 5 + 3, row * 11 + 1);

      // Soft shaded balcony recess & reflective glass terrace door
      a.fillStyle = '#607082';
      a.fillRect(x - 4, y - 4, pw + 8, ph + 8);
      b.fillStyle = '#282828';
      b.fillRect(x, y, pw, ph);

      const grad = a.createLinearGradient(x, y, x, y + ph);
      grad.addColorStop(0, '#5a82a3');
      grad.addColorStop(1, '#34516b');
      a.fillStyle = grad;
      a.fillRect(x, y, pw, ph);
      a.fillStyle = '#94a3b8';
      a.fillRect(x + pw * 0.5 - 2, y, 4, ph);

      // Subtle exterior AC condenser box tucked in balcony corner (classic Manila condo detail!)
      if (h > 0.35) {
        a.fillStyle = '#dbe1e8';
        a.fillRect(x + 6, y + ph * 0.58, 22, 18);
        a.fillStyle = '#475569';
        a.beginPath();
        a.arc(x + 17, y + ph * 0.58 + 9, 6, 0, Math.PI * 2);
        a.fill();
      }

      // Frosted glass balcony railing + dark steel posts & top rail
      a.fillStyle = 'rgba(195, 225, 248, 0.38)';
      a.fillRect(x - 8, y + ph * 0.62, pw + 16, ph * 0.38);
      a.fillStyle = '#475569';
      a.fillRect(x - 8, y + ph * 0.62, pw + 16, 5);
      for (let rx = x - 6; rx <= x + pw + 6; rx += 26) {
        a.fillRect(rx, y + ph * 0.62, 3, ph * 0.38);
      }
      b.fillStyle = '#eeeeee';
      b.fillRect(x - 8, y + ph * 0.62, pw + 16, ph * 0.38 + 6);

      r.fillStyle = '#242424';
      r.fillRect(x, y, pw, ph);

      if (h > 0.65) {
        paintOrganicLitWindow(e, x + 4, y + 4, pw - 8, ph * 0.58, h * 0.82);
      }
    }
  }
  return buildMat(ac, ec, rc, bc, 0.7, 0.15, 0.52);
}

/** 3. 1024px Commercial Shopfront / Shophouse (Ground Retail Signboards, Awnings & Upper Offices) */
function createCommercialMaterial(): THREE.MeshStandardMaterial {
  const W = 1024, H = 1024;
  const [ac, a] = makeCanvas(W, H);
  const [ec, e] = makeCanvas(W, H);
  const [rc, r] = makeCanvas(W, H);
  const [bc, b] = makeCanvas(W, H);

  a.fillStyle = '#eeeae2';
  a.fillRect(0, 0, W, H);
  e.fillStyle = '#000';
  e.fillRect(0, 0, W, H);
  r.fillStyle = '#cccccc';
  r.fillRect(0, 0, W, H);
  b.fillStyle = '#c4c4c4';
  b.fillRect(0, 0, W, H);

  const cols = 4, rows = 4;
  const cw = W / cols, rh = H / rows;
  const awningColors = ['#c82333', '#1d4ed8', '#047857', '#d97706'];
  const signColors = ['#1e3a8a', '#991b1b', '#065f46', '#92400e'];

  for (let row = 0; row < rows; row++) {
    const isGround = row === rows - 1;
    a.fillStyle = 'rgba(30, 41, 59, 0.22)';
    a.fillRect(0, row * rh, W, 12);
    b.fillStyle = '#ffffff';
    b.fillRect(0, row * rh, W, 12);

    for (let col = 0; col < cols; col++) {
      const x = col * cw + 18;
      const y = row * rh + (isGround ? 28 : 34);
      const pw = cw - 36;
      const ph = rh - (isGround ? 36 : 62);
      const h = hash2(col * 7 + 1, row * 9);

      if (isGround) {
        // Illuminated commercial shopfront fascia signboard above awning!
        a.fillStyle = signColors[col % signColors.length];
        a.fillRect(x - 8, y - 6, pw + 16, 30);
        a.fillStyle = '#f8fafc';
        a.fillRect(x + 12, y + 4, pw * 0.55, 10);
        e.fillStyle = '#fef3c7';
        e.fillRect(x + 8, y + 2, pw * 0.62, 14);

        // Striped fabric retail canopy awning
        const awnY = y + 26;
        a.fillStyle = awningColors[col % awningColors.length];
        a.fillRect(x - 10, awnY, pw + 20, 32);
        a.fillStyle = 'rgba(255,255,255,0.48)';
        for (let sx = x - 6; sx < x + pw + 6; sx += 28) {
          a.fillRect(sx, awnY, 12, 32);
        }
        b.fillStyle = '#ffffff';
        b.fillRect(x - 10, awnY, pw + 20, 32);

        // Large warm display glass storefront
        const winY = awnY + 32;
        const winH = ph - 58;
        a.fillStyle = '#1b354b';
        a.fillRect(x, winY, pw, winH);
        a.fillStyle = 'rgba(255, 240, 200, 0.3)';
        a.fillRect(x + 8, winY + 10, pw - 16, winH - 18);
        a.fillStyle = '#cbd5e1';
        a.fillRect(x + pw * 0.35, winY, 4, winH);
        a.fillRect(x + pw * 0.7, winY, 4, winH);

        b.fillStyle = '#333333';
        b.fillRect(x, winY, pw, winH);
        paintOrganicLitWindow(e, x + 6, winY + 6, pw - 12, winH - 12, 0.78);
        r.fillStyle = '#1e1e1e';
        r.fillRect(x, winY, pw, winH);
      } else {
        // Upper office / apartment window with stone sill & mullions
        a.fillStyle = '#64748b';
        a.fillRect(x - 4, y - 4, pw + 8, ph + 8);
        const grad = a.createLinearGradient(x, y, x, y + ph);
        grad.addColorStop(0, '#365573');
        grad.addColorStop(1, '#1e3348');
        a.fillStyle = grad;
        a.fillRect(x, y, pw, ph);
        a.fillStyle = '#cbd5e1';
        a.fillRect(x + pw * 0.5 - 2, y, 4, ph);
        a.fillRect(x, y + ph * 0.45, pw, 3);
        a.fillRect(x - 8, y + ph + 2, pw + 16, 10);

        b.fillStyle = '#3a3a3a';
        b.fillRect(x, y, pw, ph);
        b.fillStyle = '#ffffff';
        b.fillRect(x - 8, y + ph + 2, pw + 16, 10);
        r.fillStyle = '#282828';
        r.fillRect(x, y, pw, ph);

        if (h > 0.62) {
          paintOrganicLitWindow(e, x + 4, y + 4, pw - 8, ph - 8, h);
        }
      }
    }
  }
  return buildMat(ac, ec, rc, bc, 0.68, 0.14, 0.46);
}

/** 4. Shopping Mall (Architectural Cladding Panels, Glass Atrium & Signage Frieze) */
function createMallMaterial(): THREE.MeshStandardMaterial {
  const W = 512, H = 512;
  const [ac, a] = makeCanvas(W, H);
  const [ec, e] = makeCanvas(W, H);
  const [rc, r] = makeCanvas(W, H);
  const [bc, b] = makeCanvas(W, H);

  a.fillStyle = '#e8edf3';
  a.fillRect(0, 0, W, H);
  e.fillStyle = '#000';
  e.fillRect(0, 0, W, H);
  r.fillStyle = '#b8b8b8';
  r.fillRect(0, 0, W, H);
  b.fillStyle = '#d4d4d4';
  b.fillRect(0, 0, W, H);

  for (let y = 0; y < H; y += 64) {
    a.fillStyle = 'rgba(100, 116, 139, 0.25)';
    a.fillRect(0, y, W, 3);
    b.fillStyle = '#888';
    b.fillRect(0, y, W, 3);
  }
  for (let x = 0; x < W; x += 64) {
    a.fillStyle = 'rgba(100, 116, 139, 0.18)';
    a.fillRect(x, 0, 2, H);
    b.fillStyle = '#999';
    b.fillRect(x, 0, 2, H);
  }

  a.fillStyle = '#1e40af';
  a.fillRect(0, 48, W, 42);
  a.fillStyle = '#38bdf8';
  a.fillRect(0, 90, W, 8);
  e.fillStyle = '#93c5fd';
  e.fillRect(28, 56, 175, 24);
  e.fillStyle = '#fde047';
  e.fillRect(285, 56, 165, 24);

  a.fillStyle = '#254a6b';
  a.fillRect(24, 150, W - 48, 130);
  r.fillStyle = '#181818';
  r.fillRect(24, 150, W - 48, 130);
  b.fillStyle = '#404040';
  b.fillRect(24, 150, W - 48, 130);
  paintOrganicLitWindow(e, 30, 158, W - 60, 114, 0.9);

  a.fillStyle = '#cbd5e1';
  b.fillStyle = '#ffffff';
  for (let x = 24; x <= W - 24; x += 46) {
    a.fillRect(x, 150, 4, 130);
    b.fillRect(x, 150, 4, 130);
  }

  a.fillStyle = '#1e3a52';
  a.fillRect(16, 355, W - 32, 145);
  paintOrganicLitWindow(e, 22, 362, W - 44, 132, 0.76);

  return buildMat(ac, ec, rc, bc, 0.52, 0.3, 0.38);
}

/** 5. Filipino Residential House (Plaster, Jalousie Windows, Rain Canopies & Wood Door) */
function createHouseMaterial(): THREE.MeshStandardMaterial {
  const W = 512, H = 512;
  const [ac, a] = makeCanvas(W, H);
  const [ec, e] = makeCanvas(W, H);
  const [rc, r] = makeCanvas(W, H);
  const [bc, b] = makeCanvas(W, H);

  a.fillStyle = '#f3efe6';
  a.fillRect(0, 0, W, H);
  e.fillStyle = '#000';
  e.fillRect(0, 0, W, H);
  r.fillStyle = '#e0e0e0';
  r.fillRect(0, 0, W, H);
  b.fillStyle = '#c8c8c8';
  b.fillRect(0, 0, W, H);

  a.fillStyle = '#c6bfb0';
  a.fillRect(0, H - 56, W, 56);

  const cols = 4, rows = 2;
  const cw = W / cols, rh = H / rows;

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const x = col * cw + 22;
      const y = row * rh + 48;
      const pw = cw - 44;
      const ph = rh - 108;
      const h = hash2(col * 11, row * 5);

      if (row === 1 && col === 1) {
        a.fillStyle = '#6b4423';
        a.fillRect(x + 8, y + 6, pw - 16, rh - 54);
        a.fillStyle = '#4a2e16';
        a.fillRect(x + 14, y + 16, pw - 28, 45);
        b.fillStyle = '#505050';
        b.fillRect(x + 8, y + 6, pw - 16, rh - 54);
        continue;
      }

      a.fillStyle = '#ffffff';
      a.fillRect(x - 5, y - 5, pw + 10, ph + 10);
      a.fillStyle = '#2d465c';
      a.fillRect(x, y, pw, ph);
      a.fillStyle = 'rgba(200, 220, 235, 0.28)';
      for (let sy = y + 8; sy < y + ph; sy += 12) {
        a.fillRect(x, sy, pw, 2);
      }

      a.fillStyle = '#94a3b8';
      a.fillRect(x - 8, y - 12, pw + 16, 8);
      b.fillStyle = '#ffffff';
      b.fillRect(x - 8, y - 12, pw + 16, 8);
      b.fillStyle = '#444444';
      b.fillRect(x, y, pw, ph);

      r.fillStyle = '#383838';
      r.fillRect(x, y, pw, ph);

      if (h > 0.55) {
        paintOrganicLitWindow(e, x + 2, y + 2, pw - 4, ph - 4, 0.6);
      }
    }
  }
  return buildMat(ac, ec, rc, bc, 0.85, 0.04, 0.44);
}

/** 6. 1024px Heritage / Bahay na Bato / Church Coral-Stone Facade (Capiz Windows, Ventanillas & Arches) */
function createHeritageMaterial(isChurch: boolean): THREE.MeshStandardMaterial {
  const W = 1024, H = 1024;
  const [ac, a] = makeCanvas(W, H);
  const [ec, e] = makeCanvas(W, H);
  const [rc, r] = makeCanvas(W, H);
  const [bc, b] = makeCanvas(W, H);

  a.fillStyle = isChurch ? '#e7decb' : '#f2ead9';
  a.fillRect(0, 0, W, H);
  e.fillStyle = '#000';
  e.fillRect(0, 0, W, H);
  r.fillStyle = '#e5e5e5';
  r.fillRect(0, 0, W, H);
  b.fillStyle = '#d2d2d2';
  b.fillRect(0, 0, W, H);

  // Adobe / coral stone masonry blocks with mortar relief
  a.strokeStyle = 'rgba(110, 92, 70, 0.2)';
  b.strokeStyle = '#686868';
  a.lineWidth = 3;
  b.lineWidth = 4;
  for (let y = 0; y < H; y += 56) {
    a.beginPath(); a.moveTo(0, y); a.lineTo(W, y); a.stroke();
    b.beginPath(); b.moveTo(0, y); b.lineTo(W, y); b.stroke();
    const offset = (y / 56) % 2 === 0 ? 0 : 56;
    for (let x = offset; x < W; x += 112) {
      a.beginPath(); a.moveTo(x, y); a.lineTo(x, y + 56); a.stroke();
      b.beginPath(); b.moveTo(x, y); b.lineTo(x, y + 56); b.stroke();
    }
  }

  const cols = isChurch ? 4 : 6;
  const rows = isChurch ? 2 : 3;
  const cw = W / cols, rh = H / rows;

  for (let row = 0; row < rows; row++) {
    a.fillStyle = 'rgba(120, 98, 74, 0.36)';
    a.fillRect(0, row * rh, W, 16);
    b.fillStyle = '#ffffff';
    b.fillRect(0, row * rh, W, 16);

    for (let col = 0; col < cols; col++) {
      const x = col * cw + (isChurch ? 54 : 28);
      const y = row * rh + (isChurch ? 84 : 48);
      const pw = cw - (isChurch ? 108 : 56);
      const ph = rh - (isChurch ? 140 : 108);

      if (isChurch) {
        a.fillStyle = '#78624a';
        a.beginPath();
        a.arc(x + pw / 2, y + pw / 2, pw / 2 + 10, Math.PI, 0);
        a.lineTo(x + pw + 10, y + ph + 10);
        a.lineTo(x - 10, y + ph + 10);
        a.closePath();
        a.fill();

        const grad = a.createLinearGradient(x, y, x, y + ph);
        grad.addColorStop(0, '#3b5998');
        grad.addColorStop(0.5, '#7c3f58');
        grad.addColorStop(1, '#c88a3b');
        a.fillStyle = grad;
        a.beginPath();
        a.arc(x + pw / 2, y + pw / 2, pw / 2, Math.PI, 0);
        a.lineTo(x + pw, y + ph);
        a.lineTo(x, y + ph);
        a.closePath();
        a.fill();

        b.fillStyle = '#303030';
        b.fillRect(x, y + 18, pw, ph - 18);

        e.fillStyle = '#d9984a';
        e.beginPath();
        e.arc(x + pw / 2, y + pw / 2, pw / 2 - 4, Math.PI, 0);
        e.lineTo(x + pw - 4, y + ph - 4);
        e.lineTo(x + 4, y + ph - 4);
        e.closePath();
        e.fill();
      } else {
        // Authentic Intramuros Bahay na Bato Capiz sliding window + carved wood ventanilla below!
        a.fillStyle = '#6b4c37';
        a.fillRect(x - 8, y - 5, pw + 16, ph + 10);
        const hGrad = a.createLinearGradient(x, y, x, y + ph);
        hGrad.addColorStop(0, '#6a8296');
        hGrad.addColorStop(1, '#43586b');
        a.fillStyle = hGrad;
        a.fillRect(x, y, pw, ph);

        // Translucent pearl-white Capiz shell lattice grid
        a.fillStyle = 'rgba(236, 228, 212, 0.55)';
        for (let gx = x + pw * 0.25; gx < x + pw; gx += pw * 0.25) {
          a.fillRect(gx - 1, y, 3, ph);
        }
        for (let gy = y + ph * 0.25; gy < y + ph; gy += ph * 0.25) {
          a.fillRect(x, gy - 1, pw, 3);
        }

        // Carved wooden ventanilla balustrade under window
        const vY = y + ph + 10;
        a.fillStyle = '#4a3020';
        a.fillRect(x - 6, vY, pw + 12, 34);
        a.fillStyle = '#7c593e';
        for (let vx = x; vx < x + pw; vx += 14) {
          a.fillRect(vx, vY + 4, 6, 26);
        }

        b.fillStyle = '#383838';
        b.fillRect(x, y, pw, ph);
        b.fillStyle = '#e0e0e0';
        b.fillRect(x - 6, vY, pw + 12, 34);

        if (hash2(col * 9, row * 15) > 0.56) {
          paintOrganicLitWindow(e, x + 4, y + 4, pw - 8, ph - 8, 0.62);
        }
      }
      r.fillStyle = '#383838';
      r.fillRect(x, y, pw, ph);
    }
  }
  return buildMat(ac, ec, rc, bc, 0.85, 0.05, 0.6);
}

/** 7. School / University Campus Facade */
function createSchoolMaterial(): THREE.MeshStandardMaterial {
  const W = 512, H = 512;
  const [ac, a] = makeCanvas(W, H);
  const [ec, e] = makeCanvas(W, H);
  const [rc, r] = makeCanvas(W, H);
  const [bc, b] = makeCanvas(W, H);

  a.fillStyle = '#f4ebd8';
  a.fillRect(0, 0, W, H);
  e.fillStyle = '#000';
  e.fillRect(0, 0, W, H);
  r.fillStyle = '#d8d8d8';
  r.fillRect(0, 0, W, H);
  b.fillStyle = '#c8c8c8';
  b.fillRect(0, 0, W, H);

  const rows = 4, cols = 8;
  const rh = H / rows, cw = W / cols;

  for (let row = 0; row < rows; row++) {
    a.fillStyle = '#8b3a2f';
    a.fillRect(0, row * rh, W, 12);
    a.fillStyle = '#d6c6ae';
    a.fillRect(0, row * rh + rh - 22, W, 22);
    b.fillStyle = '#ffffff';
    b.fillRect(0, row * rh, W, 12);

    for (let col = 0; col < cols; col++) {
      const x = col * cw + 8;
      const y = row * rh + 22;
      const pw = cw - 16;
      const ph = rh - 48;
      a.fillStyle = '#36526b';
      a.fillRect(x, y, pw, ph);
      a.fillStyle = '#e5e7eb';
      a.fillRect(x + pw * 0.5 - 1, y, 2, ph);
      r.fillStyle = '#303030';
      r.fillRect(x, y, pw, ph);
      b.fillStyle = '#404040';
      b.fillRect(x, y, pw, ph);

      if (hash2(col + 3, row * 7) > 0.72) {
        paintOrganicLitWindow(e, x + 2, y + 2, pw - 4, ph - 4, 0.72);
      }
    }
  }
  return buildMat(ac, ec, rc, bc, 0.82, 0.05, 0.4);
}

/** 8. Hospital / Medical Center */
function createHospitalMaterial(): THREE.MeshStandardMaterial {
  const W = 512, H = 512;
  const [ac, a] = makeCanvas(W, H);
  const [ec, e] = makeCanvas(W, H);
  const [rc, r] = makeCanvas(W, H);
  const [bc, b] = makeCanvas(W, H);

  a.fillStyle = '#f8fafc';
  a.fillRect(0, 0, W, H);
  e.fillStyle = '#000';
  e.fillRect(0, 0, W, H);
  r.fillStyle = '#c8c8c8';
  r.fillRect(0, 0, W, H);
  b.fillStyle = '#d8d8d8';
  b.fillRect(0, 0, W, H);

  const rows = 6;
  const rh = H / rows;
  for (let row = 0; row < rows; row++) {
    a.fillStyle = '#0284c7';
    a.fillRect(0, row * rh + 8, W, 5);
    a.fillStyle = '#2c587c';
    a.fillRect(8, row * rh + 18, W - 16, rh - 36);
    r.fillStyle = '#222';
    r.fillRect(8, row * rh + 18, W - 16, rh - 36);
    b.fillStyle = '#505050';
    b.fillRect(8, row * rh + 18, W - 16, rh - 36);

    for (let x = 14; x < W - 20; x += 64) {
      a.fillStyle = '#f1f5f9';
      a.fillRect(x - 6, row * rh + 18, 6, rh - 36);
      if (hash2(x, row * 13) > 0.35) {
        paintOrganicLitWindow(e, x + 2, row * rh + 20, 52, rh - 40, 0.92);
      }
    }
  }
  return buildMat(ac, ec, rc, bc, 0.62, 0.16, 0.35);
}

/** 9. Industrial Warehouse */
function createIndustrialMaterial(): THREE.MeshStandardMaterial {
  const W = 512, H = 512;
  const [ac, a] = makeCanvas(W, H);
  const [ec, e] = makeCanvas(W, H);
  const [rc, r] = makeCanvas(W, H);
  const [bc, b] = makeCanvas(W, H);

  a.fillStyle = '#b9c2cc';
  a.fillRect(0, 0, W, H);
  e.fillStyle = '#000';
  e.fillRect(0, 0, W, H);
  r.fillStyle = '#808080';
  r.fillRect(0, 0, W, H);
  b.fillStyle = '#909090';
  b.fillRect(0, 0, W, H);

  for (let x = 0; x < W; x += 8) {
    a.fillStyle = x % 16 === 0 ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.16)';
    a.fillRect(x, 0, 4, H);
    b.fillStyle = x % 16 === 0 ? '#e0e0e0' : '#606060';
    b.fillRect(x, 0, 4, H);
  }

  a.fillStyle = '#8b939e';
  a.fillRect(0, H * 0.68, W, H * 0.32);

  a.fillStyle = '#334155';
  a.fillRect(16, 48, W - 32, 46);
  paintOrganicLitWindow(e, 24, 54, W - 48, 34, 0.72);

  for (let x = 36; x < W - 60; x += 160) {
    a.fillStyle = '#475569';
    a.fillRect(x, H * 0.52, 96, H * 0.48);
    a.fillStyle = '#64748b';
    for (let y = H * 0.54; y < H; y += 16) {
      a.fillRect(x + 4, y, 88, 6);
    }
  }

  return buildMat(ac, ec, rc, bc, 0.66, 0.35, 0.5);
}

function createFlatRoofTexture(): THREE.CanvasTexture {
  const W = 256, H = 256;
  const [c, ctx] = makeCanvas(W, H);
  ctx.fillStyle = '#d4d8de';
  ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 4000; i++) {
    const x = hash2(i, 5) * W;
    const y = hash2(i, 9) * H;
    const v = 190 + Math.floor(hash2(i, 13) * 35);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(x, y, 2, 2);
  }
  ctx.strokeStyle = 'rgba(80, 90, 105, 0.22)';
  ctx.lineWidth = 2;
  for (let p = 0; p < W; p += 64) {
    ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, H); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(W, p); ctx.stroke();
  }
  return finalizeTexture(c, 1, 1, true);
}

function createPitchedRoofTextures() {
  const W = 256, H = 256;
  const [ac, a] = makeCanvas(W, H);
  const [bc, b] = makeCanvas(W, H);
  a.fillStyle = '#e5e5e5';
  a.fillRect(0, 0, W, H);
  b.fillStyle = '#808080';
  b.fillRect(0, 0, W, H);

  for (let x = 0; x < W; x += 12) {
    a.fillStyle = 'rgba(255,255,255,0.22)';
    a.fillRect(x, 0, 5, H);
    a.fillStyle = 'rgba(0,0,0,0.22)';
    a.fillRect(x + 6, 0, 5, H);
    b.fillStyle = '#dcdcdc';
    b.fillRect(x, 0, 6, H);
    b.fillStyle = '#484848';
    b.fillRect(x + 6, 0, 6, H);
  }
  for (let y = 0; y < H; y += 32) {
    a.fillStyle = 'rgba(0,0,0,0.16)';
    a.fillRect(0, y, W, 3);
  }
  return {
    map: finalizeTexture(ac, 1, 1, true),
    bumpMap: finalizeTexture(bc, 1, 1, false),
  };
}

function createAsphaltMaps(): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const W = 1024, H = 1024;
  const [c, ctx] = makeCanvas(W, H);
  const [bc, bctx] = makeCanvas(W, H);
  const [rc, rctx] = makeCanvas(W, H);

  // Realistic sunlit weathered Philippine concrete-asphalt base (never flat plastic!)
  ctx.fillStyle = '#5a6371';
  ctx.fillRect(0, 0, W, H);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, W, H);
  rctx.fillStyle = '#d4d4d4'; // ~0.83 base roughness
  rctx.fillRect(0, 0, W, H);

  // Subtle asphalt repair patches (authentic Metro Manila patched road realism!)
  for (let p = 0; p < 7; p++) {
    const px = Math.floor(hash2(p, 51) * (W - 220)) + 40;
    const py = Math.floor(hash2(p, 53) * (H - 180));
    const pw = 90 + Math.floor(hash2(p, 57) * 140);
    const ph = 70 + Math.floor(hash2(p, 59) * 130);
    const shade = p % 2 === 0 ? 'rgba(66, 74, 86, 0.24)' : 'rgba(116, 124, 136, 0.16)';
    ctx.fillStyle = shade;
    ctx.fillRect(px, py, pw, ph);
    ctx.strokeStyle = 'rgba(34, 39, 48, 0.35)';
    ctx.lineWidth = 2;
    ctx.strokeRect(px, py, pw, ph);
    rctx.fillStyle = p % 2 === 0 ? 'rgba(185, 185, 185, 0.35)' : 'rgba(230, 230, 230, 0.25)';
    rctx.fillRect(px, py, pw, ph);
  }

  // Dual polished tire-wear tracks (slightly darker albedo + smoother gloss catching sunlight!)
  const drawTrack = (cx: number) => {
    const grad = ctx.createLinearGradient(cx - 88, 0, cx + 88, 0);
    grad.addColorStop(0, 'rgba(34,40,50,0)');
    grad.addColorStop(0.5, 'rgba(34,40,50,0.24)');
    grad.addColorStop(1, 'rgba(34,40,50,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(cx - 88, 0, 176, H);

    const rgrad = rctx.createLinearGradient(cx - 80, 0, cx + 80, 0);
    rgrad.addColorStop(0, 'rgba(140,140,140,0)');
    rgrad.addColorStop(0.5, 'rgba(130,130,130,0.55)');
    rgrad.addColorStop(1, 'rgba(140,140,140,0)');
    rctx.fillStyle = rgrad;
    rctx.fillRect(cx - 80, 0, 160, H);
  };
  drawTrack(W * 0.24);
  drawTrack(W * 0.34);
  drawTrack(W * 0.66);
  drawTrack(W * 0.76);

  // Subtle longitudinal paving seam down center + faint weathered tar cracks
  ctx.strokeStyle = 'rgba(32, 37, 46, 0.32)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(W * 0.5, 0);
  ctx.lineTo(W * 0.5, H);
  ctx.stroke();

  for (let cr = 0; cr < 9; cr++) {
    let cx = hash2(cr, 71) * W;
    let cy = hash2(cr, 73) * H;
    ctx.strokeStyle = 'rgba(30, 34, 42, 0.36)';
    ctx.lineWidth = 1.6;
    bctx.strokeStyle = 'rgba(40, 40, 40, 0.5)';
    bctx.lineWidth = 2;
    ctx.beginPath();
    bctx.beginPath();
    ctx.moveTo(cx, cy);
    bctx.moveTo(cx, cy);
    for (let s = 0; s < 6; s++) {
      cx += (hash2(cr * 11 + s, 79) - 0.5) * 44;
      cy += (hash2(cr * 11 + s, 83) - 0.2) * 38;
      ctx.lineTo(cx, cy);
      bctx.lineTo(cx, cy);
    }
    ctx.stroke();
    bctx.stroke();
  }

  // Multi-scale mineral aggregate grain (crisp street-view stone texture!)
  for (let i = 0; i < 42000; i++) {
    const x = hash2(i, 3) * W;
    const y = hash2(i, 7) * H;
    const n = hash2(i, 11);
    const v = 68 + Math.floor(n * 48);
    const sz = n > 0.88 ? 3 : 2;
    ctx.fillStyle = `rgb(${v}, ${v + 4}, ${v + 10})`;
    ctx.fillRect(x, y, sz, sz);

    const bv = 95 + Math.floor(n * 72);
    bctx.fillStyle = `rgb(${bv}, ${bv}, ${bv})`;
    bctx.fillRect(x, y, sz, sz);
  }

  // Subtle curb-side storm gutter shadow & fine grit (no baked-in white stripes so crossing intersections stay 100% clean!)
  const gLeft = ctx.createLinearGradient(0, 0, 38, 0);
  gLeft.addColorStop(0, 'rgba(34, 40, 50, 0.34)');
  gLeft.addColorStop(1, 'rgba(34, 40, 50, 0)');
  ctx.fillStyle = gLeft;
  ctx.fillRect(0, 0, 38, H);

  const gRight = ctx.createLinearGradient(W, 0, W - 38, 0);
  gRight.addColorStop(0, 'rgba(34, 40, 50, 0.34)');
  gRight.addColorStop(1, 'rgba(34, 40, 50, 0)');
  ctx.fillStyle = gRight;
  ctx.fillRect(W - 38, 0, 38, H);

  return {
    map: finalizeTexture(c, 1, 1, true),
    bumpMap: finalizeTexture(bc, 1, 1, false),
    roughnessMap: finalizeTexture(rc, 1, 1, false),
  };
}

function createSidewalkMaps(): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const W = 512, H = 512;
  const [c, ctx] = makeCanvas(W, H);
  const [bc, bctx] = makeCanvas(W, H);

  ctx.fillStyle = '#cfc9be';
  ctx.fillRect(0, 0, W, H);
  bctx.fillStyle = '#909090';
  bctx.fillRect(0, 0, W, H);

  // Subtle per-tile concrete shade variation (real Philippine paver slabs)
  const tileW = 128;
  const tileH = 128;
  for (let ty = 0; ty < H; ty += tileH) {
    for (let tx = 0; tx < W; tx += tileW) {
      const h = hash2(tx * 7 + ty, 31);
      const v = 194 + Math.floor(h * 22);
      ctx.fillStyle = `rgb(${v}, ${v - 5}, ${v - 13})`;
      ctx.fillRect(tx, ty, tileW, tileH);
    }
  }

  // Fine concrete mineral grain
  for (let i = 0; i < 12000; i++) {
    const x = hash2(i, 19) * W;
    const y = hash2(i, 23) * H;
    const n = hash2(i, 29);
    const v = 178 + Math.floor(n * 38);
    ctx.fillStyle = `rgb(${v}, ${v - 4}, ${v - 11})`;
    ctx.fillRect(x, y, 2, 2);
    const bv = 118 + Math.floor(n * 42);
    bctx.fillStyle = `rgb(${bv}, ${bv}, ${bv})`;
    bctx.fillRect(x, y, 2, 2);
  }

  // Crisp recessed slab mortar joints
  ctx.strokeStyle = 'rgba(72, 68, 62, 0.42)';
  ctx.lineWidth = 4;
  bctx.strokeStyle = '#303030';
  bctx.lineWidth = 5;
  for (let y = 0; y <= H; y += tileH) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    bctx.beginPath(); bctx.moveTo(0, y); bctx.lineTo(W, y); bctx.stroke();
  }
  for (let x = 0; x <= W; x += tileW) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    bctx.beginPath(); bctx.moveTo(x, 0); bctx.lineTo(x, H); bctx.stroke();
  }

  // Modern BGC / Intramuros / Makati yellow tactile paving strip near inner curb edge!
  ctx.fillStyle = '#eab308';
  ctx.fillRect(42, 0, 34, H);
  ctx.fillStyle = 'rgba(161, 98, 7, 0.48)';
  for (let y = 4; y < H; y += 16) {
    ctx.fillRect(46, y, 26, 6);
    bctx.fillStyle = '#e0e0e0';
    bctx.fillRect(46, y, 26, 6);
  }

  // Clean beveled concrete curb coping edge at u = 0
  ctx.fillStyle = 'rgba(248, 250, 252, 0.52)';
  ctx.fillRect(0, 0, 22, H);
  ctx.fillStyle = 'rgba(72, 68, 62, 0.35)';
  ctx.fillRect(22, 0, 4, H);

  return {
    map: finalizeTexture(c, 1, 1, true),
    bumpMap: finalizeTexture(bc, 1, 1, false),
  };
}

function createLampGlowTexture(): THREE.CanvasTexture {
  const W = 128, H = 128;
  const [c, ctx] = makeCanvas(W, H);
  const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  grad.addColorStop(0, 'rgba(255, 224, 140, 0.95)');
  grad.addColorStop(0.35, 'rgba(255, 190, 95, 0.48)');
  grad.addColorStop(0.75, 'rgba(255, 160, 60, 0.12)');
  grad.addColorStop(1, 'rgba(255, 150, 50, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createGroundTexture(): THREE.CanvasTexture {
  const W = 256, H = 256;
  const [c, ctx] = makeCanvas(W, H);
  ctx.fillStyle = '#e5e7e2';
  ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 6500; i++) {
    const x = hash2(i, 41) * W;
    const y = hash2(i, 43) * H;
    const v = 205 + Math.floor(hash2(i, 47) * 42);
    ctx.fillStyle = `rgb(${v}, ${v + 2}, ${v - 4})`;
    ctx.fillRect(x, y, 3, 3);
  }
  return finalizeTexture(c, 36, 36, true);
}

function createBillboardTexture(): THREE.CanvasTexture {
  const W = 512, H = 256;
  const [c, ctx] = makeCanvas(W, H);
  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, '#0f2d6b');
  grad.addColorStop(0.55, '#1d4ed8');
  grad.addColorStop(1, '#0ea5e9');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Decorative tropical sun & waves accent
  ctx.fillStyle = '#facc15';
  ctx.beginPath();
  ctx.arc(92, 110, 48, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.font = '800 44px Inter, sans-serif';
  ctx.fillText('EXPLORE PH', 165, 112);
  ctx.fillStyle = '#fde68a';
  ctx.font = '600 24px Inter, sans-serif';
  ctx.fillText('MANILA · CEBU · BAGUIO · DAVAO', 165, 158);

  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 8;
  ctx.strokeRect(6, 6, W - 12, H - 12);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createHighwayGantrySignTexture(): THREE.CanvasTexture {
  const W = 512, H = 128;
  const [c, ctx] = makeCanvas(W, H);
  ctx.fillStyle = '#046c4e';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, W - 16, H - 16);

  ctx.fillStyle = '#ffffff';
  ctx.font = '700 32px Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('METRO MANILA  ·  MAIN AVE', 256, 56);
  ctx.fillStyle = '#fde047';
  ctx.font = '700 22px Inter, sans-serif';
  ctx.fillText('↓   THRU TRAFFIC   ↓', 256, 98);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createWaterNormalTexture(): THREE.CanvasTexture {
  const W = 256, H = 256;
  const [c, ctx] = makeCanvas(W, H);
  const img = ctx.createImageData(W, H);

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = (x / W) * Math.PI * 2;
      const v = (y / H) * Math.PI * 2;
      const dx =
        Math.cos(u * 3 + v * 2) * 0.35 +
        Math.cos(u * 7 - v * 5) * 0.2 +
        Math.sin(u * 11 + v * 9) * 0.1;
      const dy =
        Math.sin(u * 2 - v * 4) * 0.35 +
        Math.cos(u * 6 + v * 6) * 0.2 +
        Math.cos(u * 9 - v * 11) * 0.1;

      const idx = (y * W + x) * 4;
      img.data[idx] = Math.floor((dx * 0.5 + 0.5) * 255);
      img.data[idx + 1] = Math.floor((dy * 0.5 + 0.5) * 255);
      img.data[idx + 2] = 240;
      img.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return finalizeTexture(c, 0.04, 0.04, false);
}

export function createWorldMaterials(): FacadeMaterialSet {
  const byKind: Record<BuildingKind, THREE.MeshStandardMaterial> = {
    skyscraper: createSkyscraperMaterial(),
    condo: createCondoMaterial(),
    commercial: createCommercialMaterial(),
    mall: createMallMaterial(),
    house: createHouseMaterial(),
    church: createHeritageMaterial(true),
    heritage: createHeritageMaterial(false),
    school: createSchoolMaterial(),
    hospital: createHospitalMaterial(),
    industrial: createIndustrialMaterial(),
  };

  const flatRoof = new THREE.MeshStandardMaterial({
    map: createFlatRoofTexture(),
    vertexColors: true,
    roughness: 0.9,
    metalness: 0.06,
  });

  const pitchedMaps = createPitchedRoofTextures();
  const pitchedRoof = new THREE.MeshStandardMaterial({
    map: pitchedMaps.map,
    bumpMap: pitchedMaps.bumpMap,
    bumpScale: 0.45,
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.18,
  });

  const asphaltMaps = createAsphaltMaps();
  const road = new THREE.MeshStandardMaterial({
    map: asphaltMaps.map,
    bumpMap: asphaltMaps.bumpMap,
    bumpScale: 0.14,
    roughnessMap: asphaltMaps.roughnessMap,
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.08,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const sidewalkMaps = createSidewalkMaps();
  const sidewalk = new THREE.MeshStandardMaterial({
    map: sidewalkMaps.map,
    bumpMap: sidewalkMaps.bumpMap,
    bumpScale: 0.12,
    roughness: 0.88,
    metalness: 0.03,
  });

  const curb = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.84,
    metalness: 0.05,
  });

  const ground = new THREE.MeshStandardMaterial({
    map: createGroundTexture(),
    vertexColors: true,
    roughness: 0.96,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: 4,
    polygonOffsetUnits: 4,
  });

  const billboardTex = createBillboardTexture();
  const billboard = new THREE.MeshStandardMaterial({
    map: billboardTex,
    emissiveMap: billboardTex,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 0.12,
    roughness: 0.45,
  });

  const gantryTex = createHighwayGantrySignTexture();
  const gantrySign = new THREE.MeshStandardMaterial({
    map: gantryTex,
    emissiveMap: gantryTex,
    emissive: new THREE.Color(0xd1fae5),
    emissiveIntensity: 0.08,
    roughness: 0.4,
  });

  const waterNormal = createWaterNormalTexture();
  const water = new THREE.MeshStandardMaterial({
    color: 0x16669c,
    normalMap: waterNormal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.16,
    metalness: 0.45,
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 2,
  });

  const lampGlow = new THREE.MeshBasicMaterial({
    map: createLampGlowTexture(),
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const beaconMat = new THREE.MeshBasicMaterial({
    color: 0xff2a2a,
  });

  return {
    byKind,
    flatRoof,
    pitchedRoof,
    road,
    sidewalk,
    curb,
    ground,
    billboard,
    gantrySign,
    water,
    waterNormal,
    lampGlow,
    beaconMat,
    setNightFactor(factor: number) {
      byKind.skyscraper.emissiveIntensity = 0.05 + factor * 1.1;
      byKind.condo.emissiveIntensity = 0.04 + factor * 0.95;
      byKind.commercial.emissiveIntensity = 0.08 + factor * 1.08;
      byKind.mall.emissiveIntensity = 0.12 + factor * 1.12;
      byKind.house.emissiveIntensity = 0.03 + factor * 0.9;
      byKind.church.emissiveIntensity = 0.05 + factor * 1.05;
      byKind.heritage.emissiveIntensity = 0.04 + factor * 0.88;
      byKind.school.emissiveIntensity = 0.02 + factor * 0.55;
      byKind.hospital.emissiveIntensity = 0.1 + factor * 1.08;
      byKind.industrial.emissiveIntensity = 0.03 + factor * 0.65;
      billboard.emissiveIntensity = 0.12 + factor * 0.88;
      gantrySign.emissiveIntensity = 0.06 + factor * 0.52;
      lampGlow.opacity = Math.max(0, (factor - 0.15) * 0.72);
    },
  };
}
