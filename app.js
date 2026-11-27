'use strict';

const imageCanvas = document.querySelector('#image-canvas');
const imageContext = imageCanvas.getContext('2d', { willReadFrequently: true });
const zoomCanvas = document.querySelector('#measurement-canvas');
const zoomContext = zoomCanvas.getContext('2d');
const chart = document.querySelector('#chart');
const chartContext = chart.getContext('2d');
const fileInput = document.querySelector('#file-input');
const dropZone = document.querySelector('#drop-zone');
const imageWrap = document.querySelector('#image-wrap');
const crosshair = document.querySelector('#crosshair');
const originMarker = document.querySelector('#origin-marker');
const axisRotationCursor = document.querySelector('#axis-rotation-cursor');
const message = document.querySelector('#message');
const state = { pixels: null, width: 0, height: 0, x: 0, y: 0, originX: 0, originY: 0, axis: 'x', name: '', loadId: 0, zoom: 1, panX: 0, panY: 0, selecting: true, scaling: false, scalePoints: [], scalePixelDist: 0, scalePhysicalDist: 0, chartYZoom: 1, chartYCenter: 127.5, axisAngle: 0 };
const colors = { luminance: '#303038', r: '#cb3444', g: '#18813d', b: '#245bc2' };
let heifLibrary;

function setText(selector, value) {
  document.querySelector(selector).textContent = value;
}

function getMetersPerPixel() {
  if (!state.scalePixelDist || !state.scalePhysicalDist) return null;
  return state.scalePhysicalDist / state.scalePixelDist;
}

function formatMeters(value, precision = 4) {
  return Number(value.toPrecision(precision)).toString();
}

function getImageCoordinatesFromEvent(event) {
  const canvasRect = imageCanvas.getBoundingClientRect();
  const x = Math.max(0, Math.min(state.width - 1, Math.floor((event.clientX - canvasRect.left) / canvasRect.width * state.width)));
  const y = Math.max(0, Math.min(state.height - 1, Math.floor((event.clientY - canvasRect.top) / canvasRect.height * state.height)));
  return { x, y };
}

function applyImageTransform() {
  imageWrap.style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
  imageWrap.classList.toggle('can-pan', state.zoom > 1.001);
  setText('#zoom-level', `${Math.round(state.zoom * 100)}%`);
}

function setZoom(nextZoom, clientX, clientY) {
  const zoom = Math.max(0.1, Math.min(5, nextZoom));
  if (clientX !== undefined && clientY !== undefined && state.zoom !== zoom) {
    const rect = imageWrap.getBoundingClientRect();
    const localX = (clientX - rect.left) / state.zoom;
    const localY = (clientY - rect.top) / state.zoom;
    state.panX += (localX - imageWrap.offsetWidth / 2) * (state.zoom - zoom);
    state.panY += (localY - imageWrap.offsetHeight / 2) * (state.zoom - zoom);
  }
  state.zoom = zoom;
  if (state.zoom === 1) {
    state.panX = 0;
    state.panY = 0;
  }
  applyImageTransform();
}

function updateInteractionControls() {
  const selectButton = document.querySelector('#toggle-select');
  const scaleButton = document.querySelector('#toggle-scale');
  selectButton.classList.toggle('active', state.selecting);
  selectButton.setAttribute('aria-pressed', String(state.selecting));
  scaleButton.classList.toggle('active', state.scaling);
  scaleButton.setAttribute('aria-pressed', String(state.scaling));
  imageWrap.classList.toggle('pan-mode', !state.selecting && !state.scaling);
  if (!state.selecting || state.scaling) {
    zoomCanvas.style.cursor = '';
    axisRotationCursor.hidden = true;
  }
}

function luminance(r, g, b) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function pixelAt(x, y) {
  const index = (y * state.width + x) * 4;
  const data = state.pixels;
  return { r: data[index], g: data[index + 1], b: data[index + 2], luminance: luminance(data[index], data[index + 1], data[index + 2]) };
}

