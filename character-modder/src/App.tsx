import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { alphabetFilename } from '../../app/src/core/export';
import { parseAlphabet, sourceFingerprint } from './core/alphabet';
import { characters, createState, editedAlphabet, isReviewed, libraryEntry, restoreState, reviewCurrent, toggleSampleLock, updateGlyph, updateLineSpacing, type EditingState, type GlyphSettings, type LibraryEntry, type Session } from './core/session';
import { baselineSelectionRange, controlRanges, minimumSpacingWidth, type ModelResult } from './core/geometry';
import { lineSpacing, maximumLineSpacing } from './core/line-spacing';
import { listLibrary, loadSession, saveSession } from './storage';
import { AveragedViewWidget, InputStrokeWidget, RepeatedViewWidget, SentenceViewWidget } from './components/widgets';
import { FontPage } from './components/FontPage';

const date = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
function Mark() { return <svg viewBox="0 0 36 36" aria-hidden="true"><path d="M9 27 15 8q2-5 4 0l-3 12q12-10 13-1 0 9-20 8" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>; }
function Slider({ label, name, value, min, max, step = 0.5, disabled, onChange, vertical = false, help }: { label: string; name: string; value: number; min: number; max: number; step?: number | 'any'; help?: string; disabled?: boolean; onChange: (v: number) => void; vertical?: boolean }) {
  return <label className={`slider-control ${name} ${vertical ? 'vertical-control' : ''} ${disabled ? 'is-disabled' : ''}`}>
    <span className="control-label"><span>{label}</span><output>{value.toFixed(name === 'simplification' ? 1 : 1)}<small> u</small></output></span>
    <input aria-label={label} aria-valuetext={`${value} design units${name === 'baseline' ? value > 0 ? ', lowers ink' : value < 0 ? ', raises ink' : '' : ''}`} type="range" min={min} max={max} step={step} value={value} disabled={disabled} onChange={e => onChange(Number(e.target.value))} style={{ '--fill': `${max > min ? 100 * (value - min) / (max - min) : 0}%` } as React.CSSProperties} />
    {vertical && <span className="control-help">{help ?? '+ lowers ink'}</span>}
  </label>;
}

