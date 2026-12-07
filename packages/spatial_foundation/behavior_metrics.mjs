import { containsPoint } from './geometry.mjs';

export const metricVersion = '1.0.0';
const sum = values => values.reduce((total, value) => total + value, 0);

export function computeBehavior(input, { start, end, cellSize }) {
  const { scope, bounds, coverage, zones, tracks, frames, capabilities } = input;
  const { timebase, ticksPerFrame, maxFrame } = scope;
  if (![start, end].every(Number.isSafeInteger) || start < 0 || end <= start || end > maxFrame || ![.5, 1, 2].includes(cellSize)) {
    throw new RangeError('INVALID_BEHAVIOR_WINDOW_OR_GRID');
  }
  const seconds = ticksPerFrame * timebase.numerator / timebase.denominator;
  const [left, bottom, right, top] = bounds;
  const windowFrames = frames.filter(frame => frame.index >= start && frame.index < end);
  const frameById = new Map(windowFrames.map(frame => [frame.index, frame]));
  if (frameById.size !== windowFrames.length) throw new TypeError('DUPLICATE_BEHAVIOR_SAMPLE');
  const occupied = Array.from({ length: end - start }, (_, offset) => {
    const frame = frameById.get(start + offset);
    return { frame: start + offset, count: frame?.processed ? 0 : null, detections: frame?.processed ? frame.detections ?? null : null };
  });
  const zoneCounts = zones.map(zone => ({ id: zone.id, label: zone.label, validSamples: 0, observedSeconds: 0,
    visits: [], latestCount: occupied.at(-1).count }));
  const byZone = new Map(zoneCounts.map(zone => [zone.id, zone]));
  const zoneAt = position => zones.find(zone => containsPoint(position, zone.polygon))?.id ?? null;
  const pair = (a, b) => Boolean(a && b && b.frame === a.frame + 1 && a.segment === b.segment);
  const isMapped = point => Boolean(point?.valid);
  const isProjectionReject = point => point?.mappingStatus !== undefined && !['VALID', 'NO_OBSERVATION'].includes(point.mappingStatus);
  const cells = new Map(), flows = new Map(), fragments = [], intervalStarts = new Set(), observedFrames = new Set(), ids = new Set();
  let observed = 0, missing = 0, terminated = 0, mapped = 0, rejected = 0, eligiblePairs = 0, rawPairs = 0, sameZonePairs = 0;
  let crossZonePairs = 0, gapPairs = 0, transitionEligiblePairs = 0, invalidRecordPairs = 0, outOfZonesPairs = 0;

  function collectHeat(position) {
    const [x, y] = position;
    const ix = Math.min(Math.ceil((right - left) / cellSize) - 1, Math.floor((x - left) / cellSize));
    const iy = Math.min(Math.ceil((top - bottom) / cellSize) - 1, Math.floor((y - bottom) / cellSize));
    const key = `${ix},${iy}`;
    if (!cells.has(key)) cells.set(key, { x: left + ix * cellSize, y: bottom + iy * cellSize, pairs: 0 });
    cells.get(key).pairs++;
  }

  function boundary(point, neighbor, edge, sides) {
    if (point.frame === edge) return 'WINDOW';
    if (neighbor && Math.abs(neighbor.frame - point.frame) !== 1) return 'GAP';
    if (isProjectionReject(neighbor)) return 'COVERAGE_OR_PROJECTION';
    if (neighbor?.state === 'TERMINATED') return 'TERMINATED';
    if (pair(...sides) && isMapped(neighbor) && neighbor.zoneId !== point.zoneId) return 'ZONE_CHANGE';
    return neighbor ? 'GAP' : 'UNKNOWN';
  }

  for (const track of tracks) {
    if (ids.has(track.id)) throw new TypeError('DUPLICATE_BEHAVIOR_TRACK');
    ids.add(track.id);
    let previousFrame = -1;
    const points = track.points.filter(point => point.frame >= start && point.frame < end).map(point => {
      if (point.frame <= previousFrame || !frameById.get(point.frame)?.processed) throw new TypeError('INVALID_BEHAVIOR_FRAME_LINEAGE');
      previousFrame = point.frame;
      const reject = isProjectionReject(point);
      const raw = point.state === 'OBSERVED' || reject;
      const xy = Array.isArray(point.position) ? point.position.slice(0, 2) : [];
      const [x, y] = xy;
      const valid = point.state === 'OBSERVED' && !reject && x >= left && x <= right && y >= bottom && y <= top &&
        containsPoint(xy, coverage);
      if (point.state === 'OBSERVED' && !valid) throw new TypeError('INVALID_BEHAVIOR_POSITION');
      if (raw) { observed++; observedFrames.add(point.frame); }
      else if (point.state === 'MISSING') missing++;
      else if (point.state === 'TERMINATED') terminated++;
      else throw new TypeError('INVALID_BEHAVIOR_STATE');
      if (reject) rejected++;
      const zoneId = valid ? zoneAt(point.position.slice(0, 2)) : null;
      if (valid) {
        mapped++;
        occupied[point.frame - start].count++;
        if (zoneId) {
          const zone = byZone.get(zoneId);
          zone.validSamples++;
          if (point.frame === end - 1) zone.latestCount++;
        }
      }
      return { ...point, raw, valid, zoneId };
    });
    let visit, fragment;
    for (const [index, point] of points.entries()) {
      const before = points[index - 1], after = points[index + 1];
      const contiguous = pair(before, point);
      const span = contiguous && isMapped(before) && point.valid;
      if (before) {
        if (!contiguous) gapPairs++;
        else {
          if (before.raw && point.raw) rawPairs++;
          if (!span) invalidRecordPairs++;
        }
      }
      if (span) {
        eligiblePairs++;
        intervalStarts.add(before.frame);
        collectHeat(before.position);
        if (before.zoneId && point.zoneId) {
          transitionEligiblePairs++;
          if (before.zoneId === point.zoneId) sameZonePairs++;
          else {
            crossZonePairs++;
            const key = `${before.zoneId}/${point.zoneId}`;
            if (!flows.has(key)) flows.set(key, { from: before.zoneId, to: point.zoneId, count: 0 });
            flows.get(key).count++;
          }
        } else outOfZonesPairs++;
      }

      if (!point.valid) { fragment = undefined; visit = undefined; continue; }
      const xy = point.position.slice(0, 2);
      if (!span) {
        fragment = { id: `${track.id}/${point.frame}`, trackId: track.id, startFrame: point.frame, endFrame: point.frame,
          projectedMetres: 0, seconds: 0, points: [], zoneSequence: [] };
        fragments.push(fragment);
      } else {
        fragment.projectedMetres += Math.hypot(xy[0] - before.position[0], xy[1] - before.position[1]);
        fragment.seconds = (point.frame - fragment.startFrame) * seconds;
        fragment.endFrame = point.frame;
      }
      fragment.points.push(xy);
      if (!span || before.zoneId !== point.zoneId) fragment.zoneSequence.push(point.zoneId);

      if (!point.zoneId) { visit = undefined; continue; }
      if (!span || before.zoneId !== point.zoneId) {
        visit = { trackId: track.id, startFrame: point.frame, endFrame: point.frame, seconds: 0,
          left: boundary(point, before, start, [before, point]), right: null, complete: false };
        byZone.get(point.zoneId).visits.push(visit);
      }
      visit.endFrame = point.frame;
      visit.seconds = (point.frame - visit.startFrame) * seconds;
      if (!pair(point, after) || !isMapped(after) || after.zoneId !== point.zoneId) {
        visit.right = boundary(point, after, end - 1, [point, after]);
        visit.complete = visit.seconds > 0 && visit.left === 'ZONE_CHANGE' && visit.right === 'ZONE_CHANGE';
      }
    }
  }

  for (const zone of zoneCounts) {
    zone.observedSeconds = sum(zone.visits.map(visit => visit.seconds));
    zone.completeVisits = zone.visits.filter(visit => visit.complete).length;
    zone.censoredVisits = zone.visits.length - zone.completeVisits;
    zone.positiveVisits = zone.visits.filter(visit => visit.seconds > 0).length;
    zone.meanObservedFragmentSeconds = zone.positiveVisits ? zone.observedSeconds / zone.positiveVisits : null;
  }
  const heatCells = [...cells.values()].map(({ x, y, pairs }) => ({ x, y, seconds: pairs * seconds }));
  const counts = occupied.map(frame => frame.count).filter(count => count !== null);
  const numerator = sum(counts);
  const detectionsKnown = occupied.filter(frame => frame.detections !== null);
  const { arrivalSeconds, ...footfall } = capabilities.footfall;

  return { status: counts.length ? 'AVAILABLE' : 'NO_PROCESSED_FRAMES', schemaVersion: 1, metricVersion, scope,
    window: { start, end, startTicks: start * ticksPerFrame, endTicks: end * ticksPerFrame, seconds: (end - start) * seconds },
    map: { bounds, coverage, zones, verticalAxis: scope.verticalAxis, imageUrl: input.imageUrl ?? null },
    quality: { expectedFrames: end - start, availableFrames: frameById.size, processedFrames: counts.length,
      unavailableFrames: end - start - frameById.size, unprocessedFrames: frameById.size - counts.length,
      framesWithObservations: observedFrames.size, framesWithoutObservations: counts.length - observedFrames.size,
      detectionFrames: detectionsKnown.length ? detectionsKnown.filter(frame => frame.detections > 0).length : null,
      emptyDetectionFrames: detectionsKnown.length ? detectionsKnown.filter(frame => frame.detections === 0).length : null,
      observed, missing, terminated, mapped, rejected, eligiblePairs, rawPairs, rejectedRawPairs: rawPairs - eligiblePairs,
      coveredTimelinePairs: intervalStarts.size, unknownTimelinePairs: end - start - 1 - intervalStarts.size,
      gapPairs, invalidRecordPairs, fragments: fragments.length },
    occupancy: { series: occupied, current: occupied.at(-1).count, peak: counts.length ? Math.max(...counts) : null,
      mean: counts.length ? numerator / counts.length : null, numerator, denominator: counts.length, weighting: 'EQUAL_PROCESSED_SAMPLES' },
    heatmap: { cellSize, cells: heatCells, max: Math.max(0, ...heatCells.map(cell => cell.seconds)), unit: 'track-second',
      seconds: eligiblePairs * seconds, excludedRawSeconds: (rawPairs - eligiblePairs) * seconds,
      assignment: 'START_POINT', normalization: 'WINDOW_MAX_DISPLAY_ONLY' },
    dwell: { zones: zoneCounts, seconds: sameZonePairs * seconds, sameZonePairs, crossZonePairs, outOfZonesPairs },
    transitions: { edges: [...flows.values()], count: crossZonePairs, denominator: transitionEligiblePairs, unknown: gapPairs + invalidRecordPairs + outOfZonesPairs },
    fragments, capabilities: { ...capabilities, footfall: { ...footfall, arrivals: arrivalSeconds?.filter(time => time >= start && time < end).length ?? null } } };
}
