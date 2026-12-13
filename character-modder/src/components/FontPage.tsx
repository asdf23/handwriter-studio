import { useEffect, useMemo, useRef, useState } from 'react';
import type { FontBuild, FontInput } from '../core/font';
import { defaultFontSettings, fontFilename, fontIssues, nextFontVersion, MAX_THICKNESS, MIN_THICKNESS, type FontSettings } from '../core/font-settings';
import type { ModelResult } from '../core/geometry';
import type { EditingState, Session } from '../core/session';
import { SentenceViewWidget } from './widgets';

let previewId = 0;
type BuildState = { input: FontInput; status: 'building' | 'ready' | 'error'; progress?: string; result?: FontBuild; family?: string; error?: string };
function useFontBuild(input: FontInput, complete: boolean) {
  const [state, setState] = useState<BuildState | null>(null);
  useEffect(() => {
    if (!complete) return;
    let disposed = false, worker: Worker | undefined, face: FontFace | undefined;
    setState({ input, status: 'building' });
    const fail = (error: string) => { if (!disposed) setState({ input, status: 'error', error }); worker?.terminate(); };
    const timer = setTimeout(() => {
      try {
        worker = new Worker(new URL('../font.worker.ts', import.meta.url), { type: 'module' });
        worker.onerror = () => fail('Font generation stopped unexpectedly. Adjust a setting or use Try again.');
        worker.onmessage = async (event: MessageEvent<{ type: string; current: number; total: number; result: FontBuild; error: string }>) => {
          if (disposed) return;
          const data = event.data;
          if (data.type === 'progress') { setState({ input, status: 'building', progress: `${data.current} / ${data.total} characters` }); return; }
          if (data.type === 'error') { fail(data.error); return; }
          if (data.type !== 'complete') return;
          worker?.terminate();
          try {
            const family = `HandwriterPreview${++previewId}`;
            face = new FontFace(family, data.result.bytes);
            await face.load();
            if (disposed) return;
            document.fonts.add(face);
            setState({ input, status: 'ready', result: data.result, family });
          } catch { fail('The generated font could not be loaded for preview. Adjust thickness or return to character editing.'); }
        };
        worker.postMessage(input);
      } catch (error) { fail(error instanceof Error ? error.message : 'Unable to start font generation.'); }
    }, 300);
    return () => { disposed = true; clearTimeout(timer); worker?.terminate(); if (face) document.fonts.delete(face); };
  }, [input, complete]);
  // The input identity guards the render before effect cleanup, too. A previous
  // successful build can never be downloaded for newly changed form settings.
  return complete && state?.input === input ? state : null;
}

