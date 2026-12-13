const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createProject,findSample}=require('../.test-build/core/project');
const {parseLibraryRecords,loadAndRecover}=require('../.test-build/core/library');

test('native record loading preserves all alphabets, Unicode, selection and original point values',()=>{
  const projects=[createProject('筆者 Alice 🖋','ja',[],1000),createProject('Latest','en',[],2000)];
  projects[1].groups[0].samples[0].strokes=[{id:'ink',sequence:1,tool:'pen',penDown:0,penUp:8,
    points:[{x:1.23456789012345,y:2,pressure:.5,time:0},{x:3,y:4,pressure:.75,time:8}]}];
  const records={projects:projects.map(p=>JSON.stringify(p)),pending:[],selectedId:projects[1].id};
  assert.deepEqual(parseLibraryRecords(records),{projects,pending:[],selectedId:projects[1].id});
});

test('native record decoding retains durable inbox order and recovery acknowledges only saved strokes',async()=>{
  const p=createProject('Recovery','en',[],1000);
  const pending=[0,1].map(i=>({id:`stroke-${i}`,projectId:p.id,revision:p.revision,inputEpoch:0,
    areaId:'g0/0',tool:'pen',points:[{x:20+i,y:25,pressure:.5,time:100+i}]}));
  const records={projects:[JSON.stringify(p)],pending:pending.map(v=>JSON.stringify(v)),selectedId:p.id};
  const saved=[];
  const result=await loadAndRecover({load:async()=>parseLibraryRecords(records),save:async(project,ids)=>saved.push(ids)});
  assert.deepEqual(saved,[['stroke-0'],['stroke-1']]);
  assert.deepEqual(findSample(result.projects[0],'g0/0').sample.strokes.map(s=>s.id),['stroke-0','stroke-1']);
  assert.deepEqual(result.pending,[]);
});

test('invalid native records fail without silently dropping an older alphabet or inbox entry',()=>{
  const p=createProject('Stored','en',[],1000),base={projects:[JSON.stringify(p)],pending:[],selectedId:p.id};
  for(const value of [null,{}, {...base,projects:[{}]}, {...base,projects:[...base.projects,'broken']},
    {...base,pending:['broken']},{...base,selectedId:123}, {...base,projects:[JSON.stringify({...p,schemaVersion:2})]}]) {
    assert.throws(()=>parseLibraryRecords(value));
  }
  assert.deepEqual(parseLibraryRecords({projects:[],pending:[],selectedId:null}),{projects:[],pending:[],selectedId:null});
});
