// Orthographic projection of NASA Earth Observatory's 2016 Black Marble global map.
// Source: https://science.nasa.gov/earth/earth-observatory/earth-at-night/maps/
// Match ProtectionFlow's longitude convention so that its route markers stay on the map.
export function createNightEarth(size: number, onReady: () => void) {
  const disc = document.createElement('canvas');
  disc.width = disc.height = size;
  const context = disc.getContext('2d');
  const frame = context?.createImageData(size, size);
  const u = new Int32Array(size * size);
  const row = new Int32Array(size * size);
  let map: ImageData | undefined;
  let lastTilt = NaN;
  let lastSpin = NaN;
  const image = new Image();
  image.onload = () => {
    const atlas = document.createElement('canvas');
    atlas.width = image.naturalWidth;
    atlas.height = image.naturalHeight;
    const reader = atlas.getContext('2d', { willReadFrequently: true });
    if (!reader) return;
    reader.drawImage(image, 0, 0);
    map = reader.getImageData(0, 0, atlas.width, atlas.height);
    onReady();
  };
  image.src = '/earth-night.webp';

  return {
    dispose() { image.onload = null; },
    render(rotation: number, tilt: number) {
      if (!map || !context || !frame) return null;
      const { width, height, data } = map;
      const tiltStep = Math.round(tilt * 200);
      const spin = Math.round(rotation * width / (2 * Math.PI));
      if (tiltStep === lastTilt && spin === lastSpin) return disc;
      // Tilt changes on drag. During steady rotation only the horizontal texture offset changes.
      if (tiltStep !== lastTilt) {
        const c = Math.cos(tiltStep / 200);
        const s = Math.sin(tiltStep / 200);
        for (let i = 0; i < row.length; i++) {
          const x = 2 * (i % size + 0.5) / size - 1;
          const y = 1 - 2 * (Math.floor(i / size) + 0.5) / size;
          const depth = 1 - x * x - y * y;
          if (depth <= 0) { row[i] = -1; continue; }
          const z = Math.sqrt(depth);
          const latitude = Math.asin(Math.max(-1, Math.min(1, y * c + z * s)));
          const longitude = Math.atan2(y * s - z * c, x);
          u[i] = Math.floor((0.5 + longitude / (2 * Math.PI)) * width);
          row[i] = Math.min(height - 1, Math.floor((0.5 - latitude / Math.PI) * height)) * width;
          frame.data[4 * i + 3] = 255;
        }
        lastTilt = tiltStep;
      }
      lastSpin = spin;
      const offset = ((-spin % width) + width) % width;
      for (let i = 0; i < row.length; i++) {
        if (row[i] < 0) continue;
        const src = (row[i] + (u[i] + offset) % width) * 4;
        const dest = i * 4;
        frame.data[dest] = data[src] * 0.89 + 2;
        frame.data[dest + 1] = data[src + 1] * 1.10 + data[src + 2] * 0.19 + 11;
        frame.data[dest + 2] = data[src + 2] * 1.32 + 27;
      }
      context.putImageData(frame, 0, 0);
      return disc;
    },
  };
}