export function FontPage({ session, models, complete, onEdit, onBack }: { session: Session; models: Record<string, ModelResult>; complete: boolean; onEdit: (transform: (state: EditingState) => EditingState) => void; onBack: () => void }) {
  const { source, state } = session, font = state.font;
  const [attempt, setAttempt] = useState(0), [size, setSize] = useState(72);
  const [draftThickness, setDraftThickness] = useState(font.thickness);
  const [downloading, setDownloading] = useState(false);
  const [showInstall, setShowInstall] = useState(false);
  const [downloaded, setDownloaded] = useState<{ build: FontBuild; font: FontSettings } | null>(null);
  const [downloadError, setDownloadError] = useState<{ input: FontInput; font: FontSettings; message: string } | null>(null);
  // Preview appearance depends on committed thickness, never on the metadata form.
  const input = useMemo<FontInput>(() => ({ source, settings: state.settings, lineSpacing: state.lineSpacing, font: { ...defaultFontSettings('Handwriter Preview'), thickness: font.thickness }, models }), [source, state.settings, state.lineSpacing, font.thickness, models, attempt]);
  const issues = fontIssues(font), valid = complete && issues.length === 0;
  const updatedVersion = nextFontVersion(font.version);
  const build = useFontBuild(input, complete), ready = build?.status === 'ready' && !!build.result && !!build.family;
  const pendingThickness = draftThickness !== font.thickness;
  const canDownload = valid && ready && !pendingThickness && !downloading;
  const active = useRef(true), current = useRef({ input, font, draftThickness, complete });
  current.current = { input, font, draftThickness, complete };
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useEffect(() => { setDraftThickness(font.thickness); }, [font.thickness]);
  const change = (patch: Partial<FontSettings>) => onEdit(s => ({ ...s, font: { ...s.font, ...patch } }));
  const commitThickness = (value: number) => {
    setDraftThickness(value);
    if (value !== font.thickness) change({ thickness: value });
  };
  async function download() {
    if (!canDownload || !build?.result) return;
    const result = build.result;
    setDownloading(true); setDownloadError(null);
    try {
      const { updateFontDetails } = await import('../core/font-metadata');
      // An edit or navigation during the first lazy import cancels this download.
      const latest = current.current;
      if (!active.current || latest.input !== input || latest.font !== font || latest.draftThickness !== font.thickness || !latest.complete) return;
      const bytes = updateFontDetails(result.bytes, font);
      const url = URL.createObjectURL(new Blob([bytes], { type: 'font/ttf' }));
      const a = document.createElement('a'); a.href = url; a.download = fontFilename(font.name); a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000); setDownloaded({ build: result, font });
    } catch (error) {
      if (active.current) setDownloadError({ input, font, message: error instanceof Error ? error.message : 'Unable to prepare the download. Please try again.' });
    } finally { if (active.current) setDownloading(false); }
  }
  async function downloadStrokes() {
    if (!canDownload || !build?.result) return;
    setDownloading(true); setDownloadError(null);
    try {
      const [{ handwritingFile }, { updateFontDetails }] = await Promise.all([import('../core/handwriting'), import('../core/font-metadata')]);
      const latest = current.current;
      if (!active.current || latest.input !== input || latest.font !== font || latest.draftThickness !== font.thickness || !latest.complete) return;
      const file = await handwritingFile(input, state, build.result, updateFontDetails(build.result.bytes, font));
      if (!active.current || current.current.input !== input || current.current.font !== font) return;
      const url = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: 'application/json' }));
      const a = document.createElement('a'); a.href = url; a.download = fontFilename(font.name).replace(/\.ttf$/, '.handwriting.json'); a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { if (active.current) setDownloadError({ input, font, message: error instanceof Error ? error.message : 'Unable to export strokes.' }); }
    finally { if (active.current) setDownloading(false); }
  }
  const exportError = downloadError?.input === input && downloadError.font === font ? downloadError.message : '';
  const status = !complete ? 'Review Space and every character before downloading.' : issues.length ? issues.join(' ') : pendingThickness ? 'Finish adjusting thickness to update the preview.' : exportError || (build?.status === 'error' ? build.error : ready ? `${build!.result!.glyphCount} characters · TrueType font ready` : `Preparing your font${build?.progress ? ` · ${build.progress}` : '…'}`);
  return <div className="font-page">
    <button className="text-button font-back" onClick={onBack}>← Back to character editing</button>
    <div className="font-intro"><span className="eyebrow">YOUR HANDWRITING, READY TO TYPE</span><h1>Make it a font.</h1><p>Choose a name and pen thickness. Try your words, then take your handwriting into Word and other apps.</p></div>
    <div className="font-layout">
      <section className="font-details editor-card" aria-labelledby="font-details-heading">
        <h2 id="font-details-heading">Font details</h2>
        <label className="font-field"><span>Font name <small>Required</small></span><input aria-label="Font name" aria-describedby="font-name-help" autoComplete="off" required maxLength={63} value={font.name} onChange={e => change({ name: e.target.value })} aria-invalid={!font.name.trim()} /><small id="font-name-help">The name you’ll find in your app’s font menu.</small></label>
        <label className="font-field"><span>Version</span><input aria-label="Version" aria-describedby="font-version-help" autoComplete="off" required maxLength={7} placeholder="1.0" value={font.version} onChange={e => change({ version: e.target.value })} aria-invalid={!/^\d{1,3}\.\d{1,3}$/.test(font.version.trim())} /><small id="font-version-help">Start with 1.0; increase it when you release an update.</small></label>
        <label className="font-field"><span>Description <small>Optional</small></span><textarea aria-label="Description" rows={3} maxLength={1000} value={font.description} onChange={e => change({ description: e.target.value })} placeholder="A few words about your handwriting" /></label>
        <label className="font-field"><span>Copyright notice <small>Optional</small></span><textarea aria-label="Copyright notice" rows={2} maxLength={500} value={font.copyright} onChange={e => change({ copyright: e.target.value })} placeholder="Your name and copyright notice" /></label>
        <p className="font-local-note">Your details and thickness are saved with this alphabet. Font generation happens on your device.</p>
      </section>
      <section className="font-preview-card editor-card" aria-labelledby="font-preview-heading">
        <div className="font-appearance"><div className="widget-heading"><h2>Pen appearance</h2><span>Round ends &amp; joins</span></div>
          <label className="slider-control thickness"><span className="control-label"><span>Thickness</span><output>{draftThickness.toFixed(1)}<small> u</small></output></span><input aria-label="Thickness" aria-valuetext={`${draftThickness.toFixed(1)} design units`} type="range" min={MIN_THICKNESS} max={MAX_THICKNESS} step="0.1" value={draftThickness}
            onChange={e => setDraftThickness(Number(e.target.value))}
            onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)}
            onPointerUp={e => commitThickness(Number(e.currentTarget.value))}
            onPointerCancel={() => setDraftThickness(font.thickness)}
            onKeyUp={e => { if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', 'Enter'].includes(e.key)) commitThickness(Number(e.currentTarget.value)); }}
            onBlur={e => commitThickness(Number(e.currentTarget.value))}
            style={{ '--fill': `${100 * (draftThickness - MIN_THICKNESS) / (MAX_THICKNESS - MIN_THICKNESS)}%` } as React.CSSProperties} /></label>
          <p className="font-help">A consistent pen width in every direction. Crossings merge into solid ink, including crossings between separate strokes.</p>
        </div>
        <div className="font-preview-content"><div className="widget-heading"><h2 id="font-preview-heading">Try your font</h2><label className="preview-size">Size <input aria-label="Preview size" type="range" min="32" max="120" step="1" value={size} onChange={e => setSize(Number(e.target.value))} /><output>{size}</output></label></div>
          {ready ? <SentenceViewWidget source={source} state={state} models={models} font={{ family: build!.family!, size, ...build!.result! }} /> : <div className="font-preview-placeholder" aria-busy={complete && build?.status !== 'error'}>{!complete ? 'Review every character to see your preview.' : build?.status === 'error' ? 'Your font needs attention before it can be previewed.' : 'Preparing a preview of your downloadable font…'}</div>}
          <label className="sentence-field"><span>Preview text</span><textarea aria-label="Preview text" rows={3} spellCheck={false} value={state.sentence} onChange={e => onEdit(s => ({ ...s, sentence: e.target.value }))} /></label>
          <p className="font-help">Your download keeps this appearance and includes your font details. Your original pen strokes stay available for plotting.</p>
        </div>
        <footer className="font-download"><div><p className={build?.status === 'error' || exportError ? 'processing-error' : ''} role={build?.status === 'error' || exportError ? 'alert' : 'status'}>{status}</p>{build?.status === 'error' && <button className="text-button" onClick={() => setAttempt(n => n + 1)}>Try again</button>}{downloaded?.build === build?.result && downloaded?.font === font && !pendingThickness && <p className="download-confirmation" role="status">Download started. Open the .ttf file to install it, then choose {font.name.trim()} in your app.</p>}</div><div className="font-download-actions"><button className="button" aria-expanded={showInstall} aria-controls="font-install" onClick={() => setShowInstall(value => !value)}>Install font</button><button className="button button-primary" disabled={!canDownload} onClick={() => void download()}>{downloading ? 'Preparing download…' : <>Download .ttf <span aria-hidden="true">↓</span></>}</button></div></footer>
        {showInstall && <section id="font-install" className="font-install" aria-labelledby="font-install-heading">
          <h2 id="font-install-heading">Install your font</h2>
          <p>Your browser downloads the font file. Finish installing it on your computer using the steps below.</p>
          <div className="font-reinstall">
            <h3>Replacing an installed font?</h3>
            <p>Keep the same font name and increase the version before downloading. This keeps the font’s identity so it can replace your existing copy. Save your work and quit apps using the font before replacing it.</p>
            <button className="button" disabled={!updatedVersion || downloading} onClick={() => { if (updatedVersion) change({ version: updatedVersion }); }}>Increase version{updatedVersion ? ` to ${updatedVersion}` : ''}</button>
          </div>
          <button className="button button-primary" disabled={!canDownload} onClick={() => void download()}>{downloading ? 'Preparing download…' : 'Download font to install'}</button>
          <div className="font-install-platforms">
            <div><h3>Mac</h3><ol><li>Open the newly downloaded .ttf file in Font Book.</li><li>Click <strong>Install</strong>. If a duplicate is found, choose to <strong>replace the existing font</strong>.</li><li>If both copies remain, use Font Book’s <strong>File → Resolve Duplicates</strong> and keep the new version.</li></ol></div>
            <div><h3>Windows</h3><ol><li>Open the newly downloaded .ttf file from your browser’s downloads or File Explorer.</li><li>In the font preview, click <strong>Install</strong>. Confirm replacement if Windows asks.</li><li>If replacement is blocked, close apps using the font, remove the old copy in <strong>Settings → Personalization → Fonts</strong>, then install the new file.</li></ol></div>
          </div>
          <p>Reopen your apps and choose <strong>{font.name.trim() || 'your font name'}</strong>. If the old shapes remain, check the installed version and duplicate copies in your system’s font manager. Restart the computer if an app still holds the old font.</p>
        </section>}
      </section>
    </div>
    <p className="font-help">For Inkscape and plotting, export the matching font metrics, original capture, and directed strokes. <button className="button" disabled={!canDownload} onClick={() => void downloadStrokes()}>Download handwriting file</button></p>
  </div>;
}
