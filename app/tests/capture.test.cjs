const {test}=require('node:test');
const assert=require('node:assert/strict');
const {addMissingBacktick,createProject,applyCapture,finishSample,findSample,progress,moveManuscript,retrySample,resetGroup,redoSample,undoStroke,resumableProject}=require('../.test-build/core/project');
const {manuscriptLayout,areaAt}=require('../.test-build/core/geometry');
const {makeScene}=require('../.test-build/core/scene');
const {profiles}=require('../.test-build/core/profiles');
const {loadAndRecover,parseLibrary}=require('../.test-build/core/library');
const {SaveQueue}=require('../.test-build/storage/queue');
let nextId=0;
const create=(language='en')=>createProject('筆者 Alice',language,[],1000);
const points=(coords=[[20,25],[35,40],[65,70]])=>coords.map(([x,y],i)=>({x,y,pressure:0.4+i*0.01,time:100+i*8}));
const event=(p,areaId,ps=points(),overrides={})=>({id:`stroke-${++nextId}`,projectId:p.id,revision:p.revision,areaId,tool:'pen',points:ps,...overrides});
const write=(p,id,ps,overrides)=>applyCapture(p,event(p,id,ps,overrides));
const sample=(p,id)=>findSample(p,id).sample;
const reference=(p,id='g0/0',ps)=>finishSample(write(p,id,ps));

