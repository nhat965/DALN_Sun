import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createSpatialApi, spatialBase } from '../../packages/retail_dashboard/spatial_api.mjs';
import { defaultStudy } from '../../packages/dataset_manifest/inventory_reader.mjs';
import { openCapture,planeMatches } from '../src/intelligence/inventory/spatial/captureContract.ts';
import { sameSolution,sameImages,still,study } from '../src/intelligence/inventory/spatial/stillContract.ts';
import { report } from '../src/intelligence/inventory/spatial/siteContract.ts';

const file=(payload,role='results')=>{
  const bytes=JSON.stringify(payload);
  const hash=createHash('sha256').update(bytes).digest('hex');
  return new File([bytes],hash+'-capture-'+role+'.json');
};
const empty={
  schemaVersion:'capture.quality.v1',releaseState:'RESEARCH_ONLY',sourceMode:'real',
  cameraPosesVerified:false,evidenceStatus:'LOCAL_REVIEW_ONLY',status:'NO_VALID_IMAGES',
  submitted:1,uniqueImages:0,duplicatesExcluded:0,registrationPerSubmitted:0,solverImageIds:[],images:[],
  intake:{collectionId:'local',authorizationStatus:'LOCAL_REVIEW_ONLY',manifestChecksum:'b'.repeat(64),
    loadMs:3,failed:[{imageId:'img1',error:'CORRUPT_OR_UNSUPPORTED'}]},
  artifacts:{},runtime:{wallSeconds:.2},
};

test('local reports have bounded size, integrity and scope even when no photos decode',async()=>{
  assert.equal((await openCapture([file(empty)])).report.status,'NO_VALID_IMAGES');
  await assert.rejects(openCapture([file({...empty,submitted:2})]));
  await assert.rejects(openCapture([file({...empty,releaseState:'APPROVED'})]));
  await assert.rejects(openCapture([file({...empty,sourceMode:'synthetic'})]));
  await assert.rejects(openCapture([new File(['{}'],file(empty).name)]));
  await assert.rejects(openCapture([file(empty),file(empty,'review')]));
  await assert.rejects(openCapture([file({...empty,garbage:'x'.repeat(1048576)})]));
});

test('a local support transform must preserve handedness and place distinct support samples in its band',()=>{
  const m={sourceToSupport:[[1,0,0,0],[0,0,1,0],[0,-1,0,2]],normal:[0,-1,0],offset:2,band:.1,
    supportCandidates:3,supportIndices:[0,1]};
  const points=[[0,2,4],[1,2,5],[2,0,4]];
  assert.equal(planeMatches(m,points),true);
  assert.equal(planeMatches({...m,supportIndices:[0,0]},points),false);
  assert.equal(planeMatches({...m,supportIndices:[0,2]},points),false);
  assert.equal(planeMatches({...m,offset:-2},points),false);
  assert.equal(planeMatches({...m,sourceToSupport:[[-1,0,0,0],...m.sourceToSupport.slice(1)]},points),false);
});

test('the same six images are compared at separate K and frames with common exclusion sets',async t=>{
  const api=createSpatialApi(defaultStudy());
  t.after(()=>api.close());
  const get=async(path,q='')=>api.query(spatialBase+path+'.json',q);
  const s=study.parse((await get('image-study')).body);
  assert.ok(sameImages(report.parse((await get('reconstruction')).body),s));
  const totals=new Set();
  for(const trial of s.data.trials)for(const method of trial.methods){
    assert.ok(method.pairs.length===(method.registered.length*(method.registered.length-1))/2);
    assert.ok(method.all.matches>=method.separated.matches);
    assert.ok(method.pairs.every(x=>x.accepted<=x.matches));
    totals.add(method.separated.allSlots);
  }
  assert.equal(totals.size,1);
  assert.equal((await get('geometry','source=stills&version='+s.data.parent)).status,409);
  assert.equal((await get('image-study','path=local')).status,400);
});

test('rectified and estimated intrinsics cannot share an optical frame',
  {skip:process.env.SMARTSTORE_SPATIAL_EXTERNAL==='1'?false:'requires optional geometry files'},async t=>{
    const api=createSpatialApi(defaultStudy());
    t.after(()=>api.close());
    const s=study.parse((await api.query(spatialBase+'image-study.json')).body);
    for(const [i,trial] of s.data.trials.entries()){
      const response=await api.query(spatialBase+'geometry.json','source=stills&version='+trial.geometryVersion);
      const g=still.parse(response.body);
      assert.equal(sameSolution(s,trial,g),true);
      assert.equal(sameSolution(s,s.data.trials[1-i],g),false);
      const tamper=structuredClone(g);
      tamper.data.cameras[0].worldToCamera[0][3]+=1;
      assert.equal(still.safeParse(tamper).success,false);
      assert.equal(g.data.boundaries,null);
    }
  });
