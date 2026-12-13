import assert from 'node:assert/strict';
import { applyCapture, createProject, finishSample } from '../../../app/src/core/project';
import { makeAlphabetExport } from '../../../app/src/core/export';
import { parseAlphabet } from '../../src/core/alphabet';
import { buildModel, type Paths } from '../../src/core/geometry';
import { createState } from '../../src/core/session';
import type { FontInput } from '../../src/core/font';
const line = (x1: number, y1: number, x2: number, y2: number) => [{ x: x1, y: y1 }, { x: x2, y: y2 }];
const plus = [line(-40, 0, 40, 0), line(0, -40, 0, 40)];
const asterisk = Array.from({ length: 6 }, (_, i) => { const a = i * Math.PI / 3; return line(-40 * Math.cos(a), -40 * Math.sin(a), 40 * Math.cos(a), 40 * Math.sin(a)); });

export function fontFixture(varied = false): FontInput {
  const inventory = ['+', '*', 'o', '.', 'あ', '𠮷', '&', '"', '<'];
  let project = createProject('Writer 筆', 'en', [], 1700000000123);
  project.profile.characters = inventory;
  project.groups = project.groups.slice(0, inventory.length).map((g, i) => ({ ...g, character: inventory[i]!, samples: g.samples.map(s => ({ ...s, character: inventory[i]! })) }));
  let id = 0;
  for (const group of project.groups) for (const sample of group.samples) {
    const paths: Paths = group.character === '+' ? plus : group.character === '*' ? asterisk : group.character === '.' ? [[{ x: 0, y: 0 }]] : group.character === 'o' ? [[{ x: -30, y: -30 }, { x: 30, y: -30 }, { x: 30, y: 30 }, { x: -30, y: 30 }, { x: -30, y: -30 }]] : [line(-25, -25, 25, 25)];
    for (const path of paths) {
      const points = (path.length === 1 ? [path[0]!, path[0]!] : path).map((p, i) => ({ x: p.x * (varied ? 1 + sample.index * .03 : 1) + 55, y: p.y * (varied ? 1 + sample.index * .04 : 1) + 50, pressure: 0.5, time: 100 + i * 10 }));
      project = applyCapture(project, { id: `font${++id}`, projectId: project.id, revision: project.revision, areaId: sample.id, tool: 'pen', points });
    }
    project = finishSample(project);
  }
  const source = parseAlphabet(makeAlphabetExport(project, 'font-test'));
  const state = createState(source, 'font-fixture');
  for (const settings of Object.values(state.settings)) settings.reviewedRevision = settings.revision;
  const models = Object.fromEntries(source.project.groups.map(g => [g.character, buildModel(g, source.project.profile.paper, source.project.validator.settings)]));
  for (const result of Object.values(models)) assert.ok(result.model, result.error);
  return { source, settings: state.settings, font: { ...state.font, name: 'Writer & 筆 <Test>', description: 'A <personal> & "round" font', copyright: 'Copyright © Writer', thickness: 4 }, models };
}