test('creation validates inputs, preserves the writer script, and resolves duplicate timestamps',()=>{
  assert.throws(()=>createProject('  ','en',[]));assert.throws(()=>createProject('A','xx',[]));
  const a=create(),b=createProject(a.writer,'en',[a],1000);
  assert.equal(a.writer,'筆者 Alice');assert.notEqual(a.id,b.id);assert.notEqual(a.createdAt,b.createdAt);
  assert.equal(JSON.parse(JSON.stringify(a)).id,a.id);
});
test('profile snapshots remain immutable when application profiles change',()=>{
  const p=create();const before=p.profile.characters.length;profiles.en.characters.push('☃');
  assert.equal(p.profile.characters.length,before);profiles.en.characters.pop();
});
test('English profile v2 covers every printable ASCII character except synthetic Space',()=>{
  const project=create(), chars=project.profile.characters;
  for(let code=33;code<=126;code++) assert.ok(chars.includes(String.fromCodePoint(code)),String.fromCodePoint(code));
  assert.equal(chars.length,94);
  assert.equal(project.profile.version,2);
  assert.equal(new Set(chars).size,chars.length);
});
test('Japanese includes kana, voiced kana and multi-stroke kanji, in columns',()=>{
  const p=create('ja');for(const c of 'あいんアインがパ漢字') if(c!=='漢') assert.ok(p.profile.characters.includes(c),c);
  assert.equal(p.profile.paper.arrangement,'column');assert.equal(p.profile.paper.direction,'rtl');
});
test('startup resumes selected incomplete project; completed-only libraries show main',()=>{
  const a=create(),b=createProject('Bob','en',[a]);b.updatedAt='2099-01-01T00:00:00Z';
  assert.equal(resumableProject([a,b],a.id).id,a.id);assert.equal(resumableProject([a,b],'missing').id,b.id);
  assert.equal(resumableProject([],null),undefined);
  const complete=JSON.parse(JSON.stringify(a));complete.groups.forEach(g=>g.samples.forEach(s=>s.state='accepted'));
  assert.equal(resumableProject([complete],complete.id),undefined);
});
test('the first visited sample can belong to any character and any area',()=>{
  const p=write(create(),'g20/4');assert.equal(p.activeSampleId,'g20/4');assert.equal(sample(p,'g0/0').state,'unused');
});
test('areas can be visited in order 1, 3, 2; only visited areas lock',()=>{
  let p=write(create(),'g0/0');p=write(p,'g0/2');p=write(p,'g0/1');
  assert.equal(sample(p,'g0/0').state,'accepted');assert.equal(sample(p,'g0/2').state,'accepted');assert.equal(sample(p,'g0/1').state,'draft');
  assert.equal(sample(p,'g0/4').state,'unused');assert.deepEqual([0,2,1].map(i=>sample(p,`g0/${i}`).visitOrder),[1,2,3]);
});
test('a1 → b3 → a4 retains independent references and construction',()=>{
  let p=write(create(),'g0/0');p=write(p,'g1/2',points([[20,80],[80,20]]));p=write(p,'g0/3');p=finishSample(p);
  assert.equal(p.groups[0].referenceId,'g0/0');assert.equal(p.groups[1].referenceId,'g1/2');assert.equal(p.invalidSampleId,null);
});
test('pen up, expected stroke count, inactivity and paging never finalize a draft',()=>{
  let p=reference(create());p=write(p,'g0/1');const draft=sample(p,'g0/1');
  p=moveManuscript(p,20);assert.equal(p.activeSampleId,'g0/1');assert.equal(sample(p,'g0/1').state,'draft');
  assert.deepEqual(sample(p,'g0/1').strokes,draft.strokes);p=moveManuscript(p,0);assert.equal(p.activeSampleId,'g0/1');
});
test('missing strokes invalidate the previous sample and discard the attempted transition stroke',()=>{
  let p=write(create(),'g0/0');p=write(p,'g0/0',points([[20,70],[80,70]]));p=finishSample(p);
  p=write(p,'g0/2');p=write(p,'g8/4');assert.equal(p.invalidSampleId,'g0/2');assert.equal(sample(p,'g0/2').validation.code,'missing');
  assert.equal(sample(p,'g8/4').state,'unused');assert.equal(sample(p,'g8/4').strokes.length,0);
});
test('extra strokes are detected even after the expected count is reached',()=>{
  let p=reference(create());p=write(p,'g0/2');p=write(p,'g0/2');assert.equal(sample(p,'g0/2').validation.code,'extra');
});
test('reversed corresponding strokes fail at pen up',()=>{
  let p=reference(create());p=write(p,'g0/4',points().reverse());
  assert.equal(sample(p,'g0/4').validation.code,'direction');assert.equal(p.invalidSampleId,'g0/4');
});
test('trajectory direction detects a reversed closed loop',()=>{
  const loop=Array.from({length:50},(_,i)=>[55+26*Math.cos(i*2*Math.PI/49),55+26*Math.sin(i*2*Math.PI/49)]);
  let p=reference(create(),'g0/0',points(loop));p=write(p,'g0/3',points(loop.slice().reverse()));
  assert.equal(sample(p,'g0/3').validation.code,'direction');
});
test('different point counts and natural translation compare without modifying original data',()=>{
  let p=reference(create());const ps=points([[24,28],[32,36],[40,44],[48,52],[56,60],[69,73]]),original=JSON.stringify(ps);
  p=write(p,'g0/1',ps);p=finishSample(p);assert.equal(sample(p,'g0/1').state,'accepted');assert.equal(JSON.stringify(ps),original);
  assert.deepEqual(sample(p,'g0/1').strokes[0].points,ps);assert.equal(sample(p,'g0/1').validation.version,'construction-2');
});
test('tiny dots are accepted without unstable displacement direction checks',()=>{
  let p=reference(create(),'g13/3',points([[54,58],[54,58]]));p=write(p,'g13/1',points([[56,60]]));p=finishSample(p);
  assert.equal(sample(p,'g13/1').state,'accepted');assert.equal(p.groups[13].referenceId,'g13/3');
});
test('stroke roles/relative placement reject a displaced dot in a multi-stroke sample',()=>{
  let p=write(create(),'g0/0',points([[30,30],[30,75]]));p=write(p,'g0/0',points([[30,20]]));p=finishSample(p);
  p=write(p,'g0/1',points([[30,30],[30,75]]));p=write(p,'g0/1',points([[100,95]]));p=finishSample(p);
  assert.equal(sample(p,'g0/1').validation.code,'placement');
});
test('equal totals cannot hide swapped perpendicular stroke order',()=>{
  const right=points([[25,25],[85,25]]),down=points([[25,25],[25,85]]);
  let p=write(create(),'g0/0',right);p=write(p,'g0/0',down);p=finishSample(p);p=write(p,'g0/1',down);
  assert.equal(p.invalidSampleId,'g0/1');assert.equal(sample(p,'g0/1').validation.code,'direction');
});
test('parallel strokes retain their roles instead of passing solely on count and direction',()=>{
  const top=points([[25,30],[85,30]]),bottom=points([[25,60],[85,60]]);
  let p=write(create(),'g0/0',top);p=write(p,'g0/0',bottom);p=finishSample(p);
  p=write(p,'g0/1',bottom);p=write(p,'g0/1',top);p=finishSample(p);
  assert.equal(sample(p,'g0/1').validation.code,'placement');
});
test('crossing a separator keeps original trajectory and owning sample',()=>{
  const ps=points([[20,25],[140,60]]);const p=write(create(),'g0/0',ps);
  assert.equal(sample(p,'g0/0').validation.code,'boundary');assert.deepEqual(sample(p,'g0/0').strokes[0].points,ps);
  assert.equal(sample(p,'g0/1').strokes.length,0);
});
test('invalid mode survives paging and serialization, and blocks every other area',()=>{
  let p=reference(create());p=write(p,'g0/1',points().reverse());p=moveManuscript(p,22);p=JSON.parse(JSON.stringify(p));
  const blocked=write(p,'g22/0');assert.equal(blocked,p);assert.equal(p.invalidSampleId,'g0/1');
  const scene=makeScene(p,manuscriptLayout(p,900,800),false,null);assert.equal(scene.blocked,true);assert.ok(scene.areas.every(a=>!a.eligible));
});
test('retry clears only the failed sample and retains its reference',()=>{
  let p=reference(create());p=write(p,'g0/2',points().reverse());p=retrySample(p);
  assert.equal(p.invalidSampleId,null);assert.equal(p.activeSampleId,'g0/2');assert.equal(sample(p,'g0/2').strokes.length,0);
  assert.equal(sample(p,'g0/0').state,'accepted');assert.equal(p.groups[0].referenceId,'g0/0');
});
test('a row/column reset removes its reference and locks, leaving other groups untouched',()=>{
  let p=reference(create('ja'));p=reference(p,'g1/1');const other=JSON.stringify(p.groups[1]);p=resetGroup(p,'g0');
  assert.equal(p.groups[0].referenceId,null);assert.ok(p.groups[0].samples.every(s=>s.state==='unused'&&!s.validation&&!s.strokes.length));
  assert.equal(JSON.stringify(p.groups[1]),other);
});
test('locked areas reject ordinary input; explicit redo reopens only a non-reference sample',()=>{
  let p=reference(create());p=finishSample(write(p,'g0/1'));assert.equal(write(p,'g0/1'),p);
  p=redoSample(p,'g0/1');assert.equal(sample(p,'g0/1').state,'draft');assert.equal(sample(p,'g0/0').state,'accepted');assert.equal(p.activeSampleId,'g0/1');
});
test('reference replacement requires explicit group reset and cannot retain stale pass results',()=>{
  let p=reference(create());p=finishSample(write(p,'g0/1'));assert.throws(()=>redoSample(p,'g0/0'),/whole group/);
  p=resetGroup(p,'g0');assert.ok(p.groups[0].samples.every(s=>s.validation===null));
});
test('undo affects only the active sample and never accepted strokes or other characters',()=>{
  let p=reference(create());p=write(p,'g1/0');p=write(p,'g1/0',points([[80,20],[80,80]]));p=undoStroke(p);
  assert.equal(sample(p,'g1/0').strokes.length,1);assert.equal(sample(p,'g0/0').strokes.length,1);
  assert.equal(sample(p,'g0/0').state,'accepted');
});
test('each final fifth sample needs Finish sample; collection completion is exact',()=>{
  let p=create();
  for(const group of p.groups) for(let i=0;i<5;i++) p=finishSample(write(p,`${group.id}/${i}`));
  assert.equal(progress(p).complete,true);assert.equal(progress(p).accepted,p.groups.length*5);
  p=redoSample(p,'g4/2');assert.equal(progress(p).complete,false);assert.equal(progress(p).accepted,p.groups.length*5-1);
});
test('duplicate physical stroke IDs, stale scene events, non-pen and nonfinite points never add ink',()=>{
  let p=create(),e=event(p,'g0/0');p=applyCapture(p,e);assert.equal(applyCapture(p,{...e,revision:p.revision}),p);
  assert.equal(applyCapture(p,event(p,'g0/0',points(),{tool:'finger'})),p);
  assert.equal(applyCapture(p,event(p,'g0/0',points([[NaN,1]]))),p);
  assert.equal(applyCapture(p,{...e,id:'stale'}),p);
});
test('explicit sequences survive resumed device timestamps and original pressure/time order persists',()=>{
  let p=write(create(),'g0/0');p=JSON.parse(JSON.stringify(p));const ps=points().map(pt=>({...pt,time:pt.time-1000}));p=write(p,'g0/0',ps);
  const strokes=sample(p,'g0/0').strokes;assert.deepEqual(strokes.map(s=>s.sequence),[1,2]);assert.deepEqual(strokes[1].points,ps);
});
test('English keeps five columns while visible rows adapt to height',()=>{
  const p=create(),short=manuscriptLayout(p,900,420),tall=manuscriptLayout(p,900,1200);
  assert.ok(tall.visibleGroups>short.visibleGroups);
  for(const l of [short,tall]) for(const i of new Set(l.areas.map(a=>a.groupIndex))) assert.equal(l.areas.filter(a=>a.groupIndex===i).length,5);
});
test('an exact two-row fit does not lose its second row to floating-point rounding',()=>{
  assert.equal(manuscriptLayout(create(),1188,382).visibleGroups,2);
});
test('Japanese keeps five rows, adapts columns to width, and orders them right-to-left',()=>{
  const p=create('ja'),narrow=manuscriptLayout(p,500,800),wide=manuscriptLayout(p,1200,800);
  assert.ok(wide.visibleGroups>narrow.visibleGroups);assert.ok(wide.areas[0].x>wide.areas[5].x);
  assert.equal(wide.areas.filter(a=>a.groupIndex===0).length,5);assert.equal(wide.areas[0].x,wide.areas[4].x);
});
test('all five writing areas fit within the surface at portrait and landscape tablet sizes',()=>{
  for(const language of ['en','ja']) for(const [width,height] of [[600,400],[936,862],[1280,1100]]) {
    const layout=manuscriptLayout(create(language),width,height);
    for(const a of layout.areas) {
      assert.ok(a.x>=0&&a.y>=0,`${language} area starts inside surface`);
      assert.ok(a.x+a.width<=width+0.001&&a.y+a.height<=height+0.001,`${language} ${a.id} fits ${width}×${height}`);
    }
  }
});
test('area identity and stored ink survive resizing and scrolling',()=>{
  let p=write(create(),'g0/2'),saved=JSON.stringify(sample(p,'g0/2'));
  const a=manuscriptLayout(p,800,600).areas.find(a=>a.id==='g0/2');const b=manuscriptLayout(p,1200,1000).areas.find(a=>a.id==='g0/2');
  assert.notEqual(a.width,b.width);assert.equal(areaAt(manuscriptLayout(p,800,600),a.x+1,a.y+1).id,a.id);
  p=moveManuscript(p,40);p=moveManuscript(p,0);assert.equal(JSON.stringify(sample(p,'g0/2')),saved);
});
test('a view movement queued during a physical stroke does not invalidate its original ownership',()=>{
  let p=create();const e=event(p,'g0/3');p=moveManuscript(p,12);p=applyCapture(p,e);
  assert.equal(p.activeSampleId,'g0/3');assert.equal(p.manuscriptOffset,12);assert.equal(sample(p,'g0/3').strokes.length,1);
});
test('paging clamps at collection ends and scene excludes accepted cells',()=>{
  const p=reference(create()),l=manuscriptLayout(moveManuscript(p,9999),800,600);
  assert.equal(l.offset,l.maxOffset);const scene=makeScene(p,manuscriptLayout(p,800,600),false,null);
  assert.equal(scene.areas.find(a=>a.id==='g0/0').eligible,false);assert.equal(scene.areas.find(a=>a.id==='g0/1').eligible,true);
});
test('validator is replaceable independently of storage and capture collector',()=>{
  const custom={version:'test-validator',stroke:()=>null,sample:()=>null};
  let p=applyCapture(create(),event(create(),'g0/0'),custom);p=finishSample(p,custom);
  assert.equal(sample(p,'g0/0').validation.version,'test-validator');
});
test('durable native inbox replays a pen-up before JS saved and acknowledges the snapshot',async()=>{
  const p=create(),e=event(p,'g0/3');let saved;let ack;
  const store={load:async()=>({projects:[p],selectedId:p.id,pending:[e]}),save:async(next,ids)=>{saved=next;ack=ids;}};
  const library=await loadAndRecover(store);assert.equal(sample(library.projects[0],'g0/3').strokes.length,1);assert.deepEqual(ack,[e.id]);assert.equal(saved.id,p.id);
});
test('inbox replay after snapshot cannot duplicate a stroke, including interrupted recovery',async()=>{
  let p=create();const e=event(p,'g0/0');p=applyCapture(p,e);
  const library=await loadAndRecover({load:async()=>({projects:[p],selectedId:p.id,pending:[e]}),save:async()=>{}});
  assert.equal(sample(library.projects[0],'g0/0').strokes.length,1);
});
test('inbox replay restores invalid-mode transitions without saving the blocked new stroke',async()=>{
  let p=write(create(),'g0/0');p=write(p,'g0/0');p=finishSample(p);p=write(p,'g0/1');const e=event(p,'g1/1');
  const {projects:[restored]}=await loadAndRecover({load:async()=>({projects:[p],selectedId:p.id,pending:[e]}),save:async()=>{}});
  assert.equal(restored.invalidSampleId,'g0/1');assert.equal(sample(restored,'g1/1').strokes.length,0);
});
test('unknown versions/corrupt libraries fail closed without overwriting saved work',()=>{
  assert.throws(()=>parseLibrary('broken'));assert.throws(()=>parseLibrary('{"projects":[]}'));
  const p=create();p.schemaVersion=2;assert.throws(()=>parseLibrary(JSON.stringify({projects:[p],pending:[],selectedId:null})),/unsupported/);
});
test('orphaned inbox data is retained, and recovery stops on a write failure',async()=>{
  const p=create(),e=event(p,'g0/0');
  await assert.rejects(loadAndRecover({load:async()=>({projects:[],pending:[e],selectedId:null}),save:async()=>{throw Error('should not save');}}),/no matching/);
  await assert.rejects(loadAndRecover({load:async()=>({projects:[p],pending:[e],selectedId:null}),save:async()=>{throw Error('disk full');}}),/disk full/);
});
test('save queue preserves write order, stops after failure, and permits explicit retry',async()=>{
  const seen=[];let fail=false;const q=new SaveQueue(async value=>{if(fail)throw Error('disk full');seen.push(value);});
  await Promise.all([q.save(1),q.save(2),q.save(3)]);assert.deepEqual(seen,[1,2,3]);fail=true;
  await assert.rejects(q.save(4),/disk full/);fail=false;await assert.rejects(q.save(5),/disk full/);
  await q.retry(6);assert.deepEqual(seen,[1,2,3,6]);
});