function loadCanvas(source, name) {
  const width = source.width;
  const height = source.height;
  if (!width || !height) throw new Error('画像のサイズを読み取れませんでした。');
  imageCanvas.width = width;
  imageCanvas.height = height;
  imageContext.fillStyle = '#000';
  imageContext.fillRect(0, 0, width, height);
  imageContext.drawImage(source, 0, 0);
  state.pixels = imageContext.getImageData(0, 0, width, height).data;
  state.width = width;
  state.height = height;
  state.x = Math.floor(width / 2);
  state.y = Math.floor(height / 2);
  state.originX = state.x;
  state.originY = state.y;
  state.zoom = 1;
  state.panX = 0;
  state.panY = 0;
  state.selecting = true;
  state.scaling = false;
  state.scalePoints = [];
  state.scalePixelDist = 0;
  state.scalePhysicalDist = 0;
  state.chartYZoom = 1;
  state.chartYCenter = 127.5;
  state.axisAngle = 0;
  axisRotationCursor.hidden = true;
  zoomCanvas.style.cursor = '';
  document.querySelector('#scale-length').value = '';
  document.querySelector('#scale-length').disabled = false;
  document.querySelector('#scale-status').textContent = '';
  document.querySelector('#scale-status').hidden = true;
  state.name = name;
  setText('#file-name', name);
  document.querySelector('#file-name').title = name;
  setText('#image-size', `${width.toLocaleString()} × ${height.toLocaleString()} PX`);
  message.textContent = '';
  message.classList.remove('loading');
  document.querySelector('#empty-image').hidden = true;
  document.querySelector('#image-wrap').hidden = false;
  document.querySelector('#stage-hint').hidden = false;
  document.querySelector('#measurement-canvas').hidden = false;
  document.querySelector('#set-origin').disabled = false;
  document.querySelector('#download-button').disabled = false;
  document.querySelector('#toggle-scale').disabled = false;
  applyImageTransform();
  updateInteractionControls();
  document.querySelector('#hint-text').textContent = '画像をクリックしてピクセルを選択';
  update();
}

async function loadFile(file) {
  if (!file) return;
  const loadId = ++state.loadId;
  const isHeif = /\.(heic|heif)$/i.test(file.name) || /^image\/hei[cf](?:-sequence)?$/i.test(file.type);
  message.classList.remove('loading');
  if (!isHeif && !file.type.startsWith('image/')) {
    message.textContent = '画像ファイルを選択してください。';
    return;
  }
  if (isHeif) {
    message.classList.add('loading');
    message.textContent = 'HEIC画像を読み込んでいます…';
    try {
      if (typeof libheif !== 'function') {
        throw new Error('HEICデコーダーが読み込まれていません。');
      }
      if (!heifLibrary) heifLibrary = libheif();
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (loadId !== state.loadId) return;
      const images = new heifLibrary.HeifDecoder().decode(bytes);
      if (!images.length) throw new Error('画像データをデコードできませんでした。');
      try {
        const image = images.find(item => item.is_primary()) || images[0];
        const canvas = document.createElement('canvas');
        canvas.width = image.get_width();
        canvas.height = image.get_height();
        const context = canvas.getContext('2d');
        const imageData = context.createImageData(canvas.width, canvas.height);
        await new Promise((resolve, reject) => {
          image.display(imageData, result => {
            if (result) resolve();
            else reject(new Error('画像のピクセルをデコードできませんでした。'));
          });
        });
        if (loadId !== state.loadId) return;
        context.putImageData(imageData, 0, 0);
        loadCanvas(canvas, file.name);
      } finally {
        images.forEach(image => image.free());
      }
    } catch (error) {
      if (loadId === state.loadId) {
        message.classList.remove('loading');
        message.textContent = `HEIC画像を読み込めませんでした: ${error.message || String(error)}`;
      }
    }
    return;
  }
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.onload = () => {
    URL.revokeObjectURL(url);
    if (loadId !== state.loadId) return;
    try {
      loadCanvas(image, file.name);
    } catch (error) {
      message.classList.remove('loading');
      message.textContent = `画像を解析できませんでした: ${error.message}`;
    }
  };
  image.onerror = () => {
    URL.revokeObjectURL(url);
    if (loadId === state.loadId) {
      message.classList.remove('loading');
      message.textContent = '画像を読み込めませんでした。対応する画像ファイルを選択してください。';
    }
  };
  image.src = url;
}

function profile(axis = state.axis) {
  const length = Math.ceil(Math.hypot(state.width, state.height));
  const angle = state.axisAngle - (axis === 'y' ? Math.PI / 2 : 0);
  const result = [];
  
  for (let i = -length; i <= length; i++) {
    const px = Math.cos(angle) * i;
    const py = Math.sin(angle) * i;
    
    const imageX = Math.round(state.originX + px);
    const imageY = Math.round(state.originY + py);
    
    if (imageX >= 0 && imageX < state.width && imageY >= 0 && imageY < state.height) {
      result.push({ x: i, y: 0, imageX, imageY, ...pixelAt(imageX, imageY) });
    }
  }
  
  return result;
}

