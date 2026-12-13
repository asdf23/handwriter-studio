const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createProject,applyCapture,finishSample,findSample,moveManuscript,clearSample,progress}=require('../.test-build/core/project');
const {clearVisibleCharacter,visibleEditTargets}=require('../.test-build/core/editing');
const {manuscriptLayout}=require('../.test-build/core/geometry');
const {constructionValidator}=require('../.test-build/core/validation');
const {assertExportable}=require('../.test-build/core/export');
let counter=0;
const create=(language='en')=>createProject('Clear test',language,[],1700000000000);
const stroke=(p,id,reverse=false)=>({id:`clear-${++counter}`,projectId:p.id,revision:p.revision,inputEpoch:p.inputEpoch,areaId:id,tool:'pen',
  points:(reverse?[[60,70],[20,20]]:[[20,20],[60,70]]).map(([x,y],i)=>({x,y,pressure:0.4,time:100+i*10}))});
const write=(p,id)=>applyCapture(p,stroke(p,id));
const complete=(p,id)=>finishSample(write(write(p,id),id));
const sample=(p,id)=>findSample(p,id).sample;
const layout=p=>manuscriptLayout(p,900,700);
const target=(p,id)=>({projectId:p.id,sampleId:id});

test('Clear character removes every stroke in the selected cell and retains its neighbors and reference',()=>{
  let p=complete(create(),'g0/0');p=write(write(p,'g0/1'),'g0/1');
  const reference=JSON.stringify(sample(p,'g0/0')),before=JSON.stringify(p),late=stroke(p,'g0/1');
  const next=clearVisibleCharacter(p,layout(p),'g0/1',target(p,'g0/1'));
  assert.equal(sample(next,'g0/1').strokes.length,0);assert.equal(sample(next,'g0/1').state,'unused');
  assert.equal(sample(next,'g0/1').validation,null);assert.equal(sample(next,'g0/1').visitOrder,null);
  assert.equal(next.activeSampleId,null);assert.equal(next.invalidSampleId,null);
  assert.equal(JSON.stringify(sample(next,'g0/0')),reference);assert.equal(next.groups[0].referenceId,'g0/0');
  assert.equal(JSON.stringify(p),before);assert.equal(next.inputEpoch,p.inputEpoch+1);
  assert.equal(applyCapture(next,late),next);
  assert.equal(sample(write(next,'g0/1'),'g0/1').strokes.length,1);
});
test('clearing a selected saved non-reference cell does not clear a different active character',()=>{
  let p=complete(create(),'g0/0');p=complete(p,'g0/1');p=write(p,'g1/0');
  const active=JSON.stringify(p.groups[1]),reference=JSON.stringify(sample(p,'g0/0'));
  const next=clearVisibleCharacter(p,layout(p),'g0/1',target(p,'g0/1'));
  assert.equal(sample(next,'g0/1').strokes.length,0);assert.equal(next.activeSampleId,'g1/0');
  assert.equal(JSON.stringify(next.groups[1]),active);assert.equal(JSON.stringify(sample(next,'g0/0')),reference);
  assert.equal(progress(next).accepted,progress(p).accepted-1);
});
test('Clear character removes a failed attempt and its validation block without resetting the row',()=>{
  let p=complete(create(),'g0/0');p=applyCapture(p,stroke(p,'g0/1',true));
  assert.equal(p.invalidSampleId,'g0/1');const reference=JSON.stringify(sample(p,'g0/0'));
  const next=clearVisibleCharacter(p,layout(p),null,target(p,'g0/1'));
  assert.equal(next.invalidSampleId,null);assert.equal(next.activeSampleId,null);
  assert.equal(sample(next,'g0/1').state,'unused');assert.equal(sample(next,'g0/1').strokes.length,0);
  assert.equal(JSON.stringify(sample(next,'g0/0')),reference);
});
test('clearing the reference retains four original examples and revalidates against the earliest retained sample',()=>{
  let p=create();p.profile.characters=p.profile.characters.slice(0,1);p.groups=p.groups.slice(0,1);
  for(const i of [3,4,0,2,1])p=complete(p,`g0/${i}`);
  const originals=p.groups[0].samples.map(s=>JSON.stringify(s.strokes));
  let next=clearVisibleCharacter(p,layout(p),'g0/3',target(p,'g0/3'));
  assert.equal(next.groups[0].referenceId,'g0/4');assert.equal(progress(next).accepted,4);
  for(const s of next.groups[0].samples) {
    if(s.id==='g0/3')assert.equal(s.strokes.length,0);
    else {assert.equal(JSON.stringify(s.strokes),originals[s.index]);assert.equal(s.referenceId,'g0/4');assert.equal(s.validation.passed,true);}
  }
  next=complete(next,'g0/3');assert.equal(progress(next).complete,true);assert.doesNotThrow(()=>assertExportable(next));
});
test('clearing the only accepted reference leaves no phantom reference or accepted empty sample',()=>{
  const p=complete(create(),'g0/0'),next=clearVisibleCharacter(p,layout(p),'g0/0',target(p,'g0/0'));
  assert.equal(next.groups[0].referenceId,null);assert.equal(progress(next).accepted,0);
  assert.ok(next.groups[0].samples.every(s=>s.state==='unused'&&s.validation===null&&s.referenceId===null));
  assert.equal(complete(next,'g0/2').groups[0].referenceId,'g0/2');
});
test('incompatible reference replacement fails atomically rather than keeping stale passes or deleting neighbors',()=>{
  let p=complete(create(),'g0/0');p=complete(p,'g0/1');p=complete(p,'g0/2');const before=JSON.stringify(p);
  const validator={...constructionValidator,sample:(s)=>s.id==='g0/2'?'shape':null};
  assert.throws(()=>clearSample(p,'g0/0',validator),/Reset entire row/);
  assert.equal(JSON.stringify(p),before);assert.equal(p.groups[0].referenceId,'g0/0');
});
test('an empty selected cell never falls back to clearing the active sample',()=>{
  const p=write(create(),'g0/0');
  assert.equal(visibleEditTargets(p,layout(p),'g0/2').clearSampleId,null);
  assert.equal(clearVisibleCharacter(p,layout(p),'g0/2',target(p,'g0/0')),p);
  assert.equal(clearVisibleCharacter(p,layout(p),'g0/2',target(p,'g0/2')),p);
});
test('clearing is unavailable off-page and rechecks project, selection and viewport when invoked',()=>{
  let p=complete(create(),'g0/0');p=write(p,'g0/1');const intended=target(p,'g0/1');
  const paged=moveManuscript(p,40);assert.equal(visibleEditTargets(paged,layout(paged),'g0/1').clearSampleId,null);
  assert.equal(clearVisibleCharacter(paged,layout(paged),'g0/1',intended),paged);
  assert.equal(clearVisibleCharacter(p,layout(p),'g0/0',intended),p);
  assert.equal(clearVisibleCharacter(p,layout(p),'g0/1',{...intended,projectId:'other'}),p);
  const l=layout(p),area=l.areas.find(a=>a.sampleId==='g0/1'),clipped={...l,width:area.x+area.width/2};
  assert.equal(clearVisibleCharacter(p,clipped,'g0/1',intended),p);
});
test('every stroke must be visible, and the same cell-only operation works in Japanese columns',()=>{
  for(const language of ['en','ja']) {
    const p=write(write(create(language),'g0/4'),'g0/4'),next=clearVisibleCharacter(p,layout(p),null,target(p,'g0/4'));
    assert.equal(sample(next,'g0/4').strokes.length,0);assert.equal(next.invalidSampleId,null);
  }
  const p=write(write(create(),'g0/0'),'g0/0'),l=layout(p),area=l.areas.find(a=>a.sampleId==='g0/0');
  const changed={...l,scale:l.scale*100};
  assert.equal(clearVisibleCharacter(p,changed,null,target(p,'g0/0')),p);assert.ok(area);
});
