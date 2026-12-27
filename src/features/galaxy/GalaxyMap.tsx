import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { Crosshair, Maximize, Minimize, Minus, Orbit, Plus, Search, Tags } from 'lucide-react';
import { monthLabel, type GalaxyModel, type GalaxyStar } from '../../domain/galaxyModel';
import GalaxyTimeline from './GalaxyTimeline';
import type { GalaxyChapter } from './Galaxy';
import { useGalaxyPlayback } from './useGalaxyPlayback';
import { EvolutionCaption, MemoryOrbit, StarGuide } from './GalaxyScenes';
import { accentOrbit, arrivalDust, drawSun, epochOf, lightCurve, orbitPosition, signature, smooth } from './stellarLight';
import { camera, drawDisc, firstView, loadDisc, origin, seededRandom, type Camera, type Projected, type View } from './galacticDisc';

interface Props {
  model: GalaxyModel;
  activeId?: string;
  topic: string | null;
  chapters: GalaxyChapter[];
  chapterCounts: Map<string, number>;
  onChapter: (id: string) => void;
  onDismiss: () => void;
  immersive: boolean;
  onImmersive: () => void;
  onSelect: (id: string) => void;
}

interface FocusTween {
  start: number;
  duration: number;
  from: View;
  to: View;
}

type StarRole = 'gold' | 'ivory' | 'cool' | 'blue' | 'dust' | 'violet' | 'fresh' | 'selected';
const TWO_PI = Math.PI * 2;
const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const hasAppeared = (star: GalaxyStar, month: number | null) => month === null || (star.firstMonth >= 0 && month >= star.firstMonth);

function rgba(rgb: readonly number[], alpha: number) {
  return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

function glow(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, color: string, transparent: string) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, transparent);
  ctx.fillStyle = gradient;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function paintSky(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const random = seededRandom(719);
  const cx = width * .5, cy = height * .445;
  const base = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(width, height) * .78);
  base.addColorStop(0, '#0d1429');
  base.addColorStop(.36, '#080e1e');
  base.addColorStop(.72, '#040713');
  base.addColorStop(1, '#02040a');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, width, height);

  function cloud(x: number, y: number, rx: number, ry: number, rotation: number, rgb: [number, number, number], alpha: number) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rotation);
    ctx.scale(1, ry / rx);
    ctx.globalCompositeOperation = 'screen';
    const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    gradient.addColorStop(0, rgba(rgb, alpha));
    gradient.addColorStop(.38, rgba(rgb, alpha * .55));
    gradient.addColorStop(.75, rgba(rgb, alpha * .13));
    gradient.addColorStop(1, rgba(rgb, 0));
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, TWO_PI);
    ctx.fill();
    ctx.restore();
  }

  // Blue-violet nebula banks and a restrained amber dust lane. These live behind every star.
  cloud(width * .20, height * .30, Math.max(width, height) * .47, Math.max(width, height) * .32, -.32, [64, 83, 178], .095);
  cloud(width * .80, height * .22, Math.max(width, height) * .37, Math.max(width, height) * .24, .4, [112, 75, 174], .10);
  cloud(width * .56, height * .59, Math.max(width, height) * .52, Math.max(width, height) * .18, -.24, [43, 94, 155], .11);
  cloud(width * .43, height * .45, Math.max(width, height) * .48, Math.max(width, height) * .105, -.56, [204, 130, 84], .052);
  cloud(width * .68, height * .54, Math.max(width, height) * .32, Math.max(width, height) * .07, .38, [225, 154, 99], .065);
  cloud(width * .34, height * .60, Math.max(width, height) * .37, Math.max(width, height) * .11, .2, [8, 10, 24], .37);

  // Deep-field stars: tiny, cool, quiet. They are deliberately not in the orbital plane.
  for (let index = 0; index < Math.max(1400, width * height / 350); index++) {
    const x = random() * width;
    const y = random() * height;
    const depth = Math.pow(random(), 2.3);
    const size = .28 + depth * 1.25;
    const tone = index % 7 === 0 ? [255, 228, 198] : index % 4 === 0 ? [187, 209, 255] : [226, 235, 255];
    ctx.fillStyle = rgba(tone, .08 + random() * .47 * (1 - depth * .35));
    ctx.fillRect(x, y, size, size);
  }
  for (let index = 0; index < 38; index++) {
    const x = width * (.05 + random() * .9), y = height * (.06 + random() * .86);
    const size = .55 + random() * .83;
    const tone = index % 5 === 0 ? [255, 222, 185] : [205, 223, 255];
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    glow(ctx, x, y, size * 5.5, rgba(tone, .13), rgba(tone, 0));
    ctx.fillStyle = rgba(tone, .67);
    ctx.beginPath();
    ctx.arc(x, y, size, 0, TWO_PI);
    ctx.fill();
    ctx.restore();
  }
}

// Sparse orbital marks leave the centre unobstructed, even with only a few contacts.
function drawOrbitGuides(ctx: CanvasRenderingContext2D, lens: Camera) {
  ctx.save();
  ctx.transform(lens.xx, lens.xy, lens.zx, lens.zy, lens.cx, lens.cy);
  ctx.strokeStyle = 'rgba(176,209,252,.24)';
  ctx.lineWidth = 1.1 / lens.unit;
  for (const radius of [.72, 1.08]) {
    for (const a of [.4, 2.7, 4.85]) {
      ctx.beginPath();
      ctx.arc(0, 0, radius, a, a + (radius > 1 ? 1.55 : .72));
      ctx.stroke();
    }
  }
  ctx.strokeStyle = 'rgba(200,220,252,.4)';
  ctx.beginPath();
  for (let i = 0; i < 144; i++) {
    if (i % 48 > 23) continue;
    const a = .4 + i * TWO_PI / 144;
    const x = Math.cos(a), z = Math.sin(a), len = (i % 6 === 0 ? 11 : 4) / lens.unit;
    ctx.moveTo(1.08 * x, 1.08 * z);
    ctx.lineTo((1.08 + len) * x, (1.08 + len) * z);
  }
  ctx.stroke();
  ctx.restore();
}

