import type { GalaxyEpoch, GalaxyStar } from '../../domain/galaxyModel';
import { seededRandom, type Projected } from './galacticDisc';

const tau = Math.PI * 2;
export const smooth = (value: number) => {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
};

export function epochOf(star: GalaxyStar, index: number | null) {
  return index === null ? star.history.at(-1) : star.history[index];
}

export function signature(star: GalaxyStar, epoch: GalaxyEpoch | undefined, chapters: number) {
  const traits: string[] = [];
  if (epoch?.returnDays) traits.push('相隔 ' + epoch.returnDays + ' 天再聊');
  if (epoch?.quietMonths && epoch.lastActive >= 0) traits.push('沉寂 ' + epoch.quietMonths + ' 个月');
  if (epoch?.newborn) traits.push('初次亮起');
  if (epoch?.veteran) traits.push('老友星环');
  if (epoch?.nocturnal) traits.push('夜聊 ' + Math.round(epoch.nightRatio * 100) + '%');
  if (chapters) traits.push(chapters + ' 篇回忆');
  if (!traits.length) traits.push(star.orbit === 0 ? '金色恒星' : '活跃 ' + (epoch?.activeDays ?? star.activeDays) + ' 天');
  return traits;
}

export function orbitPosition(star: GalaxyStar, index: number | null, fraction: number) {
  if (index === null) return star.point;
  const epoch = star.history[index];
  const scale = epoch.orbitScale;
  const before = star.history[index - 1]?.orbitScale ?? scale;
  const entering = index === star.firstMonth;
  const start = entering ? Math.min(1.24 / star.radius, scale + .22) : before;
  const mix = smooth((fraction - (entering ? .27 * star.seed : 0)) / .69);
  const radius = start + (scale - start) * mix;
  return { x: star.point.x * radius, y: star.point.y, z: star.point.z * radius };
}

// Light curves for first appearances and reunions have a finite lifetime.
// A stationary timeline never replays the flash just because the view rotates.
export function lightCurve(star: GalaxyStar, index: number, fraction: number) {
  const record = star.history[index];
  const first = index === star.firstMonth;
  const before = star.history[index - 1];
  const intensity = (item?: GalaxyEpoch) => !item?.total ? 0 :
    item.count ? .66 + .34 * Math.min(1, Math.log1p(item.count) / 5) : .10 + .29 * Math.exp(-item.quietMonths / 3.7);
  const k = Math.max(0, (fraction - (first ? star.seed * .27 : 0)) / .72);
  const rise = smooth(k * 1.9);
  const pulse = first || record.returnDays ? Math.sin(Math.min(1, k) * Math.PI) ** 2 : 0;
  return { alpha: intensity(before) * (1 - rise) + intensity(record) * rise, pulse };
}

export function accentOrbit(ctx: CanvasRenderingContext2D, p: Projected, star: GalaxyStar, epoch: GalaxyEpoch | undefined,
  size: number, time: number, flash: number, chapters: number) {
  const { x, y } = p;
  const rotation = -.48 + star.seed * .59;
  const ratio = .28 + star.seed * .21;
  const r = Math.max(5, Math.min(17, size * .49));
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  if (epoch?.veteran) {
    ctx.lineWidth = .85;
    ctx.strokeStyle = epoch.nocturnal ? '#bcbeffcf' : '#ffcf95ca';
    ctx.beginPath(); ctx.ellipse(0, 0, r, r * ratio, 0, 0, tau); ctx.stroke();
    ctx.strokeStyle = '#f7e3ca5e';
    ctx.beginPath(); ctx.ellipse(0, 0, r * 1.14, r * ratio * 1.14, 0, 0, Math.PI * .88); ctx.stroke();
  }
  if (chapters) {
    const count = Math.min(4, chapters);
    for (let i = 0; i < count; i++) {
      const a = i * tau / count + star.seed * 4.1 + time * .00038;
      ctx.fillStyle = '#ffe4b6';
      ctx.beginPath(); ctx.arc(r * 1.39 * Math.cos(a), r * .93 * Math.sin(a), 1.5, 0, tau); ctx.fill();
    }
  }
  if (epoch?.nocturnal || epoch?.newborn || flash) {
    const beat = (time * .00033 + star.seed) % 1;
    ctx.strokeStyle = flash > 0 ? 'rgba(' + (epoch?.newborn ? '138,225,247,' : '255,194,126,') + .46 * flash + ')' :
      epoch?.nocturnal ? 'rgba(163,167,255,' + (.78 - beat * .66) + ')' : '#9de3ecb3';
    ctx.lineWidth = flash ? 1 : .85;
    ctx.beginPath();
    ctx.arc(0, 0, r * (flash ? .76 + flash * .78 : epoch?.nocturnal ? .58 + beat * .7 : .82), 0, tau);
    ctx.stroke();
    if (epoch?.newborn || flash) {
      ctx.strokeStyle = '#d7fcffba';
      ctx.beginPath(); ctx.moveTo(-r * 1.2, 0); ctx.lineTo(r * 1.2, 0);
      ctx.moveTo(0, -.94 * r); ctx.lineTo(0, .94 * r); ctx.stroke();
    }
  }
  ctx.restore();
}

