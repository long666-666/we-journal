import type { GalaxyPoint } from '../../domain/galaxyModel';
import { publicAsset } from '../../domain/publicAsset';

export interface View {
  yaw: number;
  pitch: number;
  zoom: number;
  target: GalaxyPoint;
}
export interface Projected extends GalaxyPoint { depth: number; scale: number }
export const origin = { x: 0, y: 0, z: 0 };
export const firstView: View = { yaw: .12, pitch: -.53, zoom: 1, target: origin };
const TAU = Math.PI * 2;
const extent = 1.82;

export function seededRandom(seed: number) {
  let value = seed >>> 0;
  return () => {
    value = (Math.imul(value, 1_664_525) + 1_013_904_223) >>> 0;
    return value / 4_294_967_296;
  };
}

// Orthographic camera. The disc, dust, orbital paths and accessible hit targets
// all use this basis. The vertical component gives the stellar halo real thickness.
export function camera(view: View, width: number, height: number) {
  const portrait = Math.min(1, Math.max(0, (1 - width / height) * 2));
  const roll = -.31 - portrait * .54;
  const c = Math.cos(roll), s = Math.sin(roll);
  const u = Math.cos(view.yaw), v = Math.sin(view.yaw);
  const p = Math.sin(view.pitch), q = Math.cos(view.pitch);
  const unit = Math.min(width * (.46 + portrait * .095), height * .69) * view.zoom;
  const xx = (c * u + s * p * v) * unit, xy = (s * u - c * p * v) * unit;
  const zx = (-c * v + s * p * u) * unit, zy = (-s * v - c * p * u) * unit;
  const yx = -s * q * unit, yy = c * q * unit;
  const target = view.target;
  const cx = width * .5 - xx * target.x - zx * target.z - yx * target.y;
  const cy = height * (width < 620 ? .48 : .47) - xy * target.x - zy * target.z - yy * target.y;
  const project = ({ x, y, z }: GalaxyPoint): Projected => {
    const depth = (x * v + z * u) * q + y * p;
    return {
      x: cx + xx * x + zx * z + yx * y, y: cy + xy * x + zy * z + yy * y,
      z, depth, scale: view.zoom / (1 + depth * .19),
    };
  };
  return { project, xx, xy, zx, zy, cx, cy, unit };
}
export type Camera = ReturnType<typeof camera>;

function mistSprite(color: string) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(48, 48, 0, 48, 48, 48);
  for (const [offset, alpha] of [[0, 1], [.18, .73], [.43, .34], [.72, .09], [1, 0]]) {
    g.addColorStop(offset, 'rgba(' + color + ',' + alpha + ')');
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 96, 96);
  return canvas;
}

