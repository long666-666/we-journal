import { useEffect, useRef, useState } from 'react';

const monthDuration = 2800;
const openingDuration = 1750;
const closingDuration = 2050;
type Scene = 'atlas' | 'opening' | 'month' | 'closing' | 'complete';
interface Cue { scene: Scene; month?: string }
const atlas: Cue = { scene: 'atlas' };

// React only changes on cue boundaries. Canvas samples the same clock between
// cues, so pausing or changing speed also freezes the movement between orbits.
export function useGalaxyPlayback(months: string[], totals: number[]) {
  const [cue, setCue] = useState<Cue>(atlas);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const progress = useRef(1);
  const index = cue.month ? months.indexOf(cue.month) : -1;
  const timeline = index < 0 ? null : index;
  const scene = cue.scene;
  // The slider still includes every month. Move through empty stretches faster
  // so an archive with a long break doesn't replay the same caption for minutes.
  const duration = scene === 'opening' ? openingDuration : scene === 'closing' ? closingDuration
    : totals[index] === 0 ? 620 : monthDuration;

  function select(next: number | null) {
    setPlaying(false);
    progress.current = 1;
    setCue(next === null || !months[next] ? atlas : { scene: 'month', month: months[next] });
  }

  function toggle() {
    if (playing) { setPlaying(false); return; }
    if (!months.length) return;
    if (scene === 'atlas' || scene === 'complete' || (scene === 'month' && index === months.length - 1 && progress.current === 1)) {
      progress.current = 0;
      setCue({ scene: 'opening' });
    } else if (scene === 'month' && progress.current === 1) {
      // A manually scrubbed month already shows its end state.
      setCue({ scene: 'month', month: months[index + 1] });
      progress.current = 0;
    }
    setPlaying(true);
  }

  useEffect(() => {
    if (!months.length || (cue.month && index < 0)) {
      setPlaying(false);
      setCue(atlas);
      progress.current = 1;
    }
  }, [months, cue.month, index]);

  useEffect(() => {
    if (!playing || !months.length) return;
    let frame = 0;
    let previous = performance.now();
    function tick(time: number) {
      if (document.hidden) return;
      progress.current = Math.min(1, progress.current + Math.max(0, time - previous) * speed / duration);
      previous = time;
      if (progress.current < 1) {
        frame = requestAnimationFrame(tick);
        return;
      }
      if (scene === 'closing') {
        setPlaying(false);
        setCue({ scene: 'complete' });
      } else {
        progress.current = 0;
        setCue(index < months.length - 1
          ? { scene: 'month', month: months[index + 1] }
          : { scene: 'closing' });
      }
    }
    function visibility() {
      cancelAnimationFrame(frame);
      previous = performance.now();
      if (!document.hidden) frame = requestAnimationFrame(tick);
    }
    visibility();
    document.addEventListener('visibilitychange', visibility);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [playing, scene, months, index, speed, duration]);

  return { scene, timeline, progress, speed, playing, select, toggle,
    pause: () => setPlaying(false),
    changeSpeed: () => setSpeed(value => value === 1 ? 2 : value === 2 ? 4 : 1) };
}

export type Playback = ReturnType<typeof useGalaxyPlayback>;
