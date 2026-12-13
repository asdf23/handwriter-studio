import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createProject, applyCapture, finishSample } from '../../app/src/core/project';
import { makeAlphabetExport } from '../../app/src/core/export';
import { parseAlphabet, sourceFingerprint, type AlphabetExport } from '../src/core/alphabet';
import { alignment, baselineSelectionRange, bounds, buildModel, controlRanges, horizontalFrame, intersectionCount, meanBaseline, metrics, minimumSpacingWidth, occurrenceVariation, pathData, pathLength, repeated, repeatedBaselines, resample, sampleBaselines, simplify, translate, verticalFrame, type MeanModel, type Paths, type Shape } from '../src/core/geometry';
import { cubicBounds, cubicPoint, curveData, segmentDistance, type Cubic } from '../src/core/curves';
import { characters, constrainPadding, createState, defaults, editedAlphabet, isReviewed, restoreState, reviewCurrent, toggleSampleLock, updateGlyph, PROCESSING_VERSION } from '../src/core/session';
import { twoPathContours } from '../src/core/outlines';

function fixture(language: 'en' | 'ja' = 'en'): AlphabetExport {
  let p = createProject('Alice 筆', language, [], 1700000000123);
  p.profile.characters = p.profile.characters.slice(0, 2); p.groups = p.groups.slice(0, 2);
  let id = 0;
  for (const group of p.groups) for (const sample of group.samples) {
    for (const coords of [[[25, 25], [35, 40], [55, 70]], [[70, 30], [70, 30]]]) {
      const points = coords.map(([x, y], i) => ({ x: x! + sample.index, y: y!, pressure: .25 + i * .125, time: 100 + i * 8 }));
      p = applyCapture(p, { id: `s${++id}`, projectId: p.id, revision: p.revision, areaId: sample.id, tool: 'pen', points });
    }
    p = finishSample(p);
  }
  return makeAlphabetExport(p, 'test');
}
const realFile = new URL('../docs/assets/test1-en-2026-11-29T03-21-28-617Z-r714.alphabet.json', import.meta.url);