test('a two-stroke f is retained when both strokes began before JS updated the scene',()=>{
  const original=create();
  const stem=event(original,'g5/0',points([[55,20],[45,30],[45,85]]),{inputEpoch:0});
  const crossbar=event(original,'g5/0',points([[25,48],[75,48]]),{inputEpoch:0});
  const p=applyCapture(applyCapture(original,stem),crossbar);
  assert.equal(sample(p,'g5/0').strokes.length,2);
  assert.deepEqual(sample(p,'g5/0').strokes.map(s=>s.id),[stem.id,crossbar.id]);
  assert.deepEqual(sample(p,'g5/0').strokes.map(s=>s.sequence),[1,2]);
  assert.equal(sample(p,'g5/0').state,'draft');
});
test('rapid multi-sample f input validates in physical order using a shared input epoch',()=>{
  const original=create();let p=original;
  const stem=points([[55,20],[45,30],[45,85]]),bar=points([[25,48],[75,48]]);
  for(const id of ['g5/0','g5/1','g5/2']) for(const stroke of [stem,bar]) {
    p=applyCapture(p,event(original,id,stroke,{inputEpoch:0}));
  }
  assert.equal(p.invalidSampleId,null);assert.equal(p.groups[5].referenceId,'g5/0');
  assert.equal(sample(p,'g5/0').state,'accepted');assert.equal(sample(p,'g5/1').state,'accepted');
  assert.equal(sample(p,'g5/2').strokes.length,2);
});
test('native inbox recovery retains a rapid f crossbar with a stale displayed revision',async()=>{
  const p=create(),stem=event(p,'g5/0',points(),{inputEpoch:0}),bar=event(p,'g5/0',points([[25,48],[75,48]]),{inputEpoch:0});
  const restored=await loadAndRecover({load:async()=>({projects:[p],selectedId:p.id,pending:[stem,bar]}),save:async()=>{}});
  assert.equal(sample(restored.projects[0],'g5/0').strokes.length,2);
});
test('buffered input cannot bypass an invalid transition to a different character',()=>{
  let p=write(create(),'g5/0');p=write(p,'g5/0');p=finishSample(p);
  const displayed=p,epoch=p.inputEpoch;
  p=applyCapture(p,event(displayed,'g5/1',points(),{inputEpoch:epoch}));
  p=applyCapture(p,event(displayed,'g6/0',points(),{inputEpoch:epoch}));
  p=applyCapture(p,event(displayed,'g6/0',points(),{inputEpoch:epoch}));
  assert.equal(p.invalidSampleId,'g5/1');assert.equal(sample(p,'g6/0').strokes.length,0);
});
test('editing commands retire buffered input without requiring a database migration',()=>{
  for(const transform of [finishSample,undoStroke,p=>resetGroup(p,'g5')]) {
    let p=write(create(),'g5/0');delete p.inputEpoch; // Existing version 0.1.0 projects.
    const late=event(p,'g5/0',points(),{inputEpoch:0});p=transform(p);
    assert.equal(p.inputEpoch,1);assert.equal(applyCapture(p,late),p);
  }
  let p=reference(create());p=write(p,'g0/1',points().reverse());
  const late=event(p,'g0/1',points(),{inputEpoch:p.inputEpoch});p=retrySample(p);
  assert.equal(applyCapture(p,late),p);
});
test('buffered duplicates, future revisions, and different input epochs cannot add strokes',()=>{
  const original=create(),e=event(original,'g5/0',points(),{inputEpoch:0});let p=applyCapture(original,e);
  assert.equal(applyCapture(p,e),p);
  assert.equal(applyCapture(p,event(p,'g5/0',points(),{inputEpoch:1})),p);
  assert.equal(applyCapture(p,event(p,'g5/0',points(),{inputEpoch:0,revision:p.revision+1})),p);
});