interface Palette {
  halo: [number, number, number];
  mid: [number, number, number];
  core: [number, number, number];
  haloAlpha: number;
  midAlpha: number;
  base: number;
}

const palettes: Record<StarRole, Palette> = {
  gold: { halo: [255, 158, 94], mid: [255, 211, 148], core: [255, 250, 237], haloAlpha: .32, midAlpha: .9, base: 28 },
  ivory: { halo: [255, 203, 144], mid: [255, 232, 199], core: [255, 252, 246], haloAlpha: .24, midAlpha: .82, base: 23 },
  cool: { halo: [118, 161, 228], mid: [198, 225, 247], core: [243, 250, 255], haloAlpha: .24, midAlpha: .84, base: 23 },
  blue: { halo: [88, 115, 177], mid: [151, 176, 218], core: [218, 230, 248], haloAlpha: .19, midAlpha: .72, base: 18 },
  dust: { halo: [71, 89, 139], mid: [128, 147, 184], core: [184, 198, 221], haloAlpha: .12, midAlpha: .53, base: 14.3 },
  violet: { halo: [88, 76, 255], mid: [155, 158, 255], core: [225, 238, 255], haloAlpha: .46, midAlpha: .99, base: 25 },
  fresh: { halo: [65, 178, 225], mid: [107, 238, 245], core: [229, 255, 255], haloAlpha: .39, midAlpha: .95, base: 25 },
  selected: { halo: [255, 90, 56], mid: [255, 132, 86], core: [255, 240, 224], haloAlpha: .52, midAlpha: 1, base: 25.4 },
};

const spriteCache = new Map<StarRole, HTMLCanvasElement>();

function starSprite(role: StarRole) {
  const cached = spriteCache.get(role);
  if (cached) return cached;
  const palette = palettes[role];
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const center = 64;
  const layer = (radius: number, rgb: [number, number, number], alpha: number) => {
    const gradient = ctx.createRadialGradient(center, center, 0, center, center, radius);
    gradient.addColorStop(0, rgba(rgb, alpha));
    gradient.addColorStop(.18, rgba(rgb, alpha * .78));
    gradient.addColorStop(.42, rgba(rgb, alpha * .3));
    gradient.addColorStop(.72, rgba(rgb, alpha * .07));
    gradient.addColorStop(1, rgba(rgb, 0));
    ctx.fillStyle = gradient;
    ctx.fillRect(center - radius, center - radius, radius * 2, radius * 2);
  };
  // 1) wide atmospheric halo, 2) coloured middle glow, 3) crisp white-hot nucleus.
  if (role === 'gold' || role === 'selected') layer(63, role === 'gold' ? [104, 112, 225] : [171, 98, 230], role === 'gold' ? .075 : .09);
  layer(61, palette.halo, palette.haloAlpha);
  layer(29, palette.mid, palette.midAlpha);
  layer(8.5, palette.core, 1);
  ctx.fillStyle = rgba(palette.core, .98);
  ctx.beginPath();
  ctx.arc(center, center, role === 'selected' ? 5.5 : 4.9, 0, TWO_PI);
  ctx.fill();
  spriteCache.set(role, canvas);
  return canvas;
}

function roleFor(star: GalaxyStar, index: number | null): StarRole {
  const epoch = epochOf(star, index);
  if (epoch?.returnDays) return 'selected';
  if (epoch?.nocturnal) return 'violet';
  if (epoch?.newborn) return 'fresh';
  if (index !== null && epoch) {
    if (epoch.activeDays > 30 || epoch.total >= 600) return 'gold';
    return epoch.total >= 80 ? 'ivory' : epoch.total >= 10 ? 'cool' : 'blue';
  }
  if (star.orbit === 0) return 'gold';
  if (star.orbit === 1) return star.warmth > .63 ? 'ivory' : 'cool';
  if (star.orbit === 2) return 'blue';
  return 'dust';
}

function drawSelectedRays(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, time: number) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.translate(x, y);
  ctx.rotate(-.12 + .03 * Math.sin(time * .00035));
  const reach = radius * 2.45;
  const horizontal = ctx.createLinearGradient(-reach, 0, reach, 0);
  horizontal.addColorStop(0, 'rgba(255,122,85,0)');
  horizontal.addColorStop(.43, 'rgba(255,153,108,.20)');
  horizontal.addColorStop(.5, 'rgba(255,224,194,.95)');
  horizontal.addColorStop(.57, 'rgba(255,153,108,.20)');
  horizontal.addColorStop(1, 'rgba(255,122,85,0)');
  ctx.strokeStyle = horizontal;
  ctx.lineWidth = Math.max(.8, radius * .045);
  ctx.beginPath(); ctx.moveTo(-reach, 0); ctx.lineTo(reach, 0); ctx.stroke();
  const vertical = ctx.createLinearGradient(0, -reach * .78, 0, reach * .78);
  vertical.addColorStop(0, 'rgba(255,122,85,0)');
  vertical.addColorStop(.44, 'rgba(255,169,120,.18)');
  vertical.addColorStop(.5, 'rgba(255,235,213,.88)');
  vertical.addColorStop(.56, 'rgba(255,169,120,.18)');
  vertical.addColorStop(1, 'rgba(255,122,85,0)');
  ctx.strokeStyle = vertical;
  ctx.beginPath(); ctx.moveTo(0, -reach * .78); ctx.lineTo(0, reach * .78); ctx.stroke();
  ctx.restore();
}

