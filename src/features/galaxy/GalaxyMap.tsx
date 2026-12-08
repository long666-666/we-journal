import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { Search } from 'lucide-react';
import type { Contact } from '../../domain/types';

interface Props {
  contacts: Contact[];
  activeId?: string;
  onSelect: (id: string) => void;
}

interface View {
  yaw: number;
  pitch: number;
  zoom: number;
}

interface Point {
  x: number;
  y: number;
  z: number;
}

const firstView: View = { yaw: 0, pitch: 0, zoom: 1 };
const openingPoints: Point[] = [
  { x: .42, y: -.11, z: .1 },
  { x: .33, y: -.43, z: -.04 },
  { x: -.46, y: -.19, z: .14 },
  { x: .47, y: .24, z: -.19 },
  { x: -.58, y: .41, z: -.21 },
  { x: .07, y: -.56, z: .37 },
  { x: .13, y: .4, z: .31 },
];

const bound = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function pointAt(index: number): Point {
  if (index < openingPoints.length) return openingPoints[index];
  const phase = index * 2.399963;
  const radius = .42 + (index * .618033 % 1) * .49;
  return { x: Math.cos(phase) * radius, y: Math.sin(phase) * radius * .8, z: Math.sin(index * 1.39) * .45 };
}

function project(point: Point, view: View, width: number, height: number) {
  const x = point.x * Math.cos(view.yaw) - point.z * Math.sin(view.yaw);
  const z = point.x * Math.sin(view.yaw) + point.z * Math.cos(view.yaw);
  const y = point.y * Math.cos(view.pitch) - z * Math.sin(view.pitch);
  const depth = point.y * Math.sin(view.pitch) + z * Math.cos(view.pitch);
  const scale = view.zoom / (1 + depth * .34);
  return { x: width * (.45 + x * scale * .58), y: height * (.5 + y * scale * .62), depth };
}

function glow(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, color: string, transparent: string) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, transparent);
  ctx.fillStyle = gradient;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function paintSky(ctx: CanvasRenderingContext2D, width: number, height: number) {
  let seed = 719;
  function random() {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return seed / 4_294_967_296;
  }

  ctx.fillStyle = '#090a11';
  ctx.fillRect(0, 0, width, height);
  const cx = width * .45;
  const cy = height * .5;
  const spread = Math.hypot(width, height) * .62;
  const tilt = -.64;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(tilt);
  ctx.scale(1, .34);
  glow(ctx, 0, 0, spread, 'rgba(106, 89, 143, .58)', 'rgba(37, 51, 102, 0)');
  glow(ctx, 0, 0, spread * .52, 'rgba(208, 146, 113, .68)', 'rgba(146, 99, 109, 0)');
  for (let index = 0; index < 9500; index++) {
    const distance = Math.pow(random(), 1.62) * spread;
    const arm = index % 2 * Math.PI;
    const angle = arm + 3.8 * Math.sqrt(distance / spread) + (random() - .5) * 2;
    const opacity = (.09 + random() * .28) * (1 - distance / spread * .68);
    ctx.fillStyle = random() > .52 ? `rgba(247,213,190,${opacity})` : `rgba(183,190,237,${opacity})`;
    const radius = .45 + random() * 2;
    ctx.fillRect(Math.cos(angle) * distance, Math.sin(angle) * distance, radius, radius * 2);
  }
  ctx.restore();

  for (let index = 0; index < 850; index++) {
    const x = random() * width;
    const y = random() * height;
    const size = .35 + Math.pow(random(), 2) * 1.5;
    ctx.fillStyle = `rgba(213, 221, 250, ${.11 + random() * .55})`;
    ctx.fillRect(x, y, size, size);
  }
}

function drawContactStar(ctx: CanvasRenderingContext2D, x: number, y: number, selected: boolean, primary = false) {
  const radius = primary ? 6.1 : selected ? 4.5 : 2.8;
  glow(ctx, x, y, radius * 6, selected ? 'rgba(245,137,111,.65)' : 'rgba(255,220,176,.55)', 'rgba(239,163,124,0)');
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, 2 * Math.PI);
  ctx.fillStyle = selected ? '#fff0d8' : '#fff1d7';
  ctx.fill();
  if (selected) {
    ctx.beginPath();
    ctx.arc(x, y, 12, 0, 2 * Math.PI);
    ctx.lineWidth = 1.3;
    ctx.strokeStyle = '#eb9c84';
    ctx.stroke();
  }
}