test('a rejected move from f3 to f4 highlights the incomplete f3 alone',()=>{
  let p=write(create(),'g5/0');p=finishSample(write(p,'g5/0'));
  p=write(p,'g5/2');p=write(p,'g5/3');
  assert.equal(p.invalidSampleId,'g5/2');assert.equal(sample(p,'g5/3').state,'unused');
  const scene=makeScene(p,manuscriptLayout(p,1600,1800),false,'g5/3');
  assert.deepEqual(scene.areas.filter(a=>a.highlight).map(a=>[a.id,a.highlight]),[['g5/2','invalid']]);
  assert.equal(scene.areas.find(a=>a.id==='g5/2').statusLabel,'Retry 3');
});
test('reviewing f4 stays distinct from active f5 without outlining either cell',()=>{
  let p=reference(create(),'g5/3');p=write(p,'g5/4');const before=JSON.stringify(p);
  const scene=makeScene(p,manuscriptLayout(p,1600,1800),false,'g5/3');
  const reviewed=scene.areas.find(a=>a.id==='g5/3'),active=scene.areas.find(a=>a.id==='g5/4');
  assert.equal(reviewed.highlight,null);assert.equal(reviewed.statusLabel,'Review 4');assert.equal(reviewed.active,false);
  assert.equal(active.highlight,null);assert.equal(active.statusLabel,'Active 5');assert.equal(active.selected,false);
  assert.equal(JSON.stringify(p),before);
});
test('reviewing the active area leaves routine writing free of outlines',()=>{
  const p=write(create(),'g5/4'),scene=makeScene(p,manuscriptLayout(p,1600,1800),false,'g5/4');
  const a=scene.areas.find(a=>a.id==='g5/4');
  assert.equal(a.highlight,null);assert.equal(a.selected,false);assert.equal(a.statusLabel,'Active 5');
  assert.equal(scene.areas.filter(a=>a.highlight).length,0);
});
test('reviewing an empty cell does not activate it or change stroke ownership',()=>{
  const p=write(create(),'g5/0'),scene=makeScene(p,manuscriptLayout(p,1600,1800),false,'g5/3');
  assert.equal(scene.areas.find(a=>a.id==='g5/3').highlight,null);
  assert.equal(sample(p,'g5/3').state,'unused');assert.equal(sample(p,'g5/3').visitOrder,null);
  assert.equal(p.activeSampleId,'g5/0');assert.equal(sample(p,'g5/0').strokes.length,1);
});
test('accepted samples retain their sample number without appearing active',()=>{
  const p=reference(create(),'g5/3'),scene=makeScene(p,manuscriptLayout(p,1600,1800),false,null);
  const a=scene.areas.find(a=>a.id==='g5/3');assert.equal(a.statusLabel,'Saved 4');assert.equal(a.highlight,null);
});
test('Japanese review and active labels use the same quiet ownership rules',()=>{
  const p=write(create('ja'),'g0/4'),scene=makeScene(p,manuscriptLayout(p,1200,1000),false,'g0/3');
  assert.equal(scene.areas.find(a=>a.id==='g0/3').statusLabel,'Review 4');
  assert.equal(scene.areas.find(a=>a.id==='g0/4').statusLabel,'Active 5');
  assert.equal(scene.areas.filter(a=>a.active).length,1);
  assert.equal(scene.areas.filter(a=>a.highlight).length,0);
});

