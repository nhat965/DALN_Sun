// Public, privacy-processed footage only. This diagnostic never opens an annotation file.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { seconds } from '../packages/replay2d/core.mjs';
import { dt02Bounds, dt02FrameCount, dt02Scope, dt02Ticks, dt02Timebase } from '../packages/spatial_foundation/dt02_analysis.mjs';

const read = file => JSON.parse(readFileSync(new URL('../' + file, import.meta.url), 'utf8'));
const config = read('configs/research/site03-replay-continuity-1.json');
const reference = read('datasets/manifests/perceive-site03-scenario007.json');
const sha = data => createHash('sha256').update(data).digest('hex');

function run(exe, args) {
  const p = spawnSync(exe, args, { windowsHide: true, encoding: 'utf8', timeout: 120000, maxBuffer: 4 * 1024 * 1024 });
  assert.ok(!p.error && p.status === 0 && !p.stderr.trim(), exe + ' failed to decode, verify installation and media');
  return p.stdout;
}

function checked(root, name, digest, size) {
  const file = path.resolve(root, name);
  assert.ok(file.startsWith(root + path.sep) && realpathSync.native(file) === file);
  const stat = lstatSync(file);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size > 0 && stat.size <= 20_000_000);
  if (size !== undefined) assert.equal(stat.size, size);
  const contents = readFileSync(file);
  assert.equal(sha(contents), digest, 'Unexpected digest for ' + path.basename(name));
  return name.endsWith('.json') ? JSON.parse(contents) : file;
}

function qualify(existing, stage) {
  assert.equal(config.source, 'https://huggingface.co/datasets/prcvlabs/multiview-retail-tracking');
  assert.equal(config.revision, '6cf0e1066653f7efe1d0aae5c49860b19ef9a6e5');
  assert.equal(config.license, 'CC-BY-NC-4.0');
  assert.equal(config.use, 'NON_COMMERCIAL_RESEARCH_ONLY');
  assert.equal(reference.license, config.license);
  assert.ok(config.revision.startsWith(reference.dataset_revision));
  assert.deepEqual([reference.site_id, reference.scene_id, reference.session_id, config.coordinateFrame],
    [dt02Scope.siteId, dt02Scope.sceneId, dt02Scope.sessionId, dt02Scope.coordinateFrame]);
  assert.deepEqual([config.site, config.scene, config.reference, config.secondary],
    [reference.site_id, reference.scene_id, reference.session_id, '006_site03_tracks']);
  assert.equal(reference.timebase.expected_frames, dt02FrameCount);
  assert.equal(config.fps, dt02Timebase.denominator / dt02Timebase.numerator / dt02Ticks);
  assert.equal(reference.timebase.fps, config.fps);
  assert.equal(reference.coordinates.ground_plane, 'z=0');
  assert.equal(reference.coordinates.world_unit, 'metre');
  assert.ok(path.isAbsolute(existing) && path.basename(existing) === 'perceive' &&
    path.isAbsolute(stage) && path.basename(stage) === 'Perceive-Site03');
  const scene = checked(existing, reference.scene_calibration_file, config.sceneSha256);
  assert.equal(scene['scene-key'], config.sceneRevision);
  assert.deepEqual(scene['bcam-keys'], config.order);
  assert.deepEqual(scene['hist-aabb'], dt02Bounds);
  assert.deepEqual(reference.layout.floor_extent_m, dt02Bounds);
  assert.deepEqual(reference.cameras.map(c => c.id), config.order);
  reference.cameras.forEach(({ id, calibration }, i) => {
    // Exactly one publisher binocular file uses a lower-case prefix. Pin that alias along with the bytes.
    const key = config.calibrationAliases[id] ?? id;
    assert.equal(key.toLowerCase(), id.toLowerCase());
    assert.equal(checked(existing, calibration, config.calibration[i])['camera-id'], key);
  });
  return ['reference', 'secondary'].map(role => {
    const session = config[role];
    const locate = (name, expected, bytes) => {
      const local = path.join('testcases', session, name);
      return role === 'secondary' && !existsSync(path.join(existing, local)) ?
        checked(stage, name, expected, bytes) : checked(existing, local, expected, bytes);
    };
    const manifest = locate('manifest.json', config[role + 'Manifest']);
    assert.deepEqual([manifest.type, manifest['scene-key'], manifest.epoch], ['SceneManifest', config.scene, config.epoch]);
    assert.deepEqual(manifest.videos.map(v => v.camera), config.order);
    const videos = manifest.videos.map(({ camera, file, fps, timestamp }, i) => {
      assert.deepEqual([file, fps, timestamp], [camera + '.mp4', config.fps, config.epoch]);
      const digest = role === 'reference' ? reference.cameras[i].sha256 : config.secondarySha256[i];
      return { camera, digest, video: locate(file, digest, role === 'reference' ? undefined : config.secondaryBytes[i]) };
    });
    return { session, videos };
  });
}

