import { profiles } from './profiles';
import { constructionValidator, defaultSettings, validationResult, type ConstructionValidator } from './validation';
import type { Capture, CharacterGroup, Project, Sample } from './types';

export function createProject(writer: string, language: string, existing: Project[], now = Date.now()): Project {
  writer = writer.trim();
  if (!writer) throw new Error('Enter the writer’s name.');
  if (language !== 'en' && language !== 'ja') throw new Error('Choose a supported language.');
  const profile = JSON.parse(JSON.stringify(profiles[language])) as typeof profiles[typeof language];
  let createdAt: string, id: string;
  do {
    createdAt = new Date(now++).toISOString();
    id = `${encodeURIComponent(writer)}--${profile.id}--${createdAt}`;
  } while (existing.some(p => p.id === id));
  return {
    schemaVersion: 1, id, writer, createdAt, updatedAt: createdAt, profile,
    groups: profile.characters.map((character, i) => ({
      id: `g${i}`, character, referenceId: null,
      samples: Array.from({ length: 5 }, (_, index) => ({
        id: `g${i}/${index}`, areaId: `g${i}/${index}`, character, index,
        visitOrder: null, state: 'unused', strokes: [], referenceId: null, validation: null,
      })),
    })),
    activeSampleId: null, invalidSampleId: null, manuscriptOffset: 0,
    nextVisitOrder: 1, nextStrokeSequence: 1, revision: 0, inputEpoch: 0,
    validator: { version: constructionValidator.version, settings: { ...defaultSettings } },
  };
}

/** Extend an older English snapshot without renumbering or rewriting captured samples. */
export function addMissingBacktick(original: Project): Project {
  if (original.profile.id !== 'en' || original.profile.characters.includes('`')) return original;
  if (original.activeSampleId || original.invalidSampleId) throw new Error('Finish or correct the current sample before adding backtick.');
  const ids = new Set(original.groups.flatMap(g => [g.id, ...g.samples.flatMap(s => [s.id, s.areaId])]));
  let index = original.groups.length;
  while (ids.has(`g${index}`) || Array.from({length:5},(_,i)=>`g${index}/${i}`).some(id=>ids.has(id))) index++;
  const id = `g${index}`, character = '`';
  const group: CharacterGroup = {
    id, character, referenceId: null,
    samples: Array.from({length:5},(_,index)=>({
      id:`${id}/${index}`, areaId:`${id}/${index}`, character, index,
      visitOrder:null, state:'unused', strokes:[], referenceId:null, validation:null,
    })),
  };
  return changed({ ...original,
    profile: { ...original.profile, version: Math.max(2,original.profile.version), characters:[...original.profile.characters,character] },
    groups:[...original.groups,group], manuscriptOffset:original.groups.length,
  },true);
}

// Resume policy is independent of storage and runs only at application startup.
export function resumableProject(projects: Project[], selectedId: string | null): Project | undefined {
  const incomplete = projects.filter(p => !progress(p).complete);
  return incomplete.find(p => p.id === selectedId) ?? incomplete.sort((a,b) => b.updatedAt.localeCompare(a.updatedAt))[0];
}
export function progress(project: Project) {
  const accepted = project.groups.reduce((n,g) => n + g.samples.filter(s => s.state === 'accepted').length,0);
  const total = project.groups.length * 5;
  return { accepted, total, complete: accepted === total };
}
export function findSample(project: Project, id: string | null): { group: CharacterGroup; sample: Sample } | undefined {
  if (!id) return undefined;
  for (const group of project.groups) {
    const sample = group.samples.find(s => s.id === id);
    if (sample) return { group, sample };
  }
}
function editable(project: Project): Project {
  return { ...project, groups: project.groups.map(g => ({ ...g, samples: g.samples.map(s => ({ ...s, strokes: [...s.strokes] })) })) };
}
function changed(project: Project, invalidateBufferedInput = false): Project {
  project.updatedAt = new Date().toISOString(); project.revision++;
  if (invalidateBufferedInput) project.inputEpoch = (project.inputEpoch ?? 0) + 1;
  return project;
}
function checkedValidation(project: Project, code: string | null, validator: ConstructionValidator) {
  project.validator = { ...project.validator, version: validator.version };
  return validationResult(code, project.validator.settings, validator.version);
}
function invalidate(project: Project, sample: Sample, code: string, validator: ConstructionValidator) {
  sample.state = 'invalid';
  sample.validation = checkedValidation(project,code,validator);
  project.invalidSampleId = sample.id; project.activeSampleId = sample.id;
}
function releaseEmptyDraft(project: Project): boolean {
  const current=findSample(project,project.activeSampleId);
  if (!current || current.sample.state!=='draft' || current.sample.strokes.length) return false;
  // Undo/redo can leave an empty area owned by another character. There is no
  // handwriting to finalize, accept or discard when the user moves elsewhere.
  Object.assign(current.sample,{state:'unused',visitOrder:null,referenceId:null,validation:null});
  project.activeSampleId=null;
  return true;
}
function finalize(project: Project, validator: ConstructionValidator): boolean {
  if (releaseEmptyDraft(project)) return true;
  const current = findSample(project, project.activeSampleId);
  if (!current) return true;
  const { group, sample } = current;
  const reference = group.samples.find(s => s.id === group.referenceId);
  let code = validator.sample(sample, reference, project.profile.paper, project.validator.settings);
  // A mean only represents the final group when all five examples are complete.
  // Keep the attempted fifth sample and prior four intact if processing fails.
  if (!code && group.samples.length===5 && group.samples.every(s=>s.id===sample.id || s.state==='accepted')) {
    code = validator.group?.(group,project.profile.paper,project.validator.settings) ?? null;
  }
  if (code) { invalidate(project,sample,code,validator); return false; }
  if (!reference) group.referenceId = sample.id;
  sample.state = 'accepted'; sample.referenceId = group.referenceId;
  sample.validation = checkedValidation(project,null,validator);
  project.activeSampleId = null;
  return true;
}