test('ordinary movement between cells never creates an outline to refresh',()=>{
  let p=create();
  for(const id of ['g0/0','g0/2','g1/0','g0/1']) {
    p=write(p,id);
    const scene=makeScene(p,manuscriptLayout(p,1600,1800),false,null);
    assert.equal(scene.areas.filter(a=>a.highlight).length,0);
    assert.equal(scene.areas.find(a=>a.id===id).active,true);
  }
});
test('Undo outlines only its current target and stops outlining on the next cell',()=>{
  let p=write(create(),'g0/0');p=write(p,'g0/0');p=undoStroke(p);
  const target={projectId:p.id,sampleId:p.activeSampleId};
  const outlines=(project,undo=target)=>makeScene(project,manuscriptLayout(project,1600,1800),false,null,undo)
    .areas.filter(a=>a.highlight).map(a=>[a.id,a.highlight]);
  assert.deepEqual(outlines(p),[['g0/0','undo']]);
  p=write(p,'g0/2');assert.deepEqual(outlines(p),[]);
  p=write(p,'g1/0');assert.deepEqual(outlines(p),[]);
});
test('Undo markers do not leak into another project or persist after dismissal',()=>{
  const p=undoStroke(write(create(),'g0/0'));
  const layout=manuscriptLayout(p,1600,1800);
  assert.equal(makeScene(p,layout,false,null,{projectId:p.id,sampleId:'g0/0'}).areas.find(a=>a.id==='g0/0').highlight,'undo');
  assert.equal(makeScene(p,layout,false,null,{projectId:'other-project',sampleId:'g0/0'}).areas.filter(a=>a.highlight).length,0);
  assert.equal(makeScene(p,layout,false,null,null).areas.filter(a=>a.highlight).length,0);
});
test('retry errors keep priority over a transient Undo marker',()=>{
  let p=reference(create());p=write(p,'g0/1',points([[20,80],[20,20]]));
  assert.equal(p.invalidSampleId,'g0/1');
  const scene=makeScene(p,manuscriptLayout(p,1600,1800),false,'g0/2',{projectId:p.id,sampleId:'g0/1'});
  assert.deepEqual(scene.areas.filter(a=>a.highlight).map(a=>[a.id,a.highlight]),[['g0/1','invalid']]);
});

