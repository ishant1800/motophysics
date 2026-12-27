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
  readonly contactAO: THREE.CanvasTexture;

  constructor() {
    this.turf = this.createTurfPBR(256);
    this.dirt = this.createDirtPBR(256);
    this.ramp = this.createRampPBR(256);
    this.concreteSide = this.createConcreteSidePBR(256);
    this.metal = this.createBrushedMetalPBR(256);
    this.tire = this.createTirePBR(128);
    this.contactAO = this.createContactAOTexture(128);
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
    ];
    for (const set of sets) {
      set.map.dispose();
      set.normalMap.dispose();
      set.roughnessMap.dispose();
    }
    this.contactAO.dispose();
  }
}