export function applyCapture(original: Project, capture: Capture, validator = constructionValidator): Project {
  // Native callbacks are ordered, but fast strokes can share the last displayed
  // revision while JS/storage catches up. Explicit editing commands retire that
  // input epoch; ordinary pen lifts never do. Legacy inbox entries keep their
  // original strict revision check for compatibility with existing projects.
  const currentInput = capture.inputEpoch === undefined ? capture.revision === original.revision :
    capture.inputEpoch === (original.inputEpoch ?? 0) && capture.revision <= original.revision;
  if (capture.projectId !== original.id || !currentInput || original.invalidSampleId || capture.tool !== 'pen' || !capture.points.length) return original;
  if (capture.points.some(p => ![p.x,p.y,p.pressure,p.time].every(Number.isFinite))) return original;
  if (original.groups.some(g => g.samples.some(s => s.strokes.some(stroke => stroke.id === capture.id)))) return original;
  const target = findSample(original, capture.areaId);
  if (!target || !['unused','draft'].includes(target.sample.state)) return original;
  const project = editable(original);
  if (project.activeSampleId && project.activeSampleId !== capture.areaId && !finalize(project,validator)) return changed(project);
  const { group, sample } = findSample(project,capture.areaId)!;
  if (sample.visitOrder === null) sample.visitOrder = project.nextVisitOrder++;
  sample.state = 'draft'; sample.referenceId = group.referenceId;
  project.activeSampleId = sample.id;
  sample.strokes.push({
    id: capture.id, sequence: project.nextStrokeSequence++, tool: 'pen',
    points: capture.points.map(p => ({ ...p })),
    penDown: capture.points[0]!.time, penUp: capture.points.at(-1)!.time,
  });
  const reference = group.samples.find(s => s.id === group.referenceId);
  const index = sample.strokes.length - 1;
  const code = reference && index >= reference.strokes.length ? 'extra' :
    validator.stroke(sample.strokes[index]!,reference?.strokes[index],project.profile.paper,project.validator.settings);
  sample.validation = checkedValidation(project,code,validator);
  if (code) invalidate(project,sample,code,validator);
  return changed(project);
}

