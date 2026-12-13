import { clearSample, findSample, resetGroup, undoStroke } from './project';
import type { Area, Layout, Project } from './types';

const epsilon=0.000001;
function visibleArea(project: Project, layout: Layout, sampleId: string): Area | undefined {
  const found=findSample(project,sampleId);
  return found && layout.areas.find(area=>area.sampleId===sampleId && area.id===found.sample.areaId &&
    project.groups[area.groupIndex]?.id===found.group.id && area.width>0 && area.height>0);
}
function fullyVisible(area: Area, layout: Layout) {
  return area.x>=-epsilon && area.y>=-epsilon &&
    area.x+area.width<=layout.width+epsilon && area.y+area.height<=layout.height+epsilon;
}

export function visibleEditTargets(project: Project, layout: Layout, selection: string | null) {
  let undoSampleId: string | null=null;
  const active=findSample(project,project.activeSampleId),stroke=active?.sample.strokes.at(-1);
  const area=active && visibleArea(project,layout,active.sample.id);
  // Inspect the stroke that Undo will actually remove, in the clipped paper's
  // display coordinates. A retained off-page draft is never an Undo target.
  if (!project.invalidSampleId && active?.sample.state==='draft' && stroke?.points.length && area && layout.scale>0 &&
    stroke.points.every(point=>{
      const x=area.x+point.x*layout.scale,y=area.y+point.y*layout.scale;
      return x>=1 && y>=1 && x<=layout.width-1 && y<=layout.height-1;
    })) undoSampleId=active.sample.id;

  const selected=findSample(project,project.invalidSampleId??selection??project.activeSampleId);
  const selectedArea=selected && visibleArea(project,layout,selected.sample.id);
  const clearSampleId=selected?.sample.strokes.length && selectedArea && fullyVisible(selectedArea,layout) && layout.scale>0 &&
    selected.sample.strokes.every(s=>s.points.every(point=>{
      const x=selectedArea.x+point.x*layout.scale,y=selectedArea.y+point.y*layout.scale;
      return x>=1 && y>=1 && x<=layout.width-1 && y<=layout.height-1;
    })) ? selected.sample.id : null;
  // Reset exposes all five samples, including the reference it will remove.
  const resetGroupId=selected && selected.group.samples.every(sample=>{
    const a=visibleArea(project,layout,sample.id);return a && fullyVisible(a,layout);
  }) ? selected.group.id : null;
  return {undoSampleId,clearSampleId,resetGroupId};
}

export function undoVisibleStroke(project: Project, layout: Layout): Project {
  return visibleEditTargets(project,layout,null).undoSampleId ? undoStroke(project) : project;
}

export type ResetTarget = {projectId: string; groupId: string};
export function resetVisibleCharacter(project: Project, layout: Layout, selection: string | null, target: ResetTarget): Project {
  if (target.projectId!==project.id || visibleEditTargets(project,layout,selection).resetGroupId!==target.groupId) return project;
  return resetGroup(project,target.groupId);
}

export type ClearTarget = {projectId: string; sampleId: string};
export function clearVisibleCharacter(project: Project, layout: Layout, selection: string | null, target: ClearTarget): Project {
  if (target.projectId!==project.id || visibleEditTargets(project,layout,selection).clearSampleId!==target.sampleId) return project;
  return clearSample(project,target.sampleId);
}
