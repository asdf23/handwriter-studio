import { useEffect, useMemo, useRef } from 'react';
import type { AlphabetExport, CharacterGroup, Paper } from '../core/alphabet';
import { alignment, bounds, controlRanges, horizontalFrame, metrics, pathData, pathLength, PREVIEW_SCALE, repeated, repeatedBaselines, sampleBaselines, simplify, verticalFrame, type ModelResult, type Paths, type Shape } from '../core/geometry';
import { curveData } from '../core/curves';
import type { EditingState, GlyphSettings } from '../core/session';
import { HorizontalScroll } from './HorizontalScroll';
import { lineSpacing } from '../core/line-spacing';

type Drawing = Paths | Shape;
const hasInk = (drawing: Drawing) => Array.isArray(drawing) ? drawing.length > 0 : drawing.strokes.length > 0;

export function Guides({ paper, width, height = paper.cellHeight, background = true }: { paper: Paper; width: number; height?: number; background?: boolean }) {
  return <g className="manuscript-guides">
    {background && <rect width={width} height={height} fill="var(--paper)" />}
    {[0, paper.guides.top, paper.guides.middle, paper.guides.baseline, 1].map((f, i) => <line key={i} x1={0} x2={width} y1={f * paper.cellHeight} y2={f * paper.cellHeight} className={i === 2 ? 'middle-guide' : i === 3 ? 'baseline-guide' : ''} />)}
  </g>;
}
export function Ink({ paths }: { paths: Drawing }) {
  const strokes = Array.isArray(paths) ? paths.map(points => ({ points, curves: null })) : paths.strokes;
  return <g className="ink">{strokes.map((stroke, i) => pathLength(stroke.points) < 0.15
    ? <circle key={i} cx={stroke.points[0]!.x} cy={stroke.points[0]!.y} r={1.1} fill="currentColor" stroke="none" />
    : <path key={i} d={stroke.curves ? curveData(stroke.curves) : pathData(stroke.points)} />)}</g>;
}
function Boundaries({ left, right, height }: { left: number; right: number; height: number }) {
  return <g className="spacing-boundaries"><line x1={left} x2={left} y1={0} y2={height} className="left-boundary" /><line x1={right} x2={right} y1={0} y2={height} className="right-boundary" /></g>;
}
export function InputStrokeWidget({ group, paper, settings, onToggleLock }: { group?: CharacterGroup; paper: Paper; settings: GlyphSettings; onToggleLock: (index: number) => void }) {
  const container = useRef<HTMLDivElement>(null);
  // Fixed canvas margins permit inspecting guides beyond either side without moving
  // the original samples whenever a bearing changes. Start at the first sample cell.
  const margin = useMemo(() => controlRanges(group, paper).bearing + 8, [group, paper]);
  useEffect(() => { if (container.current) container.current.scrollLeft = margin * PREVIEW_SCALE; }, [group, margin]);
  if (!group) return <div className="space-explanation" data-widget="input-stroke-widget"><span className="space-symbol" aria-hidden="true">␣</span><div><strong>Space between words and lines.</strong><p>Right sets the space between words. Line spacing sets the distance between successive text baselines. Character sizes stay the same.</p></div></div>;
  const column = paper.arrangement === 'column', w = paper.cellWidth, h = paper.cellHeight;
  const corrections = sampleBaselines(settings);
  const frame = verticalFrame(h, group.samples.map(sample => {
    const paths = sample.strokes.map(s => s.points), b = bounds(paths), a = alignment(paths, paper);
    const dy = a.dy + corrections[sample.index]!.offset;
    return { minY: b.minY + dy, maxY: b.maxY + dy };
  }));
  const controlsHeight = 32, stride = frame.height + controlsHeight;
  const height = stride * (column ? 5 : 1);
  const width = (column ? w : w * 5) + margin * 2;
  return <div ref={container} className="canvas-scroll" data-widget="input-stroke-widget"><div className="input-sample-canvas" style={{ width: width * PREVIEW_SCALE }}>
    {group.samples.map((sample, i) => {
      const correction = corrections[sample.index]!;
      return <div className="sample-lock-slot" key={sample.id} style={{ left: (margin + (column ? 0 : i * w)) * PREVIEW_SCALE, top: (column ? i * stride : 0) * PREVIEW_SCALE, width: w * PREVIEW_SCALE, height: controlsHeight * PREVIEW_SCALE }}>
        <button type="button" className={`sample-lock ${correction.locked ? 'is-locked' : ''}`} aria-label={`${correction.locked ? 'Unlock' : 'Lock'} sample ${sample.index + 1}`} aria-pressed={correction.locked} title={`${correction.locked ? 'Unlock' : 'Lock'} sample ${sample.index + 1} · baseline ${correction.offset.toFixed(1)} units`} onClick={() => onToggleLock(sample.index)}><span aria-hidden="true">{correction.locked ? '🔒' : '🔓'}</span></button>
      </div>;
    })}
    <svg role="img" aria-label={`Five original captured samples of ${group.character}`} width={width * PREVIEW_SCALE} height={height * PREVIEW_SCALE} viewBox={`${-margin} ${frame.top - controlsHeight} ${width} ${height}`}>
    {group.samples.map((sample, i) => {
      const paths = sample.strokes.map(s => s.points), b = bounds(paths), a = alignment(paths, paper);
      return <g key={sample.id} data-sample-index={sample.index} transform={`translate(${column ? 0 : i * w},${column ? i * stride : 0})`}>
        <Guides paper={paper} width={w} />
        <line x1={0} x2={0} y1={0} y2={h} className="cell-edge" />
        <text x={7} y={12} className="sample-number">{i + 1}</text>
        <g transform={`translate(${a.dx},${a.dy + corrections[sample.index]!.offset})`}><Ink paths={paths} /></g>
        <Boundaries left={b.minX + a.dx - settings.left} right={b.maxX + a.dx + settings.right} height={h} />
      </g>;
    })}
  </svg></div></div>;
}
export function AveragedViewWidget({ result, paper, settings, space }: { result?: ModelResult; paper: Paper; settings: GlyphSettings; space: boolean }) {
  const paths = useMemo(() => simplify(result?.model?.mean ?? [], settings.simplification), [result, settings.simplification]);
  if (result?.error) return <p className="processing-error" role="status">{result.error}</p>;
  const m = metrics(paths, settings, paper), advance = space ? settings.right : m.advance;
  const frame = verticalFrame(paper.cellHeight, space ? [] : [{ minY: m.bounds.minY + m.dy, maxY: m.bounds.maxY + m.dy }]);
  const horizontal = horizontalFrame(advance + 48, space ? [] : [{ minX: 24 + m.bounds.minX + m.dx, maxX: 24 + m.bounds.maxX + m.dx }], 150);
  const guarded = paths.strokes.filter(stroke => stroke.guarded).length;
  return <div className="canvas-scroll" data-widget="averaged-view-widget"><svg role="img" aria-label={space ? `Space advance ${advance.toFixed(1)} design units` : 'Average of the five captured samples'} width={horizontal.width * PREVIEW_SCALE} height={frame.height * PREVIEW_SCALE} viewBox={`${horizontal.left} ${frame.top} ${horizontal.width} ${frame.height}`}>
    <g transform={`translate(${horizontal.left},0)`}><Guides paper={paper} width={horizontal.width} /></g>
    <g transform="translate(24,0)"><Boundaries left={0} right={advance} height={paper.cellHeight} />{!space && <g transform={`translate(${m.dx},${m.dy})`}><Ink paths={paths} /></g>}</g>
  </svg><div className="metric-caption">Advance <strong>{advance.toFixed(1)}</strong> units{!space && <span data-source-points={paths.sourcePointCount} data-curve-nodes={paths.nodeCount}> · {settings.simplification === 0 ? `${paths.sourcePointCount} points, unchanged` : `${paths.nodeCount} curve nodes from ${paths.sourcePointCount} points`}{guarded ? ` · ${guarded} ${guarded === 1 ? 'stroke kept' : 'strokes kept'} original to preserve shape` : ''}</span>}</div></div>;
}
export function RepeatedViewWidget({ result, paper, settings, space }: { result?: ModelResult; paper: Paper; settings: GlyphSettings; space: boolean }) {
  const copies = useMemo(() => result?.model ? repeated(result.model, settings.seed, settings.simplification) : [], [result, settings.seed, settings.simplification]);
  const baselines = result?.model ? repeatedBaselines(result.model, settings) : [];
  if (result?.error) return <p className="muted">Resolve the correspondence issue to preview variations.</p>;
  let x = 12;
  const instances = Array.from({ length: 10 }, (_, i) => {
    const paths: Drawing = copies[i] ?? [], m = metrics(paths, settings, paper, baselines[i]), advance = space ? settings.right : m.advance;
    const placed = { paths, m, advance, x }; x += advance; return placed;
  });
  const ink = space ? [] : instances.map(p => ({ minX: p.x + p.m.bounds.minX + p.m.dx, maxX: p.x + p.m.bounds.maxX + p.m.dx }));
  const horizontal = horizontalFrame(Math.max(840, x + 12), ink);
  const frame = verticalFrame(paper.cellHeight, space ? [] : instances.map(p => ({ minY: p.m.bounds.minY + p.m.dy, maxY: p.m.bounds.maxY + p.m.dy })));
  return <div className="canvas-scroll" data-widget="repeated-view-widget"><svg role="img" aria-label={`Exactly ten ${space ? 'blank space advances' : 'seeded handwriting variations'}`} width={horizontal.width * PREVIEW_SCALE} height={frame.height * PREVIEW_SCALE} viewBox={`${horizontal.left} ${frame.top} ${horizontal.width} ${frame.height}`}>
    <g transform={`translate(${horizontal.left},0)`}><Guides paper={paper} width={horizontal.width} /></g>
    {instances.map((p, i) => <g key={i} data-instance={i} transform={`translate(${p.x},0)`}>
      {space ? <line className="space-marker" x1={0} x2={p.advance} y1={paper.guides.baseline * paper.cellHeight + 14} y2={paper.guides.baseline * paper.cellHeight + 14} /> : <g transform={`translate(${p.m.dx},${p.m.dy})`}><Ink paths={p.paths} /></g>}
      <line className="advance-tick" x1={p.advance} x2={p.advance} y1={paper.guides.baseline * paper.cellHeight + 5} y2={paper.guides.baseline * paper.cellHeight + 10} />
    </g>)}
  </svg></div>;
}