test('adding backtick extends an old English snapshot while keeping every original sample and identity',()=>{
  const legacy=reference(create());
  legacy.profile.version=1;
  legacy.profile.characters=legacy.profile.characters.filter(c=>c!=='`');
  legacy.groups=legacy.groups.filter(g=>g.character!=='`');
  const before=structuredClone(legacy), next=addMissingBacktick(legacy);
  assert.deepEqual(legacy,before);
  assert.equal(next.id,legacy.id); assert.equal(next.createdAt,legacy.createdAt);
  assert.equal(next.revision,legacy.revision+1); assert.equal(next.inputEpoch,(legacy.inputEpoch??0)+1);
  assert.equal(next.profile.version,2); assert.equal(next.profile.characters.at(-1),'`');
  assert.deepEqual(next.groups.slice(0,-1),legacy.groups);
  assert.equal(new Set(next.groups.map(g=>g.id)).size,next.groups.length);
  const group=next.groups.at(-1); assert.equal(group.character,'`');
  assert.equal(group.samples.length,5);
  assert.ok(group.samples.every(s=>s.state==='unused'&&s.strokes.length===0&&s.character==='`'));
  assert.equal(progress(next).total,progress(legacy).total+5);
  assert.equal(addMissingBacktick(next),next);
  assert.equal(addMissingBacktick(create('ja')).profile.id,'ja');
  for(const field of ['activeSampleId','invalidSampleId']) assert.throws(()=>addMissingBacktick({...legacy,[field]:'g0/0'}),/current sample/);
});
