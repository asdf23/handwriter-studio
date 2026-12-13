import { findSample } from './project';
import type { Layout, Project } from './types';

export type UndoTarget = { projectId: string; sampleId: string };

export function makeScene(project: Project, layout: Layout, blocked: boolean, selection: string | null, undoTarget: UndoTarget | null = null) {
  return {
    projectId: project.id, revision: project.revision, inputEpoch: project.inputEpoch ?? 0,
    blocked: blocked || !!project.invalidSampleId,
    scale: layout.scale, paper: project.profile.paper, prompts: layout.prompts,
    areas: layout.areas.map(a => {
      const sample=findSample(project,a.id)!.sample;
      const active=project.activeSampleId===a.id;
      const invalid=project.invalidSampleId===a.id;
      const selected=!project.invalidSampleId && !active && selection===a.id;
      const editing=active && undoTarget?.projectId===project.id && undoTarget.sampleId===a.id;
      // Ordinary writing/review does not move an outline around the e-ink panel.
      // Undo may identify its target until the user leaves that cell.
      const highlight=invalid?'invalid':editing?'undo':null;
      const number=sample.index+1;
      const statusLabel=invalid?`Retry ${number}`:active?`Active ${number}`:selected?`Review ${number}`:
        sample.state==='accepted'?`Saved ${number}`:String(number);
      return { ...a, state: sample.state, active, selected, highlight, statusLabel,
        isReference: sample.id===findSample(project,a.id)!.group.referenceId,
        eligible: !blocked && !project.invalidSampleId && ['unused','draft'].includes(sample.state), strokes: sample.strokes };
    }),
  };
}
export type Scene = ReturnType<typeof makeScene>;
