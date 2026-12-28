import * as THREE from 'three';

export interface PBRTextureSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

/** Deterministic periodic hash in [0, 1) so noise tiles seamlessly with integer period. */
function hashPeriodic(ix: number, iy: number, period: number, seed: number): number {
  const px = ((ix % period) + period) % period;
  const py = ((iy % period) + period) % period;
  let n = px * 374761393 + py * 668265263 + seed * 1442695041;
  n = (n ^ (n >>> 13)) * 1274126177;
  n = n ^ (n >>> 16);
  return (n >>> 0) / 4294967296;
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

function valueNoisePeriodic(x: number, y: number, period: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = smoothstep(x - x0);
  const fy = smoothstep(y - y0);

  const v00 = hashPeriodic(x0, y0, period, seed);
  const v10 = hashPeriodic(x0 + 1, y0, period, seed);
  const v01 = hashPeriodic(x0, y0 + 1, period, seed);
  const v11 = hashPeriodic(x0 + 1, y0 + 1, period, seed);

  const nx0 = v00 + (v10 - v00) * fx;
  const nx1 = v01 + (v11 - v01) * fx;
  return nx0 + (nx1 - nx0) * fy;
}

function fbmPeriodic(
  u: number,
  v: number,
  basePeriod: number,
  octaves: number,
  seed: number,
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoisePeriodic(u * period, v * period, period, seed + i * 31) * amp;
    norm += amp;
    period *= 2;
    amp *= 0.5;
  }
  return sum / norm;
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function makeCanvasTexture(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function heightToNormalCanvas(
  heights: Float32Array,
  size: number,
  strength: number,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const d = img.data;

  const at = (x: number, y: number): number => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return heights[wy * size + wx];
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);

      const idx = (y * size + x) * 4;
      d[idx] = clampByte((nx * invLen * 0.5 + 0.5) * 255);
      d[idx + 1] = clampByte((ny * invLen * 0.5 + 0.5) * 255);
      d[idx + 2] = clampByte((nz * invLen * 0.5 + 0.5) * 255);
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function createRoughnessCanvas(
  values: Float32Array,
  size: number,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const d = img.data;

  for (let i = 0; i < size * size; i++) {
    const b = clampByte(values[i] * 255);
    const idx = i * 4;
    d[idx] = b;
    d[idx + 1] = b;
    d[idx + 2] = b;
    d[idx + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

export class ProceduralTextureLibrary {
  readonly turf: PBRTextureSet;
  readonly dirt: PBRTextureSet;
  readonly ramp: PBRTextureSet;
  readonly concreteSide: PBRTextureSet;
  readonly metal: PBRTextureSet;
  readonly tire: PBRTextureSet;
  readonly rock: PBRTextureSet;
  readonly bark: PBRTextureSet;
  readonly leafCard: PBRTextureSet;
  readonly flakeNormal: THREE.CanvasTexture;
  readonly contactAO: THREE.CanvasTexture;
  // Neon City theme procedural textures (disposed cleanly with library)
  readonly wetAsphalt: PBRTextureSet;
  readonly buildingWindows: { map: THREE.CanvasTexture; emissiveMap: THREE.CanvasTexture };
  readonly chevronStrip: THREE.CanvasTexture;

  constructor() {
    this.turf = this.createTurfPBR(256);
    this.dirt = this.createDirtPBR(256);
    this.ramp = this.createRampPBR(256);
    this.concreteSide = this.createConcreteSidePBR(256);
    this.metal = this.createBrushedMetalPBR(256);
    this.tire = this.createTirePBR(128);
    this.rock = this.createRockPBR(256);
    this.bark = this.createBarkPBR(256);
    this.leafCard = this.createLeafCardPBR(256);
    this.flakeNormal = this.createMetallicFlakeNormalMap(256);
    this.contactAO = this.createContactAOTexture(128);
    this.wetAsphalt = this.createWetAsphaltPBR(256);
    this.buildingWindows = this.createBuildingWindowsTexture(256);
    this.chevronStrip = this.createChevronStripTexture(256);
  }

  private createTurfPBR(size: number): PBRTextureSet {
    const albedo = document.createElement('canvas');
    albedo.width = size;
    albedo.height = size;
    const ctx = albedo.getContext('2d')!;
    const img = ctx.createImageData(size, size);
    const heights = new Float32Array(size * size);
    const rough = new Float32Array(size * size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      const cellY = y < size / 2 ? 0 : 1;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const cellX = x < size / 2 ? 0 : 1;
        const checker = (cellX + cellY) % 2 === 0 ? 1.0 : 0.9;

        const macro = fbmPeriodic(u, v, 4, 4, 11);
        const micro = valueNoisePeriodic(u * 48, v * 48, 48, 29);
        const grit = valueNoisePeriodic(u * 96, v * 96, 96, 53);

        const h = macro * 0.55 + micro * 0.3 + grit * 0.15;
        const i = y * size + x;
        heights[i] = h;
        rough[i] = 0.84 + (1 - macro) * 0.12;

        // Subtle grid line for clear speed perception
        const onBorder = x < 2 || y < 2 || Math.abs(x - size / 2) < 1 || Math.abs(y - size / 2) < 1;
        const lineBoost = onBorder ? 1.08 : 1.0;

        const baseR = (80 + macro * 26 + micro * 12) * checker * lineBoost;
        const baseG = (98 + macro * 28 + micro * 14) * checker * lineBoost;
        const baseB = (62 + macro * 18 + micro * 9) * checker * lineBoost;

        const idx = i * 4;
        img.data[idx] = clampByte(baseR);
        img.data[idx + 1] = clampByte(baseG);
        img.data[idx + 2] = clampByte(baseB);
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    return {
      map: makeCanvasTexture(albedo, true),
      normalMap: makeCanvasTexture(heightToNormalCanvas(heights, size, 3.2), false),
      roughnessMap: makeCanvasTexture(createRoughnessCanvas(rough, size), false),
    };
  }

  private createDirtPBR(size: number): PBRTextureSet {
    const albedo = document.createElement('canvas');
    albedo.width = size;
    albedo.height = size;
    const ctx = albedo.getContext('2d')!;
    const img = ctx.createImageData(size, size);
    const heights = new Float32Array(size * size);
    const rough = new Float32Array(size * size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;

        // Longitudinal tire-rut streaks + compacted clay fBM + tiny pebble specs
        const macro = fbmPeriodic(u, v, 4, 4, 71);
        const streak = fbmPeriodic(u * 2, v * 0.5, 8, 3, 97);
        const pebbles = valueNoisePeriodic(u * 64, v * 64, 64, 131);
        const speck = pebbles > 0.86 ? (pebbles - 0.86) * 4.5 : 0;

        const h = macro * 0.5 + streak * 0.35 + speck * 0.35;
        const i = y * size + x;
        heights[i] = h;
        rough[i] = 0.78 + (1 - streak) * 0.16 - speck * 0.1;

        const r = 128 + (macro - 0.5) * 34 + (streak - 0.5) * 18 + speck * 28;
        const g = 97 + (macro - 0.5) * 26 + (streak - 0.5) * 14 + speck * 22;
        const b = 68 + (macro - 0.5) * 18 + (streak - 0.5) * 10 + speck * 16;

        const idx = i * 4;
        img.data[idx] = clampByte(r);
        img.data[idx + 1] = clampByte(g);
        img.data[idx + 2] = clampByte(b);
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    return {
      map: makeCanvasTexture(albedo, true),
      normalMap: makeCanvasTexture(heightToNormalCanvas(heights, size, 4.2), false),
      roughnessMap: makeCanvasTexture(createRoughnessCanvas(rough, size), false),
    };
  }

  private createRampPBR(size: number): PBRTextureSet {
    // Neutral bright grayscale-tinted brushed/scored concrete-clay so material color tints it cleanly
    const albedo = document.createElement('canvas');
    albedo.width = size;
    albedo.height = size;
    const ctx = albedo.getContext('2d')!;
    const img = ctx.createImageData(size, size);
    const heights = new Float32Array(size * size);
    const rough = new Float32Array(size * size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      // Subtle transverse grip grooves across ramp faces
      const groove = Math.sin(v * Math.PI * 2 * 16) * 0.5 + 0.5;
      const seam = Math.abs(((v * 2) % 1) - 0.5) > 0.485 ? 0.14 : 0;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const macro = fbmPeriodic(u, v, 4, 4, 157);
        const micro = valueNoisePeriodic(u * 40, v * 40, 40, 179);

        const h = macro * 0.45 + micro * 0.25 + groove * 0.22 - seam;
        const i = y * size + x;
        heights[i] = h;
        // Semi-gloss worn strips for dynamic ramp specular highlights
        rough[i] = 0.44 + (1 - macro) * 0.28 + groove * 0.08;

        const shade = 212 + (macro - 0.5) * 44 + (micro - 0.5) * 18 + (groove - 0.5) * 14 - seam * 95;
        const idx = i * 4;
        img.data[idx] = clampByte(shade);
        img.data[idx + 1] = clampByte(shade * 0.99);
        img.data[idx + 2] = clampByte(shade * 0.97);
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    return {
      map: makeCanvasTexture(albedo, true),
      normalMap: makeCanvasTexture(heightToNormalCanvas(heights, size, 3.6), false),
      roughnessMap: makeCanvasTexture(createRoughnessCanvas(rough, size), false),
    };
  }

  private createConcreteSidePBR(size: number): PBRTextureSet {
    const albedo = document.createElement('canvas');
    albedo.width = size;
    albedo.height = size;
    const ctx = albedo.getContext('2d')!;
    const img = ctx.createImageData(size, size);
    const heights = new Float32Array(size * size);
    const rough = new Float32Array(size * size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      const strata = fbmPeriodic(0.5, v, 6, 3, 211);
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const macro = fbmPeriodic(u, v, 4, 4, 223);
        const h = macro * 0.6 + strata * 0.4;
        const i = y * size + x;
        heights[i] = h;
        rough[i] = 0.8 + (1 - h) * 0.16;

        const r = 74 + macro * 26 + strata * 16;
        const g = 68 + macro * 24 + strata * 14;
        const b = 60 + macro * 20 + strata * 12;

        const idx = i * 4;
        img.data[idx] = clampByte(r);
        img.data[idx + 1] = clampByte(g);
        img.data[idx + 2] = clampByte(b);
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    return {
      map: makeCanvasTexture(albedo, true),
      normalMap: makeCanvasTexture(heightToNormalCanvas(heights, size, 4.0), false),
      roughnessMap: makeCanvasTexture(createRoughnessCanvas(rough, size), false),
    };
  }

  private createBrushedMetalPBR(size: number): PBRTextureSet {
    const albedo = document.createElement('canvas');
    albedo.width = size;
    albedo.height = size;
    const ctx = albedo.getContext('2d')!;
    const img = ctx.createImageData(size, size);
    const heights = new Float32Array(size * size);
    const rough = new Float32Array(size * size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      const lineBase = valueNoisePeriodic(0, v * 64, 64, 251);
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const brush = lineBase * 0.65 + valueNoisePeriodic(u * 4, v * 96, 96, 263) * 0.35;
        const i = y * size + x;
        heights[i] = brush;
        rough[i] = 0.18 + brush * 0.22;

        const shade = 205 + (brush - 0.5) * 42;
        const idx = i * 4;
        img.data[idx] = clampByte(shade);
        img.data[idx + 1] = clampByte(shade);
        img.data[idx + 2] = clampByte(shade + 4);
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    return {
      map: makeCanvasTexture(albedo, true),
      normalMap: makeCanvasTexture(heightToNormalCanvas(heights, size, 1.8), false),
      roughnessMap: makeCanvasTexture(createRoughnessCanvas(rough, size), false),
    };
  }

  private createTirePBR(size: number): PBRTextureSet {
    const albedo = document.createElement('canvas');
    albedo.width = size;
    albedo.height = size;
    const ctx = albedo.getContext('2d')!;
    const img = ctx.createImageData(size, size);
    const heights = new Float32Array(size * size);
    const rough = new Float32Array(size * size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      const knobRow = Math.sin(v * Math.PI * 2 * 14) > 0.15 ? 1 : 0;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const knobCol = Math.sin(u * Math.PI * 2 * 5 + (knobRow ? 0 : Math.PI * 0.5)) > -0.15 ? 1 : 0;
        const lug = knobRow * knobCol;
        const grit = valueNoisePeriodic(u * 32, v * 32, 32, 307);

        const i = y * size + x;
        heights[i] = lug * 0.8 + grit * 0.2;
        rough[i] = 0.78 + (1 - lug) * 0.16;

        const shade = 26 + lug * 14 + grit * 8;
        const idx = i * 4;
        img.data[idx] = clampByte(shade);
        img.data[idx + 1] = clampByte(shade + 1);
        img.data[idx + 2] = clampByte(shade + 3);
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    return {
      map: makeCanvasTexture(albedo, true),
      normalMap: makeCanvasTexture(heightToNormalCanvas(heights, size, 5.0), false),
      roughnessMap: makeCanvasTexture(createRoughnessCanvas(rough, size), false),
    };
  }

  private createRockPBR(size: number): PBRTextureSet {
    const albedo = document.createElement('canvas');
    albedo.width = size;
    albedo.height = size;
    const ctx = albedo.getContext('2d')!;
    const img = ctx.createImageData(size, size);
    const heights = new Float32Array(size * size);
    const rough = new Float32Array(size * size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const macro = fbmPeriodic(u, v, 4, 5, 401);
        const ridge = 1.0 - Math.abs(fbmPeriodic(u, v, 6, 3, 419) * 2.0 - 1.0);
        const micro = valueNoisePeriodic(u * 48, v * 48, 48, 433);
        const h = macro * 0.55 + ridge * 0.3 + micro * 0.15;

        const i = y * size + x;
        heights[i] = h;
        rough[i] = 0.72 + (1 - ridge) * 0.24;

        const lichen = macro > 0.68 ? (macro - 0.68) * 1.4 : 0;
        const shade = 92 + h * 78;
        const idx = i * 4;
        img.data[idx] = clampByte(shade + 4 - lichen * 18);
        img.data[idx + 1] = clampByte(shade + 2 + lichen * 12);
        img.data[idx + 2] = clampByte(shade - 4 - lichen * 20);
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    return {
      map: makeCanvasTexture(albedo, true),
      normalMap: makeCanvasTexture(heightToNormalCanvas(heights, size, 5.2), false),
      roughnessMap: makeCanvasTexture(createRoughnessCanvas(rough, size), false),
    };
  }

  private createBarkPBR(size: number): PBRTextureSet {
    const albedo = document.createElement('canvas');
    albedo.width = size;
    albedo.height = size;
    const ctx = albedo.getContext('2d')!;
    const img = ctx.createImageData(size, size);
    const heights = new Float32Array(size * size);
    const rough = new Float32Array(size * size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        // Stretched vertical fibrous bark fissures
        const groove = fbmPeriodic(u * 2.5, v * 0.5, 6, 4, 461);
        const fine = valueNoisePeriodic(u * 36, v * 12, 36, 487);
        const h = groove * 0.7 + fine * 0.3;

        const i = y * size + x;
        heights[i] = h;
        rough[i] = 0.84 + (1 - h) * 0.14;

        const idx = i * 4;
        img.data[idx] = clampByte(62 + h * 54);
        img.data[idx + 1] = clampByte(44 + h * 38);
        img.data[idx + 2] = clampByte(30 + h * 26);
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    return {
      map: makeCanvasTexture(albedo, true),
      normalMap: makeCanvasTexture(heightToNormalCanvas(heights, size, 6.0), false),
      roughnessMap: makeCanvasTexture(createRoughnessCanvas(rough, size), false),
    };
  }

  private createLeafCardPBR(size: number): PBRTextureSet {
    const albedo = document.createElement('canvas');
    albedo.width = size;
    albedo.height = size;
    const ctx = albedo.getContext('2d')!;
    ctx.clearRect(0, 0, size, size);

    const normalCanvas = document.createElement('canvas');
    normalCanvas.width = size;
    normalCanvas.height = size;
    const nctx = normalCanvas.getContext('2d')!;
    nctx.fillStyle = 'rgb(128,128,255)';
    nctx.fillRect(0, 0, size, size);

    const roughCanvas = document.createElement('canvas');
    roughCanvas.width = size;
    roughCanvas.height = size;
    const rctx = roughCanvas.getContext('2d')!;
    rctx.fillStyle = 'rgb(175,175,175)';
    rctx.fillRect(0, 0, size, size);

    // Paint layered organic leaf cluster with crisp alpha mask for alphaTest leaf cards
    const cx = size * 0.5;
    const cy = size * 0.5;
    const leafCount = 46;
    for (let i = 0; i < leafCount; i++) {
      const seedA = hashPeriodic(i, 7, 128, 521);
      const seedB = hashPeriodic(i, 19, 128, 547);
      const seedC = hashPeriodic(i, 31, 128, 571);
      const angle = seedA * Math.PI * 2;
      const dist = Math.pow(seedB, 0.72) * size * 0.34;
      const lx = cx + Math.cos(angle) * dist;
      const ly = cy + Math.sin(angle) * dist;
      const rw = 16 + seedC * 18;
      const rh = 8 + seedA * 9;

      const shade = 0.65 + seedC * 0.45;
      const r = clampByte(66 * shade + 12);
      const g = clampByte(118 * shade + 24);
      const b = clampByte(48 * shade + 6);

      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(angle + (seedB - 0.5) * 0.8);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.beginPath();
      ctx.ellipse(0, 0, rw, rh, 0, 0, Math.PI * 2);
      ctx.fill();
      // Mid-vein highlight
      ctx.strokeStyle = `rgba(${clampByte(r + 34)},${clampByte(g + 38)},${clampByte(b + 12)},0.65)`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-rw * 0.75, 0);
      ctx.lineTo(rw * 0.75, 0);
      ctx.stroke();
      ctx.restore();

      // Tilt leaf normals radially for lush sunlit volume
      const nx = clampByte((Math.cos(angle) * 0.32 + 0.5) * 255);
      const ny = clampByte((Math.sin(angle) * 0.32 + 0.5) * 255);
      nctx.save();
      nctx.translate(lx, ly);
      nctx.rotate(angle);
      nctx.fillStyle = `rgb(${nx},${ny},225)`;
      nctx.beginPath();
      nctx.ellipse(0, 0, rw, rh, 0, 0, Math.PI * 2);
      nctx.fill();
      nctx.restore();

      const rb = clampByte(118 + (1 - seedC) * 70);
      rctx.save();
      rctx.translate(lx, ly);
      rctx.rotate(angle);
      rctx.fillStyle = `rgb(${rb},${rb},${rb})`;
      rctx.beginPath();
      rctx.ellipse(0, 0, rw, rh, 0, 0, Math.PI * 2);
      rctx.fill();
      rctx.restore();
    }

    const map = makeCanvasTexture(albedo, true);
    map.wrapS = THREE.ClampToEdgeWrapping;
    map.wrapT = THREE.ClampToEdgeWrapping;
    const normalMap = makeCanvasTexture(normalCanvas, false);
    normalMap.wrapS = THREE.ClampToEdgeWrapping;
    normalMap.wrapT = THREE.ClampToEdgeWrapping;
    const roughnessMap = makeCanvasTexture(roughCanvas, false);
    roughnessMap.wrapS = THREE.ClampToEdgeWrapping;
    roughnessMap.wrapT = THREE.ClampToEdgeWrapping;

    return { map, normalMap, roughnessMap };
  }

  /** High-frequency seamless metallic micro-flake normal map for clearcoat paint sparkle. */
  private createMetallicFlakeNormalMap(size: number): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const img = ctx.createImageData(size, size);
    const d = img.data;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const spark = hashPeriodic(x, y, size, 613);
        let nx = 0;
        let ny = 0;
        let nz = 1.0;
        // ~28% tilted metallic micro-flakes scatter sharp specular glints under sunlight
        if (spark > 0.72) {
          nx = (hashPeriodic(x, y, size, 641) - 0.5) * 0.75;
          ny = (hashPeriodic(x, y, size, 677) - 0.5) * 0.75;
          const inv = 1 / Math.hypot(nx, ny, nz);
          nx *= inv;
          ny *= inv;
          nz *= inv;
        }
        const idx = (y * size + x) * 4;
        d[idx] = clampByte((nx * 0.5 + 0.5) * 255);
        d[idx + 1] = clampByte((ny * 0.5 + 0.5) * 255);
        d[idx + 2] = clampByte((nz * 0.5 + 0.5) * 255);
        d[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return makeCanvasTexture(canvas, false, 4, 4);
  }

  /** Seamless rain-slicked dark asphalt with low-roughness puddle noise patches. */
  private createWetAsphaltPBR(size: number): PBRTextureSet {
    const albedo = document.createElement('canvas');
    albedo.width = size;
    albedo.height = size;
    const ctx = albedo.getContext('2d')!;
    const img = ctx.createImageData(size, size);
    const heights = new Float32Array(size * size);
    const rough = new Float32Array(size * size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const puddleField = fbmPeriodic(u, v, 3, 4, 701);
        const grain = valueNoisePeriodic(u * 80, v * 80, 80, 727);
        const macro = fbmPeriodic(u, v, 6, 3, 751);

        // Smooth puddle mask: low roughness (0.04..0.12) inside puddles for sharp envMap reflections
        const puddle = Math.max(0, Math.min(1, (puddleField - 0.44) / 0.14));
        const i = y * size + x;
        heights[i] = (macro * 0.45 + grain * 0.55) * (1.0 - puddle * 0.92);
        rough[i] = (0.48 + macro * 0.2) * (1 - puddle) + (0.05 + grain * 0.04) * puddle;

        const baseR = 11 + grain * 9 + macro * 5;
        const baseG = 13 + grain * 9 + macro * 6;
        const baseB = 24 + grain * 12 + macro * 10;
        const wetDarken = 1.0 - puddle * 0.42;

        const idx = i * 4;
        img.data[idx] = clampByte(baseR * wetDarken);
        img.data[idx + 1] = clampByte(baseG * wetDarken);
        img.data[idx + 2] = clampByte(baseB * wetDarken + puddle * 6);
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    return {
      map: makeCanvasTexture(albedo, true),
      normalMap: makeCanvasTexture(heightToNormalCanvas(heights, size, 3.8), false),
      roughnessMap: makeCanvasTexture(createRoughnessCanvas(rough, size), false),
    };
  }

  /** Procedural skyscraper facade window grid with glowing cyan/magenta/amber office lights. */
  private createBuildingWindowsTexture(size: number): {
    map: THREE.CanvasTexture;
    emissiveMap: THREE.CanvasTexture;
  } {
    const albedo = document.createElement('canvas');
    albedo.width = size;
    albedo.height = size;
    const ctx = albedo.getContext('2d')!;
    ctx.fillStyle = '#090b1a';
    ctx.fillRect(0, 0, size, size);

    const emissive = document.createElement('canvas');
    emissive.width = size;
    emissive.height = size;
    const ectx = emissive.getContext('2d')!;
    ectx.fillStyle = '#000000';
    ectx.fillRect(0, 0, size, size);

    const cols = 12;
    const rows = 24;
    const cellW = size / cols;
    const cellH = size / rows;
    const palette = ['#00e5ff', '#ff2a9d', '#818cf8', '#fbbf24', '#38bdf8'];

    for (let r = 0; r < rows; r++) {
      const floorLitBias = hashPeriodic(r, 3, 64, 811);
      for (let c = 0; c < cols; c++) {
        const x = c * cellW + 3;
        const y = r * cellH + 2.5;
        const w = cellW - 6;
        const h = cellH - 5;

        ctx.fillStyle = '#0c1022';
        ctx.fillRect(x, y, w, h);

        const chance = hashPeriodic(c, r, 64, 829);
        if (chance > 0.72 - floorLitBias * 0.14) {
          const colorIdx = Math.floor(hashPeriodic(c, r, 64, 853) * palette.length) % palette.length;
          const color = palette[colorIdx];
          ectx.fillStyle = color;
          ectx.fillRect(x, y, w, h);
          ctx.fillStyle = color;
          ctx.fillRect(x, y, w, h);
        }
      }
    }

    return {
      map: makeCanvasTexture(albedo, true, 1, 2),
      emissiveMap: makeCanvasTexture(emissive, true, 1, 2),
    };
  }

  /** Animated neon directional chevron strip pointing forward (-Z in UV space). */
  private createChevronStripTexture(size: number): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, size, size);

    const drawChevron = (cy: number, stroke: string, width: number, alpha: number): void => {
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(size * 0.14, cy + size * 0.18);
      ctx.lineTo(size * 0.5, cy - size * 0.12);
      ctx.lineTo(size * 0.86, cy + size * 0.18);
      ctx.stroke();
      ctx.restore();
    };

    for (const cy of [size * 0.28, size * 0.78]) {
      drawChevron(cy, '#00f0ff', 22, 0.35);
      drawChevron(cy, '#00f0ff', 10, 0.95);
      drawChevron(cy, '#e0fbff', 4, 1.0);
    }

    const tex = makeCanvasTexture(canvas, true, 1, 1);
    tex.needsUpdate = true;
    return tex;
  }

  /** Generates a crisp original neon billboard canvas texture (zero external downloads). */
  createBillboardTexture(
    title: string,
    subtitle: string,
    accentHex: string,
  ): THREE.CanvasTexture {
    const width = 512;
    const height = 224;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d')!;

    // Dark obsidian glass panel
    const bg = ctx.createLinearGradient(0, 0, width, height);
    bg.addColorStop(0, '#090b1d');
    bg.addColorStop(1, '#160d2e');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    // Subtle scanlines
    ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
    for (let y = 0; y < height; y += 6) {
      ctx.fillRect(0, y, width, 2);
    }

    // Glowing neon border frame
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 10;
    ctx.shadowColor = accentHex;
    ctx.shadowBlur = 18;
    ctx.strokeRect(14, 14, width - 28, height - 28);

    // Crisp title
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 58px ui-sans-serif, system-ui, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(title, width / 2, height * 0.44);

    // Subtitle
    ctx.shadowBlur = 10;
    ctx.fillStyle = accentHex;
    ctx.font = '700 22px ui-monospace, Menlo, monospace';
    ctx.fillText(subtitle, width / 2, height * 0.72);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return tex;
  }

  private createContactAOTexture(size: number): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const cx = size * 0.5;
    const cy = size * 0.5;
    const grad = ctx.createRadialGradient(cx, cy, size * 0.06, cx, cy, size * 0.48);
    grad.addColorStop(0.0, 'rgba(0, 0, 0, 0.52)');
    grad.addColorStop(0.45, 'rgba(0, 0, 0, 0.26)');
    grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  dispose(): void {
    const sets = [
      this.turf,
      this.dirt,
      this.ramp,
      this.concreteSide,
      this.metal,
      this.tire,
      this.rock,
      this.bark,
      this.leafCard,
      this.wetAsphalt,
    ];
    for (const set of sets) {
      set.map.dispose();
      set.normalMap.dispose();
      set.roughnessMap.dispose();
    }
    this.buildingWindows.map.dispose();
    this.buildingWindows.emissiveMap.dispose();
    this.chevronStrip.dispose();
    this.flakeNormal.dispose();
    this.contactAO.dispose();
  }
}