function update() {
  if (!state.pixels) return;
  const { r, g, b, luminance: value } = pixelAt(state.x, state.y);
  setText('#point-x', (state.x - state.originX).toLocaleString());
  setText('#point-y', (state.originY - state.y).toLocaleString());
  setText('#image-coordinates', `画像座標 X: ${state.x}    Y: ${state.y}`);
  setText('#origin-position', `原点（画像座標）: ${state.originX}, ${state.originY}`);
  setText('#hex-value', '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase());
  document.querySelector('#color-swatch').style.background = `rgb(${r}, ${g}, ${b})`;
  for (const [channel, amount] of Object.entries({ r, g, b })) {
    setText(`#value-${channel}`, amount);
    document.querySelector(`#bar-${channel}`).style.width = `${amount / 255 * 100}%`;
  }
  setText('#brightness-value', value.toFixed(1));
  crosshair.style.visibility = 'visible';
  crosshair.style.left = `${(state.x + .5) / state.width * 100}%`;
  crosshair.style.top = `${(state.y + .5) / state.height * 100}%`;
  originMarker.style.left = `${(state.originX + .5) / state.width * 100}%`;
  originMarker.style.top = `${(state.originY + .5) / state.height * 100}%`;
  setText('#profile-description', state.axis === 'x' ? 'X軸方向 / 原点通過' : 'Y軸方向 / 原点通過');
  setText('#profile-position', '0 px');
  setText('#zoom-level', `${Math.round(state.zoom * 100)}%`);
  drawMeasurement();
  drawChart();
}

function drawChart() {
  const bounds = chart.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  chart.width = Math.max(1, Math.round(bounds.width * ratio));
  chart.height = Math.max(1, Math.round(bounds.height * ratio));
  chartContext.setTransform(ratio, 0, 0, ratio, 0, 0);
  const width = bounds.width;
  const height = bounds.height;
  const left = 54, right = 12, top = 18, bottom = 43;
  const plotWidth = Math.max(1, width - left - right);
  const plotHeight = Math.max(1, height - top - bottom);
  const yRange = 255 / state.chartYZoom;
  const yMin = Math.max(0, state.chartYCenter - yRange / 2);
  const yForLevel = level => top + plotHeight * (1 - (level - yMin) / yRange);
  chartContext.fillStyle = '#ffffff';
  chartContext.fillRect(0, 0, width, height);
  chartContext.fillStyle = '#52606a';
  chartContext.font = '11px "Noto Sans JP", sans-serif';
  chartContext.textAlign = 'center';
  chartContext.textBaseline = 'bottom';
  const metersPerPixel = getMetersPerPixel();
  chartContext.fillText(`原点からの距離（${metersPerPixel === null ? 'px' : 'm'}）`, left + plotWidth / 2, height - 2);
  chartContext.save();
  chartContext.translate(13, top + plotHeight / 2);
  chartContext.rotate(-Math.PI / 2);
  chartContext.textBaseline = 'top';
  chartContext.fillText('明るさ・RGB（階調値，0–255）', 0, 0);
  chartContext.restore();
  if (!state.pixels) {
    chartContext.fillStyle = '#68737d';
    chartContext.font = '12px sans-serif';
    chartContext.textAlign = 'center';
    chartContext.textBaseline = 'middle';
    chartContext.fillText('画像を選択してください', width / 2, height / 2);
    return;
  }
  const values = profile();
  const last = values.length - 1;
  if (!last) return;
  const firstCoordinate = values[0].x;
  const lastCoordinate = values[last].x;
  const coordinateRange = lastCoordinate - firstCoordinate || 1;
  const xForCoordinate = coordinate => left + ((coordinate - firstCoordinate) / coordinateRange) * plotWidth;
  chartContext.font = '10px "DM Mono", monospace';
  chartContext.fillStyle = '#52606a';
  chartContext.strokeStyle = '#dce1e4';
  chartContext.lineWidth = 1;
  chartContext.textAlign = 'right';
  chartContext.textBaseline = 'middle';
  const isDefaultYView = state.chartYZoom === 1 && state.chartYCenter === 127.5;
  const yTicks = isDefaultYView
    ? [0, 64, 128, 192, 255]
    : Array.from({ length: 5 }, (_, index) => yMin + yRange * index / 4);
  for (const level of yTicks) {
    const y = yForLevel(level);
    chartContext.beginPath();
    chartContext.moveTo(left, y);
    chartContext.lineTo(width - right, y);
    chartContext.stroke();
    const label = isDefaultYView ? String(level) : Number(level.toPrecision(4)).toString();
    chartContext.fillText(label, left - 9, y);
  }
  chartContext.textAlign = 'center';
  chartContext.textBaseline = 'top';
  const tickCoordinates = [firstCoordinate, Math.round((firstCoordinate + lastCoordinate) / 2), lastCoordinate];
  if (firstCoordinate <= 0 && lastCoordinate >= 0) tickCoordinates.push(0);
  const candidates = [...new Set(tickCoordinates)].map(coordinate => {
    const label = metersPerPixel === null ? String(coordinate) : formatMeters(coordinate * metersPerPixel);
    return {
      label,
      x: xForCoordinate(coordinate),
      width: chartContext.measureText(label).width,
      priority: coordinate === 0 ? 0 : coordinate === firstCoordinate || coordinate === lastCoordinate ? 1 : 2
    };
  }).sort((a, b) => a.priority - b.priority || a.x - b.x);
  const visibleTicks = [];
  for (const candidate of candidates) {
    const overlaps = visibleTicks.some(tick =>
      Math.abs(candidate.x - tick.x) < (candidate.width + tick.width) / 2 + 8
    );
    if (!overlaps) visibleTicks.push(candidate);
  }
  for (const tick of visibleTicks.sort((a, b) => a.x - b.x)) {
    chartContext.fillText(tick.label, tick.x, height - bottom + 8);
  }
  
  chartContext.save();
  chartContext.setLineDash([2, 3]);
  chartContext.strokeStyle = '#c0ccc688';
  chartContext.lineWidth = 0.8;
  if (firstCoordinate <= 0 && lastCoordinate >= 0) {
    const zeroX = xForCoordinate(0);
    chartContext.beginPath();
    chartContext.moveTo(zeroX, top);
    chartContext.lineTo(zeroX, top + plotHeight);
    chartContext.stroke();
  }
  const zeroY = top + plotHeight;
  chartContext.beginPath();
  chartContext.moveTo(left, zeroY);
  chartContext.lineTo(width - right, zeroY);
  chartContext.stroke();
  
  chartContext.restore();
  chartContext.save();
  chartContext.beginPath();
  chartContext.rect(left, top, plotWidth, plotHeight);
  chartContext.clip();
  for (const checkbox of document.querySelectorAll('[data-series]')) {
    if (!checkbox.checked) continue;
    const key = checkbox.dataset.series;
    chartContext.strokeStyle = colors[key];
    chartContext.lineWidth = key === 'luminance' ? 1.7 : 1;
    chartContext.beginPath();
    values.forEach((value, i) => {
      const x = xForCoordinate(value.x);
      const y = yForLevel(value[key]);
      if (i === 0) chartContext.moveTo(x, y);
      else chartContext.lineTo(x, y);
    });
    if (!last) chartContext.lineTo(left + 1, yForLevel(values[0][key]));
    chartContext.stroke();
  }
  chartContext.restore();
}

let chartDrag = null;

function isChartYAxisHit(event) {
  const bounds = chart.getBoundingClientRect();
  const x = event.clientX - bounds.left;
  const y = event.clientY - bounds.top;
  return x >= 0 && x <= 54 && y >= 18 && y <= bounds.height - 43;
}

function isChartPlotHit(event) {
  const bounds = chart.getBoundingClientRect();
  const x = event.clientX - bounds.left;
  const y = event.clientY - bounds.top;
  return x >= 54 && x <= bounds.width - 12 && y >= 18 && y <= bounds.height - 43;
}

chart.addEventListener('pointermove', event => {
  if (chartDrag && chartDrag.pointerId === event.pointerId) {
    const dragDistance = event.clientY - chartDrag.startY;
    if (chartDrag.mode === 'zoom') {
      state.chartYZoom = Math.max(1, Math.min(8, chartDrag.startZoom * Math.exp(-dragDistance / 100)));
      state.chartYCenter = Math.max(state.chartYCenter, 255 / state.chartYZoom / 2);
    } else {
      const bounds = chart.getBoundingClientRect();
      const plotHeight = Math.max(1, bounds.height - 18 - 43);
      const yRange = 255 / state.chartYZoom;
      state.chartYCenter = Math.max(chartDrag.startCenter + dragDistance * yRange / plotHeight, yRange / 2);
    }
    drawChart();
    event.preventDefault();
    return;
  }
  chart.style.cursor = !state.pixels ? ''
    : isChartYAxisHit(event) ? 'ns-resize'
      : isChartPlotHit(event) ? 'grab'
        : '';
});

chart.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !state.pixels) return;
  const mode = isChartYAxisHit(event) ? 'zoom' : isChartPlotHit(event) ? 'pan' : null;
  if (!mode) return;
  chartDrag = {
    pointerId: event.pointerId,
    mode,
    startY: event.clientY,
    startZoom: state.chartYZoom,
    startCenter: state.chartYCenter
  };
  chart.setPointerCapture(event.pointerId);
  chart.style.cursor = mode === 'zoom' ? 'ns-resize' : 'grabbing';
  event.preventDefault();
});

