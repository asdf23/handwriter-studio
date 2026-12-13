const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {createProject,applyCapture,finishSample,findSample,progress,retrySample,clearSample,resetGroup,moveManuscript}=require('../.test-build/core/project');
const {constructionValidator,VALIDATOR_VERSION}=require('../.test-build/core/validation');
const {buildMeanModel,intersectionCount,introducesCrossing}=require('../.test-build/core/averaging');
const {makeAlphabetExport,assertExportable,exportSavedAlphabet}=require('../.test-build/core/export');
const {makeScene}=require('../.test-build/core/scene');
const {manuscriptLayout}=require('../.test-build/core/geometry');
const source=JSON.parse(readFileSync(new URL('../../character-modder/docs/assets/test1-en-2026-11-29T03-21-28-617Z-r714.alphabet.json',`file://${__filename}`),'utf8')).project;
const originalD=source.groups.find(g=>g.character==='D');
let sequence=0;
function write(p,areaId,points){
  return applyCapture(p,{id:`average-test-${++sequence}`,projectId:p.id,revision:p.revision,areaId,tool:'pen',points});
}
function lastDraft(language='en',order=[0,1,2,3,4]){
  let p=createProject('Averaging test',language,[],1000);
  const g=p.groups.find(g=>g.character==='D')??p.groups[0];
  for(const [visit,index] of order.entries()){
    for(const stroke of originalD.samples[index].strokes) p=write(p,g.samples[index].id,stroke.points);
    if(visit<4) p=finishSample(p);
    assert.equal(p.invalidSampleId,null,'individual construction still passes');
  }
  return p;
}
const paths=g=>g.samples.map(s=>s.strokes.map(stroke=>stroke.points));

test('the real D passes individual checks but its mean introduces a crossing without changing original data',()=>{
  const before=structuredClone(originalD);
  const ref=originalD.samples.find(s=>s.id===originalD.referenceId);
  for(const sample of originalD.samples) assert.equal(constructionValidator.sample(sample,ref,source.profile.paper,source.validator.settings),null);
  const model=buildMeanModel(paths(originalD),source.profile.paper);
  assert.equal(introducesCrossing(model),true);
  assert.equal(constructionValidator.group(originalD,source.profile.paper,source.validator.settings),'averaging-crossing');
  assert.deepEqual(originalD,before);
});

test('finishing the fifth sample preserves all ink and the four accepted samples while blocking the new crossing',()=>{
  const before=lastDraft(),target=findSample(before,before.activeSampleId),p=finishSample(before);
  const failed=findSample(p,p.invalidSampleId);
  assert.equal(failed.sample.id,target.sample.id);
  assert.equal(failed.sample.state,'invalid');
  assert.equal(failed.sample.validation.code,'averaging-crossing');
  assert.match(failed.sample.validation.reason,/Averaging.*new crossing/);
  assert.equal(failed.sample.validation.version,VALIDATOR_VERSION);
  assert.equal(progress(p).accepted,4);
  assert.deepEqual(paths(failed.group),paths(target.group));
  for(const s of target.group.samples.filter(s=>s.id!==target.sample.id)) assert.deepEqual(findSample(p,s.id).sample,s);
  assert.deepEqual(p.groups.filter(g=>g.id!==target.group.id),before.groups.filter(g=>g.id!==target.group.id));
  assert.equal(findSample(before,before.activeSampleId).sample.state,'draft');
});

test('entering another cell checks the previous five and leaves the attempted new area unused',()=>{
  const before=lastDraft(),next=before.groups.find(g=>g.character==='E').samples[0];
  const p=write(before,next.id,[{x:20,y:20,pressure:.4,time:100}]);
  assert.equal(p.invalidSampleId,before.activeSampleId);
  assert.equal(findSample(p,p.invalidSampleId).sample.validation.code,'averaging-crossing');
  assert.deepEqual(findSample(p,next.id).sample,next);
  assert.equal(p.nextStrokeSequence,before.nextStrokeSequence);
});