const textures = new Map<string, HTMLCanvasElement>();
// Multi-scale granulation and limb darkening are computed on a sphere once
// per colour family. Its silhouette remains circular as the disc tilts.
function photosphere(cool: boolean, fresh: boolean) {
  const key = cool ? 'blue' : fresh ? 'aqua' : 'amber';
  const cached = textures.get(key);
  if (cached) return cached;
  const face = document.createElement('canvas');
  face.width = face.height = 256;
  const ctx = face.getContext('2d')!;
  const random = seededRandom(813798);
  const image = ctx.createImageData(256, 256);
  const noise = Float32Array.from({ length: 256 * 256 }, () => random() - .5);
  const sample = (x: number, y: number) => noise[((Math.floor(y) & 255) << 8) + (Math.floor(x) & 255)];
  function cell(x: number, y: number) {
    const fx = smooth(x - Math.floor(x)), fy = smooth(y - Math.floor(y));
    return (sample(x, y) * (1 - fx) + sample(x + 1, y) * fx) * (1 - fy)
      + (sample(x, y + 1) * (1 - fx) + sample(x + 1, y + 1) * fx) * fy;
  }
  const low = cool ? [48, 47, 176] : fresh ? [21, 128, 158] : [177, 42, 17];
  const mid = cool ? [128, 177, 255] : fresh ? [100, 225, 249] : [255, 147, 52];
  const high = cool ? [244, 250, 255] : fresh ? [239, 255, 255] : [255, 246, 188];
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
    const a = (x - 127.5) / 126, b = (y - 127.5) / 126;
    const z2 = 1 - a * a - b * b;
    if (z2 <= 0) continue;
    const z = Math.sqrt(z2);
    const u = x + 23 * cell(x / 43, y / 42) + 30 * z, v = y + 21 * cell(y / 36, x / 35);
    const granules = .35 * cell(u / 30, v / 21) + .35 * cell(u / 8, v / 6) + .35 * cell(u / 3, v / 3) + .13 * random();
    const value = Math.max(0, Math.min(1, .14 + z * .58 + granules));
    const slot = (y * 256 + x) * 4;
    for (let c = 0; c < 3; c++) image.data[slot + c] = value < .5
      ? low[c] + (mid[c] - low[c]) * value * 2 : mid[c] + (high[c] - mid[c]) * (value * 2 - 1);
    image.data[slot + 3] = Math.min(255, z2 * 12000);
  }
  ctx.putImageData(image, 0, 0);
  textures.set(key, face);
  return face;
}

export function drawSun(ctx: CanvasRenderingContext2D, p: Projected, star: GalaxyStar, epoch: GalaxyEpoch | undefined,
  radius: number, time: number, arrival: number) {
  const r = radius * (.18 + .82 * smooth(arrival));
  const tint = epoch?.nocturnal ? '141,159,255' : epoch?.newborn ? '117,230,255' : '255,151,71';
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.globalCompositeOperation = 'lighter';
  const gradient = ctx.createRadialGradient(0, 0, r * .82, 0, 0, r * 4.8);
  for (const [offset, alpha] of [[0, .97], [.06, .51], [.16, .26], [.42, .087], [1, 0]]) {
    gradient.addColorStop(offset, 'rgba(' + tint + ',' + alpha + ')');
  }
  ctx.fillStyle = gradient;
  ctx.fillRect(-r * 5, -r * 5, r * 10, r * 10);
  const tilt = -.39 + .22 * star.seed;
  const tiltY = .32 + .12 * star.seed;
  const ring = (start: number) => {
    ctx.save();
    ctx.rotate(tilt);
    for (let i = 0; i < 13; i++) {
      const size = r * (1.44 + i * .045 + (i > 8 ? .12 : 0));
      ctx.strokeStyle = 'rgba(' + tint + ',' + (i === 2 || i === 9 ? .67 : .06 + (i % 4) * .07) + ')';
      ctx.lineWidth = i > 8 ? .75 : 1.25;
      ctx.beginPath(); ctx.ellipse(0, 0, size, size * tiltY, 0, start, start + Math.PI); ctx.stroke();
    }
    ctx.restore();
  };
  if (epoch?.veteran) ring(Math.PI);
  ctx.save();
  ctx.rotate(time * .00004 + star.seed * tau);
  ctx.lineCap = 'round';
  const random = seededRandom(418);
  for (let i = 0; i < 350; i++) {
    const a = i / 350 * tau, x = Math.cos(a), y = Math.sin(a);
    const reach = r * (1.03 + random() ** 4 * .44 * (.79 + .21 * Math.sin(a * 8 + time * .002)));
    ctx.lineWidth = .5 + random() * 1.1;
    ctx.strokeStyle = 'rgba(' + tint + ',' + (.08 + random() * .35) + ')';
    ctx.beginPath(); ctx.moveTo(x * r * .95, y * r * .95); ctx.lineTo(x * reach, y * reach); ctx.stroke();
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(photosphere(!!epoch?.nocturnal, !!epoch?.newborn), -r, -r, r * 2, r * 2);
  ctx.restore();
  if (epoch?.veteran) ring(0);
  ctx.restore();
}

// Perspective streaks are visible only as the camera approaches a chosen star.
export function arrivalDust(ctx: CanvasRenderingContext2D, p: Projected, width: number, height: number, t: number) {
  if (t <= 0 || t >= 1) return;
  const random = seededRandom(1404);
  const strength = Math.sin(Math.PI * t) ** 2;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 145; i++) {
    const angle = tau * random();
    const depth = .24 + random() * .92;
    const distance = (.045 + random() * .86) * Math.max(width, height) * .38 / (depth + 1 - t);
    const dx = Math.cos(angle) * distance, dy = Math.sin(angle) * distance;
    const length = 1 + .13 * strength / depth;
    ctx.strokeStyle = i % 4 ? '#bdd9ff' : '#ffce98';
    ctx.globalAlpha = strength * (.12 + random() * .48);
    ctx.lineWidth = .5 + random();
    ctx.beginPath(); ctx.moveTo(p.x + dx, p.y + dy); ctx.lineTo(p.x + dx * length, p.y + dy * length); ctx.stroke();
  }
  ctx.restore();
}
