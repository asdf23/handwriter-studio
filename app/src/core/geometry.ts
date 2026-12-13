import type { Layout, Project, Area } from './types';

export function manuscriptLayout(project: Project, width: number, height: number): Layout {
  const paper = project.profile.paper, margin = 14;
  const horizontal = paper.arrangement === 'row';
  let scale = Math.max(0.1, Math.min(1.5, horizontal ? (width-margin*2)/(paper.promptSize+5*paper.cellWidth) : (height-margin*2)/(paper.promptSize+5*paper.cellHeight)));
  if (horizontal) {
    const rows = Math.max(1,Math.round((height-margin*2)/((paper.cellHeight+paper.gap)*scale)));
    scale = Math.max(0.1,Math.min(scale,(height-margin*2)/(rows*(paper.cellHeight+paper.gap)-paper.gap)));
  }
  const span = (horizontal ? paper.cellHeight+paper.gap : paper.cellWidth+paper.gap)*scale;
  const available = (horizontal ? height : width)-margin*2;
  const visibleGroups = Math.max(1,Math.floor((available+paper.gap*scale+0.000001)/span));
  const maxOffset = Math.max(0,project.groups.length-visibleGroups);
  const offset = Math.max(0,Math.min(project.manuscriptOffset,maxOffset));
  const areas: Area[] = [], prompts: Layout['prompts'] = [];
  for (let visible=0; visible<visibleGroups; visible++) {
    const groupIndex=offset+visible, group=project.groups[groupIndex];
    if (!group) break;
    const x = horizontal ? margin : paper.direction === 'rtl' ? width-margin-paper.cellWidth*scale-visible*span : margin+visible*span;
    const y = horizontal ? margin+visible*span : margin;
    prompts.push({ character: group.character, x: horizontal ? margin+paper.promptSize*scale/2 : x+paper.cellWidth*scale/2,
      y: horizontal ? y+paper.cellHeight*scale/2 : margin+paper.promptSize*scale/2,
      accepted: group.samples.filter(s=>s.state==='accepted').length });
    for (let i=0; i<5; i++) {
      const sample=group.samples[i]!;
      areas.push({ id:sample.areaId, sampleId:sample.id, groupIndex, sampleIndex:i, character:group.character,
        x: horizontal ? x+(paper.promptSize+i*paper.cellWidth)*scale : x,
        y: horizontal ? y : y+(paper.promptSize+i*paper.cellHeight)*scale,
        width:paper.cellWidth*scale,height:paper.cellHeight*scale });
    }
  }
  return { width,height,scale,offset,maxOffset,visibleGroups,areas,prompts };
}
export function areaAt(layout: Layout,x: number,y: number): Area | undefined {
  return layout.areas.find(a=>x>=a.x && x<a.x+a.width && y>=a.y && y<a.y+a.height);
}
