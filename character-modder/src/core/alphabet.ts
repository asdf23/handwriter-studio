// Use the capture app's contract and validator, rather than a second source schema.
import { assertExportable } from '../../../app/src/core/export';
import type { AlphabetExport } from '../../../app/src/core/export';
export type { AlphabetExport } from '../../../app/src/core/export';
export type { Paper, Point, Project, CharacterGroup } from '../../../app/src/core/types';

const object = (v: unknown, label: string): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${label} must be an object.`);
  return v as Record<string, unknown>;
};
const list = (v: unknown, label: string): unknown[] => {
  if (!Array.isArray(v)) throw new Error(`${label} must be a list.`);
  return v;
};
const text = (v: unknown, label: string) => {
  if (typeof v !== 'string' || !v.trim()) throw new Error(`${label} is missing.`);
};
const settingsKeys = ['boundaryTolerance', 'tinyLength', 'shapeDistance', 'directionCosine', 'resampleCount', 'minLengthRatio', 'maxLengthRatio', 'placementDistance'];
function validator(value: unknown, label: string) {
  const v = object(value, label);
  text(v.version, `${label} version`);
  const settings = object(v.settings, `${label} settings`);
  if (!settingsKeys.every(k => Number.isFinite(settings[k]))) throw new Error(`${label} settings must be finite numbers.`);
}

/** Structural guards precede the shared capture validator. Never repair imported pen data. */
export function parseAlphabet(value: unknown): AlphabetExport {
  const envelope = object(value, 'Alphabet file');
  if (envelope.format !== 'handwriter-alphabet') throw new Error('Choose a Handwriter .alphabet.json export.');
  if (envelope.formatVersion !== 1) throw new Error(`Alphabet format version ${String(envelope.formatVersion)} is unsupported. Expected version 1.`);
  const p = object(envelope.project, 'Project');
  if (p.schemaVersion !== 1) throw new Error(`Project schema version ${String(p.schemaVersion)} is unsupported.`);
  for (const key of ['id', 'writer', 'createdAt', 'updatedAt']) text(p[key], `Project ${key}`);
  const profile = object(p.profile, 'Language profile');
  text(profile.id, 'Language profile identifier'); text(profile.name, 'Language profile name');
  const inventory = list(profile.characters, 'Character inventory');
  if (!inventory.length || inventory.some(c => typeof c !== 'string' || Array.from(c).length !== 1 || /\s/u.test(c))) {
    throw new Error('The profile must declare individual Unicode characters. Space is created by the editor.');
  }
  if (new Set(inventory).size !== inventory.length) throw new Error('The character inventory contains duplicates.');
  const paper = object(profile.paper, 'Manuscript paper');
  object(paper.guides, 'Manuscript guides');
  validator(p.validator, 'Project validation');
  const groups = list(p.groups, 'Character groups');
  if (groups.length !== inventory.length) throw new Error('The character groups do not match the declared inventory.');
  groups.forEach((entry, i) => {
    const group = object(entry, `Character ${String(inventory[i])}`);
    const label = `“${String(inventory[i])}”`;
    text(group.id, `${label} group identifier`);
    text(group.referenceId, `${label} reference identifier`);
    if (group.character !== inventory[i]) throw new Error(`${label}: character groups must follow the profile order.`);
    const samples = list(group.samples, `${label} samples`);
    if (samples.length !== 5) throw new Error(`${label}: expected five accepted samples; found ${samples.length}.`);
    samples.forEach((entry, j) => {
      const sample = object(entry, `${label}, sample ${j + 1}`);
      for (const key of ['id', 'areaId', 'character', 'referenceId']) text(sample[key], `${label}, sample ${j + 1} ${key}`);
      if (sample.state !== 'accepted') throw new Error(`${label}, sample ${j + 1}: finish and accept this sample on the tablet.`);
      validator(sample.validation, `${label}, sample ${j + 1} validation`);
      list(sample.strokes, `${label}, sample ${j + 1} strokes`).forEach(entry => {
        const stroke = object(entry, `${label} stroke`);
        text(stroke.id, `${label} stroke identifier`);
        list(stroke.points, `${label} points`).forEach(point => object(point, `${label} point`));
      });
    });
  });
  const coordinates = object(envelope.coordinates, 'Coordinate declaration');
  if (coordinates.units !== 'manuscript-design-units' || coordinates.origin !== 'writing-area-top-left' || coordinates.xAxis !== 'right' || coordinates.yAxis !== 'down') {
    throw new Error('Unsupported coordinates. Expected manuscript design units measured from the writing-area top left.');
  }
  if (envelope.sourceRevision !== p.revision) throw new Error('The source revision does not match the captured project revision.');
  if (typeof envelope.exportedAt !== 'string' || !Number.isFinite(Date.parse(envelope.exportedAt))) throw new Error('The export timestamp is invalid.');
  const exporter = object(envelope.exporter, 'Exporter');
  text(exporter.name, 'Exporter name'); text(exporter.version, 'Exporter version');
  try { assertExportable(p as unknown as AlphabetExport['project']); }
  catch (error) { throw new Error(error instanceof Error ? error.message.replace('cannot be exported', 'cannot be imported') : 'Invalid captured alphabet.'); }
  return value as AlphabetExport;
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => [k, canonical(v)]));
  return value;
}
export async function sourceFingerprint(project: AlphabetExport['project']): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(canonical(project)));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
}
