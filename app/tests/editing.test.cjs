const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createProject,applyCapture,finishSample,moveManuscript,findSample,progress,undoStroke,redoSample,retrySample}=require('../.test-build/core/project');
const {manuscriptLayout}=require('../.test-build/core/geometry');
const {visibleEditTargets,undoVisibleStroke,resetVisibleCharacter}=require('../.test-build/core/editing');
let sequence=0;
const create=(language='en')=>createProject('Editor test',language,[],1700000000000);
const write=(p,id,x=20)=>applyCapture(p,{id:`edit-${++sequence}`,projectId:p.id,revision:p.revision,areaId:id,tool:'pen',
  points:[{x,y:25,pressure:0.3,time:100},{x:x+15,y:60,pressure:0.5,time:110}]});
const layout=p=>manuscriptLayout(p,900,700);
const sample=(p,id)=>findSample(p,id).sample;
const target=(p,groupId)=>({projectId:p.id,groupId});

test('visible Undo removes only the final stroke of the active sample',()=>{
  let p=finishSample(write(create(),'g0/0'));p=write(p,'g1/0');p=write(p,'g1/0');
  const before=JSON.stringify(p.groups[0]),next=undoVisibleStroke(p,layout(p));
  assert.equal(visibleEditTargets(p,layout(p),null).undoSampleId,'g1/0');
  assert.equal(sample(next,'g1/0').strokes.length,1);assert.equal(sample(p,'g1/0').strokes.length,2);
  assert.equal(JSON.stringify(next.groups[0]),before);assert.equal(next.inputEpoch,p.inputEpoch+1);
});
test('paging away makes Undo a complete no-op until its stroke is visible again',()=>{
  const original=write(create(),'g0/0'),paged=moveManuscript(original,40),before=JSON.stringify(paged);
  assert.equal(visibleEditTargets(paged,layout(paged),'g40/0').undoSampleId,null);
  assert.equal(undoVisibleStroke(paged,layout(paged)),paged);assert.equal(JSON.stringify(paged),before);
  const returned=moveManuscript(paged,0);
  assert.equal(sample(undoVisibleStroke(returned,layout(returned)),'g0/0').strokes.length,0);
});
test('Japanese horizontal paging uses the same visible-stroke restriction',()=>{
  const p=write(create('ja'),'g0/4'),paged=moveManuscript(p,60);
  assert.equal(undoVisibleStroke(paged,layout(paged)),paged);
  assert.equal(visibleEditTargets(p,layout(p),null).undoSampleId,'g0/4');
  assert.equal(sample(undoVisibleStroke(p,layout(p)),'g0/4').strokes.length,0);
});
test('Undo never skips a clipped final stroke to erase an earlier visible one',()=>{
  let p=write(create(),'g0/0');p=write(p,'g0/0',70);
  const l=layout(p),area=l.areas.find(a=>a.sampleId==='g0/0');
  const clipped={...l,width:area.x+60*l.scale};
  assert.equal(undoVisibleStroke(p,clipped),p);assert.equal(sample(p,'g0/0').strokes.length,2);
});
test('a completed character needs a visible selection before it can be reset',()=>{
  const p=finishSample(write(create(),'g0/0')),l=layout(p);
  assert.equal(visibleEditTargets(p,l,null).resetGroupId,null);
  assert.equal(resetVisibleCharacter(p,l,null,target(p,'g0')),p);
  assert.equal(visibleEditTargets(p,l,'g0/0').resetGroupId,'g0');
  const paged=moveManuscript(p,40);
  assert.equal(resetVisibleCharacter(paged,layout(paged),'g0/0',target(p,'g0')),paged);
});
test('reset clears all five samples, reference and validations while retaining another active character',()=>{
  let p=create();for(let i=0;i<5;i++)p=finishSample(write(p,`g0/${i}`));p=write(p,'g1/0');
  const other=JSON.stringify(p.groups[1]),next=resetVisibleCharacter(p,layout(p),'g0/3',target(p,'g0'));
  assert.equal(next.groups[0].referenceId,null);
  assert.ok(next.groups[0].samples.every(s=>s.state==='unused'&&!s.strokes.length&&s.referenceId===null&&s.validation===null&&s.visitOrder===null));
  assert.equal(JSON.stringify(next.groups[1]),other);assert.equal(next.activeSampleId,'g1/0');
  assert.equal(p.groups[0].samples[0].state,'accepted');assert.equal(next.inputEpoch,p.inputEpoch+1);
});
test('the visible active draft is selected for Reset without requiring a separate review tap',()=>{
  const p=write(create(),'g0/0');assert.equal(visibleEditTargets(p,layout(p),null).resetGroupId,'g0');
  const next=resetVisibleCharacter(p,layout(p),null,target(p,'g0'));
  assert.equal(next.activeSampleId,null);assert.ok(next.groups[0].samples.every(s=>s.state==='unused'));
});
test('reset confirmation rechecks project, current selection and current viewport',()=>{
  let p=finishSample(write(create(),'g0/0'));p=finishSample(write(p,'g1/0'));const intended=target(p,'g0');
  assert.equal(resetVisibleCharacter(p,layout(p),'g1/0',intended),p);
  assert.equal(resetVisibleCharacter(p,layout(p),'g0/0',{...intended,projectId:'another-project'}),p);
  const paged=moveManuscript(p,40);
  assert.equal(resetVisibleCharacter(paged,layout(paged),'g0/0',intended),paged);
  assert.equal(resetVisibleCharacter(p,layout(p),'g0/0',intended).groups[0].referenceId,null);
});
test('reset requires the entire five-sample character to fit the current viewport, including after resize',()=>{
  for(const language of ['en','ja']) {
    const p=write(create(language),'g0/0'),l=layout(p),last=l.areas.find(a=>a.sampleId==='g0/4');
    const clipped=language==='en'?{...l,width:last.x+last.width/2}:{...l,height:last.y+last.height/2};
    assert.equal(visibleEditTargets(p,clipped,null).resetGroupId,null);
    assert.equal(resetVisibleCharacter(p,clipped,null,target(p,'g0')),p);
  }
});
test('an off-page invalid character must be shown before its whole group can be reset',()=>{
  let p=finishSample(write(create(),'g0/0'));p=write(p,'g0/1');
  p={...p,invalidSampleId:'g0/1',groups:p.groups.map(g=>g.id==='g0'?{...g,samples:g.samples.map(s=>s.id==='g0/1'?{...s,state:'invalid'}:s)}:g)};
  assert.equal(visibleEditTargets(p,layout(p),'g1/0').undoSampleId,null);
  assert.equal(visibleEditTargets(p,layout(p),'g1/0').resetGroupId,'g0');
  const paged=moveManuscript(p,40);assert.equal(resetVisibleCharacter(paged,layout(paged),'g0/1',target(p,'g0')),paged);
  const next=resetVisibleCharacter(p,layout(p),'g0/1',target(p,'g0'));
  assert.equal(next.invalidSampleId,null);assert.equal(next.activeSampleId,null);
});
test('resetting a visible selected character makes a completed collection incomplete again',()=>{
  let p=create();p.profile.characters=p.profile.characters.slice(0,2);p.groups=p.groups.slice(0,2);
  for(const group of p.groups)for(const s of group.samples)p=finishSample(write(p,s.id));
  assert.equal(progress(p).complete,true);
  const next=resetVisibleCharacter(p,layout(p),'g0/1',target(p,'g0'));
  assert.equal(progress(next).complete,false);assert.equal(progress(next).accepted,5);
});

