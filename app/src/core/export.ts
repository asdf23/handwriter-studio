import type { Project } from './types';
import { constructionValidator, validationMessage } from './validation';

export type ExportState = { saving: boolean; penBusy: boolean; saveFailed: boolean };
export type AlphabetExport = {
  format: 'handwriter-alphabet'; formatVersion: 1; exportedAt: string;
  exporter: { name: 'Handwriter'; version: string }; sourceRevision: number;
  coordinates: { units: 'manuscript-design-units'; origin: 'writing-area-top-left'; xAxis: 'right'; yAxis: 'down' };
  project: Project;
  modder?: Record<string, unknown>;
};

// Cheap enough for menu availability; inspect every original point only when exporting.
export function exportBlockReason(project: Project, state: ExportState): string | null {
  if (state.saveFailed) return 'Resolve the save failure before exporting.';
  if (state.saving || state.penBusy) return 'Wait for all strokes to finish saving before exporting.';
  if (project.activeSampleId || project.invalidSampleId) return 'Finish the current sample before exporting.';
  const characters=project.profile.characters;
  if (!characters.length || new Set(characters).size!==characters.length || project.groups.length!==characters.length ||
    project.groups.some((group,i)=>group.character!==characters[i] || group.samples.length!==5 ||
      group.samples.some(sample=>sample.state!=='accepted'))) {
    return 'Complete all five samples of every character before exporting.';
  }
  return null;
}

export function assertExportable(project: Project): void {
  const blocked=exportBlockReason(project,{saving:false,penBusy:false,saveFailed:false});
  if (blocked) throw new Error(blocked);
  const fail=(detail: string): never=>{throw new Error(`This alphabet cannot be exported: ${detail}.`);};
  const paper=project.profile.paper;
  if (project.schemaVersion!==1 || !project.id || !project.writer.trim() || !Number.isInteger(project.revision) || project.revision<0 ||
    !Number.isFinite(Date.parse(project.createdAt)) || !Number.isFinite(Date.parse(project.updatedAt))) fail('invalid project identity or revision');
  if (!Number.isInteger(project.profile.version) || project.profile.version<1 || !project.profile.id || !project.validator.version ||
    !Object.values(project.validator.settings).every(Number.isFinite)) fail('invalid language or validation metadata');
  if (![paper.cellWidth,paper.cellHeight,paper.promptSize,paper.gap,...Object.values(paper.guides)].every(Number.isFinite) ||
    paper.cellWidth<=0 || paper.cellHeight<=0 || paper.promptSize<0 || paper.gap<0 ||
    !(0<=paper.guides.top && paper.guides.top<paper.guides.middle && paper.guides.middle<paper.guides.baseline && paper.guides.baseline<=1) ||
    !['row','column'].includes(paper.arrangement) || !['vertical','horizontal'].includes(paper.axis) || !['ltr','rtl'].includes(paper.direction)) fail('invalid manuscript geometry');
  const groups=new Set<string>(),samples=new Set<string>(),areas=new Set<string>(),strokes=new Set<string>(),sequences=new Set<number>(),visits=new Set<number>();
  for (const group of project.groups) {
    if (!group.id || groups.has(group.id)) fail(`duplicate character group “${group.character}”`);
    groups.add(group.id);
    const reference=group.samples.find(sample=>sample.id===group.referenceId);
    if (!reference?.strokes.length) fail(`missing reference for “${group.character}”`);
    const indices=new Set<number>();
    for (const sample of group.samples) {
      const label=`“${group.character}”, sample ${sample.index+1}`;
      if (!sample.id || samples.has(sample.id) || !sample.areaId || areas.has(sample.areaId) || sample.character!==group.character ||
        !Number.isInteger(sample.index) || sample.index<0 || sample.index>=5 || indices.has(sample.index)) fail(`invalid sample identity for ${label}`);
      samples.add(sample.id);areas.add(sample.areaId);indices.add(sample.index);
      if (sample.referenceId!==group.referenceId || !sample.validation?.passed || sample.validation.code!==null ||
        !sample.validation.version || !Number.isFinite(Date.parse(sample.validation.checkedAt)) ||
        !Object.values(sample.validation.settings).every(Number.isFinite)) fail(`missing accepted validation for ${label}`);
      if (!Number.isInteger(sample.visitOrder) || sample.visitOrder!<=0 || visits.has(sample.visitOrder!)) fail(`invalid visit order for ${label}`);
      visits.add(sample.visitOrder!);
      if (!sample.strokes.length || sample.strokes.length!==reference!.strokes.length) fail(`inconsistent stroke count for ${label}`);
      let previous=0;
      for (const stroke of sample.strokes) {
        if (!stroke.id || strokes.has(stroke.id) || stroke.tool!=='pen' || !Number.isInteger(stroke.sequence) ||
          stroke.sequence<=previous || sequences.has(stroke.sequence) || !stroke.points.length) fail(`invalid stroke order for ${label}`);
        strokes.add(stroke.id);sequences.add(stroke.sequence);previous=stroke.sequence;
        if (![stroke.penDown,stroke.penUp].every(Number.isFinite) ||
          stroke.points.some(point=>![point.x,point.y,point.pressure,point.time].every(Number.isFinite)) ||
          stroke.penDown!==stroke.points[0]!.time || stroke.penUp!==stroke.points.at(-1)!.time) fail(`invalid original pen data for ${label}`);
      }
    }
  }
}

export function makeAlphabetExport(project: Project, appVersion: string, exportedAt=new Date().toISOString()): AlphabetExport {
  assertExportable(project);
  if (!appVersion || !Number.isFinite(Date.parse(exportedAt))) throw new Error('Invalid export metadata.');
  // Old accepted projects predate the group check. Keep structural import
  // validation separate so the modder can still open those files for correction.
  for (const group of project.groups) {
    const code = constructionValidator.group!(group,project.profile.paper,project.validator.settings);
    if (code) throw new Error(`Cannot export “${group.character}”: ${validationMessage(code)} Use Clear character or Reset entire ${project.profile.paper.arrangement==='row'?'row':'column'} to correct this group.`);
  }
  return {
    format:'handwriter-alphabet',formatVersion:1,exportedAt,exporter:{name:'Handwriter',version:appVersion},sourceRevision:project.revision,
    coordinates:{units:'manuscript-design-units',origin:'writing-area-top-left',xAxis:'right',yAxis:'down'},
    project:JSON.parse(JSON.stringify(project)) as Project,
  };
}
export function alphabetFilename(project: Project): string {
  const writer=Array.from(project.writer.normalize('NFC').replace(/[\x00-\x1f\x7f/\\:*?"<>|]/g,'-').replace(/\s+/g,' ').trim()).slice(0,48).join('') || 'alphabet';
  return `${writer}-${project.profile.id}-${project.createdAt.replace(/[:.]/g,'-')}-r${project.revision}.alphabet.json`;
}

export async function exportSavedAlphabet(project: Project, state: ExportState, appVersion: string, io: {
  readSnapshot(id: string, revision: number): Promise<Project>;
  saveFile(filename: string, contents: string): Promise<boolean>;
}): Promise<boolean> {
  const blocked=exportBlockReason(project,state);
  if (blocked) throw new Error(blocked);
  const saved=await io.readSnapshot(project.id,project.revision);
  if (saved.id!==project.id || saved.revision!==project.revision) throw new Error('The saved alphabet changed. Wait for saving to finish and try again.');
  const envelope=makeAlphabetExport(saved,appVersion);
  return io.saveFile(alphabetFilename(saved),JSON.stringify(envelope));
}