function endChartDrag(event) {
  if (!chartDrag || chartDrag.pointerId !== event.pointerId) return;
  if (chart.hasPointerCapture(event.pointerId)) chart.releasePointerCapture(event.pointerId);
  chartDrag = null;
  chart.style.cursor = !state.pixels ? ''
    : isChartYAxisHit(event) ? 'ns-resize'
      : isChartPlotHit(event) ? 'grab'
        : '';
}

chart.addEventListener('pointerup', endChartDrag);
chart.addEventListener('pointercancel', endChartDrag);

let suppressAxisRotationClick = false;

const handleCanvasClick = event => {
  if (suppressAxisRotationClick) {
    suppressAxisRotationClick = false;
    return;
  }
  if (state.scaling) {
    const coords = getImageCoordinatesFromEvent(event);
    
    if (state.scalePoints.length === 0) {
      state.scalePoints = [{ x: coords.x, y: coords.y }];
      drawMeasurement();
      document.querySelector('#hint-text').textContent = '2点目をクリックしてください';
    } else if (state.scalePoints.length === 1) {
      const firstPoint = state.scalePoints[0];
      const dist = Math.sqrt((coords.x - firstPoint.x) ** 2 + (coords.y - firstPoint.y) ** 2);
      if (dist > 2) {
        state.scalePoints.push({ x: coords.x, y: coords.y });
        state.scalePixelDist = dist;
        drawMeasurement();
        if (!applyScaleInput() && !document.querySelector('#scale-length').value.trim()) {
          document.querySelector('#hint-text').textContent = '線を設定しました。長さをメートル単位の数値で入力してください';
        }
      } else {
        document.querySelector('#hint-text').textContent = '2点が近すぎます。離れた点を選んでください';
      }
    }
    return;
  }
  
  if (!state.selecting) return;
  const coords = getImageCoordinatesFromEvent(event);
  state.x = coords.x;
  state.y = coords.y;
  update();
};