function decode({ camera, digest, video }) {
  const result = JSON.parse(run('ffprobe', ['-v', 'error', '-threads', '2', '-select_streams', 'v:0', '-show_entries',
    'stream=width,height,time_base,r_frame_rate,avg_frame_rate,nb_frames,duration_ts,start_pts:frame=pts,best_effort_timestamp',
    '-of', 'json', video]));
  assert.equal(result.streams.length, 1);
  const stream = result.streams[0];
  assert.deepEqual([stream.width, stream.height, stream.time_base, stream.r_frame_rate, stream.avg_frame_rate, stream.start_pts],
    [config.width, config.height, dt02Timebase.numerator + '/' + dt02Timebase.denominator,
      config.fps + '/1', config.fps + '/1', 0]);
  const pts = result.frames.map(f => {
    assert.equal(f.pts, f.best_effort_timestamp);
    assert.ok(Number.isSafeInteger(f.pts));
    return f.pts;
  });
  const output = run('ffmpeg', ['-nostdin', '-v', 'error', '-xerror', '-threads', '2', '-i', video,
    '-map', '0:v:0', '-an', '-fps_mode', 'passthrough', '-f', 'framehash', '-hash', 'sha256', '-']);
  assert.ok(output.includes('#tb 0: 1/' + config.fps));
  const rows = output.trim().split(/\r?\n/).filter(s => !s.startsWith('#'));
  assert.equal(rows.length, pts.length);
  const hashes = rows.map((text, i) => {
    const [, , t, , , hash] = text.split(',').map(s => s.trim());
    assert.equal(Number(t), Math.round(pts[i] / dt02Ticks));
    assert.match(hash, /^[0-9a-f]{64}$/);
    return hash;
  });
  return { camera, digest, declared: Number(stream.nb_frames), slots: stream.duration_ts / dt02Ticks, pts, hashes };
}

// A point lies on the publisher's PTS grid or remains missing. No rounding, interpolation or cross-session alignment.
export function continuity(decoded, expected) {
  assert.ok(Number.isInteger(expected) && expected > 0 && expected <= 10000 && decoded.length > 1);
  assert.equal(new Set(decoded.map(d => d.camera)).size, decoded.length);
  const occupancy = new Uint8Array(expected);
  const tracks = decoded.map(({ camera, digest, declared, slots, pts, hashes }) => {
    assert.equal(pts.length, hashes.length);
    const valid = new Set();
    let duplicate = 0, offGrid = 0, reversed = 0, consecutiveIdentical = 0;
    for (let i = 0; i < pts.length; i++) {
      const frame = pts[i] / dt02Ticks;
      if (i && pts[i - 1] > pts[i]) reversed++;
      if (i && hashes[i - 1] === hashes[i] && pts[i] - pts[i - 1] === dt02Ticks) consecutiveIdentical++;
      if (!Number.isInteger(frame) || frame < 0 || frame >= expected) { offGrid++; continue; }
      if (valid.has(frame)) { duplicate++; continue; }
      valid.add(frame);
      occupancy[frame]++;
    }
    const summary = { camera, sourceSha256: digest, declared, slots, decoded: pts.length, missing: expected - valid.size,
      duplicate, offGrid, reversed, consecutiveIdentical, decodedChain: sha(hashes.join('')) };
    return { valid, summary };
  });
  const all = occupancy.filter(n => n === tracks.length).length;
  const leaveOneOut = tracks.map(({ valid, summary }) => {
    const remaining = occupancy.map((n, i) => n - Number(valid.has(i)));
    return { excluded: summary.camera, synchronizedByMetadataOnly: remaining.filter(n => n === tracks.length - 1).length,
      unobserved: remaining.filter(n => n === 0).length };
  });
  return { slots: expected, completeSlots: all, missingAll: occupancy.filter(n => n === 0).length,
    frameCoverage: all / expected, cameras: tracks.map(t => t.summary), leaveOneOut };
}

function analyze({ session, videos }) {
  const decoded = videos.map(decode);
  // Session 006 has its own on-disk extent. The DT-02 500-frame contract applies only to session 007.
  const primary = session === dt02Scope.sessionId;
  const slots = primary ? dt02FrameCount : Math.max(...decoded.map(c => c.slots));
  const spanSeconds = seconds({ status: 'AVAILABLE', ticks: slots * dt02Ticks, timebase: { ...dt02Timebase, unit: 'second' } });
  return { session, extent: primary ? 'DT02_REFERENCE' : 'MAX_CONTAINER_DURATION', spanSeconds,
    ...continuity(decoded, slots) };
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { existing: { type: 'string' },
    stage: { type: 'string', default: 'D:/SmartStore_Datasets/Perceive-Site03' } } });
  assert.ok(values.existing, 'Specify --existing with the public perceive root');
  const sources = qualify(path.resolve(values.existing), path.resolve(values.stage));
  const versions = ['ffprobe', 'ffmpeg'].map(exe => run(exe, ['-version']).split(/\r?\n/)[0]);
  const sessions = sources.map(analyze);
  console.log(JSON.stringify({ schemaVersion: 'site03.continuity.v1', revision: config.revision, license: config.license,
    use: config.use, attribution: config.attribution, provenance: config.provenance, scene: config.sceneRevision,
    versions, timebase: dt02Timebase, ticks: dt02Ticks, fps: config.fps, sessions,
    limitations: ['Aggregate availability of decoded frames on the anonymized presentation clock only.',
      'No proof of shutter synchronization, physical coverage, trajectory accuracy, or independent behavior evidence.',
      'No annotations, identity, detection, association or business data joined.'] }, null, 2));
}