// The spiral field is baked once in disc coordinates. Only one texture lookup
// per frame, including on machines without WebGL or a dedicated GPU.
function bakeDisc(photo?: HTMLImageElement) {
  const sheet = document.createElement('canvas');
  const size = 2048;
  sheet.width = sheet.height = size;
  const ctx = sheet.getContext('2d')!;
  const random = seededRandom(20261227);
  const scale = size / (2 * extent);
  const center = size / 2;
  const mist = ['54,97,206', '115,113,234', '139,198,251', '225,116,169', '255,181,104'].map(mistSprite);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  ctx.translate(center, center);
  if (photo) {
    // Undo the inclination of the bundled Andromeda plate around its nucleus.
    // The camera applies the live tilt below. Feather clipped edges of the plate.
    const plate = document.createElement('canvas');
    plate.width = photo.naturalWidth;
    plate.height = photo.naturalHeight;
    const layer = plate.getContext('2d')!;
    layer.drawImage(photo, 0, 0);
    layer.globalCompositeOperation = 'destination-in';
    for (const horizontal of [true, false]) {
      const g = layer.createLinearGradient(0, 0, horizontal ? plate.width : 0, horizontal ? 0 : plate.height);
      g.addColorStop(0, 'transparent'); g.addColorStop(.10, 'black');
      g.addColorStop(.90, 'black'); g.addColorStop(1, 'transparent');
      layer.fillStyle = g;
      layer.fillRect(0, 0, plate.width, plate.height);
    }
    ctx.save();
    ctx.scale(scale / 506, scale / 188);
    ctx.rotate(.448);
    ctx.drawImage(plate, -663, -598);
    ctx.restore();
  }
  ctx.globalCompositeOperation = 'lighter';
  const bell = () => random() + random() + random() + random() - 2;
  const tones = ['#91bfff', '#c7dbff', '#b4afff', '#ffe5ce', '#fff8f2'];
  // Loose star-forming regions. Smaller knots share their parent's position
  // so the arms have structure at several scales rather than even confetti.
  for (let i = 0; i < 3500; i++) {
    const r = .085 + random() * 1.52;
    const phase = .5 + 2.05 * Math.log(r / .45) + i % 3 * TAU / 3;
    const a = phase + .10 * Math.sin(phase * 5 + r * 9) + bell() * (.10 + .19 * random());
    const x = Math.cos(a) * r * scale, y = Math.sin(a) * r * scale;
    const fade = Math.min(1, (1.61 - r) * 2.3) * Math.min(1, r * 4);
    const cloud = r < .32 ? 4 : random() < .055 ? 3 : Math.floor(random() * 3);
    const w = (8 + random() ** 2 * 103) * (.7 + .32 * r);
    ctx.globalAlpha = fade * (.013 + .034 * random()) * (photo ? 1 : 2.45);
    ctx.drawImage(mist[cloud], x - w, y - w, 2 * w, 2 * w);
    for (let j = 0; j < 13; j++) {
      const px = x + bell() * w * .62, py = y + bell() * w * .62;
      const d = .4 + random() ** 6 * 1.45;
      ctx.fillStyle = tones[r < .32 ? 3 : Math.floor(random() * tones.length)];
      ctx.globalAlpha = fade * (.08 + random() ** 3 * .62);
      ctx.fillRect(px, py, d, d);
      if (j === 0 && i % 4 === 0) {
        const k = 3 + random() * 14;
        ctx.globalAlpha = fade * (.08 + random() * .28);
        ctx.drawImage(mist[cloud], px - k, py - k, k * 2, k * 2);
      }
    }
  }
  if (!photo) {
    for (const r of [230, 155, 117, 67, 45]) {
      ctx.globalAlpha = .52;
      ctx.drawImage(mist[4], -r, -r, r * 2, r * 2);
    }
  }
  ctx.globalCompositeOperation = 'destination-in';
  ctx.globalAlpha = 1;
  const mask = ctx.createRadialGradient(0, 0, 0, 0, 0, center);
  mask.addColorStop(0, 'black'); mask.addColorStop(.68, 'black'); mask.addColorStop(1, 'transparent');
  ctx.fillStyle = mask;
  ctx.fillRect(-center, -center, size, size);
  return sheet;
}

let sheet: HTMLCanvasElement | undefined;
let loading: Promise<void> | undefined;
export function loadDisc() {
  if (!loading) {
    const plate = new Image();
    plate.src = publicAsset('/art/galaxy.webp');
    loading = plate.decode().then(() => { sheet = bakeDisc(plate); }, () => { sheet = bakeDisc(); });
  }
  return loading;
}

const dust = (() => {
  const random = seededRandom(20240711);
  const particles = [];
  for (let i = 0; i < 1750; i++) {
    const radius = .045 + random() * 1.55;
    const angle = .5 + 2.05 * Math.log(radius / .45) + i % 3 * TAU / 3
      + (random() - .5) * (i % 4 ? .79 : TAU);
    const thickness = (random() + random() + random() - 1.5) * (i % 5 ? .105 : .43);
    particles.push({
      x: Math.cos(angle) * radius, z: Math.sin(angle) * radius, y: thickness,
      size: .42 + random() ** 5 * 1.6,
      alpha: (.12 + random() ** 2 * .65) * Math.min(1, (1.62 - radius) * 2.4),
      color: radius < .37 ? '#ffd4a2' : ['#9bc8ff', '#c5d8ff', '#f5ecff', '#b8abfa'][i % 4],
    });
  }
  return particles;
})();

export function drawDisc(ctx: CanvasRenderingContext2D, lens: Camera, width: number, height: number, exposure: number) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  if (sheet) {
    ctx.save();
    ctx.globalAlpha = exposure;
    ctx.transform(lens.xx, lens.xy, lens.zx, lens.zy, lens.cx, lens.cy);
    ctx.drawImage(sheet, -extent, -extent, 2 * extent, 2 * extent);
    ctx.restore();
  }
  for (const grain of dust) {
    const p = lens.project(grain);
    if (p.x < 0 || p.x > width || p.y < 0 || p.y > height) continue;
    const size = grain.size * Math.min(1.5, Math.max(.76, p.scale));
    ctx.globalAlpha = grain.alpha * exposure;
    ctx.fillStyle = grain.color;
    ctx.fillRect(p.x, p.y, size, size);
  }
  ctx.restore();
}