imageCanvas.addEventListener('click', handleCanvasClick);
zoomCanvas.addEventListener('click', handleCanvasClick);
dropZone.addEventListener('wheel', event => {
  if (!state.pixels || !imageWrap.contains(event.target)) return;
  event.preventDefault();
  const factor = event.deltaY > 0 ? 0.9 : 1.1;
  setZoom(state.zoom * factor, event.clientX, event.clientY);
}, { passive: false });
document.querySelector('#zoom-in').addEventListener('click', () => {
  setZoom(state.zoom * 1.2);
});
document.querySelector('#zoom-out').addEventListener('click', () => {
  setZoom(state.zoom / 1.2);
});
document.querySelector('#zoom-level').addEventListener('click', () => {
  setZoom(1);
});

let isPanning = false;
let panStartX = 0;
let panStartY = 0;
let panOriginX = 0;
let panOriginY = 0;
let draggingScalePoint = -1;

imageWrap.addEventListener('pointerdown', event => {
  if (state.scaling && state.scalePoints.length === 2 && event.button === 0) {
    const rect = zoomCanvas.getBoundingClientRect();
    const radius = 14;
    let nearestPoint = -1;
    let nearestDistance = radius;
    for (let i = 0; i < state.scalePoints.length; i++) {
      const point = state.scalePoints[i];
      const x = rect.left + point.x / state.width * rect.width;
      const y = rect.top + point.y / state.height * rect.height;
      const distance = Math.hypot(event.clientX - x, event.clientY - y);
      if (distance <= nearestDistance) {
        nearestDistance = distance;
        nearestPoint = i;
      }
    }
    if (nearestPoint !== -1) {
      draggingScalePoint = nearestPoint;
      imageWrap.classList.add('scale-point-dragging');
      imageWrap.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }
  }

  if (state.selecting || state.scaling || state.zoom <= 1.001 || event.button !== 0) return;
  isPanning = true;
  panStartX = event.clientX;
  panStartY = event.clientY;
  panOriginX = state.panX;
  panOriginY = state.panY;
  imageWrap.classList.add('panning');
  imageWrap.setPointerCapture(event.pointerId);
  event.preventDefault();
});
imageWrap.addEventListener('pointermove', event => {
  if (draggingScalePoint !== -1) {
    const point = getImageCoordinatesFromEvent(event);
    const otherPoint = state.scalePoints[1 - draggingScalePoint];
    const distance = Math.hypot(point.x - otherPoint.x, point.y - otherPoint.y);
    if (distance > 2) {
      state.scalePoints[draggingScalePoint] = point;
      state.scalePixelDist = distance;
      drawMeasurement();
      updateScaleStatus();
    }
    return;
  }
  if (!isPanning) return;
  state.panX = panOriginX + event.clientX - panStartX;
  state.panY = panOriginY + event.clientY - panStartY;
  applyImageTransform();
});
const finishPanning = event => {
  if (isPanning) {
    isPanning = false;
    imageWrap.classList.remove('panning');
  }
  if (draggingScalePoint !== -1) {
    draggingScalePoint = -1;
    imageWrap.classList.remove('scale-point-dragging');
  }
  if (imageWrap.hasPointerCapture(event.pointerId)) imageWrap.releasePointerCapture(event.pointerId);
};
imageWrap.addEventListener('pointerup', finishPanning);
imageWrap.addEventListener('pointercancel', finishPanning);