test('resetting D releases an unrelated empty X draft so a fresh D stroke can be captured',()=>{
  let p=create();for(let i=0;i<5;i++)p=finishSample(write(p,`g29/${i}`));
  p=finishSample(write(p,'g49/0'));p=write(p,'g49/2');p=undoStroke(p);
  assert.equal(p.activeSampleId,'g49/2');assert.equal(sample(p,'g49/2').strokes.length,0);
  p=moveManuscript(p,29);const reference=JSON.stringify(sample(p,'g49/0'));
  p=resetVisibleCharacter(p,layout(p),'g29/1',target(p,'g29'));
  assert.equal(p.activeSampleId,null);assert.equal(sample(p,'g49/2').state,'unused');
  p=write(p,'g29/0');assert.equal(p.invalidSampleId,null);assert.equal(p.activeSampleId,'g29/0');
  assert.equal(sample(p,'g29/0').strokes.length,1);assert.equal(JSON.stringify(sample(p,'g49/0')),reference);
});
test('moving away after undoing every stroke does not validate or accept an empty reference candidate',()=>{
  let p=undoStroke(write(create(),'g0/0'));p=write(p,'g1/0');
  assert.equal(p.invalidSampleId,null);assert.equal(p.activeSampleId,'g1/0');
  assert.equal(sample(p,'g0/0').state,'unused');assert.equal(p.groups[0].referenceId,null);
  assert.equal(progress(p).accepted,0);assert.equal(sample(p,'g1/0').strokes.length,1);
});
test('an empty redo can be left without blocking another character or changing its accepted neighbors',()=>{
  let p=finishSample(write(create(),'g0/0'));p=finishSample(write(p,'g0/1'));
  const reference=JSON.stringify(sample(p,'g0/0'));p=redoSample(p,'g0/1');p=write(p,'g1/0');
  assert.equal(p.invalidSampleId,null);assert.equal(sample(p,'g0/1').state,'unused');
  assert.equal(JSON.stringify(sample(p,'g0/0')),reference);assert.equal(p.groups[0].referenceId,'g0/0');
});
test('recovering a legacy empty-draft error allows the reset character to receive the next stroke',()=>{
  let p=finishSample(write(create(),'g49/0'));p=undoStroke(write(p,'g49/2'));
  p={...p,invalidSampleId:'g49/2',groups:p.groups.map(g=>g.id==='g49'?{...g,samples:g.samples.map(s=>s.id==='g49/2'?{...s,state:'invalid'}:s)}:g)};
  p=retrySample(p);assert.equal(p.activeSampleId,null);assert.equal(sample(p,'g49/2').state,'unused');
  p=write(p,'g29/0');
  assert.equal(p.invalidSampleId,null);assert.equal(p.activeSampleId,'g29/0');
  assert.equal(sample(p,'g49/2').state,'unused');assert.equal(sample(p,'g29/0').strokes.length,1);
});
test('a nonempty incomplete draft still fails validation instead of losing its original points',()=>{
  let p=write(create(),'g0/0');p=finishSample(write(p,'g0/0',60));p=write(p,'g0/1');
  const original=JSON.stringify(sample(p,'g0/1').strokes);p=write(p,'g1/0');
  assert.equal(p.invalidSampleId,'g0/1');assert.equal(JSON.stringify(sample(p,'g0/1').strokes),original);
  assert.equal(sample(p,'g1/0').strokes.length,0);
});