function drawCoreStar(ctx: CanvasRenderingContext2D, lens: Camera, time: number, calm: boolean) {
  const pulse = calm ? 1 : 1 + .028 * Math.sin(time * .00115);
  const { cx: x, cy: y } = lens;
  ctx.save();
  ctx.translate(x, y);
  const size = clamp(lens.unit / 480, .44, 1.1);
  ctx.scale(size, size);
  ctx.globalCompositeOperation = 'lighter';
  glow(ctx, 0, 0, 112 * pulse, 'rgba(255,154,82,.14)', 'rgba(255,160,84,0)');
  glow(ctx, 0, 0, 41 * pulse, 'rgba(255,187,117,.56)', 'rgba(255,152,85,0)');
  glow(ctx, 0, 0, 14 * pulse, 'rgba(255,253,235,1)', 'rgba(255,218,159,0)');
  ctx.fillStyle = '#fffef6';
  ctx.beginPath(); ctx.arc(0, 0, 5.2 * pulse, 0, TWO_PI); ctx.fill();
  ctx.rotate(-.075);
  for (const length of [138, 54]) {
    const g = ctx.createLinearGradient(-length, 0, length, 0);
    for (const [t, a] of [[0, 0], [.41, .35], [.5, 1], [.59, .35], [1, 0]]) g.addColorStop(t, rgba([255, 215, 159], a));
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.moveTo(-length, 0); ctx.lineTo(0, -1.5); ctx.lineTo(length, 0); ctx.lineTo(0, 1.5); ctx.fill();
    ctx.rotate(Math.PI / 2);
  }
  ctx.restore();
}

function drawTrajectory(ctx: CanvasRenderingContext2D, star: GalaxyStar, lens: Camera, index: number, fraction: number) {
  const current = orbitPosition(star, index, fraction);
  const epoch = star.history[index];
  if (epoch.lastActive < 0 || !epoch.quietMonths) return;
  const previous = orbitPosition(star, epoch.lastActive, 1);
  const start = lens.project(previous), end = lens.project(current);
  if (Math.hypot(start.x - end.x, start.y - end.y) < 2) return;
  ctx.save();
  const tail = ctx.createLinearGradient(start.x, start.y, end.x, end.y);
  tail.addColorStop(0, 'rgba(159,192,247,0)');
  tail.addColorStop(1, 'rgba(159,192,247,.38)');
  ctx.strokeStyle = tail;
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(start.x, start.y); ctx.lineTo(end.x, end.y); ctx.stroke();
  ctx.restore();
}

function constellationStroke(ctx: CanvasRenderingContext2D, from: Projected, to: Projected, center: Projected, weight: number, width: number, height: number) {
  const dx = to.x - from.x, dy = to.y - from.y;
  const distance = Math.hypot(dx, dy);
  if (distance < 2) return;
  let nx = (from.x + to.x) / 2 - center.x;
  let ny = (from.y + to.y) / 2 - center.y;
  const length = Math.hypot(nx, ny);
  if (length < .001) { nx = -dy / distance; ny = dx / distance; } else { nx /= length; ny /= length; }
  const bow = Math.min(width, height) * (.055 + Math.min(.075, distance / Math.max(width, 1) * .09));
  const controlX = (from.x + to.x) / 2 + nx * bow;
  const controlY = (from.y + to.y) / 2 + ny * bow;
  const gradient = ctx.createLinearGradient(from.x, from.y, to.x, to.y);
  gradient.addColorStop(0, 'rgba(255,148,104,.66)');
  gradient.addColorStop(.46, 'rgba(255,201,154,.36)');
  gradient.addColorStop(1, 'rgba(178,211,247,.23)');
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = gradient;
  ctx.lineWidth = .72 + weight * .32;
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.quadraticCurveTo(controlX, controlY, to.x, to.y);
  ctx.stroke();
  // A small bright node partway along the arc makes shared themes read as constellations rather than wires.
  const t = .52;
  const qx = (1 - t) * (1 - t) * from.x + 2 * (1 - t) * t * controlX + t * t * to.x;
  const qy = (1 - t) * (1 - t) * from.y + 2 * (1 - t) * t * controlY + t * t * to.y;
  glow(ctx, qx, qy, 5.5, 'rgba(255,223,183,.5)', 'rgba(255,190,133,0)');
  ctx.restore();
}

function transition(view: View, tween: FocusTween, now: number) {
  const t = clamp((now - tween.start) / tween.duration);
  const mix = (a: number, b: number) => a + (b - a) * (t * t * (3 - 2 * t));
  const { from, to } = tween;
  view.yaw = mix(from.yaw, to.yaw);
  view.pitch = mix(from.pitch, to.pitch);
  view.zoom = mix(from.zoom, to.zoom);
  view.target = {
    x: mix(from.target.x, to.target.x),
    y: mix(from.target.y, to.target.y),
    z: mix(from.target.z, to.target.z),
  };
  return t === 1;
}

function drawMarker(ctx: CanvasRenderingContext2D, p: Projected, color: string, r: number, selected: boolean) {
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.strokeStyle = color;
  ctx.lineWidth = selected ? 1.15 : .8;
  ctx.beginPath();
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 2 * i;
    ctx.moveTo(Math.cos(a + .21) * r, Math.sin(a + .21) * r);
    ctx.arc(0, 0, r, a + .21, a + Math.PI / 2 - .21);
  }
  ctx.stroke();
  ctx.restore();
}

