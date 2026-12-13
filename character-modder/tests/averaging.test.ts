import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseAlphabet } from '../src/core/alphabet';
import { buildModel, repeated, simplify } from '../src/core/geometry';
import { buildMeanModel, correspondingVertices, pathLength } from '../../app/src/core/averaging';
import { constructionValidator } from '../../app/src/core/validation';

// The original completed file must remain importable for correction, even
// though current capture/export validation rejects its problematic D mean.
test('tablet and detailed website processing agree on supplied group diagnostics without altering source', () => {
  const source = parseAlphabet(JSON.parse(readFileSync(new URL('../docs/assets/test1-en-2026-11-29T03-21-28-617Z-r714.alphabet.json', import.meta.url), 'utf8')));
  const before = JSON.stringify(source), failures: string[] = [];
  for (const group of source.project.groups) {
    const { paper } = source.project.profile;
    const code = constructionValidator.group!(group, paper, source.project.validator.settings);
    const result = buildModel(group, paper, source.project.validator.settings);
    if (code) {
      failures.push(group.character);
      assert.match(result.error!, /Averaging introduces a new crossing/);
    } else {
      assert.ok(result.model, `${group.character}: ${result.error}`);
      assert.deepEqual(result.model, buildMeanModel(group.samples.map(s => s.strokes.map(stroke => stroke.points)), paper, 'vertices'));
    }
  }
  assert.deepEqual(failures, ['D']);
  assert.equal(JSON.stringify(source), before);
});

test('correspondence retains sharp vertices, reversals, closed endpoints and stationary dots', () => {
  const strokes = [
    [{ x: 0, y: 0 }, { x: .1, y: 1 }, { x: .2, y: 0 }, { x: 3, y: 0 }],
    [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 0 }],
    [{ x: 2, y: 4 }, { x: 2, y: 4 }],
  ];
  const before = structuredClone(strokes), aligned = correspondingVertices(strokes);
  for (let i = 0; i < strokes.length; i++) {
    const vertices = new Set(aligned[i]!.map(p => JSON.stringify(p)));
    for (const p of strokes[i]!) assert.ok(vertices.has(JSON.stringify(p)), 'every source vertex survives');
    assert.ok(Math.abs(pathLength(aligned[i]!) - pathLength(strokes[i]!)) < 1e-8);
    assert.equal(aligned[i]!.length, aligned[0]!.length);
  }
  assert.deepEqual(strokes, before);
});

test('five identical rough samples retain their full zigzag geometry in the zero mean', () => {
  const source = JSON.parse(readFileSync(new URL('../docs/assets/test1-en-2026-11-29T03-21-28-617Z-r714.alphabet.json', import.meta.url), 'utf8'));
  const points = Array.from({ length: 20 }, (_, i) => ({ x: 40 + i * .1, y: 40 + (i % 2 ? 1 : -1) }));
  const model = buildMeanModel(Array.from({ length: 5 }, () => [structuredClone(points)]), source.project.profile.paper, 'vertices');
  assert.ok(Math.abs(pathLength(model.mean[0]!) - pathLength(points)) < 1e-8);
  assert.equal(model.mean[0]!.length, points.length);
  assert.deepEqual(simplify(model.mean, 0).paths, model.mean);
});

test('zero preserves every real s source corner through correspondence and renders no fitted curves', () => {
  const source = parseAlphabet(JSON.parse(readFileSync(new URL('../docs/assets/test1-en-2026-11-29T03-21-28-617Z-r714.alphabet.json', import.meta.url), 'utf8')));
  const group = source.project.groups.find(g => g.character === 's')!, before = JSON.stringify(group);
  const result = buildModel(group, source.project.profile.paper, source.project.validator.settings); assert.ok(result.model);
  const model = result.model;
  for (let i = 0; i < 5; i++) for (let j = 0; j < group.samples[i]!.strokes.length; j++) {
    const transform = model.transforms[i]!, aligned = model.aligned[i]![j]!;
    const vertices = new Set(aligned.map(p => JSON.stringify([p.x, p.y])));
    const original = group.samples[i]!.strokes[j]!.points.map(p => ({ x: p.x + transform.dx, y: p.y + transform.dy }));
    for (const p of original) assert.ok(vertices.has(JSON.stringify([p.x, p.y])));
    assert.ok(Math.abs(pathLength(aligned) - pathLength(original)) < 1e-8);
  }
  assert.ok(model.mean[0]!.length > 130, 'no old 51-position reduction');
  const shape = simplify(model.mean, 0);
  assert.deepEqual(shape.paths, model.mean); assert.ok(shape.strokes.every(s => !s.curves));
  const copies = repeated(model, 72417, 0);
  copies.forEach((copy, index) => {
    assert.ok(copy.strokes.every(s => !s.curves));
    copy.paths.forEach((stroke, j) => stroke.forEach((point, t) => {
      const primary = model.aligned[index % 5]![j]![t]!;
      const observedDistance = Math.max(...model.aligned.map(sample => Math.hypot(sample[j]![t]!.x - primary.x, sample[j]![t]!.y - primary.y)));
      assert.ok(Math.hypot(point.x - primary.x, point.y - primary.y) <= observedDistance * .1 + 1e-8, 'variation stays close to its dominant original');
    }));
  });
  assert.equal(JSON.stringify(group), before);
});