test('the fifth completed sample is checked in visit order for either manuscript arrangement',()=>{
  for(const language of ['en','ja']){
    const before=lastDraft(language,[4,1,3,0,2]),p=finishSample(before);
    assert.equal(findSample(p,p.invalidSampleId).sample.index,2);
    assert.equal(findSample(p,p.invalidSampleId).sample.validation.code,'averaging-crossing');
  }
});

test('retry, clearing and group reset recover from the group failure while keeping unrelated handwriting',()=>{
  const failed=finishSample(lastDraft()),target=findSample(failed,failed.invalidSampleId);
  const retried=retrySample(failed);
  assert.equal(retried.invalidSampleId,null);
  assert.equal(findSample(retried,retried.activeSampleId).sample.strokes.length,0);
  assert.equal(progress(retried).accepted,4);
  const cleared=clearSample(failed,target.sample.id);
  assert.equal(cleared.invalidSampleId,null);assert.equal(progress(cleared).accepted,4);
  const reset=resetGroup(failed,target.group.id);
  assert.equal(reset.invalidSampleId,null);assert.equal(progress(reset).accepted,0);
  assert.deepEqual(reset.groups.filter(g=>g.id!==target.group.id),failed.groups.filter(g=>g.id!==target.group.id));
});

test('a group failure survives paging and serialization and blocks further capture',()=>{
  let p=finishSample(lastDraft());
  p=JSON.parse(JSON.stringify(moveManuscript(p,0)));
  const next=p.groups[0].samples[0];
  assert.equal(write(p,next.id,[{x:20,y:20,pressure:.4,time:100}]),p);
  assert.equal(makeScene(p,manuscriptLayout(p,900,800),false,null).blocked,true);
});

test('existing self-crossings, separate-stroke crossings, loops and dots are allowed when the average adds none',()=>{
  for(const coords of [
    [[[20,20],[80,80],[20,80],[80,20]]],
    [[[20,20],[80,80]],[[80,20],[20,80]]],
    [[[20,20],[80,20],[80,80],[20,80],[20,20]]],
    [[[40,40],[40,40]]],
  ]){
    let p=createProject('Allowed crossings','en',[],1000);
    for(let i=0;i<5;i++){
      for(const stroke of coords) p=write(p,`g0/${i}`,stroke.map(([x,y],j)=>({x:x+i,y,pressure:.4,time:100+j*8})));
      p=finishSample(p);
      assert.equal(p.invalidSampleId,null);
    }
    assert.equal(progress(p).accepted,5);
    const model=buildMeanModel(paths(p.groups[0]),p.profile.paper);
    assert.equal(introducesCrossing(model),false);
    if(coords[0].length===4) assert.ok(intersectionCount(model.mean[0])>0);
  }
});

test('correcting the fifth example rechecks the mean and upgrades legacy validation metadata without changing the old snapshot',()=>{
  const failed=finishSample(lastDraft());
  let p=retrySample(failed);
  const id=p.activeSampleId;
  // A known compatible group: the four accepted original samples plus a repeat
  // of sample 1 avoid the new crossing in the old fifth example.
  for(const stroke of originalD.samples[0].strokes) p=write(p,id,stroke.points);
  p.validator={...p.validator,version:'construction-1'};
  const before=structuredClone(p);
  p=finishSample(p);
  assert.equal(p.invalidSampleId,null);
  assert.equal(findSample(p,id).sample.state,'accepted');
  assert.equal(p.validator.version,VALIDATOR_VERSION);
  assert.equal(before.validator.version,'construction-1');
  assert.equal(findSample(failed,failed.invalidSampleId).sample.state,'invalid');
});

test('an old completed alphabet still passes structural import but cannot export its failing D group',async()=>{
  const before=structuredClone(source);
  assert.doesNotThrow(()=>assertExportable(source));
  assert.throws(()=>makeAlphabetExport(source,'test'),/Cannot export “D”:.*new crossing/);
  let opened=false;
  await assert.rejects(exportSavedAlphabet(source,{saving:false,penBusy:false,saveFailed:false},'test',{
    readSnapshot:async()=>source,
    saveFile:async()=>{opened=true;return true;},
  }),/Cannot export “D”/);
  assert.equal(opened,false);
  assert.deepEqual(source,before);
});