export default function GalaxyMap({ model, activeId, topic, onSelect, onDismiss, immersive, onImmersive, chapters, chapterCounts, onChapter }: Props) {
  const [query, setQuery] = useState('');
  const [rotate, setRotate] = useState(() => !reducedMotion());
  const [showNames, setShowNames] = useState(false);
  const playback = useGalaxyPlayback(model.months, model.monthTotals);
  const { timeline, scene, playing, progress, select: setTime } = playback;
  const [dragging, setDragging] = useState(false);
  const [spotlight, setSpotlight] = useState<string | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const flight = useRef(0);
  const world = useRef<HTMLCanvasElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const sky = useRef<HTMLCanvasElement>(null);
  const labels = useRef(new Map<string, HTMLButtonElement>());
  const hitPoints = useRef(new Map<string, Projected>());
  const selfLabel = useRef<HTMLSpanElement>(null);
  const view = useRef<View>({ ...firstView });
  const drag = useRef<{ x: number; y: number; id: number; moved: boolean } | null>(null);
  const inertia = useRef({ yaw: 0, pitch: 0 });
  const focusTween = useRef<FocusTween | null>(null);
  const graceUntil = useRef(0);
  const search = query.trim().toLocaleLowerCase();
  const activeStar = activeId ? model.byId.get(activeId) : undefined;
  const matches = useMemo(() => search
    ? model.stars.filter(star => star.contact.name.toLocaleLowerCase().includes(search)) : [], [model, search]);
  const matchedIds = useMemo(() => new Set(matches.map(star => star.id)), [matches]);
  const results = matches.slice(0, 8);
  const { activeNeighbors, related } = useMemo(() => {
    const neighbors = activeId ? model.neighbors.get(activeId) ?? [] : [];
    const visible = neighbors.filter(item => {
      const star = model.byId.get(item.id);
      return star && (!topic || item.topics.includes(topic)) && (timeline === null || star.activity[timeline] > 0);
    });
    // Keep at most one arc per direction when several friends cluster together.
    const chosen: typeof visible = [];
    const start = activeId && model.byId.get(activeId);
    if (start) {
      const bearings: number[] = [];
      for (const item of visible) {
        const star = model.byId.get(item.id)!;
        const bearing = Math.atan2(star.point.z - start.point.z, star.point.x - start.point.x);
        if (bearings.some(a => Math.cos(a - bearing) > .94)) continue;
        bearings.push(bearing);
        chosen.push(item);
        if (chosen.length >= 5) break;
      }
    }
    return {
      activeNeighbors: new Map(chosen.map(item => [item.id, item])),
      related: new Set((topic ? visible : chosen).map(item => item.id)),
    };
  }, [activeId, model, timeline, topic]);

  // DOM hit areas overlap in an inclined disc. Pick by optical centre so the
  // stacking order of two nearby buttons never decides which profile opens.
  function nearestStar(clientX: number, clientY: number, fallback: string) {
    const rect = host.current?.getBoundingClientRect();
    if (!rect) return fallback;
    const x = clientX - rect.left, y = clientY - rect.top;
    let id = fallback, best = 21 ** 2;
    for (const [candidate, point] of hitPoints.current) {
      const distance = (x - point.x) ** 2 + (y - point.y) ** 2;
      if (distance < best) { best = distance; id = candidate; }
    }
    return id;
  }

  function zoom(factor: number) {
    if (focusTween.current) view.current = { ...focusTween.current.to };
    focusTween.current = null;
    view.current.zoom = clamp(view.current.zoom * factor, .62, 2.6);
  }

  function travel(to: View, duration = 720) {
    const from = { ...view.current };
    const yaw = to.yaw + Math.round((from.yaw - to.yaw) / TWO_PI) * TWO_PI;
    inertia.current = { yaw: 0, pitch: 0 };
    focusTween.current = reducedMotion() ? null : { start: performance.now(), duration, from, to: { ...to, yaw } };
    if (!focusTween.current) view.current = { ...to, yaw };
    graceUntil.current = performance.now() + duration + 350;
  }

  function frameContact(star: GalaxyStar, index = timeline, duration = 1060) {
    const target = orbitPosition(star, index, 1);
    travel({ yaw: -.36 - star.angle, pitch: -.70, zoom: 1.62, target }, duration);
  }

  function focusContact(id: string) {
    const star = model.byId.get(id);
    if (!star) return;
    const visibleMonth = hasAppeared(star, timeline) ? timeline : null;
    setTime(visibleMonth);
    setQuery('');
    setSpotlight(null);
    flight.current = performance.now();
    frameContact(star, visibleMonth);
    onSelect(id);
  }

  function resetView() {
    travel(firstView, 560);
    onDismiss();
    setQuery('');
    setSpotlight(null);
    setTime(null);
  }

  const previousMonth = useRef(timeline);
  useEffect(() => {
    if (activeStar && !topic && hasAppeared(activeStar, timeline) && previousMonth.current !== timeline) {
      frameContact(activeStar, timeline, 540);
    }
    previousMonth.current = timeline;
  }, [activeStar, timeline, topic]);

  const previousTopic = useRef(topic);
  useEffect(() => {
    if (activeStar && topic !== previousTopic.current) {
      if (topic) travel({ ...firstView, yaw: view.current.yaw, zoom: .91 }, 520);
      else { flight.current = performance.now(); frameContact(activeStar); }
    }
    previousTopic.current = topic;
  }, [activeStar, topic]);

  const wasActive = useRef(activeId);
  useEffect(() => {
    if (!activeId && wasActive.current) {
      if (!playing) travel(firstView, 560);
      setSpotlight(null);
    }
    wasActive.current = activeId;
  }, [activeId]);

  useEffect(() => {
    if (activeStar && !hasAppeared(activeStar, timeline)) onDismiss();
  }, [activeStar, timeline, onDismiss]);

  function togglePlayback() {
    if (!playing) {
      onDismiss();
      setSpotlight(null);
      setQuery('');
      if (activeStar || scene === 'atlas' || scene === 'complete') {
        focusTween.current = null;
        inertia.current = { yaw: 0, pitch: 0 };
        view.current = { ...firstView };
      }
    }
    playback.toggle();
  }

  // Keep one resize observer and a single RAF loop for the lifetime of an archive.
  // Changing month, hovering or searching must not repaint the whole distant sky.
  const frameState = { scene, playing, progress, chapterCounts, activeId, activeNeighbors, related, topic, rotate, matchedIds, search, showNames, spotlight, timeline };
  const latest = useRef(frameState);
  useLayoutEffect(() => { latest.current = frameState; });

  useEffect(() => {
    const element = host.current;
    const foreground = canvas.current;
    const background = sky.current;
    const disc = world.current;
    const discCtx = disc?.getContext('2d');
    const ctx = foreground?.getContext('2d');
    const skyCtx = background?.getContext('2d');
    if (!element || !foreground || !background || !ctx || !skyCtx || !disc || !discCtx) return;

    let width = 0, height = 0, frame = 0;
    let previous = performance.now();
    const started = previous;
    let lastFrameKey = '', discKey = '';
    let disposed = false;
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const ranked = [...model.stars].sort((a, b) => b.strength - a.strength);
    void loadDisc().then(() => { if (!disposed) lastFrameKey = discKey = ''; });

    function resize() {
      if (!element || !foreground || !background || !ctx || !skyCtx || !disc || !discCtx) return;
      width = element.clientWidth;
      height = element.clientHeight;
      const dpr = Math.min(2, window.devicePixelRatio || 1, Math.sqrt(4_000_000 / Math.max(1, width * height)));
      for (const surface of [foreground, background, disc]) {
        surface.width = Math.round(width * dpr);
        surface.height = Math.round(height * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      discCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      skyCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (width && height) paintSky(skyCtx, width, height);
      lastFrameKey = discKey = '';
    }

    function updateLabels(positions: Map<string, Projected>) {
      const { activeId, timeline, showNames, spotlight, scene } = latest.current;
      hitPoints.current.clear();
      const occupied: { x: number; y: number }[] = [];
      const featured = spotlight ?? activeId;
      const main = featured && positions.get(featured);
      if (main) occupied.push(main);
      for (const star of ranked) {
        const p = positions.get(star.id);
        const button = labels.current.get(star.id);
        if (!button) continue;
        if (!p || scene === 'opening') {
          if (button.style.visibility !== 'hidden') button.style.visibility = 'hidden';
          continue;
        }
        const inView = hasAppeared(star, timeline) && p.x > 9 && p.x < width - 9 && p.y > 50 && p.y < height - 75;
        const visible = inView ? 'visible' : 'hidden';
        if (button.style.visibility !== visible) button.style.visibility = visible;
        if (!inView) continue;
        hitPoints.current.set(star.id, p);
        button.style.transform = 'translate3d(' + p.x.toFixed(2) + 'px,' + p.y.toFixed(2) + 'px,0)';
        const flip = String(p.x > width - Math.min(width * .49, 198));
        if (button.dataset.flip !== flip) button.dataset.flip = flip;
        const mentioned = timeline !== null && !activeId && model.events[timeline].subject === star.id
          && p.y < height - 191 && p.y > 105;
        const labeled = (mentioned || showNames || latest.current.topic !== null) && (!activeId || latest.current.related.has(star.id))
          && (timeline === null || star.activity[timeline] > 0)
          && occupied.length < Math.min(22, width / 55)
          && !occupied.some(q => Math.abs(p.y - q.y) < 30 && Math.abs(p.x - q.x) < 148);
        if (labeled) occupied.push(p);
        const show = String(labeled || star.id === activeId);
        if (button.dataset.show !== show) button.dataset.show = show;
      }
    }

    function draw(now: number) {
      if (disposed || document.hidden) return;
      frame = requestAnimationFrame(draw);
      if (!ctx || !discCtx || !width || !height) return;
      const { activeId, activeNeighbors, related, topic, rotate, matchedIds, search, showNames, spotlight,
        timeline, scene, playing, progress, chapterCounts } = latest.current;
      const engaged = Boolean(activeId);
      const calm = preference.matches;
      const fraction = calm ? 1 : progress.current;
      const entering = scene === 'opening';
      const ending = scene === 'closing';
      const inspecting = engaged && !topic;
      const arrival = !inspecting || calm ? 1 : clamp((now - flight.current) / 1060);
      const time = calm ? 0 : now;
      const current = view.current;
      const delta = Math.min(now - previous, 48);
      if (delta < 1000 / 60 && !drag.current && !focusTween.current) return;
      previous = now;
      if (focusTween.current) {
        if (transition(current, focusTween.current, now)) focusTween.current = null;
      } else if (!drag.current && !calm) {
        const speed = inertia.current;
        if (Math.abs(speed.yaw) + Math.abs(speed.pitch) > .00005) {
          current.yaw += speed.yaw * delta / 16.67;
          current.pitch = clamp(current.pitch + speed.pitch * delta / 16.67, -1.48, -.14);
          const decay = Math.pow(.91, delta / 16.67);
          speed.yaw *= decay;
          speed.pitch *= decay;
        }
      }
      if (rotate && !drag.current && !spotlight && !search && !engaged && !focusTween.current && now > graceUntil.current && scene === 'atlas') {
        current.yaw += delta * .000032;
      }

      const meteorPhase = ((now - started) / 1000 + 4.5) % 16;
      const meteorVisible = !calm && meteorPhase < 1.35 && !engaged && scene === 'atlas';
      const frameKey = [current.yaw, current.pitch, current.zoom, current.target.x, current.target.z, timeline, scene, playing, activeId, topic, search, spotlight, showNames, meteorVisible, calm].join('|');
      const animated = !calm && (meteorVisible || playing || matchedIds.size || inspecting || arrival < 1);
      if (frameKey === lastFrameKey && !animated && !focusTween.current) return;
      lastFrameKey = frameKey;

      ctx.clearRect(0, 0, width, height);
      const elapsed = timeline === null ? 0 : timeline + fraction;
      const completion = clamp(elapsed / Math.max(1, model.months.length));
      const stage = { ...current };
      if (!calm && !engaged && !focusTween.current && scene !== 'atlas' && scene !== 'complete') {
        // Start in the dark, slowly rise above the disc and pull back at the end.
        const pull = ending ? 1 - smooth(fraction) : 1;
        stage.zoom *= 1 + (entering ? .045 + .4 * (1 - smooth(fraction)) : .045 * pull);
        stage.yaw += (entering ? -.28 : ending ? .24 : -.28 + .52 * completion) * pull;
        stage.pitch -= (entering ? .15 : ending ? .045 : .15 - .105 * completion) * pull;
      }
      const lens = camera(stage, width, height);
      const densityScale = clamp(lens.unit / (34 * Math.sqrt(Math.max(1, ranked.length))), .46, 1);
      const exposure = entering ? .025 * smooth(fraction) : ending ? .58 + .20 * smooth(fraction)
        : inspecting ? .78 - .49 * smooth(arrival) : topic ? .48 : timeline !== null ? .025 + .555 * Math.sqrt(completion) : search ? .56 : .78;
      const stamp = [stage.yaw, stage.pitch, stage.zoom, lens.cx, lens.cy, exposure].join('|');
      if (discKey !== stamp) {
        discCtx.clearRect(0, 0, width, height);
        drawDisc(discCtx, lens, width, height, exposure);
        if (!inspecting && !entering && (timeline === null || completion > .2)) drawOrbitGuides(discCtx, lens);
        discKey = stamp;
      }
      const center = lens.project(origin);
      const projected = new Map<string, Projected>();
      if (!entering) for (const star of model.stars) {
        if (!hasAppeared(star, timeline)) continue;
        const position = orbitPosition(star, timeline, fraction);
        if (ending && star.history.length) {
          const scale = 1 + (star.history.at(-1)!.orbitScale - 1) * (1 - smooth(fraction));
          projected.set(star.id, lens.project({ x: position.x * scale, y: position.y, z: position.z * scale }));
        } else {
          projected.set(star.id, lens.project(position));
        }
      }
      if (meteorVisible) drawMeteor(ctx, width, height, meteorPhase, calm);

      const observed = activeId ? model.byId.get(activeId) : undefined;
      if (activeId && !entering) {
        const from = projected.get(activeId);
        ctx.save();
        ctx.globalAlpha = inspecting ? .55 * smooth(arrival) : 1;
        if (from) for (const neighbor of activeNeighbors.values()) {
          const to = projected.get(neighbor.id);
          if (to) constellationStroke(ctx, from, to, center, clamp(neighbor.weight / 4, .2, 1), width, height);
        }
        ctx.restore();
      }
      if (timeline !== null) {
        for (const star of model.stars) drawTrajectory(ctx, star, lens, timeline, fraction);
      }
      ctx.save();
      ctx.globalAlpha = inspecting ? 1 - .87 * smooth(arrival) : 1;
      drawCoreStar(ctx, lens, time, calm);
      ctx.restore();
      if (selfLabel.current) selfLabel.current.style.transform = 'translate(' + center.x + 'px,' + (center.y + 31) + 'px)';

      const ordered = [...projected.entries()].sort((a, b) => b[1].depth - a[1].depth);
      ctx.save();
      ctx.globalCompositeOperation = 'source-over';
      for (const [id, position] of ordered) {
        const star = model.byId.get(id)!;
        if (id === activeId || !hasAppeared(star, timeline)) continue;
        const epoch = epochOf(star, timeline);
        const role = roleFor(star, timeline);
        const palette = palettes[role];
        const featured = matchedIds.has(id) || spotlight === id;
        const linked = related.has(id);
        const mentioned = !activeId && timeline !== null && model.events[timeline].subject === id;
        const light = timeline === null ? null : lightCurve(star, timeline, fraction);
        const quiet = epoch?.quietMonths ?? 0;
        const intensity = light?.alpha ?? (quiet ? Math.max(.32, .78 - quiet * .09) : star.orbit === 3 ? .69 : .94);
        if (intensity < .05) { projected.delete(id); continue; }
        let alpha = intensity * clamp(1 - position.depth * .11, .72, 1.1);
        const size = timeline === null ? star.size : clamp(Math.log1p(epoch?.total ?? 0) / 7);
        let radius = palette.base * (.85 + size * .42) * clamp(position.scale, .76, 1.32);
        radius *= 1 + .38 * (light?.pulse ?? 0);
        if (quiet) radius *= .82;
        if (epoch?.nocturnal && !calm) radius *= 1 + .12 * Math.sin(time * .003 + star.seed * 8);
        if ((engaged && !linked) || search) alpha *= .17;
        if (featured || linked) {
          alpha = featured || !inspecting ? 1 : .61;
          radius = Math.max(22, radius * 1.21);
        }
        if (mentioned) { radius *= 1.25; alpha *= 1.15; }
        if (ranked.length < 10) radius = Math.max(21, radius * 1.18);
        if (!featured) radius *= densityScale;
        if (engaged && !featured && !linked) radius *= .72;
        if (!calm) radius *= 1 + .04 * Math.sin(now * .0011 + star.seed * 12.4);
        ctx.globalAlpha = clamp(alpha);
        ctx.drawImage(starSprite(role), position.x - radius, position.y - radius, radius * 2, radius * 2);
        ctx.fillStyle = rgba(palette.core, 1);
        ctx.beginPath(); ctx.arc(position.x, position.y, Math.max(densityScale * 1.65, radius * .088), 0, TWO_PI); ctx.fill();
        if (featured || linked || (ranked.length < 10 && !epoch?.veteran && !epoch?.newborn && !epoch?.nocturnal)) {
          drawMarker(ctx, position, rgba(palette.mid, featured ? .95 : .52), featured ? 16 : 10 * densityScale, false);
        }
        const chapters = timeline === null && !inspecting ? chapterCounts.get(id) ?? 0 : 0;
        if (!inspecting || featured) accentOrbit(ctx, position, star, epoch, radius, time, light?.pulse ?? 0, chapters);
        if (matchedIds.has(id) && !calm) {
          const pulse = (now * .0013 + star.seed) % 1;
          ctx.globalAlpha = (1 - pulse) * .72;
          ctx.strokeStyle = '#ffe2bb';
          ctx.lineWidth = 1;
          ctx.beginPath(); ctx.arc(position.x, position.y, 16 + pulse * 23, 0, TWO_PI); ctx.stroke();
        }
      }
      ctx.restore();

      const focused = observed && projected.get(observed.id);
      if (observed && focused) {
        const p = focused;
        if (inspecting) {
          const radius = clamp(Math.min(width, height) * .051, 19, 48) * (1 + .035 * Math.sin(time * .0015));
          arrivalDust(ctx, p, width, height, arrival);
          drawSelectedRays(ctx, p.x, p.y, radius * 1.7, time);
          drawSun(ctx, p, observed, epochOf(observed, timeline), radius, time, arrival);
          if (anchor.current) {
            anchor.current.style.transform = 'translate3d(' + p.x + 'px,' + p.y + 'px,0)';
            anchor.current.style.opacity = String(smooth((arrival - .46) / .54));
            anchor.current.style.visibility = arrival >= .55 ? 'visible' : 'hidden';
          }
        } else {
          const r = 38;
          ctx.drawImage(starSprite('selected'), p.x - r, p.y - r, r * 2, r * 2);
          drawSelectedRays(ctx, p.x, p.y, r, time);
          drawMarker(ctx, p, '#ffb187', 20, true);
        }
      }
      updateLabels(projected);
    }

    const observer = new ResizeObserver(resize);
    observer.observe(element);
    const onWheel = (event: WheelEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('.wj-galaxy-canvas, .wj-galaxy-star')) return;
      event.preventDefault();
      zoom(Math.exp(-event.deltaY * .0018));
    };
    const onPreference = (event: MediaQueryListEvent) => {
      if (event.matches) {
        setRotate(false);
        if (focusTween.current) view.current = focusTween.current.to;
        focusTween.current = null;
        inertia.current = { yaw: 0, pitch: 0 };
      }
    };
    const visibility = () => {
      cancelAnimationFrame(frame);
      if (!document.hidden) { previous = performance.now(); frame = requestAnimationFrame(draw); }
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    preference.addEventListener('change', onPreference);
    document.addEventListener('visibilitychange', visibility);
    resize();
    visibility();
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      element.removeEventListener('wheel', onWheel);
      preference.removeEventListener('change', onPreference);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [model]);

  function startDrag(event: PointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0) return;
    if (playing) playback.pause();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, id: event.pointerId, moved: false };
    inertia.current = { yaw: 0, pitch: 0 };
    if (focusTween.current && activeId) view.current = { ...focusTween.current.to };
    focusTween.current = null;
    setDragging(true);
  }

  function moveDrag(event: PointerEvent<HTMLCanvasElement>) {
    if (!drag.current || drag.current.id !== event.pointerId) return;
    const dx = event.clientX - drag.current.x;
    const dy = event.clientY - drag.current.y;
    view.current.yaw += dx * .0072;
    view.current.pitch = clamp(view.current.pitch + dy * .0064, -1.48, -.14);
    inertia.current = { yaw: dx * .0015, pitch: dy * .00125 };
    drag.current = { ...drag.current, x: event.clientX, y: event.clientY, moved: drag.current.moved || Math.abs(dx) + Math.abs(dy) > 1 };
  }

  function endDrag(event: PointerEvent<HTMLCanvasElement>) {
    if (event.pointerId !== drag.current?.id) return;
    if (!drag.current.moved && event.type === 'pointerup') { setQuery(''); onDismiss(); }
    drag.current = null;
    setDragging(false);
    graceUntil.current = performance.now() + 600;
  }

  function onKeyboard(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', '+', '-', 'Home'].includes(event.key)) return;
    focusTween.current = null;
    inertia.current = { yaw: 0, pitch: 0 };
    if (event.key === 'ArrowLeft') view.current.yaw -= .12;
    else if (event.key === 'ArrowRight') view.current.yaw += .12;
    else if (event.key === 'ArrowUp') view.current.pitch = clamp(view.current.pitch - .1, -1.48, -.14);
    else if (event.key === 'ArrowDown') view.current.pitch = clamp(view.current.pitch + .1, -1.48, -.14);
    else if (event.key === '+') zoom(1.2);
    else if (event.key === '-') zoom(1 / 1.2);
    else if (event.key === 'Home') resetView();
    else return;
    event.preventDefault();
  }

  const total = model.monthTotals.reduce((sum, count) => sum + count, 0);
  const messageTotal = scene === 'opening' ? 0 : timeline === null ? total : model.monthTotals[timeline];
  const people = scene === 'opening' ? 0 : timeline === null ? model.stars.length : model.events[timeline].active;
  const inspecting = activeStar && !topic;
  const hovered = spotlight && model.byId.get(spotlight);
  const hoverTraits = hovered && signature(hovered, epochOf(hovered, timeline), timeline === null ? chapterCounts.get(hovered.id) ?? 0 : 0);
  const caption = !activeStar && scene !== 'atlas';
  const dateAt = (i: number) => model.months[i]?.replace('-', '.');

  return (
    <div className="wj-galaxy-map" data-inspecting={Boolean(inspecting)} data-scene={scene} data-playing={playing} ref={host} tabIndex={0} role="region" aria-label="人际星河观测台。方向键旋转，加减号缩放，Home 重置视角" onKeyDown={onKeyboard}>
      <canvas className="wj-galaxy-sky" ref={sky} aria-hidden="true" />
      <canvas className="wj-galaxy-disc" ref={world} aria-hidden="true" />
      <div className="wj-galaxy-vignette" aria-hidden="true" />
      <canvas className={`wj-galaxy-canvas ${dragging ? 'is-dragging' : ''}`} ref={canvas} aria-hidden="true" onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag} />
      <div className="wj-galaxy-stars">
        <span ref={selfLabel} className={`wj-galaxy-self ${(showNames && !inspecting) || topic || scene === 'opening' ? 'is-visible' : ''}`} aria-hidden="true">我</span>
        {model.stars.map(({ contact, orbit }) => (
          <button key={contact.id} type="button" className="wj-galaxy-star" aria-label={`观测${contact.name}`} aria-pressed={contact.id === activeId}
            data-mentioned={!activeId && timeline !== null && model.events[timeline].subject === contact.id || undefined}
            data-orbit={orbit} data-neighbor={related.has(contact.id) || undefined}
            data-highlight={spotlight === contact.id || undefined}
            onPointerMove={event => setSpotlight(nearestStar(event.clientX, event.clientY, contact.id))}
            onPointerLeave={() => setSpotlight(null)}
            onFocus={() => setSpotlight(contact.id)} onBlur={() => setSpotlight(null)}
            onClick={event => focusContact(event.detail ? nearestStar(event.clientX, event.clientY, contact.id) : contact.id)}
            ref={element => { if (element) labels.current.set(contact.id, element); else labels.current.delete(contact.id); }}>
            <span>{contact.name}{contact.id === spotlight && hoverTraits && <small>{hoverTraits.slice(0, 2).join(' · ')}</small>}</span>
          </button>
        ))}
      </div>
      {activeStar && !topic && <MemoryOrbit key={activeStar.id} anchor={anchor} model={model} star={activeStar}
        playback={playback} chapters={chapters} onChapter={onChapter} onMonth={setTime} />}
      <div className="wj-galaxy-masthead">
        <span><Orbit size={15} strokeWidth={1.5} aria-hidden="true" /> WEJOURNEY · STAR ATLAS</span>
        <strong>{caption ? '星河纪年' : '人际星河观测台'}</strong>
        {scene === 'opening' ? <small>{dateAt(0)}　—　{dateAt(model.months.length - 1)}</small> : model.stars.length ? <small>{topic ? <>共同话题 · {topic}<i />另有 {related.size} 位{timeline === null ? '' : '当月活跃'}好友</> : <>{people.toLocaleString('zh-CN')} {timeline === null ? '位好友' : '位活跃好友'}<i />{messageTotal.toLocaleString('zh-CN')} 条消息</>}</small>
          : <small>导入私聊后，好友会在星河中亮起。</small>}
      </div>

      <div className="wj-galaxy-controls">
        <div className="wj-galaxy-search-wrap">
          <Search className="wj-galaxy-search-icon" size={16} aria-hidden="true" />
          <input type="search" aria-label="搜索好友" placeholder="搜索好友" value={query} onChange={event => { setQuery(event.currentTarget.value); playback.pause(); }}
            onKeyDown={event => {
              if (event.key === 'Enter' && results[0]) focusContact(results[0].id);
              if (event.key === 'Escape' && query) { event.preventDefault(); setQuery(''); }
            }} />
          {search && <div className="wj-galaxy-search-results">
            {results.length > 0 ? results.map(({ contact }) => <button type="button" key={contact.id} onClick={() => focusContact(contact.id)}>{contact.name}</button>) : <p>没有匹配的好友。</p>}
          </div>}
        </div>
        {scene === 'atlas' && !activeStar && <button type="button" className="wj-galaxy-auto" role="switch" aria-label="自动旋转" aria-checked={rotate}
          title={activeStar || scene !== 'atlas' ? '观测和回放时暂停自转' : '自动旋转'} onClick={() => setRotate(value => !value)}>
          <span>自动旋转</span><i aria-hidden="true" />
        </button>}
        <button type="button" className="wj-galaxy-tool" aria-pressed={immersive} aria-label={immersive ? '退出沉浸模式' : '沉浸模式'} title={immersive ? '退出沉浸模式 (Esc)' : '沉浸模式'} onClick={onImmersive}>
          {immersive ? <Minimize size={17} /> : <Maximize size={17} />}
        </button>
      </div>

      <div className="wj-galaxy-zoom">
        <StarGuide />
        <button type="button" aria-label="显示星名" title="显示星名" aria-pressed={showNames} onClick={() => setShowNames(value => !value)}><Tags size={17} /></button>
        <button type="button" aria-label="放大星图" title="放大星图" onClick={() => zoom(1.18)}><Plus size={18} /></button>
        <button type="button" aria-label="缩小星图" title="缩小星图" onClick={() => zoom(1 / 1.18)}><Minus size={18} /></button>
        <button type="button" aria-label="重置视角" title="重置视角 (Home)" onClick={resetView}><Crosshair size={17} /></button>
      </div>
      <div className="wj-galaxy-footer">
        {caption && <EvolutionCaption model={model} playback={playback} />}
        {!caption && <div className="wj-galaxy-belt">
          <div className="wj-galaxy-legend" aria-label="星体图例">
            <span><i data-kind="core" />核心关系</span>
            <span><i data-kind="stable" />稳定联系</span>
            <span><i data-kind="weak" />低频往来</span>
            <span><i data-kind="dust" />远方星尘</span>
          </div>
          {activeStar?.memories.length ? <div className="wj-galaxy-memory-dates" aria-label="回看活跃月份">
            <span>活跃月份</span>
            {activeStar.memories.map(memory => <button key={memory.index} type="button" aria-pressed={timeline === memory.index}
              title={monthLabel(model.months[memory.index]) + ' · ' + memory.count + ' 条消息'}
              onClick={() => setTime(memory.index)}>{dateAt(memory.index)}</button>)}
          </div> : <span className="wj-galaxy-hint">拖动旋转　·　滚轮缩放　·　点选好友</span>}
        </div>}
        <GalaxyTimeline model={model} index={timeline} playback={playback} onChange={setTime} onPlay={togglePlayback} />
      </div>
    </div>
  );
}

function drawMeteor(ctx: CanvasRenderingContext2D, width: number, height: number, phase: number, calm: boolean) {
  const opacity = Math.sin(phase / 1.35 * Math.PI) * (calm ? .45 : 1);
  const x = width * (.27 - phase * .115);
  const y = height * (.135 + phase * .08);
  const tail = ctx.createLinearGradient(x, y, x + 62, y - 32);
  tail.addColorStop(0, `rgba(238,244,255,${opacity})`);
  tail.addColorStop(1, 'rgba(141,180,255,0)');
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = tail;
  ctx.lineWidth = 1.35;
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 62, y - 32); ctx.stroke();
  glow(ctx, x, y, 7, `rgba(220,235,255,${opacity})`, 'rgba(155,190,250,0)');
  ctx.restore();
}
