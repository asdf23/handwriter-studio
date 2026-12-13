const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createProject,applyCapture,finishSample,redoSample}=require('../.test-build/core/project');
const {exportBlockReason,makeAlphabetExport,alphabetFilename,exportSavedAlphabet}=require('../.test-build/core/export');
const idle={saving:false,penBusy:false,saveFailed:false};
const clone=value=>JSON.parse(JSON.stringify(value));

// Synthetic projects declare their small inventory before capture. Production
// completion still requires the entire immutable language-profile snapshot.
function completed(language='en') {
  let p=createProject('筆者 Alice 🖋',language,[],1700000000123);
  p.profile.characters=p.profile.characters.slice(0,2);p.groups=p.groups.slice(0,2);
  let id=0;
  for(const group of p.groups) for(const sample of group.samples) {
    for(const coords of [[[25,25],[35,40],[55,70]],[[70,30],[70,30]]]) {
      const points=coords.map(([x,y],i)=>({x:x+sample.index,y,pressure:0.25+i*0.125,time:100+i*8}));
      p=applyCapture(p,{id:`stroke-${++id}`,projectId:p.id,revision:p.revision,areaId:sample.id,tool:'pen',points});
    }
    p=finishSample(p);
  }
  return p;
}

test('the versioned transfer round-trips every original value and retains both schema versions',()=>{
  const p=completed(),before=clone(p),file=makeAlphabetExport(p,'0.1.5','2026-11-29T12:00:00.000Z');
  const imported=JSON.parse(JSON.stringify(file));
  assert.equal(imported.format,'handwriter-alphabet');assert.equal(imported.formatVersion,1);
  assert.equal(imported.project.schemaVersion,1);assert.equal(imported.sourceRevision,p.revision);
  assert.equal(imported.exporter.version,'0.1.5');assert.equal(imported.exportedAt,'2026-11-29T12:00:00.000Z');
  assert.deepEqual(imported.project,p);assert.deepEqual(p,before);
  assert.deepEqual(imported.coordinates,{units:'manuscript-design-units',origin:'writing-area-top-left',xAxis:'right',yAxis:'down'});
  file.project.groups[0].samples[0].strokes[0].points[0].x=999;
  assert.deepEqual(p,before);assert.equal('modder' in imported,false);
});
test('Japanese inventory, geometry, Unicode identity and original dots survive export',()=>{
  const p=completed('ja'),file=JSON.parse(JSON.stringify(makeAlphabetExport(p,'test')));
  assert.deepEqual(file.project,p);assert.equal(file.project.profile.paper.arrangement,'column');
  assert.equal(file.project.profile.characters.includes(' '),false);
  const dot=file.project.groups[0].samples[0].strokes[1];assert.equal(dot.points.length,2);assert.deepEqual(dot.points.map(q=>[q.x,q.y]),[[70,30],[70,30]]);
});
test('all five samples of the full declared inventory are required, independent of completion flags',()=>{
  for(const change of [p=>p.groups.pop(),p=>p.groups[0].samples.pop(),p=>p.groups[1].samples[4].state='unused',p=>p.profile.characters.push('z')]) {
    const p=completed();change(p);assert.match(exportBlockReason(p,idle),/Complete all five/);assert.throws(()=>makeAlphabetExport(p,'test'));
  }
});
test('the final draft, an invalid sample and a reopened accepted sample prevent export',()=>{
  for(const key of ['activeSampleId','invalidSampleId']) {
    const p=completed();p[key]=p.groups[0].samples[0].id;assert.throws(()=>makeAlphabetExport(p,'test'),/Finish the current/);
  }
  const p=completed(),reopened=redoSample(p,p.groups[0].samples[1].id);
  assert.throws(()=>makeAlphabetExport(reopened,'test'),/Finish the current/);
});
test('missing references, inconsistent construction and stale validation cannot be exported',()=>{
  for(const change of [p=>p.groups[0].referenceId='missing',p=>p.groups[0].samples[1].referenceId='other',
    p=>p.groups[0].samples[1].strokes.pop(),p=>p.groups[0].samples[1].validation.passed=false,
    p=>p.groups[0].samples[1].validation=null]) {
    const p=completed();change(p);assert.throws(()=>makeAlphabetExport(p,'test'),/cannot be exported/);
  }
});
test('invalid points and geometry fail before JSON could silently replace NaN with null',()=>{
  for(const change of [p=>p.groups[0].samples[0].strokes[0].points[0].x=NaN,
    p=>p.groups[0].samples[0].strokes[0].points[0].pressure=Infinity,
    p=>p.profile.paper.cellWidth=0,p=>p.profile.paper.guides.baseline=NaN]) {
    const p=completed();change(p);assert.throws(()=>makeAlphabetExport(p,'test'),/cannot be exported/);
  }
});
test('duplicate identifiers and stroke sequences fail without rewriting their order',()=>{
  for(const change of [p=>p.groups[0].samples[1].id=p.groups[0].samples[0].id,
    p=>p.groups[0].samples[1].strokes[0].id=p.groups[0].samples[0].strokes[0].id,
    p=>p.groups[0].samples[1].strokes[0].sequence=p.groups[0].samples[0].strokes[0].sequence,
    p=>p.groups[0].samples[1].strokes.reverse()]) {
    const p=completed();change(p);assert.throws(()=>makeAlphabetExport(p,'test'),/cannot be exported/);
  }
});
test('the proposed filename is portable and keeps Unicode writer, identity date and source revision',()=>{
  const p=completed();p.writer='筆者 / Alice:*? 🖋';const name=alphabetFilename(p);
  assert.ok(name.startsWith('筆者 - Alice--- 🖋-en-'));assert.ok(name.endsWith(`-r${p.revision}.alphabet.json`));
  assert.ok(!/[\\/:*?"<>|\x00-\x1f]/.test(name));assert.ok(name.includes('2023-11-14T22-13-20-123Z'));
});
test('in-flight strokes, pending writes and save failure block before reading or opening a picker',async()=>{
  for(const state of [{...idle,saving:true},{...idle,penBusy:true},{...idle,saveFailed:true}]) {
    await assert.rejects(exportSavedAlphabet(completed(),state,'test',{
      readSnapshot:async()=>{assert.fail('must not read');},saveFile:async()=>{assert.fail('must not open picker');}
    }));
  }
});
test('export reads one saved revision rather than serializing the live screen state',async()=>{
  const saved=completed(),screen=clone(saved);screen.manuscriptOffset=1;let output;
  const ok=await exportSavedAlphabet(screen,idle,'test',{
    readSnapshot:async(id,revision)=>{assert.equal(id,saved.id);assert.equal(revision,saved.revision);return saved;},
    saveFile:async(name,text)=>{assert.ok(name.endsWith('.alphabet.json'));output=JSON.parse(text);return true;}
  });
  assert.equal(ok,true);assert.deepEqual(output.project,saved);assert.notEqual(output.project.manuscriptOffset,screen.manuscriptOffset);
});
test('a stale revision, another project or a newly incomplete saved source never opens a picker',async()=>{
  for(const change of [p=>p.revision++,p=>p.id='other',p=>p.groups[0].samples[0].state='draft']) {
    const current=completed(),saved=clone(current);change(saved);
    await assert.rejects(exportSavedAlphabet(current,idle,'test',{readSnapshot:async()=>saved,saveFile:async()=>assert.fail('must not open picker')}));
  }
});
test('unsettled native inbox or snapshot read errors cannot produce a transfer file',async()=>{
  await assert.rejects(exportSavedAlphabet(completed(),idle,'test',{
    readSnapshot:async()=>{throw Error('Wait for all strokes to finish saving');},saveFile:async()=>assert.fail('must not write')
  }),/Wait for all strokes/);
});
test('canceling the save dialog returns cancellation and preserves the source',async()=>{
  const p=completed(),before=clone(p);
  assert.equal(await exportSavedAlphabet(p,idle,'test',{readSnapshot:async()=>p,saveFile:async()=>false}),false);
  assert.deepEqual(p,before);
});
test('a file write failure propagates without claiming success or changing the saved source',async()=>{
  const p=completed(),before=clone(p);
  await assert.rejects(exportSavedAlphabet(p,idle,'test',{
    readSnapshot:async()=>p,saveFile:async()=>{throw Error('Storage full');}
  }),/Storage full/);assert.deepEqual(p,before);
});