export default function App() {
  const [page, setPage] = useState<'library' | 'editor' | 'font'>('library');
  const [session, setSession] = useState<Session | null>(null);
  const [library, setLibrary] = useState<LibraryEntry[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'error'>('saved');
  const [menu, setMenu] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [models, setModels] = useState<Record<string, ModelResult>>({});
  const fileInput = useRef<HTMLInputElement>(null);
  const menuElement = useRef<HTMLDivElement>(null);
  const previousButton = useRef<HTMLButtonElement>(null);
  const nextButton = useRef<HTMLButtonElement>(null);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const generation = useRef(0);
  const durableSources = useRef(new Set<string>());
  const workingSessions = useRef(new Map<string, Session>());

  useEffect(() => { listLibrary().then(items => { setLibrary(items); setSelectedId(items[0]?.id ?? ''); }).catch(e => setError(`Local storage is unavailable: ${message(e)} You can still import, edit, and download a backup.`)); }, []);
  useEffect(() => {
    if (!session) return;
    workingSessions.current.set(session.id, session);
    const token = ++generation.current;
    setSaveStatus('saving');
    queue.current = queue.current.catch(() => {}).then(async () => {
      await saveSession(session, !durableSources.current.has(session.id));
      durableSources.current.add(session.id);
    });
    queue.current.then(() => { if (token === generation.current) setSaveStatus('saved'); }).catch(() => { if (token === generation.current) setSaveStatus('error'); });
  }, [session]);
  useEffect(() => {
    if (!session) return;
    setModels({});
    const worker = new Worker(new URL('./model.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<{ character: string; result: ModelResult }>) => {
      const { character, result } = event.data;
      setModels(previous => ({ ...previous, [character]: result }));
      if (result.model) setSession(previous => {
        if (!previous || previous.id !== session.id) return previous;
        const settings = previous.state.settings[character]!;
        if (settings.left + settings.right >= 0) return previous;
        const group = previous.source.project.groups.find(group => group.character === character);
        const state = updateGlyph(previous.state, character, {}, minimumSpacingWidth(group, result.model, settings));
        return state === previous.state ? previous : { ...previous, state, updatedAt: new Date().toISOString() };
      });
    };
    worker.onerror = () => setError('The processing worker failed. Reopen this alphabet to retry. Your original strokes are preserved.');
    worker.postMessage(session.source.project);
    return () => worker.terminate();
  }, [session?.id]);
  useEffect(() => {
    const beforeUnload = (e: BeforeUnloadEvent) => { if (saveStatus !== 'saved') { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [saveStatus]);
  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => { if (!menuElement.current?.contains(e.target as Node)) setMenu(false); };
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false); };
    document.addEventListener('pointerdown', close); document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', escape); };
  }, [menu]);

  useEffect(() => {
    if (page !== 'editor' || busy || menu) return;
    const navigate = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || !event.ctrlKey || event.metaKey || event.altKey ||
        (event.key.toLowerCase() !== 'n' && event.key !== 'Enter')) return;
      event.preventDefault();
      if (event.repeat) return;
      // Clicking the actual button preserves disabled states, review confirmation and Done behavior.
      (event.shiftKey ? previousButton : nextButton).current?.click();
    };
    document.addEventListener('keydown', navigate);
    return () => document.removeEventListener('keydown', navigate);
  }, [page, busy, menu]);

  const chars = session ? characters(session.source) : [];
  const current = session ? chars[session.state.activeIndex]! : ' ';
  const settings = session?.state.settings[current];
  const reviewed = session ? chars.filter(c => isReviewed(session.state.settings[c]!)).length : 0;
  const processed = Object.keys(models).length;
  const failures = Object.entries(models).filter(([, r]) => r.error);
  const currentResult = models[current];
  const canReview = current === ' ' || !!currentResult?.model;
  const complete = !!session && reviewed === chars.length && processed === chars.length - 1 && failures.length === 0;
  const group = useMemo(() => session?.source.project.groups.find(g => g.character === current), [session?.source, current]);
  const ranges = useMemo(() => session ? controlRanges(group, session.source.project.profile.paper) : { bearing: 136, baselineMin: -112, baselineMax: 112 }, [group, session?.source]);
  const baselineRange = settings ? baselineSelectionRange(settings, ranges) : { min: ranges.baselineMin, max: ranges.baselineMax, allLocked: true };

  function edit(transform: (s: EditingState) => EditingState) {
    setSession(previous => previous ? { ...previous, state: transform(previous.state), updatedAt: new Date().toISOString() } : null);
    setNotice('');
  }
  function changeCurrent(patch: Partial<Pick<GlyphSettings, 'left' | 'right' | 'baseline' | 'simplification' | 'seed'>>) {
    edit(state => {
      const next = { ...state.settings[current]!, ...patch };
      return updateGlyph(state, current, patch, minimumSpacingWidth(group, currentResult?.model, next), ranges);
    });
  }
  async function refreshLibrary() {
    await queue.current.catch(() => {});
    const savedEntries = await listLibrary();
    const workingEntries = [...workingSessions.current.values()].map(libraryEntry);
    const entries = [...workingEntries, ...savedEntries.filter(entry => !workingSessions.current.has(entry.id))].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    setLibrary(entries);
    setSelectedId(session?.id ?? entries[0]?.id ?? '');
  }
  async function open(id: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      await queue.current.catch(() => {});
      const working = workingSessions.current.get(id);
      const saved = working ?? await loadSession(id);
      if (!saved) throw new Error('This alphabet is no longer available in local storage. Import its backup to continue.');
      if (!working) durableSources.current.add(id);
      const state = restoreState(saved.state, saved.source, saved.state.sourceFingerprint);
      setSession({ ...saved, state }); setPage('editor'); setMenu(false);
    } catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  }
  async function importFile(file?: File) {
    if (!file) return;
    setBusy(true); setError(''); setNotice(''); setMenu(false);
    try {
      if (file.size > 64 * 1024 * 1024) throw new Error('This file is larger than the current 64 MB import limit.');
      let value: unknown;
      try { value = JSON.parse(await file.text()); } catch { throw new Error('This file is not valid JSON. Choose the .alphabet.json file exported by Handwriter.'); }
      const source = parseAlphabet(value);
      const fingerprint = await sourceFingerprint(source.project);
      const id = `${source.project.id}::r${source.sourceRevision}::${fingerprint}`;
      await queue.current.catch(() => {});
      let entries: LibraryEntry[] = [], saved: Session | null = null;
      saved = workingSessions.current.get(id) ?? null;
      try { entries = await listLibrary(); saved ??= await loadSession(id); } catch { /* Allow a portable working session when browser storage is blocked. */ }
      if (saved) {
        setSession({ ...saved, state: restoreState(saved.state, saved.source, fingerprint) });
        setNotice('This source is already in your library. Your saved editing session has been reopened.');
      } else {
        const state = source.modder ? restoreState(source.modder, source, fingerprint) : createState(source, fingerprint);
        const next = { id, source, state, updatedAt: new Date().toISOString() };
        try { await saveSession(next, true); durableSources.current.add(id); }
        catch { setError('Browser storage is unavailable. Keep this tab open and download an edited-alphabet backup to preserve your work.'); setSaveStatus('error'); }
        setSession(next);
        setLibrary([libraryEntry(next), ...entries]); setSelectedId(id);
        if (entries.some(e => e.projectId === source.project.id)) setNotice(`Imported source revision ${source.sourceRevision} as a separate editing session. Earlier revisions and their edits remain in your library.`);
      }
      setPage('editor');
    } catch (e) { setError(message(e)); }
    finally { setBusy(false); if (fileInput.current) fileInput.current.value = ''; }
  }
  async function showLibrary() {
    setMenu(false); setError('');
    try { await refreshLibrary(); } catch (e) { setError(`Could not read the library: ${message(e)}`); }
    setPage('library');
  }
  function backup() {
    if (!session) return;
    const blob = new Blob([JSON.stringify(editedAlphabet(session))], { type: 'application/json' });
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = alphabetFilename(session.source.project).replace('.alphabet.json', '.edited.alphabet.json');
    a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); setMenu(false);
  }
  const chooseFile = () => fileInput.current?.click();
  const onFile = (e: ChangeEvent<HTMLInputElement>) => { void importFile(e.target.files?.[0]); };

  return <div className="app-shell">
    <input ref={fileInput} type="file" accept=".json,.alphabet.json,application/json" hidden onChange={onFile} aria-label="Upload alphabet file" />
    <header className="app-header"><button className="brand" onClick={() => void showLibrary()} aria-label="Character Modder library"><span className="brand-mark"><Mark /></span><span>Character <strong>Modder</strong><small>HANDWRITER STUDIO</small></span></button>
      <div className="header-actions">{page !== 'library' && session && <span className={`save-state ${saveStatus}`} role="status">{saveStatus === 'saving' ? 'Saving…' : saveStatus === 'error' ? 'Save failed' : 'Saved on this device'}{saveStatus === 'error' && <button className="text-button" onClick={() => setSession(s => s ? { ...s } : null)}>Retry</button>}</span>}
        {page !== 'library' ? <div className="menu-wrap" ref={menuElement}><button className="button button-quiet" aria-expanded={menu} aria-controls="editor-menu" onClick={() => setMenu(!menu)}>Menu <span aria-hidden="true">☰</span></button>{menu && <div id="editor-menu" className="dropdown-menu"><button onClick={() => void showLibrary()}>Alphabet library</button><button onClick={chooseFile} disabled={busy}>Upload another alphabet</button><button onClick={backup}>Download edited alphabet</button><hr />{page === 'font' ? <button onClick={() => { setPage('editor'); setMenu(false); }}>Back to character editing</button> : <button disabled={!complete} title={complete ? 'Set up and download your handwriting font.' : 'Review Space and every usable character first.'} onClick={() => { setPage('font'); setMenu(false); }}>Generate font <small>{complete ? 'Ready' : `${reviewed} / ${chars.length} reviewed`}</small></button>}</div>}</div> : <span className="local-badge">Local workspace</span>}
      </div>
    </header>
    <main>
      {error && <div className="banner error" role="alert"><span>{error}</span><button aria-label="Dismiss error" onClick={() => setError('')}>×</button></div>}
      {notice && <div className="banner notice" role="status"><span>{notice}</span><button aria-label="Dismiss notice" onClick={() => setNotice('')}>×</button></div>}
      {page === 'library' ? <div className="library-page">
        <div className="page-intro"><span className="eyebrow">FROM PEN TO PERSONAL TYPE</span><h1>Your handwriting.<br /><em>A little more considered.</em></h1><p>Give every character the space and rhythm it deserves.<br className="desktop-break" /> Start with a completed alphabet from your tablet.</p></div>
        <section className="library-card">
          <div className={`upload-zone ${dragging ? 'is-dragging' : ''}`} onDragOver={e => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={e => { e.preventDefault(); setDragging(false); if (!busy) void importFile(e.dataTransfer.files[0]); }}>
            <div className="upload-illustration" aria-hidden="true"><svg viewBox="0 0 200 106"><rect x="28" y="8" width="144" height="90" rx="5" /><path className="illustration-guide" d="M40 35H160M40 59H160M40 82H160M77 17V90M120 17V90" /><path className="illustration-ink" d="M51 74q1-42 14-37 9 3-6 25-13 16-9 6 11-17 17-5M89 29l-6 45q23-4 20-15-3-8-16 4M148 42q-20-5-20 21 3 18 23 1" /><path className="illustration-blue" d="M44 29V84" /><path className="illustration-red" d="M157 29V84" /></svg></div>
            <h2>Make it your own</h2><p>Upload a completed <code>.alphabet.json</code> export.<br />All five samples of every character come with you.</p>
            <button className="button button-primary" disabled={busy} onClick={chooseFile}>{busy ? 'Reading alphabet…' : 'Upload alphabet'}</button><span className="drop-hint">or drop your file here</span>
          </div>
          <div className="library-resume"><div className="section-heading"><h2>Pick up where you left off</h2><span>{library.length} {library.length === 1 ? 'alphabet' : 'alphabets'}</span></div>
            <label className="field-label" htmlFor="saved-alphabet">Previously imported alphabets</label><div className="resume-controls"><select id="saved-alphabet" value={selectedId} disabled={!library.length || busy} onChange={e => setSelectedId(e.target.value)}>{!library.length && <option value="">Your alphabets will appear here</option>}{library.map(entry => <option key={entry.id} value={entry.id}>{entry.writer} · {entry.language} · {date(entry.createdAt)} · r{entry.sourceRevision} · {entry.reviewed}/{entry.total} reviewed</option>)}</select><button className="button button-quiet" disabled={!selectedId || busy} onClick={() => void open(selectedId)}>Open alphabet</button></div>
          </div>
        </section><p className="privacy-note"><span aria-hidden="true">◈</span> Your alphabet stays in this browser. Download a backup whenever you need one.</p>
      </div> : page === 'font' && session ? <FontPage key={session.id} session={session} models={models} complete={complete} onEdit={edit} onBack={() => setPage('editor')} /> : session && settings ? <div className="editor-page">
        <div className="editor-title"><div><div className="breadcrumb">{session.source.project.writer}<span>/</span>{session.source.project.profile.name}<span>/</span>Started {date(session.source.project.createdAt)}</div><h1>{current === ' ' ? 'Space' : <><span className="selected-character">{current}</span><span className="character-title">Fine-tune your character</span></>}</h1></div><div className="review-progress"><strong>{reviewed}<span> / {chars.length} reviewed</span></strong><div className="progress-track"><div style={{ width: `${100 * reviewed / chars.length}%` }} /></div></div></div>
        <section className="editor-card">
          <div className="top-controls">
            <Slider label="Left" name="left" value={settings.left} min={-ranges.bearing} max={ranges.bearing} disabled={current === ' '} onChange={left => changeCurrent({ left })} />
            <Slider label="Right" name="right" value={settings.right} min={current === ' ' ? 0 : -ranges.bearing} max={ranges.bearing} onChange={right => changeCurrent({ right })} />
            <Slider label="Simplification" name="simplification" value={settings.simplification} min={0} max={10} step={0.1} disabled={current === ' '} onChange={simplification => changeCurrent({ simplification })} />
            <div className="controls-explanation"><p>Negative padding moves a guide through the ink. When the guides meet, they move together.</p><p>Simplification: 0 keeps every derived point. Increase for smoother curves with fewer nodes.</p></div>
          </div>
          <div className="editor-content"><div className="preview-stack">
            <section className="widget-section input-section"><div className="widget-heading"><h2>Input samples</h2><span>{current === ' ' ? 'Metric only' : '5 captures · individual baselines'}</span></div>{current !== ' ' && <p className="sample-lock-help">Lock a sample to hold its position. Baseline moves only the unlocked samples.</p>}<InputStrokeWidget group={group} paper={session.source.project.profile.paper} settings={settings} onToggleLock={index => edit(s => toggleSampleLock(s, current, index))} /></section>
            <div className="derived-previews">
            <section className="widget-section average-section"><div className="widget-heading"><h2>Averaged</h2><span>{current === ' ' ? 'No ink, just width' : currentResult ? 'A shared shape from all five' : 'Building correspondence…'}</span></div>{current === ' ' || currentResult ? <AveragedViewWidget result={currentResult} paper={session.source.project.profile.paper} settings={settings} space={current === ' '} /> : <div className="widget-loading">Processing captured strokes…</div>}</section>
            <section className="widget-section repeated-section"><div className="widget-heading"><h2>Repeated</h2><div><span>10 {current === ' ' ? 'blank advances' : 'bounded variations'}</span>{current !== ' ' && <button className="text-button" onClick={() => changeCurrent({ seed: (settings.seed + 1) >>> 0 })}>Regenerate</button>}</div></div><RepeatedViewWidget result={currentResult} paper={session.source.project.profile.paper} settings={settings} space={current === ' '} /></section>
            </div>
            <section className="widget-section sentence-section"><div className="widget-heading"><h2>In a sentence</h2><span>Your averaged alphabet</span></div><SentenceViewWidget source={session.source} state={current === ' ' && !session.state.sentence.includes("\n") ? { ...session.state, sentence: `${session.state.sentence}\n${session.state.sentence}` } : session.state} models={models} />{current === ' ' && !session.state.sentence.includes("\n") && <p className="sample-lock-help">Your text is repeated on a second line to preview line spacing. Zero overlaps the baselines.</p>}<label className="sentence-field"><span>Preview text</span><textarea aria-label="Preview text" value={session.state.sentence} rows={2} spellCheck={false} onChange={e => edit(s => ({ ...s, sentence: e.target.value }))} /></label></section>
          </div><aside className="baseline-aside"><Slider label={current === ' ' ? "Line spacing" : "Baseline"} name={current === ' ' ? "line-spacing" : "baseline"} value={current === ' ' ? lineSpacing(session.source, session.state) : settings.baseline} min={current === ' ' ? 0 : baselineRange.min} max={current === ' ' ? maximumLineSpacing(session.source) : baselineRange.max} step={current === ' ' ? "any" : 0.5} disabled={current === ' ' ? maximumLineSpacing(session.source) === 0 : baselineRange.allLocked || baselineRange.max <= baselineRange.min} onChange={value => current === ' ' ? edit(s => updateLineSpacing(s, session.source, value)) : changeCurrent({ baseline: value })} help={current === ' ' ? "Between baselines" : undefined} vertical /><p>{current !== ' ' && baselineRange.allLocked ? 'Unlock a sample to adjust baseline' : <>Design units<br />at a shared scale</>}</p></aside></div>
          <footer className="editor-footer"><button ref={previousButton} aria-keyshortcuts="Control+Shift+N Control+Shift+Enter" title="Previous · Ctrl+Shift+N (or Ctrl+Shift+Enter)" className="button button-quiet" disabled={session.state.activeIndex === 0} onClick={() => edit(s => ({ ...s, activeIndex: s.activeIndex - 1 }))}>Previous</button><div className="character-picker"><label htmlFor="character-picker">Character {session.state.activeIndex + 1} of {chars.length}</label><select id="character-picker" value={session.state.activeIndex} onChange={e => edit(s => ({ ...s, activeIndex: Number(e.target.value) }))}>{chars.map((c, i) => <option key={c} value={i}>{c === ' ' ? 'Space' : c}{isReviewed(session.state.settings[c]!) ? ' · reviewed' : models[c]?.error ? ' · needs correction' : ''}</option>)}</select></div><button ref={nextButton} aria-keyshortcuts="Control+N Control+Enter" title="Confirm and continue · Ctrl+N (or Ctrl+Enter)" className="button button-primary" disabled={!canReview} onClick={() => { edit(s => reviewCurrent(s, session.source)); if (session.state.activeIndex === chars.length - 1) setNotice('This character is reviewed. Review every remaining character to finish this editing pass.'); }}>{session.state.activeIndex === chars.length - 1 ? 'Done' : 'Next'}<span className="button-subtitle">{isReviewed(settings) ? 'Reviewed' : 'Confirm adjustments'}</span></button></footer>
        </section>
        <div className="editor-status"><span>{processed < chars.length - 1 ? `Preparing alphabet · ${processed} / ${chars.length - 1} characters` : failures.length ? `${failures.length} ${failures.length === 1 ? 'character needs' : 'characters need'} correction before font generation` : 'All character models ready'}{complete ? ' · Editing pass complete' : ''}</span><button className="text-button" onClick={backup}>Download edited alphabet</button></div>
        {failures.length > 0 && <details className="diagnostics"><summary>Review processing issues ({failures.length})</summary>{failures.map(([c, r]) => <p key={c}><button className="text-button" onClick={() => edit(s => ({ ...s, activeIndex: chars.indexOf(c) }))}>{c}</button> {r.error}</p>)}</details>}
      </div> : null}
    </main><footer className="app-footer"><span>HANDWRITER</span><span>A personal alphabet, one character at a time.</span></footer>
  </div>;
}
