import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { streamStudioInference } from '../packages/spatial_foundation/studio_inference.mjs';

const dataRoot = process.env.SMARTSTORE_STUDIO_TEST_ROOT;
const videoPath = dataRoot && path.join(dataRoot,
  'reports/generated/dt-01/2026-12-08-site03/site03-C0001056_v2-sensor0.mp4');

test('rejects a live source before touching media or tools', async () => {
  let status;
  const response = { writeHead(value) { status = value; }, end() {} };
  await streamStudioInference({ request: { method: 'POST' }, response, store: { id: 'test-store', revision: 1 },
    camera: { id: 'test-camera', sourceType: 'webcam' } });
  assert.equal(status, 422);
});

test('actual Studio MP4 NDJSON remains frame-exact and uncalibrated under mismatched binding', { skip: !dataRoot },
  async () => {
    const bytes = readFileSync(videoPath);
    const sha = createHash('sha256').update(bytes).digest('hex');
    assert.equal(sha, '7a98c55f9029b80924f8f23339c6d416d186f3e8e65479afeb3380dd2cd22da0');
    const store = { id: 'test-store', revision: 2, design: { bounds: [-5, -5, 50, 50], objects: [] } };
    const camera = { id: 'test-camera', sourceType: 'local-file', width: 896, height: 672, fps: 15,
      video: { sha256: sha, width: 896, height: 672, fps: 15, bytes: bytes.length },
      reference: { sha256: '1'.repeat(64) },
      calibration: { schemaVersion: 1, method: 'GROUND_HOMOGRAPHY', revision: 1, width: 896, height: 672,
        videoSha256: '2'.repeat(64), referenceSha256: '1'.repeat(64), imageToWorld: [1,0,0,0,1,0,0,0,1],
        coveragePolygon: [[0,0],[50,0],[50,50],[0,50]] },
    };
    const server = createServer((request, response) => streamStudioInference({
      request, response, dataRoot, store, camera, videoPath, maxFrames: 20,
    }));
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const response = await fetch('http://127.0.0.1:' + server.address().port, { method: 'POST' });
      assert.equal(response.status, 200);
      const [start, ...rows] = (await response.text()).trim().split('\n').map(line => JSON.parse(line));
      const end = rows.pop();
      assert.equal(start.projectionStatus, 'UNCALIBRATED');
      assert.deepEqual(start.timebase, { numerator: 1, denominator: 15360 });
      assert.equal(rows.length, 20);
      for (const [index, frame] of rows.entries()) {
        assert.equal(frame.type, 'frame');
        assert.equal(frame.index, index);
        assert.equal(frame.pts, index * 1024);
        assert.equal(frame.timestampSeconds, index / 15);
        assert.equal(frame.storeId, 'test-store');
        assert.equal(frame.cameraId, 'test-camera');
        assert.equal(frame.revision, 2);
        assert.equal(frame.runId, start.runId);
        assert.equal(frame.calibrationRevision, null);
        assert.equal(Buffer.from(frame.jpegBase64, 'base64').readUInt16BE(0), 0xffd8);
        for (const box of frame.boxes) {
          assert.equal(box.floorPoint, null);
          assert.deepEqual(box.footpoint, [(box.xyxy[0] + box.xyxy[2]) / 2, box.xyxy[3]]);
          if (box.localId) assert.ok(box.localId.startsWith('test-store:test-camera:' + start.runId + ':'));
        }
      }
      assert.equal(end.type, 'end');
      assert.equal(end.frames, 20);
      assert.equal(end.detections, 17);
      assert.equal(end.projected, 0);
      assert.equal(end.droppedFrames, 0);
      assert.deepEqual(end.heatmap, { cellSize: 0.5, seconds: 0, cells: [] });
    } finally {
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });
