const svgNamespace = 'http://www.w3.org/2000/svg';
const statuses = {
  PROCESSED_DETECTIONS: 'Processed detections',
  PROCESSED_EMPTY: 'Processed empty',
  FAILED: 'Failed',
  UNPROCESSED: 'Unprocessed',
  UNAVAILABLE: 'Unavailable',
};

const policyLabels = {
  B_IMAGE_CLIPPED: 'Primary · clipped GT',
  A_RAW_GT_SAME_PREDICTIONS: 'Sensitivity · raw GT',
};
const percent = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 2 });
const number = new Intl.NumberFormat('en');

function updateEvaluation(evaluation, cameraId) {
  const body = document.getElementById('evaluation-rows');
  const renderRow = (label, scores) => {
    const tr = document.createElement('tr');
    const th = document.createElement('th');
    th.scope = 'row';
    th.textContent = label;
    tr.append(th);
    const coverage = document.createElement('td');
    coverage.textContent = `${number.format(scores.eligible)}/${number.format(scores.total)}`;
    tr.append(coverage);
    for (const key of ['ap50', 'ap50_95', 'precision', 'recall', 'f1']) {
      const td = document.createElement('td');
      td.textContent = percent.format(scores[key]);
      tr.append(td);
    }
    for (const key of ['tp', 'fp', 'fn']) {
      const td = document.createElement('td');
      td.textContent = number.format(scores[key]);
      tr.append(td);
    }
    return tr;
  };
  body.replaceChildren(...evaluation.policies.flatMap(policy => [
    renderRow(`Pooled · ${policyLabels[policy.id]}`, policy.pooled),
    renderRow(`${cameraId} · ${policyLabels[policy.id]}`, policy.cameras[cameraId]),
  ]));
}

function polygon(ctx, points, fill) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function drawScene(width, height, alternateAngle) {
  const scene = document.createElement('canvas');
  scene.width = width;
  scene.height = height;
  const ctx = scene.getContext('2d', { alpha: false });
  const vanishingX = alternateAngle ? 1040 : 940;
  const wall = ctx.createLinearGradient(0, 0, 0, 570);
  wall.addColorStop(0, '#25352d');
  wall.addColorStop(1, '#839386');
  ctx.fillStyle = wall;
  ctx.fillRect(0, 0, width, height);

  const floor = ctx.createLinearGradient(0, 340, 0, height);
  floor.addColorStop(0, '#66746a');
  floor.addColorStop(1, '#a2aba0');
  ctx.fillStyle = floor;
  ctx.fillRect(0, 345, width, height - 345);
  ctx.beginPath();
  for (let x = -850; x <= 2900; x += 260) {
    ctx.moveTo(vanishingX + (x - vanishingX) * .08, 345);
    ctx.lineTo(x, height);
  }
  for (const depth of [369, 408, 462, 544, 668, 850, 1060]) {
    ctx.moveTo(0, depth);
    ctx.lineTo(width, depth);
  }
  ctx.strokeStyle = '#57685c';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#526358';
  ctx.fillRect(vanishingX - 265, 174, 530, 168);
  ctx.fillStyle = '#a5b6a9';
  ctx.fillRect(vanishingX - 174, 202, 348, 117);
  ctx.fillStyle = '#496357';
  ctx.fillRect(vanishingX - 90, 229, 180, 90);
  ctx.fillStyle = '#b1bfac';
  ctx.fillRect(vanishingX - 2, 229, 4, 90);

  for (const offset of [-305, 0, 305]) {
    polygon(ctx, [
      [vanishingX + offset - 140, 32], [vanishingX + offset + 95, 32],
      [vanishingX + offset * .55 + 48, 118], [vanishingX + offset * .55 - 64, 118],
    ], '#b7c7b9');
  }

  const productColors = ['#a49468', '#5e766c', '#849a92', '#c1ae82', '#96796d', '#8ca08d'];
  for (const side of [-1, 1]) {
    const shelf = x => side < 0 ? x : width - x;
    const near = side < 0 ? 386 : 378;
    const far = side < 0 ? (alternateAngle ? 826 : 746) : (alternateAngle ? 700 : 760);
    const shelfLine = (nearY, farY) => [[shelf(near), nearY], [shelf(far), farY]];
    polygon(ctx, [
      ...shelfLine(143, 256), ...shelfLine(923, 507).reverse(),
    ], '#293c32');
    polygon(ctx, [
      [shelf(0), 65], [shelf(near), 143], [shelf(near), 923], [shelf(0), 1030],
    ], '#4a5b4f');

    for (let row = 0; row < 5; row++) {
      const nearY = 265 + row * 151;
      const farY = 286 + row * 49;
      const [start, end] = shelfLine(nearY, farY);
      for (let item = 0; item < 12; item++) {
        const t = item / 12;
        const x = start[0] + (end[0] - start[0]) * t;
        const y = start[1] + (end[1] - start[1]) * t;
        const w = 31 - 12 * t;
        const h = (57 + (item % 3) * 14) * (1 - .62 * t);
        ctx.fillStyle = productColors[(row * 3 + item + (side === 1 ? 2 : 0)) % productColors.length];
        ctx.fillRect(side < 0 ? x : x - w, y - h, w, h);
        ctx.fillStyle = '#c2c7ad';
        ctx.fillRect(side < 0 ? x + 3 : x - w + 3, y - h * .65, w - 6, 4);
      }
      polygon(ctx, [start, end, [end[0], end[1] + 9], [start[0], start[1] + 16]], '#819185');
    }
    ctx.fillStyle = '#283e34';
    ctx.fillRect(shelf(near) - 7, 143, 14, 780);
  }

  return scene;
}