export function finishSample(original: Project, validator = constructionValidator): Project {
  if (original.invalidSampleId || !original.activeSampleId) return original;
  const project = editable(original); finalize(project,validator); return changed(project,true);
}
export function moveManuscript(original: Project, offset: number): Project {
  offset = Math.max(0, Math.min(original.groups.length - 1, Math.floor(offset)));
  if (offset === original.manuscriptOffset) return original;
  // Paging changes the view, not the input generation. A stroke that started
  // before a queued view move still resolves to its original stable area.
  return { ...original, manuscriptOffset: offset, updatedAt: new Date().toISOString() };
}
export function retrySample(original: Project): Project {
  const project = editable(original);
  const found = findSample(project,project.invalidSampleId);
  if (!found) return original;
  const wasEmpty=found.sample.strokes.length===0;
  Object.assign(found.sample, { strokes: [], state: 'draft', validation: null });
  project.invalidSampleId = null; project.activeSampleId = found.sample.id;
  if (wasEmpty) releaseEmptyDraft(project);
  return changed(project,true);
}
export function resetGroup(original: Project, groupId: string): Project {
  const project = editable(original), group = project.groups.find(g => g.id === groupId);
  if (!group) return original;
  if (project.invalidSampleId && !group.samples.some(s => s.id === project.invalidSampleId)) throw new Error('Resolve the unfinished sample first.');
  group.referenceId = null;
  for (const sample of group.samples) Object.assign(sample,{ state: 'unused', strokes: [], validation: null, referenceId: null, visitOrder: null });
  if (group.samples.some(s => s.id === project.activeSampleId)) project.activeSampleId = null;
  if (group.samples.some(s => s.id === project.invalidSampleId)) project.invalidSampleId = null;
  releaseEmptyDraft(project);
  return changed(project,true);
}
export function redoSample(original: Project, sampleId: string, validator = constructionValidator): Project {
  const found = findSample(original,sampleId);
  if (!found || found.sample.state !== 'accepted') return original;
  if (found.group.referenceId === sampleId) throw new Error('To replace the reference, start this character’s whole group again.');
  if (original.invalidSampleId) return original;
  const project = editable(original);
  if (!finalize(project,validator)) return changed(project,true);
  const { sample } = findSample(project,sampleId)!;
  Object.assign(sample,{ state: 'draft', strokes: [], validation: null });
  project.activeSampleId = sampleId;
  return changed(project,true);
}
export function undoStroke(original: Project, validator = constructionValidator): Project {
  if (original.invalidSampleId || !original.activeSampleId) return original;
  const project = editable(original), { group, sample } = findSample(project,project.activeSampleId)!;
  if (!sample.strokes.length) return original;
  sample.strokes.pop();
  // An empty draft remains owned by the same area; a later contact can finish it.
  const reference = group.samples.find(s => s.id === group.referenceId);
  const code = sample.strokes.map((s,i) => validator.stroke(s,reference?.strokes[i],project.profile.paper,project.validator.settings)).find(Boolean) ?? null;
  sample.validation = sample.strokes.length ? checkedValidation(project,code,validator) : null;
  if (code) invalidate(project,sample,code,validator);
  return changed(project,true);
}

export function clearSample(original: Project, sampleId: string, validator = constructionValidator): Project {
  const found=findSample(original,sampleId);
  if (!found?.sample.strokes.length || (original.invalidSampleId && original.invalidSampleId!==sampleId)) return original;
  const project=editable(original),{group,sample}=findSample(project,sampleId)!;
  if (group.referenceId===sampleId) {
    const replacement=group.samples.filter(s=>s.id!==sampleId && s.state==='accepted')
      .sort((a,b)=>a.visitOrder!-b.visitOrder!)[0];
    // Clearing one cell never deletes its neighbors. If it was the reference,
    // revalidate the remaining source against the earliest retained example
    // before changing any pass results or reference relationships.
    for (const other of group.samples) {
      if (other.id===sampleId) continue;
      const code=other.state==='accepted' ? validator.sample(other,replacement,project.profile.paper,project.validator.settings) :
        other.strokes.map((stroke,i)=>replacement && i>=replacement.strokes.length ? 'extra' :
          validator.stroke(stroke,replacement?.strokes[i],project.profile.paper,project.validator.settings)).find(Boolean);
      if (code) throw new Error(`The remaining samples need a new reference. Use Reset entire ${project.profile.paper.arrangement==='row'?'row':'column'} to replace this character.`);
      other.referenceId=replacement && other.state!=='unused' ? replacement.id : null;
      other.validation=other.strokes.length ? checkedValidation(project,null,validator) : null;
    }
    group.referenceId=replacement?.id??null;
  }
  Object.assign(sample,{state:'unused',strokes:[],validation:null,referenceId:null,visitOrder:null});
  if (project.activeSampleId===sampleId) project.activeSampleId=null;
  if (project.invalidSampleId===sampleId) project.invalidSampleId=null;
  releaseEmptyDraft(project);
  return changed(project,true);
}
