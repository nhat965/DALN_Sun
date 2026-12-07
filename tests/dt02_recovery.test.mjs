
import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createRetailProductServer } from '../packages/retail_dashboard/server.mjs';

async function withApp(root, options, run) {
  const server = createRetailProductServer(root,{ dt02: options });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    await run((path, init) => fetch('http://127.0.0.1:' + server.address().port + path,init));
  } finally { await new Promise(resolve => server.close(resolve)); }
}

test('Recovery camera routes remain unavailable when no qualified Site03 bundle is configured', async () => {
  await withApp(process.cwd(),{},async request => {
    assert.equal((await request('/twin/recovery-stream.ndjson?cameraId=C0001056_v2')).status,503);
    assert.equal((await request('/twin/recovery-stream.ndjson?cameraId=unknown')).status,422);
    assert.equal((await request('/twin/recovery-inspect.json',{ method:'POST' })).status,503);
    assert.equal((await request('/product/overview.json')).status,200);
  });
});

const bundle = process.env.SMARTSTORE_DT02_TEST_BUNDLE;
const root = process.env.SMARTSTORE_RECOVERY_DATA_ROOT;
test('actual Site03 inspection and incremental file inference preserve source frame, coordinates and bounded scope',
  { skip: !(bundle && root), timeout:65_000 }, async () => {
    await withApp(root,{ bundle, python:process.env.SMARTSTORE_PYTHON },async request => {
      const model = await (await request('/twin/dt02.json')).json();
      assert.equal(model.status,'AVAILABLE');
      const objects = model.geometry.objects.map(({id,coordinates,heightMetres,analysisQualified}) =>
        ({id,coordinates,heightMetres,analysisQualified}));
      const inspect = options => request('/twin/recovery-inspect.json',{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(options),
      });
      const response = await inspect({ cameraId:'C0001056_v2',sourceFrame:45,objects,landmarks:[
        { id:'floor-test',world:[-2,3,0],observed:[200,300] },
      ] });
      const inspection = await response.json();
      assert.equal(response.status,200,JSON.stringify(inspection));
      assert.equal(inspection.pts,46080);
      assert.equal(inspection.native.width,896);
      assert.equal(inspection.rectified.width,640);
      assert.ok(inspection.rectified.quality.validPixels > 100_000);
      assert.ok(inspection.rectified.quality.maxInversionResidualPixels <= .05);
      assert.ok(inspection.objects.some(object => object.edges.some(edge => edge.native.length)));
      assert.equal(inspection.pose.forward.length,3);
      for (const photo of [inspection.native,inspection.rectified]) {
        const source = await request(photo.url);
        assert.equal(source.headers.get('content-type'),'image/jpeg');
        assert.deepEqual([...new Uint8Array(await source.arrayBuffer()).slice(0,2)],[255,216]);
      }
      assert.equal((await inspect({ cameraId:'C0001053_v5',sourceFrame:0,objects })).status,422);

      const t0 = performance.now();
      const stream = await request('/twin/recovery-stream.ndjson?cameraId=C0001056_v2');
      assert.equal(stream.status,200);
      let buffer = '', frameCount = 0, firstFrameMs, first, last;
      const decoder = new TextDecoder();
      for await (const bytes of stream.body) {
        buffer += decoder.decode(bytes,{stream:true});
        let newline = buffer.indexOf('\n');
        while (newline >= 0) {
          const row = JSON.parse(buffer.slice(0,newline));
          buffer = buffer.slice(newline+1);
          if (row.type === 'start') first = row;
          else if (row.type === 'end') last = row;
          else {
            assert.equal(row.type,'frame',JSON.stringify(row).slice(0,500));
            assert.equal(row.index,frameCount);
            assert.equal(row.pts,1024*frameCount);
            assert.ok(row.jpegBase64.startsWith('/9j/'));
            if (frameCount === 0) firstFrameMs = performance.now()-t0;
            frameCount++;
          }
          newline = buffer.indexOf('\n');
        }
      }
      assert.equal(buffer,'');
      assert.equal(first.mode,'FILE_STREAM_INFERENCE');
      assert.equal(last.frames,150);
      assert.equal(frameCount,last.frames);
      assert.equal(last.droppedFrames,0);
      assert.ok(last.detections > 0 && last.projected > 0);
      assert.ok(firstFrameMs < last.elapsedMs);
      console.log(JSON.stringify({ inspection:{quality:inspection.rectified.quality,pose:inspection.pose,
        objects:inspection.objects.length,sample:inspection.landmarks[0]},
      continuous:{firstFrameMs,...last},memory:process.memoryUsage() }));
    });
  });