type SentenceProps = { source: AlphabetExport; state: EditingState; models: Record<string, ModelResult> };
type CompiledPreview = { family: string; size: number; unitsPerEm: number; ascent: number; descent: number; lineAdvance?: number };
export function SentenceViewWidget(props: SentenceProps & { font?: CompiledPreview }) {
  return props.font ? <CompiledSentenceView source={props.source} text={props.state.sentence} font={props.font} /> : <StrokeSentenceViewWidget {...props} />;
}
function CompiledSentenceView({ source, text, font }: { source: AlphabetExport; text: string; font: CompiledPreview }) {
  const supported = new Set([' ', ...source.project.profile.characters]);
  const normalized = text.replace(/\r\n?/g, '\n');
  const missing = [...new Set(Array.from(normalized).filter(c => c !== '\n' && !supported.has(c)))];
  const advance = font.lineAdvance ?? font.ascent - font.descent;
  // Keep overhanging ink visible even when line spacing is smaller than its height.
  const extra = Math.max(0, (font.ascent - font.descent - advance) * font.size / font.unitsPerEm / 2);
  return <div data-widget="sentence-view-widget" data-preview="compiled-font">
    {missing.length > 0 && <p className="inline-warning" role="status">Unavailable characters: {missing.map(c => `“${c}”`).join(', ')}. Outlined boxes mark these characters.</p>}
    <HorizontalScroll><div className="compiled-sentence" role="img" aria-label={`Preview of your downloadable font: ${text}`} style={{ fontFamily: `"${font.family}"`, fontSize: font.size, lineHeight: advance / font.unitsPerEm, paddingTop: 20 + extra, paddingBottom: 20 + extra }}>
      {normalized ? Array.from(normalized).map((c, i) => c === '\n' || supported.has(c) ? c : <span className="font-missing-character" key={i} aria-label={`Unavailable character ${c}`}>{c}</span>) : <span className="font-empty-sentence">Type something below to try your font.</span>}
    </div></HorizontalScroll>
  </div>;
}
function StrokeSentenceViewWidget({ source, state, models }: SentenceProps) {
  const paper = source.project.profile.paper;
  const spacing = lineSpacing(source, state);
  const layout = useMemo(() => {
    const missing = new Set<string>();
    const lines = state.sentence.split('\n').map(line => {
      let x = 16;
      const glyphs = Array.from(line).map(c => {
        const settings = state.settings[c], model = models[c];
        if (c === ' ') { const placed = { c, x, advance: settings!.right, paths: [] as Drawing, dx: 0, dy: 0 }; x += placed.advance; return placed; }
        if (!settings || !model?.model) { missing.add(c); const placed = { c, x, advance: 28, paths: [] as Drawing, dx: 0, dy: 0, missing: true }; x += 28; return placed; }
        const paths = simplify(model.model.mean, settings.simplification), m = metrics(paths, settings, paper);
        const placed = { c, x, paths, ...m }; x += m.advance; return placed;
      });
      return { glyphs, width: x + 16 };
    });
    return { lines, missing: [...missing] };
  }, [source, state.sentence, state.settings, models]);
  const ink = layout.lines.flatMap((line, i) => line.glyphs.filter(g => hasInk(g.paths)).map(g => {
    const b = bounds(g.paths);
    return { minY: b.minY + g.dy + i * spacing, maxY: b.maxY + g.dy + i * spacing, minX: b.minX + g.dx + g.x, maxX: b.maxX + g.dx + g.x };
  }));
  const horizontal = horizontalFrame(Math.max(32, ...layout.lines.map(l => l.width)), ink);
  const frame = verticalFrame(paper.cellHeight + Math.max(0, layout.lines.length - 1) * spacing, ink);
  return <div data-widget="sentence-view-widget">
    {layout.missing.length > 0 && <p className="inline-warning" role="status">Unavailable characters: {layout.missing.map(c => `“${c}”`).join(', ')}. Marked boxes show missing or unresolved models.</p>}
    <HorizontalScroll width={horizontal.width * PREVIEW_SCALE}><svg role="img" aria-label={`Sentence composed from your averaged handwriting: ${state.sentence}`} width={horizontal.width * PREVIEW_SCALE} height={frame.height * PREVIEW_SCALE} viewBox={`${horizontal.left} ${frame.top} ${horizontal.width} ${frame.height}`}>
      <rect x={horizontal.left} y={frame.top} width={horizontal.width} height={frame.height} fill="var(--paper)" />
      {/* Paint all paper guides before any ink so overlapping lines stay visible. */}
      {layout.lines.map((_, i) => <g key={i} transform={`translate(${horizontal.left},${i * spacing})`}><Guides paper={paper} width={horizontal.width} background={false} /></g>)}
      {layout.lines.map((line, i) => <g key={i} data-sentence-line={i} transform={`translate(0,${i * spacing})`}>
        {line.glyphs.map((g, j) => <g key={j} transform={`translate(${g.x},0)`}>{'missing' in g ? <g className="missing-glyph"><rect x={2} y={paper.guides.middle * paper.cellHeight} width={22} height={(paper.guides.baseline - paper.guides.middle) * paper.cellHeight} /><text x={13} y={paper.guides.baseline * paper.cellHeight - 5}>?</text></g> : <g transform={`translate(${g.dx},${g.dy})`}><Ink paths={g.paths} /></g>}</g>)}
      </g>)}
    </svg></HorizontalScroll>
  </div>;
}
