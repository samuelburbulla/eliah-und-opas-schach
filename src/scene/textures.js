import * as THREE from 'three';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function createWoodTextures({
  baseHex = '#e6cfa8',
  grainHex = '#cda977',
  highlightHex = '#f3e2c4',
  seed = 42,
  size = 512,
  ringFreq = 9,
  streakFreq = 36,
  grainStrength = 0.45
} = {}) {
  const rand = mulberry32(seed);
  const base = hexToRgb(baseHex);
  const grain = hexToRgb(grainHex);
  const hi = hexToRgb(highlightHex);

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bumpCtx = bumpCanvas.getContext('2d');
  const bumpImg = bumpCtx.createImageData(size, size);
  const bumpData = bumpImg.data;

  const phaseA = rand() * Math.PI * 2;
  const phaseB = rand() * Math.PI * 2;
  const phaseC = rand() * Math.PI * 2;
  const knotX = 0.25 + rand() * 0.5;
  const knotY = 0.2 + rand() * 0.6;

  // Precompute fine horizontal streak offsets per row
  const rowJitter = new Float32Array(size);
  for (let y = 0; y < size; y++) {
    rowJitter[y] = (rand() - 0.5) * 0.14;
  }

  for (let y = 0; y < size; y++) {
    const ny = y / size;
    for (let x = 0; x < size; x++) {
      const nx = x / size;

      // Subtle natural straight-grained wood fiber warp
      const dx = nx - knotX;
      const dy = (ny - knotY) * 0.4;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const knotWarp = Math.exp(-dist * 9.0) * 0.08;

      const warp =
        Math.sin(nx * Math.PI * 2 + phaseA) * 0.025 +
        Math.sin(nx * Math.PI * 4 + ny * 1.4 + phaseB) * 0.012 +
        knotWarp;

      const ringVal = Math.sin((ny * ringFreq + warp * 1.6) * Math.PI * 2) * 0.5 + 0.5;
      const fineFiber =
        Math.sin((ny * streakFreq + warp * 4.5 + phaseC) * Math.PI * 2) * 0.5 + 0.5;
      const micro =
        Math.sin((ny * 150 + nx * 8 + phaseA) * Math.PI) * 0.5 + 0.5;

      const g = Math.min(
        1,
        Math.max(0, ringVal * 0.56 + fineFiber * 0.3 + micro * 0.14 + rowJitter[y])
      );

      const mix = g * grainStrength;
      const lightMix = Math.max(0, (0.5 - g) * 0.28);

      const r = Math.min(255, Math.max(0, base[0] * (1 - mix) + grain[0] * mix + (hi[0] - base[0]) * lightMix));
      const gr = Math.min(255, Math.max(0, base[1] * (1 - mix) + grain[1] * mix + (hi[1] - base[1]) * lightMix));
      const b = Math.min(255, Math.max(0, base[2] * (1 - mix) + grain[2] * mix + (hi[2] - base[2]) * lightMix));

      const idx = (y * size + x) * 4;
      data[idx] = r;
      data[idx + 1] = gr;
      data[idx + 2] = b;
      data[idx + 3] = 255;

      const bumpVal = Math.floor(110 + (fineFiber * 0.55 + micro * 0.45) * 90);
      bumpData[idx] = bumpVal;
      bumpData[idx + 1] = bumpVal;
      bumpData[idx + 2] = bumpVal;
      bumpData[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  bumpCtx.putImageData(bumpImg, 0, 0);

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 8;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.anisotropy = 4;

  return { map, bumpMap };
}

export function createFeltTexture(baseHex = '#2a4a35', seed = 101) {
  const size = 256;
  const rand = mulberry32(seed);
  const base = hexToRgb(baseHex);

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let i = 0; i < size * size; i++) {
    const n = (rand() - 0.5) * 18;
    const idx = i * 4;
    data[idx] = Math.min(255, Math.max(0, base[0] + n));
    data[idx + 1] = Math.min(255, Math.max(0, base[1] + n));
    data[idx + 2] = Math.min(255, Math.max(0, base[2] + n));
    data[idx + 3] = 255;
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 6);
  return tex;
}

export function createCoordinateTexture(labels, { rotation = 0 } = {}) {
  const width = 1024;
  const height = 128;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#e7cf9e';
  ctx.font = '600 46px "Fraunces", Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const step = width / labels.length;
  labels.forEach((label, idx) => {
    const cx = step * (idx + 0.5);
    const cy = height * 0.5;
    ctx.save();
    ctx.translate(cx, cy);
    if (rotation) ctx.rotate(rotation);
    ctx.shadowColor = 'rgba(20, 10, 4, 0.55)';
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 1;
    ctx.fillText(label, 0, 0);
    ctx.restore();
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function createTabletopTexture() {
  const size = 1024;
  const rand = mulberry32(777);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  // Warm sunlit honey-oak parlor tabletop with soft vignette
  const grad = ctx.createRadialGradient(size * 0.5, size * 0.45, size * 0.08, size * 0.5, size * 0.5, size * 0.72);
  grad.addColorStop(0, '#e5d4bc');
  grad.addColorStop(0.55, '#d5bfa0');
  grad.addColorStop(1, '#baa07e');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Subtle horizontal oak planks
  const plankCount = 8;
  const plankH = size / plankCount;
  for (let p = 0; p < plankCount; p++) {
    const y0 = p * plankH;
    const toneShift = (rand() - 0.5) * 10;
    ctx.fillStyle = toneShift > 0
      ? `rgba(255, 245, 228, ${Math.abs(toneShift) * 0.008})`
      : `rgba(88, 56, 30, ${Math.abs(toneShift) * 0.007})`;
    ctx.fillRect(0, y0, size, plankH);

    // Subtle grain lines inside plank
    for (let g = 0; g < 32; g++) {
      const gy = y0 + rand() * plankH;
      ctx.strokeStyle = `rgba(110, 74, 42, ${0.025 + rand() * 0.035})`;
      ctx.lineWidth = 0.8 + rand() * 1.8;
      ctx.beginPath();
      ctx.moveTo(0, gy);
      const wave = (rand() - 0.5) * 14;
      ctx.bezierCurveTo(size * 0.33, gy + wave, size * 0.66, gy - wave, size, gy + (rand() - 0.5) * 6);
      ctx.stroke();
    }

    // Fine plank seam
    ctx.fillStyle = 'rgba(72, 46, 24, 0.12)';
    ctx.fillRect(0, y0, size, 1.5);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}
