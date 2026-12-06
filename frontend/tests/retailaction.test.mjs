import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  channelEvents, encodedTime, filterSamples, frameIndex, frameProgress, intervalContains, mediaPath,
} from '../src/retailaction/review.ts';

const view = {frames: 32, timestamp_status: 'count_match', pose_status: 'present'};
const samples = [
  {sample_id: '000000', split: 'validation', classes: ['take'], event_count: 1, views: {rank0: view, rank1: view}},
  {sample_id: '000010', split: 'validation', classes: ['put', 'touch'], event_count: 2,
    views: {rank0: {...view, timestamp_status: 'count_mismatch'}, rank1: view}},
  {sample_id: '000109', split: 'validation', classes: [], event_count: 0,
    views: {rank0: {...view, frames: null, pose_status: 'missing'}, rank1: view}},
];

test('filters sample identifiers and class labels without inventing IDs or conflating missing with no action', () => {
  assert.deepEqual(filterSamples(samples, ' 00001 ', 'touch').map(row => row.sample_id), ['000010']);
  assert.deepEqual(filterSamples(samples, '', 'none').map(row => row.sample_id), ['000109']);
  assert.deepEqual(filterSamples(samples, '', 'missing').map(row => row.sample_id), ['000010', '000109']);
  assert.deepEqual(filterSamples(samples, 'not-a-sample', 'all'), []);
});

test('never passes annotation records into the prediction channel', () => {
  const label = {source_type: 'ANNOTATION', event_id: 'label'};
  const prediction = {source_type: 'PREDICTION', event_id: 'pred'};
  const records = {status: 'AVAILABLE', events: [label, prediction]};
  assert.deepEqual(channelEvents('annotation', records), [label]);
  assert.deepEqual(channelEvents('prediction', records), [prediction]);
  assert.deepEqual(channelEvents('prediction', {...records, status: 'NOT_EVALUATED'}), []);
  assert.deepEqual(channelEvents('prediction', {...records, events: [label]}), []);
});

test('plays only the media path bound to the displayed original validation sample and rank', () => {
  assert.equal(mediaPath('/retailaction/media/validation/000000/rank0_video.mp4', '000000', 'rank0'),
    '/retailaction/media/validation/000000/rank0_video.mp4');
  assert.equal(mediaPath('/retailaction/media/validation/000000/rank1_video.mp4', '000000', 'rank0'), null);
  assert.equal(mediaPath('/retailaction/media/test/000000/rank0_video.mp4', '000000', 'rank0'), null);
  assert.equal(mediaPath('/retailaction/media/validation/000001/rank0_video.mp4', '000000', 'rank0'), null);
  assert.equal(mediaPath('https://example.org/video.mp4', '000000', 'rank0'), null);
});

test('normalized stepping traverses every encoded frame of a clip longer than 32 frames', () => {
  const count = 63;
  let progress = 0;
  for (let frame = 1; frame < count; frame++) {
    progress = frameProgress(progress, count, 1);
    assert.equal(frameIndex(progress, count), frame);
  }
  assert.equal(frameProgress(progress, count, 1), progress);
  const previous = frameProgress(progress, count, -1);
  assert.equal(frameIndex(previous, count), count - 2);
  assert.equal(frameIndex(1, 9), 8);
});

test('encoded video seek uses each view duration and clamps the last frame', () => {
  assert.equal(encodedTime(.5, 8, 48), 4);
  assert.equal(encodedTime(.5, 4, 24), 2);
  assert.ok(encodedTime(1, 8, 48) < 8);
  assert.equal(encodedTime(.5, Number.NaN, 9), null);
  assert.equal(encodedTime(.5, 8, 0), null);
});

test('a contact interval is visible only in range and never for a clip-only prediction', () => {
  const interval = {state: 'AVAILABLE', start: .2, end: .4, unit: 'normalized_raw'};
  assert.equal(intervalContains(interval, .199), false);
  assert.equal(intervalContains(interval, .2), true);
  assert.equal(intervalContains(interval, .4), false);
  assert.equal(intervalContains({state: 'NOT_PREDICTED', start: null, end: null}, .3), false);
});