function drawMeasurement() {
  const canvas = zoomCanvas;
  canvas.width = imageCanvas.width;
  canvas.height = imageCanvas.height;
  
  zoomContext.clearRect(0, 0, canvas.width, canvas.height);
  
  if (state.pixels) {
    zoomContext.save();
    
    // Draw origin point
    zoomContext.fillStyle = '#d6ffac';
    zoomContext.beginPath();
    zoomContext.arc(state.originX, state.originY, 3, 0, Math.PI * 2);
    zoomContext.fill();
    
    // Draw perpendicular axes long enough to reach the canvas edges at every angle.
    zoomContext.setLineDash([5, 5]);
    zoomContext.strokeStyle = '#d6ffac';
    zoomContext.lineWidth = 1.5;
    const axisLength = Math.hypot(canvas.width, canvas.height);
    for (const angle of [state.axisAngle, state.axisAngle - Math.PI / 2]) {
      const dx = Math.cos(angle) * axisLength;
      const dy = Math.sin(angle) * axisLength;
      zoomContext.beginPath();
      zoomContext.moveTo(state.originX - dx, state.originY - dy);
      zoomContext.lineTo(state.originX + dx, state.originY + dy);
      zoomContext.stroke();
    }
    
    zoomContext.restore();

    if (state.scalePoints.length === 2) {
      const [p0, p1] = state.scalePoints;
      zoomContext.strokeStyle = '#64c8ff';
      zoomContext.lineWidth = 2.5;
      zoomContext.beginPath();
      zoomContext.moveTo(p0.x, p0.y);
      zoomContext.lineTo(p1.x, p1.y);
      zoomContext.stroke();
      for (const point of [p0, p1]) {
        zoomContext.fillStyle = '#64c8ff';
        zoomContext.beginPath();
        zoomContext.arc(point.x, point.y, 3, 0, Math.PI * 2);
        zoomContext.fill();
      }
    } else if (state.scalePoints.length === 1) {
      const point = state.scalePoints[0];
      zoomContext.fillStyle = '#64c8ff';
      zoomContext.beginPath();
      zoomContext.arc(point.x, point.y, 3, 0, Math.PI * 2);
      zoomContext.fill();
    }
  }
}