test('the supplied completed alphabet imports with all 93 drawn characters and original data', () => {
  const raw = JSON.parse(readFileSync(realFile, 'utf8'));
  const source = parseAlphabet(raw);
  assert.equal(source.project.profile.characters.length, 93);
  assert.equal(characters(source).length, 94);
  assert.strictEqual(source.project, raw.project);
  const before = JSON.stringify(source.project);
  const result = buildModel(source.project.groups[1]!, source.project.profile.paper, source.project.validator.settings);
  assert.ok(result.model, result.error);
  assert.equal(result.model.aligned.length, 5);
  assert.equal(JSON.stringify(source.project), before);
});
test('reject unsupported versions, malformed objects and incomplete groups with useful character errors', () => {
  for (const value of [null, {}, [], { format: 'other' }]) assert.throws(() => parseAlphabet(value));
  const source = fixture();
  assert.throws(() => parseAlphabet({ ...source, formatVersion: 5 }), /version 5 is unsupported/);
  source.project.groups[0]!.samples.pop();
  assert.throws(() => parseAlphabet(source), /“a”.*five accepted samples/);
});
test('reject NaN, incompatible construction, invalid geometry and mismatched revisions before processing', () => {
  for (const mutate of [
    (s: AlphabetExport) => { s.project.groups[0]!.samples[0]!.strokes[0]!.points[0]!.x = NaN; },
    (s: AlphabetExport) => { s.project.groups[0]!.samples[1]!.strokes.pop(); },
    (s: AlphabetExport) => { s.project.profile.paper.cellHeight = 0; },
    (s: AlphabetExport) => { s.sourceRevision++; },
    (s: AlphabetExport) => { s.project.groups[0]!.samples[0]!.validation = null; },
  ]) { const source = fixture(); mutate(source); assert.throws(() => parseAlphabet(source)); }
});
test('Japanese inventory and column arrangement come from the source, with synthetic Space first', () => {
  const source = parseAlphabet(fixture('ja'));
  assert.equal(source.project.profile.paper.arrangement, 'column');
  assert.deepEqual(characters(source), [' ', ...source.project.profile.characters]);
  assert.ok(source.project.profile.characters.every(c => c !== ' '));
});
test('fingerprints ignore object key ordering but distinguish source changes', async () => {
  const source = fixture(), project = source.project;
  const reordered = Object.fromEntries(Object.entries(project).reverse()) as typeof project;
  assert.equal(await sourceFingerprint(project), await sourceFingerprint(reordered));
  const copy = structuredClone(project); copy.groups[0]!.samples[0]!.strokes[0]!.points[0]!.pressure++;
  assert.notEqual(await sourceFingerprint(project), await sourceFingerprint(copy));
});
test('whole-sample alignment translates every stroke without scaling or losing their relative placement', () => {
  const source = fixture(), paper = source.project.profile.paper;
  const paths = source.project.groups[0]!.samples[0]!.strokes.map(s => s.points);
  const original = structuredClone(paths), a = alignment(paths, paper), moved = translate(paths, a.dx, a.dy);
  const b = bounds(moved);
  assert.equal(b.width, bounds(paths).width);
  assert.ok(Math.abs((b.minX + b.maxX) / 2 - paper.cellWidth / 2) < 1e-8);
  assert.ok(Math.abs(b.maxY - (paper.guides.baseline * paper.cellHeight - 2)) < 1e-8);
  assert.equal(moved[1]![0]!.x - moved[0]![0]!.x, paths[1]![0]!.x - paths[0]![0]!.x);
  assert.deepEqual(paths, original);
});
test('arc length handles unequal point counts, pauses and dots with exact endpoints', () => {
  const a = [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 }];
  const b = [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 8, y: 0 }, { x: 10, y: 0 }];
  assert.deepEqual(resample(a, 11), resample(b, 11));
  const dot = resample([{ x: 4, y: 7 }], 32);
  assert.equal(dot.length, 32); assert.ok(dot.every(p => p.x === 4 && p.y === 7));
  const source = fixture(), group = source.project.groups[0]!;
  group.samples[2]!.strokes[0]!.points.splice(1, 0, { ...group.samples[2]!.strokes[0]!.points[0]! });
  assert.ok(buildModel(group, source.project.profile.paper, source.project.validator.settings).model);
});
test('processing flags reversed stroke direction without repairing the source', () => {
  const source = fixture(), group = source.project.groups[0]!;
  group.samples[1]!.strokes[0]!.points.reverse();
  const before = structuredClone(group);
  const result = buildModel(group, source.project.profile.paper, source.project.validator.settings);
  assert.match(result.error!, /Sample 2.*direction/);
  assert.deepEqual(group, before);
});
test('metrics use actual bounds and padding; baseline only moves the y translation', () => {
  const paper = fixture().project.profile.paper, paths = [[{ x: 20, y: 10 }, { x: 50, y: 60 }]];
  const settings = defaults(), a = metrics(paths, settings, paper);
  const left = metrics(paths, { ...settings, left: 12 }, paper), right = metrics(paths, { ...settings, right: 12 }, paper), baseline = metrics(paths, { ...settings, baseline: 7 }, paper);
  assert.equal(a.advance, 34); assert.equal(a.dx, -18);
  assert.equal(left.advance, a.advance + 10); assert.equal(left.dx, a.dx + 10);
  assert.equal(right.advance, a.advance + 10); assert.equal(right.dx, a.dx);
  assert.equal(baseline.dy, a.dy + 7); assert.equal(baseline.advance, a.advance);
});
test('preview frames include ink above and below the paper without scaling or clipping it', () => {
  assert.deepEqual(verticalFrame(112, [{ minY: 20, maxY: 77 }]), { top: 0, height: 112 });
  const frame = verticalFrame(112, [{ minY: -34, maxY: 116 }]);
  assert.equal(frame.top, -37); assert.equal(frame.top + frame.height, 119);
});
test('zero simplification retains every exact point, direction, stroke boundary, loop and dot', () => {
  const paths = [[{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], [{ x: 3, y: 4 }], [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 0, y: 0 }]];
  const before = structuredClone(paths), output = simplify(paths, 0);
  assert.equal(output.strokes.length, 3); assert.deepEqual(output.paths, paths);
  assert.ok(output.strokes.every(stroke => stroke.curves === null));
  assert.equal(output.nodeCount, paths.flat().length);
  const precise = [{ x: 0.1234567890123, y: 0.9876543210987 }, { x: 1, y: 2 }];
  assert.ok(pathData(precise).includes('0.1234567890123,0.9876543210987'));
  assert.deepEqual(paths, before);
});
test('positive simplification fits actual smooth cubic commands with progressively fewer nodes', () => {
  const points = Array.from({ length: 121 }, (_, i) => { const t = i / 120 * Math.PI * 1.6; return { x: 20 * Math.cos(t) + .2 * Math.sin(i * 2), y: 20 * Math.sin(t) }; });
  const source = [points], before = structuredClone(source);
  const shapes = [0, .2, 1, 3, 6, 10].map(tolerance => simplify(source, tolerance));
  for (let i = 1; i < shapes.length; i++) {
    const shape = shapes[i]!;
    assert.ok(shape.nodeCount <= shapes[i - 1]!.nodeCount);
    assert.ok(shape.strokes[0]!.curves?.length);
    assert.match(curveData(shape.strokes[0]!.curves!), /C/);
    assert.deepEqual(shape.paths[0]![0], points[0]);
    assert.deepEqual(shape.paths[0]!.at(-1), points.at(-1));
    assert.ok(intersectionCount(shape.paths[0]!) <= intersectionCount(points));
  }
  assert.ok(shapes.at(-1)!.nodeCount < points.length / 5);
  assert.deepEqual(source, before);
});
test('the supplied M never gains mean nodes as simplification increases, regardless of slider history', () => {
  const source = parseAlphabet(JSON.parse(readFileSync(realFile, 'utf8'))), p = source.project;
  const { model } = buildModel(p.groups.find(g => g.character === 'M')!, p.profile.paper, p.validator.settings); assert.ok(model);
  let nodes = Infinity;
  for (let step = 0; step <= 100; step++) {
    const shape = simplify(model.mean, step / 10);
    assert.ok(shape.nodeCount <= nodes); nodes = shape.nodeCount;
  }
  const copy = structuredClone(model.mean);
  const direct = simplify(copy, 6);
  assert.deepEqual(direct, simplify(model.mean, 6));
});
test('curve fitting respects the selected geometric tolerance and retains dots and closed endpoints', () => {
  const points = Array.from({ length: 61 }, (_, i) => ({ x: i, y: 10 * Math.sin(i / 12) }));
  const shape = simplify([points, [{ x: 10, y: 15 }]], 2);
  for (const p of points) {
    let error = Infinity;
    const fitted = shape.paths[0]!;
    for (let i = 1; i < fitted.length; i++) error = Math.min(error, segmentDistance(p, fitted[i - 1]!, fitted[i]!));
    assert.ok(error <= 2.04);
  }
  assert.deepEqual(shape.paths[1], [{ x: 10, y: 15 }]);
  const dot = Array.from({ length: 32 }, () => ({ x: 10, y: 15 }));
  assert.equal(simplify([dot], 0).nodeCount, 32);
  assert.equal(simplify([dot], 1).nodeCount, 1);
  const loop = Array.from({ length: 65 }, (_, i) => ({ x: 20 * Math.cos(i / 64 * Math.PI * 2), y: 20 * Math.sin(i / 64 * Math.PI * 2) }));
  const result = simplify([loop], 3);
  assert.deepEqual(result.paths[0]![0], loop[0]); assert.deepEqual(result.paths[0]!.at(-1), loop.at(-1));
  assert.ok(bounds(result).width > 30 && bounds(result).height > 30);
});
test('metrics use exact cubic extrema and keep overhanging ink inside the preview frame', () => {
  const curve: Cubic = [{ x: 0, y: 0 }, { x: 100, y: 100 }, { x: 100, y: -100 }, { x: 0, y: 0 }];
  const b = cubicBounds([curve]);
  assert.equal(b.maxX, 75); assert.ok(b.maxY < 30 && b.minY > -30);
  for (let i = 0; i <= 100; i++) { const p = cubicPoint(curve, i / 100); assert.ok(p.x <= b.maxX + 1e-8 && p.y <= b.maxY + 1e-8 && p.y >= b.minY - 1e-8); }
  const frame = horizontalFrame(20, [{ minX: -40, maxX: 90 }]);
  assert.ok(frame.left < -40); assert.ok(frame.left + frame.width > 90);
});
test('ten variations are deterministic convex blends with coherent strokes and finite metrics', () => {
  const source = fixture(), result = buildModel(source.project.groups[0]!, source.project.profile.paper, source.project.validator.settings);
  assert.ok(result.model);
  const copies = repeated(result.model, 42, 0);
  assert.equal(copies.length, 10); assert.deepEqual(copies, repeated(result.model, 42, 0));
  copies.forEach(shape => shape.paths.forEach((stroke, j) => stroke.forEach((p, t) => {
    const range = result.model.ranges[j]![t]!;
    assert.ok(p.x >= range.minX - 1e-8 && p.x <= range.maxX + 1e-8);
    assert.ok(p.y >= range.minY - 1e-8 && p.y <= range.maxY + 1e-8);
  })));
  assert.ok(copies.every(paths => Number.isFinite(metrics(paths, defaults(), source.project.profile.paper).advance)));
});
test('occurrence mixtures cover the interior and extremes without preferring an original example', () => {
  // Each of the five examples controls a different vertex. The resulting y
  // coordinates reveal its mixture weights independently of the implementation.
  const aligned=Array.from({length:5},(_,i)=>[Array.from({length:5},(_,j)=>({x:j*10,y:i===j?10:0}))]);
  const mean=[Array.from({length:5},(_,j)=>({x:j*10,y:2}))];
  const model:MeanModel={aligned,mean,transforms:aligned.map(()=>({dx:0,dy:0})),residuals:aligned.map(paths=>paths.map(stroke=>stroke.map(p=>({x:0,y:p.y-2})))),ranges:[mean[0]!.map(p=>({minX:p.x,maxX:p.x,minY:0,maxY:10}))],maxIntersections:[0]};
  const mixtures=Array.from({length:512},(_,seed)=>occurrenceVariation(model,{...defaults(),seed}).shape.paths[0]!.map(p=>p.y/10));
  mixtures.forEach(weights=>{
    assert.ok(weights.every(weight=>weight>=0&&weight<=1));
    assert.ok(Math.abs(weights.reduce((sum,weight)=>sum+weight,0)-1)<1e-10);
  });
  assert.ok(mixtures.filter(weights=>Math.max(...weights)<.7).length>mixtures.length*.3,'intermediate shapes must not be excluded by a dominant-sample rule');
  assert.ok(mixtures.some(weights=>Math.max(...weights)>.9),'the edges of the captured range must remain reachable');
  for(let i=0;i<5;i++){
    const average=mixtures.reduce((sum,weights)=>sum+weights[i]!,0)/mixtures.length;
    assert.ok(Math.abs(average-.2)<.04,'all examples have the same prior weight');
  }
});
test('continuous mixtures retain observed bounds and stroke construction on captured letters', () => {
  const source=parseAlphabet(JSON.parse(readFileSync(realFile,'utf8'))),p=source.project;
  for(const character of ['a','b','s']){
    const group=p.groups.find(g=>g.character===character)!,result=buildModel(group,p.profile.paper,p.validator.settings);
    assert.ok(result.model,result.error);
    const model=result.model,signatures=new Set<string>();
    for(let seed=0;seed<32;seed++){
      const {shape}=occurrenceVariation(model,{...defaults(),seed});
      signatures.add(JSON.stringify(shape.paths));
      assert.equal(shape.paths.length,model.mean.length);
      shape.paths.forEach((stroke,j)=>{
        assert.ok(intersectionCount(stroke)<=model.maxIntersections[j]!);
        stroke.forEach((point,t)=>{
          const range=model.ranges[j]![t]!;
          assert.ok(point.x>=range.minX-1e-8&&point.x<=range.maxX+1e-8);
          assert.ok(point.y>=range.minY-1e-8&&point.y<=range.maxY+1e-8);
        });
      });
    }
    assert.equal(signatures.size,32,`${character}: repeated geometry`);
  }
});
test('either boundary can pass entirely through the ink while pushing the other boundary without crossing', () => {
  const source = fixture(), group = source.project.groups[0]!, paper = source.project.profile.paper;
  const { model } = buildModel(group, paper, source.project.validator.settings); assert.ok(model);
  const ranges = controlRanges(group, paper), settings = defaults();
  const minWidth = minimumSpacingWidth(group, model, settings);
  for (const moved of ['left', 'right'] as const) {
    const next = constrainPadding({ ...settings, [moved]: -ranges.bearing }, minWidth, moved);
    assert.equal(next[moved], -ranges.bearing);
    assert.ok(next.left + next.right + minWidth >= 0);
    const drawings: (Paths | Shape)[] = [...group.samples.map(s => s.strokes.map(stroke => stroke.points)), simplify(model.mean, 0), ...repeated(model, settings.seed, 0)];
    for (const paths of drawings) {
      const b = bounds(paths), left = b.minX - next.left, right = b.maxX + next.right;
      assert.ok(left <= right + 1e-8);
      assert.ok(moved === 'left' ? left > b.maxX : right < b.minX);
      assert.ok(metrics(paths, next, paper).advance >= 0);
    }
  }
});
test('coupling is saved in one revision, invalidates review, and adjusts again if smoothing narrows the ink', () => {
  const source = fixture(); let state = createState(source, 'fp');
  state = { ...state, activeIndex: 1 }; state = reviewCurrent(state, source);
  state = updateGlyph(state, 'a', { left: -40 }, 25);
  assert.equal(state.settings.a!.left, -40); assert.equal(state.settings.a!.right, 15);
  assert.equal(state.settings.a!.revision, 1); assert.equal(isReviewed(state.settings.a!), false);
  state = updateGlyph(state, 'a', { right: -30 }, 25);
  assert.equal(state.settings.a!.right, -30); assert.equal(state.settings.a!.left, 5);
  state = updateGlyph(state, 'a', { simplification: 5 }, 20.2);
  assert.ok(state.settings.a!.left + state.settings.a!.right + 20.2 >= 0);
  assert.equal(state.settings.a!.right, -25);
  state = updateGlyph(state, ' ', { right: -10 }); assert.equal(state.settings[' ']!.right, 0);
});
test('baseline limits place every input, mean and variation wholly below the baseline or above the cap line', () => {
  const source = fixture(), group = source.project.groups[0]!, paper = source.project.profile.paper;
  const { model } = buildModel(group, paper, source.project.validator.settings); assert.ok(model);
  const ranges = controlRanges(group, paper);
  const drawings = [...group.samples.map(s => s.strokes.map(stroke => stroke.points)), simplify(model.mean, 10), ...repeated(model, 42, 10)];
  for (const paths of drawings) {
    const below = metrics(paths, { ...defaults(), baseline: ranges.baselineMax }, paper);
    const above = metrics(paths, { ...defaults(), baseline: ranges.baselineMin }, paper);
    assert.ok(below.bounds.minY + below.dy > paper.guides.baseline * paper.cellHeight);
    assert.ok(above.bounds.maxY + above.dy < paper.guides.top * paper.cellHeight);
  }
});
test('negative padding and full baseline travel survive backup restoration; crossed boundaries are rejected', () => {
  const source = fixture(), group = source.project.groups[0]!, ranges = controlRanges(group, source.project.profile.paper);
  let state = createState(source, 'fp');
  state = updateGlyph(state, 'a', { left: -ranges.bearing, baseline: ranges.baselineMax }, minimumSpacingWidth(group, undefined, defaults()));
  assert.deepEqual(restoreState(state, source, 'fp'), state);
  state.settings.a!.right = -ranges.bearing;
  assert.throws(() => restoreState(state, source, 'fp'), /boundaries.*cross/);
});
test('review confirmation and save are distinct, and changing a reviewed setting invalidates review', () => {
  const source = fixture(); let state = createState(source, 'fp');
  assert.equal(state.activeIndex, 0); assert.equal(state.settings[' ']!.left, 0); assert.equal(state.settings[' ']!.right, 24);
  state = reviewCurrent(state, source); assert.ok(isReviewed(state.settings[' ']!));
  state = updateGlyph(state, source.project.profile.characters[0]!, { left: 6 });
  assert.equal(isReviewed(state.settings.a!), false);
  state = reviewCurrent(state, source); assert.equal(isReviewed(state.settings.a!), true);
  state = updateGlyph(state, 'a', { left: 7 }); assert.equal(isReviewed(state.settings.a!), false);
  assert.equal(isReviewed(state.settings[' ']!), true);
});
test('edited backup resumes controls, seeds, text and review while preserving all captured source values', async () => {
  const source = fixture(), fingerprint = await sourceFingerprint(source.project), before = structuredClone(source.project);
  let state = reviewCurrent(createState(source, fingerprint), source);
  state = { ...updateGlyph(state, 'a', { seed: 99, baseline: -3 }), sentence: 'a  b\na' };
  const session = { id: 'session', source, state, updatedAt: new Date().toISOString() };
  const backup = parseAlphabet(JSON.parse(JSON.stringify(editedAlphabet(session))));
  assert.deepEqual(backup.project, before);
  assert.deepEqual(restoreState(backup.modder, backup, fingerprint), state);
  assert.throws(() => restoreState(backup.modder, backup, 'other'), /different source/);
  const changedProcessor = { ...state, processingVersion: 'old' };
  const restored = restoreState(changedProcessor, source, fingerprint);
  assert.equal(restored.processingVersion, PROCESSING_VERSION); assert.equal(isReviewed(restored.settings[' ']!), false);
});
test('baseline adjustments move only unlocked samples and retain their relative correction', () => {
  const source = fixture(), ranges = controlRanges(source.project.groups[0], source.project.profile.paper);
  let state = createState(source, 'fp');
  state = toggleSampleLock(state, 'a', 0);
  state = updateGlyph(state, 'a', { baseline: 10 }, 0, ranges);
  assert.deepEqual(sampleBaselines(state.settings.a!).map(sample => sample.offset), [0, 10, 10, 10, 10]);
  state = toggleSampleLock(state, 'a', 1);
  state = updateGlyph(state, 'a', { baseline: 15 }, 0, ranges);
  assert.deepEqual(sampleBaselines(state.settings.a!).map(sample => sample.offset), [0, 10, 15, 15, 15]);
  const beforeUnlock = sampleBaselines(state.settings.a!).map(sample => sample.offset);
  state = toggleSampleLock(state, 'a', 0);
  assert.deepEqual(sampleBaselines(state.settings.a!).map(sample => sample.offset), beforeUnlock);
  assert.equal(state.settings.a!.baseline, 0);
  state = updateGlyph(state, 'a', { baseline: 5 }, 0, ranges);
  assert.deepEqual(sampleBaselines(state.settings.a!).map(sample => sample.offset), [5, 10, 20, 20, 20]);
});
test('locking changes neither geometry nor review, while moving an unlocked sample invalidates review once', () => {
  const source = fixture(); let state = createState(source, 'fp');
  state = { ...state, activeIndex: 1 }; state = reviewCurrent(state, source);
  const before = state.settings.a!;
  state = toggleSampleLock(state, 'a', 0);
  assert.equal(isReviewed(state.settings.a!), true); assert.equal(state.settings.a!.revision, before.revision);
  assert.equal(meanBaseline(state.settings.a!), meanBaseline(before));
  state = updateGlyph(state, 'a', { baseline: 5 });
  assert.equal(isReviewed(state.settings.a!), false); assert.equal(state.settings.a!.revision, before.revision + 1);
  assert.equal(meanBaseline(state.settings.a!), 4);
});
test('all locked samples hold their positions and baseline travel respects each unlocked sample limit', () => {
  const source = fixture(), ranges = controlRanges(source.project.groups[0], source.project.profile.paper);
  let state = createState(source, 'fp');
  for (let i = 0; i < 5; i++) state = toggleSampleLock(state, 'a', i);
  const locked = state;
  assert.equal(baselineSelectionRange(state.settings.a!, ranges).allLocked, true);
  assert.strictEqual(updateGlyph(state, 'a', { baseline: 100 }, 0, ranges), locked);
  state = toggleSampleLock(state, 'a', 4);
  state = updateGlyph(state, 'a', { baseline: 10000 }, 0, ranges);
  assert.deepEqual(sampleBaselines(state.settings.a!).map(sample => sample.offset), [0, 0, 0, 0, ranges.baselineMax]);
  assert.strictEqual(toggleSampleLock(state, ' ', 0), state);
  assert.strictEqual(toggleSampleLock(state, 'a', 5), state);
});
test('averaged and repeated placements use corrected samples without re-anchoring away their offsets', () => {
  const source = fixture(), p = source.project, group = p.groups[0]!;
  const result = buildModel(group, p.profile.paper, p.validator.settings); assert.ok(result.model);
  let state = createState(source, 'fp');
  for (let i = 0; i < 4; i++) state = toggleSampleLock(state, 'a', i);
  const before = metrics(result.model.mean, state.settings.a!, p.profile.paper);
  state = updateGlyph(state, 'a', { baseline: 20 });
  const g = state.settings.a!, after = metrics(result.model.mean, g, p.profile.paper);
  assert.equal(after.dy - before.dy, 4); assert.equal(after.advance, before.advance);
  const varied = repeatedBaselines(result.model, g);
  assert.equal(varied.length, 10); assert.deepEqual(varied, repeatedBaselines(result.model, g));
  assert.ok(varied.every(offset => offset >= 0 && offset <= 20));
  assert.ok(varied.some(offset => Math.abs(offset - 4) > .01));
  const all = { ...g, baseline: 12, sampleBaselines: Array.from({ length: 5 }, () => ({ offset: 12, locked: false })) };
  assert.ok(repeatedBaselines(result.model, all).every(offset => Math.abs(offset - 12) < 1e-8));
});
test('sample locks and corrections survive backup, alphabet switching and reopening without changing source', async () => {
  const source = fixture(), fingerprint = await sourceFingerprint(source.project), original = structuredClone(source.project);
  let state = createState(source, fingerprint);
  state = toggleSampleLock(state, 'a', 0);
  state = updateGlyph(state, 'a', { baseline: -10 });
  const before = structuredClone(state.settings.a);
  state = { ...state, activeIndex: 2 }; state = updateGlyph(state, 'b', { baseline: 5 });
  assert.deepEqual(state.settings.a, before);
  const backup = JSON.parse(JSON.stringify(editedAlphabet({ id: 'test', source, state, updatedAt: new Date().toISOString() })));
  assert.deepEqual(restoreState(backup.modder, backup, fingerprint), state);
  assert.deepEqual(backup.project, original);
  for (const change of [
    (s: typeof state) => { s.settings.a!.sampleBaselines!.pop(); },
    (s: typeof state) => { s.settings.a!.sampleBaselines![0]!.offset = NaN; },
    (s: typeof state) => { s.settings.a!.sampleBaselines![0]!.offset = 10000; },
    (s: typeof state) => { (s.settings.a!.sampleBaselines![0] as unknown as { locked: string }).locked = 'yes'; },
  ]) { const invalid = structuredClone(state); change(invalid); assert.throws(() => restoreState(invalid, source, fingerprint), /sample baseline/); }
});
test('older sessions without sample settings reopen as five unlocked samples at the shared baseline', () => {
  const source = fixture(), state = createState(source, 'fp');
  state.settings.a!.baseline = 12;
  const restored = restoreState(JSON.parse(JSON.stringify({ ...state, version: 1 })), source, 'fp');
  assert.deepEqual(sampleBaselines(restored.settings.a!), Array.from({ length: 5 }, () => ({ offset: 12, locked: false })));
  assert.equal(meanBaseline(restored.settings.a!), 12);
  assert.deepEqual(restored, state);
  assert.equal(restored.version, 2);
  assert.throws(() => restoreState({ ...state, version: 3 }, source, 'fp'), /version is unsupported/);
});
test('two-path outlines close a directed line, retain sources, and report zero depth, parallel offsets, dots and loops', () => {
  const paths = [[{ x: 0, y: 0 }, { x: 10, y: 0 }]], before = structuredClone(paths);
  const output = twoPathContours(paths, 90, 2);
  assert.equal(output.errors.length, 0); assert.equal(output.contours.length, 1);
  assert.deepEqual(output.contours[0]![0], output.contours[0]!.at(-1));
  assert.deepEqual(paths, before);
  assert.ok(twoPathContours(paths, 90, 0).errors.length);
  assert.ok(twoPathContours(paths, 0, 2).errors.length);
  assert.match(twoPathContours([[{ x: 1, y: 2 }]], 45, 2).errors[0]!, /dot/);
  const loop = [[{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 0, y: 0 }]];
  assert.ok(pathLength(loop[0]!) > 0); assert.ok(twoPathContours(loop, 45, 2).errors.length);
});
