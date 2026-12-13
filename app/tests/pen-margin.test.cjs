const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createProject}=require('../.test-build/core/project');
const {manuscriptLayout,areaAt}=require('../.test-build/core/geometry');

test('the native exclusion fallback stays outside English and Japanese writing cells in both orientations',()=>{
  for(const language of ['en','ja']) {
    const p=createProject('Pen margin',language,[],1700000000000);
    for(const [width,height] of [[800,600],[600,800],[1707,804],[804,1707],[320,200]]) {
      const layout=manuscriptLayout(p,width,height);
      assert.ok(layout.areas.length);
      // Check two dp around the origin, comfortably larger than the one-pixel
      // native fallback on the target tablet, within the 14 dp paper margin.
      for(const x of [0,0.5,2]) for(const y of [0,0.5,2]) {
        assert.equal(areaAt(layout,x,y),undefined,`${language} ${width}x${height}`);
      }
    }
  }
});