fileInput.addEventListener('change', () => {
  loadFile(fileInput.files[0]);
  fileInput.value = '';
});
document.querySelector('#set-origin').addEventListener('click', () => {
  state.originX = state.x;
  state.originY = state.y;
  update();
});
for (const tab of document.querySelectorAll('.axis-tab')) {
  tab.addEventListener('click', () => {
    state.axis = tab.dataset.axis;
    for (const item of document.querySelectorAll('.axis-tab')) {
      const active = item === tab;
      item.classList.toggle('active', active);
      item.setAttribute('aria-pressed', String(active));
    }
    update();
  });
}
for (const checkbox of document.querySelectorAll('[data-series]')) checkbox.addEventListener('change', drawChart);
for (const eventName of ['dragenter', 'dragover']) {
  dropZone.addEventListener(eventName, event => {
    event.preventDefault();
    dropZone.classList.add('dragging');
  });
}
dropZone.addEventListener('dragleave', event => {
  if (!dropZone.contains(event.relatedTarget)) dropZone.classList.remove('dragging');
});
dropZone.addEventListener('drop', event => {
  event.preventDefault();
  dropZone.classList.remove('dragging');
  loadFile(event.dataTransfer.files[0]);
});
document.querySelector('#download-button').addEventListener('click', () => {
  const metersPerPixel = getMetersPerPixel();
  const coordinateUnit = metersPerPixel === null ? 'px' : 'm';
  const formatCoordinate = coordinate => metersPerPixel === null
    ? coordinate
    : Number((coordinate * metersPerPixel).toPrecision(12)).toString();
  const headerCols = [
    `x[${coordinateUnit}]`,
    'luminance_x[0-255]',
    'Rx[0-255]',
    'Gx[0-255]',
    'Bx[0-255]',
    `y[${coordinateUnit}]`,
    'luminance_y[0-255]',
    'Ry[0-255]',
    'Gy[0-255]',
    'By[0-255]'
  ];
  const rows = [headerCols.join(',')];
  const xProfile = profile('x');
  const yProfile = profile('y');
  const rowCount = Math.max(xProfile.length, yProfile.length);
  for (let i = 0; i < rowCount; i++) {
    const xPoint = xProfile[i];
    const yPoint = yProfile[i];
    rows.push([
      xPoint ? formatCoordinate(xPoint.x) : '',
      xPoint ? xPoint.luminance.toFixed(4) : '',
      xPoint ? xPoint.r : '',
      xPoint ? xPoint.g : '',
      xPoint ? xPoint.b : '',
      yPoint ? formatCoordinate(yPoint.x) : '',
      yPoint ? yPoint.luminance.toFixed(4) : '',
      yPoint ? yPoint.r : '',
      yPoint ? yPoint.g : '',
      yPoint ? yPoint.b : ''
    ].join(','));
  }
  
  const blob = new Blob([rows.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `pixelscope_xy_origin_x${state.originX}_y${state.originY}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

function applyScaleInput() {
  if (!state.scalePixelDist) return false;
  const distance = Number(document.querySelector('#scale-length').value);
  if (!Number.isFinite(distance) || distance <= 0) {
    document.querySelector('#hint-text').textContent = 'スケールの長さは0より大きい数値で入力してください';
    return false;
  }

  state.scalePhysicalDist = distance;
  updateScaleStatus();
  document.querySelector('#hint-text').textContent = 'スケールを設定しました';
  return true;
}

function updateScaleStatus() {
  if (!state.scalePixelDist || !state.scalePhysicalDist) return;
  const perPixel = formatMeters(getMetersPerPixel());
  const scaleStatus = document.querySelector('#scale-status');
  scaleStatus.textContent = `1 px = ${perPixel} m`;
  scaleStatus.hidden = false;
  drawChart();
}

document.querySelector('#toggle-select').addEventListener('click', () => {
  state.selecting = !state.selecting;
  if (state.selecting) state.scaling = false;
  updateInteractionControls();
  document.querySelector('#hint-text').textContent = state.selecting
    ? '画像をクリックしてピクセルを選択'
    : '画像をドラッグして表示範囲を移動';
});

document.querySelector('#toggle-scale').addEventListener('click', () => {
  state.scaling = !state.scaling;
  if (state.scaling) {
    state.selecting = false;
    document.querySelector('#hint-text').textContent = state.scalePoints.length === 2
      ? '端点をドラッグしてスケール線を調整できます'
      : state.scalePoints.length === 1
        ? '2点目をクリックしてください'
        : '1点目をクリックしてください';
  } else {
    document.querySelector('#hint-text').textContent = '画像をクリックしてピクセルを選択';
    state.selecting = true;
  }
  updateInteractionControls();
  drawMeasurement();
});

document.querySelector('#scale-length').addEventListener('change', () => {
  if (!state.scalePixelDist) {
    document.querySelector('#hint-text').textContent = '先にスケール設定で2点を選択してください';
    return;
  }
  applyScaleInput();
});
document.querySelector('#scale-length').addEventListener('keydown', event => {
  if (event.key === 'Enter') event.currentTarget.blur();
});

window.addEventListener('resize', drawChart);
drawChart();

let axisRotation = null;

function getOriginScreenPosition() {
  const rect = zoomCanvas.getBoundingClientRect();
  return {
    x: rect.left + state.originX / state.width * rect.width,
    y: rect.top + state.originY / state.height * rect.height
  };
}

function getAxisUnderPointer(event) {
  if (!state.width || !state.height) return null;
  const rect = zoomCanvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const origin = getOriginScreenPosition();
  const dx = event.clientX - origin.x;
  const dy = event.clientY - origin.y;
  const xDistance = Math.abs(dx * Math.sin(state.axisAngle) - dy * Math.cos(state.axisAngle));
  const yDistance = Math.abs(dx * Math.cos(state.axisAngle) + dy * Math.sin(state.axisAngle));
  if (Math.min(xDistance, yDistance) > 14) return null;
  return xDistance <= yDistance ? 'x' : 'y';
}

function updateAxisRotationCursor(event, axis = getAxisUnderPointer(event)) {
  if (!state.pixels || !state.selecting || state.scaling || !axis) {
    axisRotationCursor.hidden = true;
    zoomCanvas.style.cursor = '';
    return;
  }

  const rect = zoomCanvas.getBoundingClientRect();
  axisRotationCursor.style.left = `${(event.clientX - rect.left) / rect.width * 100}%`;
  axisRotationCursor.style.top = `${(event.clientY - rect.top) / rect.height * 100}%`;
  const origin = getOriginScreenPosition();
  const radialAngle = Math.atan2(event.clientY - origin.y, event.clientX - origin.x);
  const angle = radialAngle + Math.PI / 2;
  axisRotationCursor.style.transform = `translate(-50%, -50%) rotate(${angle}rad)`;
  axisRotationCursor.hidden = false;
  zoomCanvas.style.cursor = 'none';
}

zoomCanvas.addEventListener('pointermove', event => {
  if (axisRotation && axisRotation.pointerId === event.pointerId) {
    const currentAngle = Math.atan2(event.clientY - axisRotation.originY, event.clientX - axisRotation.originX);
    const angleDelta = Math.atan2(
      Math.sin(currentAngle - axisRotation.lastMouseAngle),
      Math.cos(currentAngle - axisRotation.lastMouseAngle)
    );
    axisRotation.lastMouseAngle = currentAngle;
    state.axisAngle += angleDelta;
    if (Math.abs(state.axisAngle - axisRotation.startAxisAngle) > 0.01) axisRotation.moved = true;
    drawMeasurement();
    drawChart();
    updateAxisRotationCursor(event, axisRotation.axis);
    event.preventDefault();
    event.stopPropagation();
    return;
  }

  updateAxisRotationCursor(event);
});

zoomCanvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !state.pixels || !state.selecting || state.scaling) return;
  const axis = getAxisUnderPointer(event);
  if (!axis) return;
  const origin = getOriginScreenPosition();
  axisRotation = {
    pointerId: event.pointerId,
    axis,
    originX: origin.x,
    originY: origin.y,
    lastMouseAngle: Math.atan2(event.clientY - origin.y, event.clientX - origin.x),
    startAxisAngle: state.axisAngle,
    moved: false
  };
  zoomCanvas.setPointerCapture(event.pointerId);
  updateAxisRotationCursor(event, axis);
  event.preventDefault();
  event.stopPropagation();
});

function finishAxisRotation(event, cancelled = false) {
  if (!axisRotation || axisRotation.pointerId !== event.pointerId) return;
  const moved = axisRotation.moved;
  if (zoomCanvas.hasPointerCapture(event.pointerId)) zoomCanvas.releasePointerCapture(event.pointerId);
  axisRotation = null;
  updateAxisRotationCursor(event);
  if (moved && !cancelled) {
    suppressAxisRotationClick = true;
    setTimeout(() => { suppressAxisRotationClick = false; }, 0);
  }
}

zoomCanvas.addEventListener('pointerup', event => finishAxisRotation(event));
zoomCanvas.addEventListener('pointercancel', event => finishAxisRotation(event, true));