function drawSubject(ctx, [left, top, right, bottom], alternate) {
  ctx.save();
  ctx.translate(left, top);
  ctx.scale((right - left) / 100, (bottom - top) / 200);
  ctx.fillStyle = '#506057';
  ctx.beginPath();
  ctx.ellipse(50, 192, 43, 7, 0, 0, Math.PI * 2);
  ctx.fill();
  polygon(ctx, [[29, 108], [70, 108], [74, 191], [55, 191], [49, 140], [43, 191], [24, 191]], '#253d39');
  polygon(ctx, [[28, 47], [72, 47], [91, 110], [78, 116], [69, 84], [72, 122], [27, 122], [31, 84], [20, 116], [8, 110]],
    alternate ? '#a67555' : '#527e72');
  ctx.fillStyle = '#c5a080';
  ctx.beginPath();
  ctx.ellipse(50, 27, 15, 17, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function startReplay(bundle) {
  const element = id => document.getElementById(id);
  const cameraSelect = element('camera');
  const seek = element('seek');
  const play = element('play');
  const back = element('back');
  const next = element('next');
  const canvas = element('image');
  const video = element('source-video');
  const overlay = element('overlay');
  const coverage = element('coverage');
  const backdrop = element('backdrop');
  const layer = element('layer');
  const confidence = element('confidence');
  const { width, height, color_model: colorModel } = bundle.image;
  const experiment = bundle.evidence_class === 'MODEL_PREDICTION';
  const cadence = bundle.nominal_playback_hz;
  const setText = (id, value) => {
    const node = element(id);
    if (node.textContent !== value) node.textContent = value;
  };
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Canvas 2D is unavailable.');
  canvas.width = width;
  canvas.height = height;
  overlay.setAttribute('viewBox', `0 0 ${width} ${height}`);
  let imageLabel = `Mono ${colorModel}`;
  if (experiment) imageLabel = bundle.cameras.some(camera => camera.video_path) ? 'Mono video' : 'Box-only replay';
  setText('image-format', `${imageLabel} · ${width} × ${height}`);
  setText('cadence', `${cadence} Hz nominal`);
  setText('provenance', experiment ? 'Model predictions · synthetic source' : bundle.provenance);
  setText('scientific-status', bundle.scientific_accuracy_status);
  setText('sync-status', bundle.physical_synchronization_status);

  if (experiment) {
    setText('mode-label', 'Scene041 · FULL-02');
    setText('intro-copy', 'Stored person detections on synthetic Scene041. Detection counts are not unique people.');
    canvas.setAttribute('aria-label', 'Source-frame coordinate canvas with prediction boxes');
    const { eligible_frames: eligible, processed_frames: total, gt_boxes: gt } = bundle.evaluation;
    setText('evaluation-denominator', `${number.format(eligible)} of ${number.format(total)} frames with annotations · ${number.format(gt)} supplied GT boxes`);
    element('evaluation').hidden = false;
    element('experiment-controls').hidden = false;
    layer.disabled = !bundle.ground_truth_available;
    confidence.hidden = false;
  }
  const cameras = new Map(bundle.cameras.map((camera, index) => [
    camera.binding.camera_id,
    { ...camera, scene: experiment ? null : drawScene(width, height, index === 1) },
  ]));
  for (const [index, cameraId] of [...cameras.keys()].entries()) {
    cameraSelect.add(new Option(experiment ? cameraId : `Camera ${String.fromCharCode(65 + index)}`, cameraId));
  }

  let camera;
  let index;
  let playerRequest = null;
  let wantedBackdrop = 'video';
  let videoRequest = null;
  let videoGeneration = 0;
  let videoTimeout;
  let pendingFrame = null;
  let confirmedFrame = null;
  let restartAfterSeek = false;
  const videoCapable = typeof video.requestVideoFrameCallback === 'function';

  function confidenceList(boxes) {
    if (!experiment || !confidence.open) return;
    const items = boxes.map((box, i) => {
      const item = document.createElement('li');
      item.textContent = box.score === null || box.score === undefined
        ? `Detection ${i + 1}: score unavailable`
        : `Detection ${i + 1}: ${percent.format(box.score)}`;
      return item;
    });
    if (!items.length) items.push(Object.assign(document.createElement('li'), { textContent: 'No detections on this frame.' }));
    element('confidence-list').replaceChildren(...items);
  }

  function render() {
    const frame = camera.frames[index];
    const { status, boxes, reason } = frame.observation;
    const { ticks, timebase } = frame.timestamp;
    const ptsSeconds = ticks * timebase.numerator / timebase.denominator;
    if (!video.hidden && (confirmedFrame !== index || pendingFrame !== null)) {
      overlay.replaceChildren();
      return;
    }
    if (experiment && video.hidden) {
      ctx.fillStyle = '#172720';
      ctx.fillRect(0, 0, width, height);
    } else if (!experiment) {
      ctx.drawImage(camera.scene, 0, 0);
    }
    const visible = [];
    if (!experiment || layer.value !== 'ground-truth') {
      visible.push(...(boxes ?? []).map(box => ({ ...box, type: 'prediction' })));
    }
    if (experiment && layer.value !== 'prediction') {
      visible.push(...(frame.ground_truth?.boxes ?? []).map(box => ({ ...box, type: 'ground-truth' })));
    }
    const rectangles = visible.map(({ values, type }, boxIndex) => {
      if (!experiment) drawSubject(ctx, values, boxIndex === 1);
      const [x0, y0, x1, y1] = values;
      const rectangle = document.createElementNS(svgNamespace, 'rect');
      rectangle.dataset.layer = type;
      for (const [key, value] of Object.entries({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 })) {
        rectangle.setAttribute(key, value);
      }
      return rectangle;
    });
    overlay.replaceChildren(...rectangles);
    overlay.dataset.sourceFrame = String(frame.source_frame_index);
    seek.value = frame.source_frame_index;
    seek.setAttribute('aria-valuetext', `Frame ${frame.source_frame_index}`);
    back.disabled = index === 0;
    next.disabled = index === camera.frames.length - 1;
    setText('source-frame', String(frame.source_frame_index));
    setText('source-pts', `${ptsSeconds.toFixed(6)} s`);
    setText('pts-timebase', `${ticks} × ${timebase.numerator}/${timebase.denominator} s`);
    const label = element('observation-status');
    label.dataset.status = status;
    setText('observation-status', statuses[status]);
    setText('observation-detail', reason ?? `${boxes.length} ${experiment ? 'predicted detections' : 'fixture boxes'} on this frame.`);
    if (experiment) {
      const annotation = frame.ground_truth;
      const note = element('annotation-note');
      note.hidden = false;
      note.textContent = annotation?.available
        ? `${annotation.boxes.length} supplied GT boxes · green predictions · dashed amber GT`
        : annotation ? 'Annotations unavailable for this frame.' : 'Verified ground-truth inputs unavailable.';
      confidenceList(boxes ?? []);
    }
  }

  function pause() {
    cancelAnimationFrame(playerRequest);
    playerRequest = null;
    video.pause();
    play.textContent = 'Play';
  }

  function videoFallback(message) {
    pause();
    videoGeneration++;
    clearTimeout(videoTimeout);
    if (videoRequest !== null) video.cancelVideoFrameCallback(videoRequest);
    videoRequest = null;
    pendingFrame = null;
    confirmedFrame = null;
    video.hidden = true;
    video.removeAttribute('src');
    video.load();
    canvas.hidden = false;
    backdrop.value = 'boxes';
    play.disabled = false;
    setText('camera-stamp', message);
    render();
  }

  function startVideo() {
    const generation = videoGeneration;
    play.textContent = 'Pause';
    requestVideoFrame();
    video.play().catch(error => {
      if (generation === videoGeneration && error.name !== 'AbortError') videoFallback('Video unavailable · Box-only');
    });
  }

  function requestVideoFrame() {
    if (videoRequest !== null || video.hidden) return;
    const generation = videoGeneration;
    videoRequest = video.requestVideoFrameCallback((_, details) => {
      if (generation !== videoGeneration) return;
      videoRequest = null;
      const ticks = details.mediaTime * 15360;
      const target = Math.round(ticks / 512);
      const frame = camera.frames[target];
      if (!frame || Math.abs(frame.timestamp.ticks - ticks) > 1 ||
          details.width !== width || details.height !== height) {
        confirmedFrame = null;
        overlay.replaceChildren();
        delete overlay.dataset.sourceFrame;
        if (target > camera.frames.length - 1) seekVideo(camera.frames.length - 1);
      } else if (pendingFrame === null || pendingFrame === target) {
        clearTimeout(videoTimeout);
        pendingFrame = null;
        confirmedFrame = index = target;
        play.disabled = false;
        setText('camera-stamp', `${camera.binding.camera_id} · Source video`);
        render();
        if (index === camera.frames.length - 1) pause();
        if (restartAfterSeek) {
          restartAfterSeek = false;
          startVideo();
        }
      }
      if (pendingFrame !== null || !video.paused) requestVideoFrame();
    });
  }

  function seekVideo(target) {
    pause();
    index = pendingFrame = target;
    confirmedFrame = null;
    overlay.replaceChildren();
    delete overlay.dataset.sourceFrame;
    play.disabled = true;
    setText('camera-stamp', `${camera.binding.camera_id} · Verifying frame ${target}`);
    clearTimeout(videoTimeout);
    videoTimeout = setTimeout(() => videoFallback('Frame confirmation unavailable · Box-only'), 7000);
    requestVideoFrame();
    if (video.readyState >= 1) {
      // Seek inside the presentation interval and wait for the decoded frame callback.
      video.currentTime = (camera.frames[target].timestamp.ticks + 128) / 15360;
    }
  }

  function selectBackdrop() {
    if (!experiment) {
      render();
      return;
    }
    const canShowVideo = camera.video_path && videoCapable;
    backdrop.options[0].disabled = !canShowVideo;
    if (wantedBackdrop !== 'video' || !canShowVideo) {
      videoFallback(canShowVideo ? `${camera.binding.camera_id} · Box-only` : 'Verified video unavailable · Box-only');
      return;
    }
    videoGeneration++;
    if (videoRequest !== null) video.cancelVideoFrameCallback(videoRequest);
    videoRequest = null;
    restartAfterSeek = false;
    backdrop.value = 'video';
    video.hidden = false;
    canvas.hidden = true;
    const source = new URL(camera.video_path, location.href).href;
    if (video.src !== source) video.src = source;
    seekVideo(index);
  }

  function selectCamera() {
    pause();
    camera = cameras.get(cameraSelect.value);
    index = 0;
    const first = camera.frames[0].source_frame_index;
    const last = camera.frames.at(-1).source_frame_index;
    seek.min = first;
    seek.max = last;
    setText('first-frame', String(first));
    setText('last-frame', String(last));
    setText('camera-stamp', `${cameraSelect.selectedOptions[0].textContent} · ${experiment ? 'Box overlay' : 'Synthetic RGB'}`);
    if (experiment) updateEvaluation(bundle.evaluation, cameraSelect.value);

    coverage.replaceChildren();
    let previous;
    for (const frame of camera.frames) {
      const status = frame.observation.status;
      if (previous?.dataset.status !== status) {
        previous = document.createElement('span');
        previous.dataset.status = status;
        previous.style.flexGrow = '0';
        coverage.append(previous);
      }
      previous.style.flexGrow = Number(previous.style.flexGrow) + 1;
    }
    selectBackdrop();
  }

  function moveTo(target) {
    pause();
    index = Math.max(0, Math.min(camera.frames.length - 1, target));
    restartAfterSeek = false;
    if (!video.hidden) seekVideo(index);
    else render();
  }

  play.addEventListener('click', () => {
    if (!video.hidden) {
      if (!video.paused) pause();
      else if (index === camera.frames.length - 1) {
        restartAfterSeek = true;
        seekVideo(0);
      } else startVideo();
      return;
    }
    if (playerRequest !== null) {
      pause();
      return;
    }
    const last = camera.frames.length - 1;
    if (index === last) moveTo(0);
    const startIndex = index;
    const startTime = performance.now();
    play.textContent = 'Pause';
    function advance(now) {
      const elapsedFrames = Math.max(0, Math.floor((now - startTime) * cadence / 1000));
      const target = Math.min(last, startIndex + elapsedFrames);
      if (target !== index) {
        index = target;
        render();
      }
      if (index === last) pause();
      else playerRequest = requestAnimationFrame(advance);
    }
    playerRequest = requestAnimationFrame(advance);
  });
  seek.addEventListener('input', () => moveTo(Number(seek.value) - Number(seek.min)));
  back.addEventListener('click', () => moveTo(index - 1));
  next.addEventListener('click', () => moveTo(index + 1));
  cameraSelect.addEventListener('change', selectCamera);
  backdrop.addEventListener('change', () => {
    wantedBackdrop = backdrop.value;
    selectBackdrop();
  });
  layer.addEventListener('change', render);
  confidence.addEventListener('toggle', () => render());
  video.addEventListener('loadedmetadata', () => {
    if (video.hidden) return;
    if (video.videoWidth !== width || video.videoHeight !== height) videoFallback('Video resolution mismatch · Box-only');
    else if (pendingFrame !== null) seekVideo(pendingFrame);
  });
  video.addEventListener('error', () => {
    if (!video.hidden) videoFallback('Video playback unavailable · Box-only');
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause();
  });
  selectCamera();
}

async function loadReplay() {
  const message = document.getElementById('load-message');
  const experiment = document.body.dataset.replayMode === 'experiment';
  if (experiment) message.textContent = 'Loading Scene041 predictions…';
  try {
    const response = await fetch(experiment ? '/experiment.json' : '/fixture.json');
    if (!response.ok) throw new Error('Replay request failed.');
    const bundle = await response.json();
    const contract = experiment ? 'smartstore-physicalai-experiment-view-1.0.0' : 'smartstore-physicalai-replay-bundle-1.0.0';
    if (bundle.contract_id !== contract || bundle.evidence_class !== (experiment ? 'MODEL_PREDICTION' : 'SYNTHETIC_FIXTURE') ||
        bundle.provenance !== 'SYNTHETIC') {
      throw new Error('Unexpected PhysicalAI replay evidence.');
    }
    startReplay(bundle);
    message.hidden = true;
    document.getElementById('workspace').hidden = false;
  } catch {
    message.textContent = experiment ? 'Scene041 predictions unavailable. Check the local run artifacts and reload.'
      : 'Synthetic replay unavailable. Open this page from the local PhysicalAI demo server and reload.';
  }
}

loadReplay();
