import { test } from 'node:test';
import assert from 'node:assert/strict';
import opentype from 'opentype.js';
import { fontFixture } from './fixtures/font-alphabet';
import { buildFont, fontGlyphs } from '../src/core/font';
import { sourceFingerprint } from '../src/core/alphabet';
import { createState, PROCESSING_VERSION } from '../src/core/session';
import { Handwriting, handwritingFile } from '../src/core/handwriting';

async function fixture(varied = false) {
  const input=fontFixture(varied),state=createState(input.source,await sourceFingerprint(input.source.project));
  if(varied)input.settings['+']!.sampleBaselines=Array.from({length:5},(_,i)=>({offset:i*2,locked:false}));
  state.settings=input.settings;state.font=input.font;
  const build=buildFont(input),file=await handwritingFile(input,state,build);
  return {input,state,build,file};
}
test('portable handwriting retains the exact TTF advances, rounded pen origin and complete capture', async()=>{
  const {input,build,file}=await fixture(),font=opentype.parse(build.bytes),glyphs=fontGlyphs(input);
  assert.deepEqual(file.alphabet.project,input.source.project);
  for(const glyph of glyphs){assert.equal(file.glyphs[glyph.character]!.advance,font.charToGlyph(glyph.character).advanceWidth);assert.deepEqual(file.glyphs[glyph.character]!.origin,glyph.origin);}
  const loaded=await Handwriting.load(JSON.parse(JSON.stringify(file)));
  const first=loaded.shape('+',9,true),same=loaded.shape('+',9,true);
  assert.deepEqual(first,same);
  assert.deepEqual(loaded.shape('+',9,false).shape.paths,input.models['+']!.model!.mean);
});
test('handwriting rejects corrupt sources, metrics, font bytes, version and processing identity', async()=>{
  const {file}=await fixture();
  for(const change of [(f:typeof file)=>{f.processingVersion='future';},(f:typeof file)=>{f.formatVersion=2 as 1;},(f:typeof file)=>{f.glyphs['+']!.advance++;},(f:typeof file)=>{f.font.ttf=f.font.ttf.slice(0,-8)+'AAAAAAAA';},(f:typeof file)=>{f.alphabet.project.writer='Different';}]){const next=structuredClone(file);change(next);await assert.rejects(()=>Handwriting.load(next));}
});
test('handwriting distinguishes a wrong file, unsupported format and processing mismatch', async()=>{
  const {file}=await fixture();
  for(const wrong of [null, [], {format:'handwriter-alphabet',formatVersion:1}]){
    await assert.rejects(()=>Handwriting.load(wrong), /Download handwriting file/);
  }
  await assert.rejects(()=>Handwriting.load({...file,formatVersion:99}), /file format 99.*supports format 1/);
  const otherVersion='incompatible-processing-version';
  await assert.rejects(()=>Handwriting.load({...file,processingVersion:otherVersion}), error=>{
    assert.ok(error instanceof Error);
    assert.ok(error.message.includes(otherVersion));
    assert.ok(error.message.includes(PROCESSING_VERSION));
    assert.match(error.message,/Update the extension/);
    return true;
  });
});
test('each occurrence draws its own blend across all five captured examples with a matching baseline', async()=>{
  const {input,file}=await fixture(true),loaded=await Handwriting.load(file);
  const shapes=Array.from({length:512},(_,seed)=>loaded.shape('+',seed,true));
  assert.equal(new Set(shapes.map(s=>JSON.stringify(s.shape.paths))).size,512);
  assert.deepEqual(shapes[53],loaded.shape('+',53,true));
  const widths=shapes.map(s=>s.shape.bounds.width),model=input.models['+']!.model!;
  const sampleWidths=model.aligned.map(paths=>Math.max(...paths.flat().map(p=>p.x))-Math.min(...paths.flat().map(p=>p.x)));
  const min=Math.min(...sampleWidths),max=Math.max(...sampleWidths),range=max-min;
  assert.ok(Math.min(...widths)<min+range*.15,'occurrences must reach the first captured example');
  assert.ok(Math.max(...widths)>max-range*.15,'occurrences must reach the last captured example');
  const interpolated=widths.filter(width=>{
    const index=(width-sampleWidths[0]!)/(sampleWidths[1]!-sampleWidths[0]!);
    return Math.abs(index-Math.round(index))>.2;
  });
  assert.ok(interpolated.length>shapes.length*.4,'new shapes must span the space between examples instead of clustering around five originals');
  // In this fixture widths and sample baseline offsets both grow linearly.
  // The geometry therefore independently identifies the expected blend offset.
  shapes.forEach(({shape,baseline})=>{
    const weightedIndex=(shape.bounds.width-sampleWidths[0]!)/(sampleWidths[1]!-sampleWidths[0]!);
    const expected=(weightedIndex*2-4)*2048/file.alphabet.project.profile.paper.cellHeight;
    assert.ok(Math.abs(baseline-expected)<1e-8,'baseline must use the same sample weights as the strokes');
  });
  assert.deepEqual(loaded.shape('+',1,false),loaded.shape('+',99,false));
  assert.deepEqual(loaded.shape('+',1,false).shape.paths,model.mean);
});