function drawMeteor(ctx: CanvasRenderingContext2D, width: number, height: number, phase: number) {
  const opacity = Math.sin(phase / 1.5 * Math.PI);
  const x = width * (.27 - phase * .115);
  const y = height * (.135 + phase * .08);
  const tail = ctx.createLinearGradient(x, y, x + 62, y - 32);
  tail.addColorStop(0, `rgba(238,244,255,${opacity})`);
  tail.addColorStop(1, 'rgba(141,180,255,0)');
  ctx.strokeStyle = tail;
  ctx.lineWidth = 1.45;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + 62, y - 32);
  ctx.stroke();
  glow(ctx, x, y, 7, `rgba(220,235,255,${opacity})`, 'rgba(155,190,250,0)');
}

export default function GalaxyMap({ contacts, activeId, onSelect }: Props) {
  const [query, setQuery] = useState('');
  const [rotate, setRotate] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [viewAsset, setViewAsset] = useState(true);
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const sky = useRef<HTMLCanvasElement>(null);
  const labels = useRef(new Map<string, HTMLButtonElement>());
  const selfLabel = useRef<HTMLSpanElement>(null);
  const view = useRef<View>({ ...firstView });
  const drag = useRef<{ x: number; y: number; id: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const markers = useMemo(() => contacts.map((contact, index) => ({ contact, point: pointAt(index) })), [contacts]);
  const search = query.trim().toLocaleLowerCase();
  const results = search ? contacts.filter(contact => contact.name.toLocaleLowerCase().includes(search)).slice(0, 8) : [];

  function zoom(factor: number) {
    view.current.zoom = bound(view.current.zoom * factor, .6, 2.6);
  }

  function focusContact(id: string) {
    view.current = { ...firstView };
    const marker = markers.find(item => item.contact.id === id);
    if (marker && host.current) {
      const { clientWidth: width, clientHeight: height } = host.current;
      const position = project(marker.point, firstView, width, height);
      if (position.x < 20 || position.x > width - 35 || position.y < 70 || position.y > height - 28) {
        view.current.zoom = .68;
      }
    }
    onSelect(id);
    setQuery('');
  }

  useEffect(() => {
    const element = host.current;
    const foreground = canvas.current;
    const background = sky.current;
    const ctx = foreground?.getContext('2d');
    const skyCtx = background?.getContext('2d');
    if (!element || !foreground || !background || !ctx || !skyCtx) return;

    let width = 0;
    let height = 0;
    let frame = 0;
    let previous = performance.now();
    const started = previous;
    let lastView: View | null = null;
    let meteorWasVisible = false;
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');

    function resize() {
      if (!element || !foreground || !background || !ctx || !skyCtx) return;
      width = element.clientWidth;
      height = element.clientHeight;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      for (const surface of [foreground, background]) {
        surface.width = Math.round(width * dpr);
        surface.height = Math.round(height * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      skyCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (width && height) paintSky(skyCtx, width, height);
      lastView = null;
    }

    function draw(now: number) {
      frame = requestAnimationFrame(draw);
      if (!ctx || !width || !height) return;
      const delta = Math.min(now - previous, 35);
      previous = now;
      const starHasFocus = element?.contains(document.activeElement) && document.activeElement?.matches('.wj-galaxy-star:focus-visible');
      if (rotate && !drag.current && !search && !starHasFocus) view.current.yaw += delta * .000074;
      const current = view.current;
      const meteorPhase = ((now - started) / 1000 + .65) % 12;
      const meteorVisible = !preference.matches && meteorPhase < 1.5;
      if (lastView?.yaw === current.yaw && lastView.pitch === current.pitch && lastView.zoom === current.zoom && !meteorVisible && !meteorWasVisible) return;
      lastView = { ...current };
      meteorWasVisible = meteorVisible;
      const center = project({ x: 0, y: 0, z: 0 }, current, width, height);
      ctx.clearRect(0, 0, width, height);
      if (meteorVisible) drawMeteor(ctx, width, height, meteorPhase);
      const rendered = markers.map(marker => ({ ...marker, ...project(marker.point, current, width, height) }));
      for (const marker of rendered) {
        const selected = marker.contact.id === activeId;
        ctx.strokeStyle = selected ? 'rgba(242,158,113,.86)' : 'rgba(245,217,204,.16)';
        ctx.lineWidth = selected ? 1.35 : .65;
        ctx.beginPath();
        ctx.moveTo(center.x, center.y);
        ctx.quadraticCurveTo((center.x + marker.x) / 2, (center.y + marker.y) / 2 - 23, marker.x, marker.y);
        ctx.stroke();
      }
      drawContactStar(ctx, center.x, center.y, false, true);
      if (selfLabel.current) {
        selfLabel.current.style.left = `${center.x + 13}px`;
        selfLabel.current.style.top = `${center.y - 24}px`;
      }
      for (const marker of rendered) {
        drawContactStar(ctx, marker.x, marker.y, marker.contact.id === activeId);
        const button = labels.current.get(marker.contact.id);
        if (!button) continue;
        const inView = marker.x > 10 && marker.x < width - 20 && marker.y > 58 && marker.y < height - 15;
        if (inView) {
          button.style.left = `${marker.x}px`;
          button.style.top = `${marker.y}px`;
        }
        button.style.visibility = inView ? 'visible' : 'hidden';
        button.dataset.flip = String(marker.x > width * .78);
      }
    }

    const observer = new ResizeObserver(resize);
    observer.observe(element);
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      zoom(Math.exp(-event.deltaY * .002));
    };
    const onPreference = (event: MediaQueryListEvent) => { if (event.matches) setRotate(false); };
    foreground.addEventListener('wheel', onWheel, { passive: false });
    preference.addEventListener('change', onPreference);
    resize();
    frame = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      foreground.removeEventListener('wheel', onWheel);
      preference.removeEventListener('change', onPreference);
    };
  }, [activeId, markers, rotate, search]);

  function startDrag(event: PointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
    setDragging(true);
  }

  function moveDrag(event: PointerEvent<HTMLCanvasElement>) {
    if (!drag.current || drag.current.id !== event.pointerId) return;
    view.current.yaw += (event.clientX - drag.current.x) * .008;
    view.current.pitch = bound(view.current.pitch + (event.clientY - drag.current.y) * .008, -1.15, 1.15);
    drag.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
  }

  function endDrag(event: PointerEvent<HTMLCanvasElement>) {
    if (event.pointerId !== drag.current?.id) return;
    drag.current = null;
    setDragging(false);
  }

  function onKeyboard(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'ArrowLeft') view.current.yaw -= .12;
    else if (event.key === 'ArrowRight') view.current.yaw += .12;
    else if (event.key === 'ArrowUp') view.current.pitch = bound(view.current.pitch - .12, -1.15, 1.15);
    else if (event.key === 'ArrowDown') view.current.pitch = bound(view.current.pitch + .12, -1.15, 1.15);
    else if (event.key === '+') zoom(1.2);
    else if (event.key === '-') zoom(1 / 1.2);
    else if (event.key === 'Home') view.current = { ...firstView };
    else return;
    event.preventDefault();
  }

  return (
    <div className="wj-galaxy-map" ref={host} tabIndex={0} role="region" aria-label="好友星图，方向键旋转，加减号缩放" onKeyDown={onKeyboard}>
      <canvas className="wj-galaxy-sky" ref={sky} aria-hidden="true" />
      {viewAsset && <img className="wj-galaxy-texture" src="/art/galaxy.webp" alt="" onError={() => setViewAsset(false)} />}
      <canvas className={`wj-galaxy-canvas ${dragging ? 'is-dragging' : ''}`} ref={canvas} aria-hidden="true" onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag} />
      <div className="wj-galaxy-stars">
        <span ref={selfLabel} className="wj-galaxy-self" aria-hidden="true">我</span>
        {markers.map(({ contact }, index) => (
          <button key={contact.id} type="button" className="wj-galaxy-star" aria-label={`查看${contact.name}`} aria-pressed={contact.id === activeId} data-show={contact.id === activeId || index < 4} onClick={() => onSelect(contact.id)}
            ref={element => { if (element) labels.current.set(contact.id, element); else labels.current.delete(contact.id); }}>
            <span>{contact.name}</span>
          </button>
        ))}
      </div>
      <div className="wj-galaxy-controls">
        <div className="wj-galaxy-search-wrap">
          <Search className="wj-galaxy-search-icon" size={17} aria-hidden="true" />
          <input type="search" aria-label="搜索好友" placeholder="搜索好友" value={query} onChange={event => setQuery(event.currentTarget.value)}
            onKeyDown={event => { if (event.key === 'Enter' && results[0]) focusContact(results[0].id); if (event.key === 'Escape') setQuery(''); }} />
          {search && <div className="wj-galaxy-search-results">
            {results.length > 0 ? results.map(contact => <button type="button" key={contact.id} onClick={() => focusContact(contact.id)}>{contact.name}</button>) : <p>没有匹配的好友。</p>}
          </div>}
        </div>
        <button type="button" className="wj-galaxy-auto" role="switch" aria-label="自动旋转" aria-checked={rotate} onClick={() => setRotate(value => !value)}>
          自动旋转 <span aria-hidden="true" />
        </button>
      </div>
      <div className="wj-galaxy-zoom">
        <button type="button" aria-label="放大星图" onClick={() => zoom(1.18)}>＋</button>
        <button type="button" aria-label="缩小星图" onClick={() => zoom(1 / 1.18)}>−</button>
        <button type="button" onClick={() => { view.current = { ...firstView }; }}>重置视角</button>
      </div>
    </div>
  );
}
