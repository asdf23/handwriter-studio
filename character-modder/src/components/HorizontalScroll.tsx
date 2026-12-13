import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';

/** A visible scrollbar independent of the operating system's overlay-scrollbar setting. */
export function HorizontalScroll({ children, width }: { children: ReactNode; width?: number }) {
  const id = useId();
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const scrollbar = useRef<HTMLInputElement>(null);
  const [scroll, setScroll] = useState({ left: 0, max: 0, thumb: 32 });
  const measure = useCallback(() => {
    const element = viewport.current;
    if (!element) return;
    const max = Math.max(0, element.scrollWidth - element.clientWidth);
    const track = scrollbar.current?.clientWidth ?? element.clientWidth;
    const next = { left: Math.max(0, Math.min(max, element.scrollLeft)), max, thumb: Math.min(track, Math.max(32, track * element.clientWidth / Math.max(1, element.scrollWidth))) };
    setScroll(previous => previous.left === next.left && previous.max === next.max && previous.thumb === next.thumb ? previous : next);
  }, []);
  useEffect(() => {
    const observer = new ResizeObserver(measure);
    if (viewport.current) observer.observe(viewport.current);
    if (content.current) observer.observe(content.current);
    measure();
    return () => observer.disconnect();
  }, [measure]);
  useEffect(measure, [width, measure]);
  const move = (left: number) => {
    if (!viewport.current) return;
    viewport.current.scrollLeft = Math.max(0, Math.min(scroll.max, left));
    measure();
  };
  return <div className="sentence-scroll">
    <div ref={viewport} id={id} className="canvas-scroll sentence-viewport" tabIndex={0} role="region" aria-label="Sentence handwriting preview" onScroll={measure}>
      <div ref={content} style={{ width: width ?? 'max-content', minWidth: width === undefined ? '100%' : undefined }}>{children}</div>
    </div>
    <label className="sentence-scroll-control">
      <span>Sentence position</span>
      <input ref={scrollbar} type="range" role="scrollbar" aria-label="Scroll sentence horizontally" aria-controls={id} aria-orientation="horizontal" aria-valuemin={0} aria-valuemax={scroll.max} aria-valuenow={scroll.left} min={0} max={scroll.max} step="any" value={scroll.left} disabled={!scroll.max} onChange={event => move(Number(event.target.value))} style={{ '--thumb-width': `${scroll.thumb}px` } as CSSProperties}
        onKeyDown={event => {
          const page = (viewport.current?.clientWidth ?? 100) * .9;
          const target = ({ ArrowLeft: scroll.left - 40, ArrowRight: scroll.left + 40, PageUp: scroll.left - page, PageDown: scroll.left + page, Home: 0, End: scroll.max } as Record<string, number>)[event.key];
          if (target !== undefined) { event.preventDefault(); move(target); }
        }} />
    </label>
  </div>;
}
