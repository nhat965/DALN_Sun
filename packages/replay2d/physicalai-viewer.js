const svgNamespace = 'http://www.w3.org/2000/svg';
const statuses = {
  PROCESSED_DETECTIONS: 'Processed detections',
  PROCESSED_EMPTY: 'Processed empty',
  FAILED: 'Failed',
  UNPROCESSED: 'Unprocessed',
  UNAVAILABLE: 'Unavailable',
};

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
  const overlay = element('overlay');
  const coverage = element('coverage');
  const { width, height, color_model: colorModel } = bundle.image;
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
  setText('image-format', `Mono ${colorModel} · ${width} × ${height}`);
  setText('cadence', `${cadence} Hz nominal`);
  setText('provenance', bundle.provenance);
  setText('scientific-status', bundle.scientific_accuracy_status);
  setText('sync-status', bundle.physical_synchronization_status);

  const cameras = new Map(bundle.cameras.map((camera, index) => [
    camera.binding.camera_id,
    { ...camera, scene: drawScene(width, height, index === 1) },
  ]));
  for (const [index, cameraId] of [...cameras.keys()].entries()) {
    cameraSelect.add(new Option(`Camera ${String.fromCharCode(65 + index)}`, cameraId));
  }

  let camera;
  let index;
  let playerRequest = null;

  function render() {
    const frame = camera.frames[index];
    const { status, boxes, reason } = frame.observation;
    const { ticks, timebase } = frame.timestamp;
    const ptsSeconds = ticks * timebase.numerator / timebase.denominator;
    ctx.drawImage(camera.scene, 0, 0);
    const rectangles = (boxes ?? []).map(({ values }, boxIndex) => {
      drawSubject(ctx, values, boxIndex === 1);
      const [x0, y0, x1, y1] = values;
      const rectangle = document.createElementNS(svgNamespace, 'rect');
      for (const [key, value] of Object.entries({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 })) {
        rectangle.setAttribute(key, value);
      }
      return rectangle;
    });
    overlay.replaceChildren(...rectangles);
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
    setText('observation-detail', reason ?? `${boxes.length} fixture boxes on this frame.`);
  }

  function pause() {
    cancelAnimationFrame(playerRequest);
    playerRequest = null;
    play.textContent = 'Play';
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
    setText('camera-stamp', `${cameraSelect.selectedOptions[0].textContent} · Synthetic RGB`);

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
    render();
  }

  function moveTo(target) {
    pause();
    index = Math.max(0, Math.min(camera.frames.length - 1, target));
    render();
  }

  play.addEventListener('click', () => {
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
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause();
  });
  selectCamera();
}

async function loadReplay() {
  const message = document.getElementById('load-message');
  try {
    const response = await fetch('/fixture.json');
    if (!response.ok) throw new Error('Fixture request failed.');
    const bundle = await response.json();
    if (bundle.contract_id !== 'smartstore-physicalai-replay-bundle-1.0.0' ||
        bundle.evidence_class !== 'SYNTHETIC_FIXTURE' || bundle.provenance !== 'SYNTHETIC') {
      throw new Error('Expected a PhysicalAI synthetic fixture.');
    }
    startReplay(bundle);
    message.hidden = true;
    document.getElementById('workspace').hidden = false;
  } catch {
    message.textContent = 'Synthetic replay unavailable. Open this page from the local PhysicalAI demo server and reload.';
  }
}

loadReplay();
