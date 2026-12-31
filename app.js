const canvas = document.getElementById('artCanvas');
const ctx = canvas.getContext('2d');
const preview = document.getElementById('previewCanvas');
const pctx = preview.getContext('2d');
const paper = document.getElementById('canvasPaper');
const wrap = document.getElementById('canvasWrap');
const $ = id => document.getElementById(id);

let tool = 'brush', color = '#252631', size = 12, opacity = 1;
let drawing = false, start = null, last = null, grid = false;
let zoom = 1, panning = false, panStart = null, spaceDown = false;
let layers = [], activeLayer = 0, history = [], historyIndex = -1, restoreToken = 0;

function makeLayer(name) {
  const c = document.createElement('canvas');
  c.width = canvas.width;
  c.height = canvas.height;
  return { name, canvas: c, visible: true, locked: false, ctx: c.getContext('2d') };
}

function init() {
  layers = [makeLayer('Layer 1')];
  activeLayer = 0;
  renderLayers();
  syncCanvas();
  saveHistory();
}

function syncCanvas() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  layers.forEach(layer => {
    if (layer.visible) ctx.drawImage(layer.canvas, 0, 0);
  });
  $('canvasDimensions').textContent = canvas.width + ' × ' + canvas.height + ' px';
  paper.style.aspectRatio = canvas.width + ' / ' + canvas.height;
  $('widthInput').value = canvas.width;
  $('heightInput').value = canvas.height;
  updateBrushCursor();
}

function renderLayers() {
  const box = $('layersList');
  box.replaceChildren();
  layers.slice().reverse().forEach((layer, reverseIndex) => {
    const index = layers.length - 1 - reverseIndex;
    const row = document.createElement('div');
    row.className = 'layer-item' + (index === activeLayer ? ' selected' : '') + (layer.locked ? ' locked' : '');
    row.setAttribute('aria-label', layer.name + (layer.locked ? ', locked' : ''));
    const eye = document.createElement('button');
    eye.className = 'layer-eye';
    eye.type = 'button';
    eye.title = layer.visible ? 'Hide layer' : 'Show layer';
    eye.setAttribute('aria-label', eye.title);
    eye.textContent = layer.visible ? '◉' : '○';
    const name = document.createElement('span');
    name.className = 'layer-name';
    name.textContent = layer.name;
    const lock = document.createElement('button');
    lock.className = 'layer-control';
    lock.type = 'button';
    lock.title = layer.locked ? 'Unlock layer' : 'Lock layer';
    lock.setAttribute('aria-label', lock.title);
    lock.textContent = layer.locked ? '🔒' : '♧';
    const up = document.createElement('button');
    up.className = 'layer-control';
    up.type = 'button';
    up.title = 'Move layer up';
    up.setAttribute('aria-label', up.title);
    up.textContent = '↑';
    up.disabled = index === layers.length - 1;
    const down = document.createElement('button');
    down.className = 'layer-control';
    down.type = 'button';
    down.title = 'Move layer down';
    down.setAttribute('aria-label', down.title);
    down.textContent = '↓';
    down.disabled = index === 0;
    const remove = document.createElement('button');
    remove.className = 'layer-control layer-delete';
    remove.type = 'button';
    remove.title = 'Delete layer';
    remove.setAttribute('aria-label', remove.title);
    remove.textContent = '×';
    row.append(eye, name, lock, up, down, remove);
    row.addEventListener('click', event => {
      if (event.target === eye) {
        layer.visible = !layer.visible;
        syncCanvas();
        renderLayers();
        saveHistory();
      } else if (event.target === lock) {
        layer.locked = !layer.locked;
        renderLayers();
        saveHistory();
        toast(layer.locked ? 'Layer locked' : 'Layer unlocked');
      } else if (event.target === up || event.target === down) {
        const target = event.target === up ? index + 1 : index - 1;
        if (target < 0 || target >= layers.length) return;
        [layers[index], layers[target]] = [layers[target], layers[index]];
        if (activeLayer === index) activeLayer = target;
        else if (activeLayer === target) activeLayer = index;
        renderLayers();
        syncCanvas();
        saveHistory();
      } else if (event.target === remove) {
        if (layers.length === 1) {
          toast('Keep at least one layer in your artwork');
          return;
        }
        layers.splice(index, 1);
        if (activeLayer === index) activeLayer = Math.min(index, layers.length - 1);
        else if (activeLayer > index) activeLayer--;
        renderLayers();
        syncCanvas();
        saveHistory();
        toast('Layer deleted');
      } else if (!event.target.closest('button')) {
        activeLayer = index;
        renderLayers();
      }
    });
    box.append(row);
  });
}

function activeLayerLocked() {
  return Boolean(layers[activeLayer] && layers[activeLayer].locked);
}

function snapshot() {
  return {
    width: canvas.width,
    height: canvas.height,
    activeLayer,
    layers: layers.map(layer => ({
      name: layer.name,
      visible: layer.visible,
      locked: layer.locked,
      data: layer.canvas.toDataURL('image/png')
    }))
  };
}

function saveHistory() {
  history = history.slice(0, historyIndex + 1);
  history.push(snapshot());
  if (history.length > 40) history.shift();
  historyIndex = history.length - 1;
  updateHistoryButtons();
}

function restore(state) {
  const token = ++restoreToken;
  canvas.width = preview.width = state.width || canvas.width;
  canvas.height = preview.height = state.height || canvas.height;
  layers = state.layers.map(item => {
    const layer = makeLayer(item.name);
    layer.visible = item.visible;
    layer.locked = Boolean(item.locked);
    return layer;
  });
  activeLayer = Math.max(0, Math.min(state.activeLayer || 0, layers.length - 1));
  renderLayers();
  updateHistoryButtons();

  const jobs = state.layers.map((item, index) => new Promise(resolve => {
    const image = new Image();
    image.onload = () => {
      layers[index].ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      resolve();
    };
    image.onerror = resolve;
    image.src = item.data;
  }));

  Promise.all(jobs).then(() => {
    if (token !== restoreToken) return;
    syncCanvas();
  });
}

function updateHistoryButtons() {
  $('undoBtn').disabled = historyIndex <= 0;
  $('redoBtn').disabled = historyIndex >= history.length - 1;
}

function undo() {
  if (historyIndex > 0) {
    historyIndex--;
    restore(history[historyIndex]);
  }
}

function redo() {
  if (historyIndex < history.length - 1) {
    historyIndex++;
    restore(history[historyIndex]);
  }
}

function applyZoom(nextZoom, anchorX, anchorY) {
  const previous = zoom;
  zoom = Math.max(0.1, Math.min(3, nextZoom));
  const rect = paper.getBoundingClientRect();
  const x = anchorX ?? (rect.left + rect.width / 2);
  const y = anchorY ?? (rect.top + rect.height / 2);
  const ratio = zoom / previous;
  const localX = x - rect.left;
  const localY = y - rect.top;
  paper.style.width = Math.round(canvas.width * zoom) + 'px';
  $('zoomLabel').textContent = Math.round(zoom * 100) + '%';
  $('zoomControlLabel').textContent = Math.round(zoom * 100) + '%';
  updateBrushCursor();
  if (anchorX !== undefined && anchorY !== undefined) {
    wrap.scrollLeft += localX * ratio - localX;
    wrap.scrollTop += localY * ratio - localY;
  }
}

function fitCanvas() {
  const availableWidth = Math.max(160, wrap.clientWidth - 56);
  const availableHeight = Math.max(160, wrap.clientHeight - 56);
  applyZoom(Math.min(1.5, availableWidth / canvas.width, availableHeight / canvas.height));
  wrap.scrollLeft = Math.max(0, (paper.offsetWidth - wrap.clientWidth) / 2);
  wrap.scrollTop = Math.max(0, (paper.offsetHeight - wrap.clientHeight) / 2);
}

function updateBrushCursor(event) {
  const cursor = $('brushCursor');
  if (!cursor) return;
  cursor.style.width = Math.max(4, size * zoom) + 'px';
  cursor.style.height = Math.max(4, size * zoom) + 'px';
  cursor.classList.toggle('eraser-cursor', tool === 'eraser');
  if (event) {
    const position = point(event);
    cursor.style.left = (position.x * zoom) + 'px';
    cursor.style.top = (position.y * zoom) + 'px';
    cursor.classList.add('visible');
  }
}

function point(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * canvas.width / rect.width,
    y: (event.clientY - rect.top) * canvas.height / rect.height
  };
}

function setup(context) {
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.strokeStyle = color;
  context.fillStyle = color;
  context.lineWidth = size;
  context.globalAlpha = opacity;
}

function drawSegment(from, to) {
  const context = layers[activeLayer].ctx;
  setup(context);
  context.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over';
  if (tool === 'marker') {
    context.globalAlpha = opacity * 0.35;
    context.lineWidth = size * 2;
  }
  if (tool === 'pencil') {
    context.globalAlpha = opacity * 0.65;
    context.lineWidth = Math.max(1, size * 0.45);
  }
  context.beginPath();
  context.moveTo(from.x, from.y);
  context.lineTo(to.x, to.y);
  context.stroke();
  context.globalAlpha = 1;
  context.globalCompositeOperation = 'source-over';
  syncCanvas();
}

function drawShape(context, shape, from, to) {
  context.beginPath();
  if (shape === 'line') {
    context.moveTo(from.x, from.y);
    context.lineTo(to.x, to.y);
    context.stroke();
  } else if (shape === 'rect') {
    context.strokeRect(from.x, from.y, to.x - from.x, to.y - from.y);
  } else if (shape === 'circle') {
    context.ellipse(
      (from.x + to.x) / 2, (from.y + to.y) / 2,
      Math.abs(to.x - from.x) / 2, Math.abs(to.y - from.y) / 2,
      0, 0, Math.PI * 2
    );
    context.stroke();
  }
}

function finishDrawing(event) {
  if (!drawing) return;
  drawing = false;
  const end = point(event);
  if (['line', 'rect', 'circle'].includes(tool)) {
    const context = layers[activeLayer].ctx;
    setup(context);
    drawShape(context, tool, start, end);
    pctx.clearRect(0, 0, preview.width, preview.height);
    syncCanvas();
  }
  saveHistory();
}

canvas.addEventListener('pointerdown', event => {
  if (spaceDown || event.button === 1) {
    event.preventDefault();
    panning = true;
    panStart = { x: event.clientX, y: event.clientY, left: wrap.scrollLeft, top: wrap.scrollTop };
    canvas.setPointerCapture(event.pointerId);
    wrap.classList.add('panning');
    return;
  }
  if (activeLayerLocked()) { toast('Unlock this layer before drawing'); return; }
  if (tool === 'fill') {
    fillLayer();
    return;
  }
  if (tool === 'text') {
    const text = prompt('What would you like to write?');
    if (text) {
      const context = layers[activeLayer].ctx;
      setup(context);
      context.font = (size * 3) + 'px "DM Sans", sans-serif';
      context.fillText(text, point(event).x, point(event).y);
      syncCanvas();
      saveHistory();
    }
    return;
  }
  if (tool === 'eyedropper') {
    sampleColor(point(event));
    return;
  }
  drawing = true;
  canvas.setPointerCapture(event.pointerId);
  start = last = point(event);
  if (['brush', 'pencil', 'marker', 'eraser'].includes(tool)) {
    drawSegment(last, { x: last.x + 0.01, y: last.y + 0.01 });
  }
});

canvas.addEventListener('pointermove', event => {
  updateBrushCursor(event);
  if (panning && panStart) {
    wrap.scrollLeft = panStart.left - (event.clientX - panStart.x);
    wrap.scrollTop = panStart.top - (event.clientY - panStart.y);
    return;
  }
  if (!drawing) return;
  const current = point(event);
  if (['brush', 'pencil', 'marker', 'eraser'].includes(tool)) {
    drawSegment(last, current);
    last = current;
  } else {
    pctx.clearRect(0, 0, preview.width, preview.height);
    setup(pctx);
    drawShape(pctx, tool, start, current);
    pctx.globalAlpha = 1;
  }
});

canvas.addEventListener('pointerup', event => {
  if (panning) {
    panning = false;
    panStart = null;
    wrap.classList.remove('panning');
    return;
  }
  finishDrawing(event);
});
canvas.addEventListener('pointerleave', () => $('brushCursor').classList.remove('visible'));
canvas.addEventListener('pointercancel', event => {
  if (panning) {
    panning = false;
    panStart = null;
    wrap.classList.remove('panning');
  }
  if (drawing) finishDrawing(event);
});

function fillLayer() {
  if (activeLayerLocked()) { toast('Unlock this layer before filling'); return; }
  const context = layers[activeLayer].ctx;
  context.save();
  context.globalAlpha = opacity;
  context.globalCompositeOperation = 'source-over';
  context.fillStyle = color;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.restore();
  syncCanvas();
  saveHistory();
  toast('Active layer filled');
}

function sampleColor(position) {
  const pixel = ctx.getImageData(
    Math.max(0, Math.min(canvas.width - 1, Math.floor(position.x))),
    Math.max(0, Math.min(canvas.height - 1, Math.floor(position.y))),
    1, 1
  ).data;
  if (pixel[3]) {
    color = '#' + [pixel[0], pixel[1], pixel[2]]
      .map(value => value.toString(16).padStart(2, '0')).join('');
    $('colorInput').value = color;
    $('hexValue').textContent = color.toUpperCase();
  }
  setTool('brush');
}

function setTool(nextTool) {
  tool = nextTool;
  document.querySelectorAll('[data-tool]').forEach(button => {
    button.classList.toggle('active', button.dataset.tool === nextTool);
  });
  $('activeToolName').textContent = nextTool[0].toUpperCase() + nextTool.slice(1);
  $('toolHint').textContent = ({
    brush: 'Let your ideas flow ✨',
    pencil: 'Fine sketch lines',
    marker: 'Soft marker strokes',
    eraser: 'Erase parts of your sketch',
    line: 'Draw a straight line',
    rect: 'Draw a rectangle',
    circle: 'Draw an ellipse',
    fill: 'Fill the active layer',
    text: 'Add text to your artwork',
    eyedropper: 'Pick a colour from your artwork'
  })[nextTool] || 'Creative mode';
  canvas.style.cursor = nextTool === 'eyedropper' ? 'crosshair' : 'none';
  $('quickEraserBtn').classList.toggle('active', nextTool === 'eraser');
  updateBrushCursor();
}

document.querySelectorAll('[data-tool]').forEach(button => {
  button.addEventListener('click', () => setTool(button.dataset.tool));
});

$('sizeRange').addEventListener('input', event => {
  size = Number(event.target.value);
  $('sizeValue').textContent = size + ' px';
  updateBrushCursor();
});
$('opacityRange').addEventListener('input', event => {
  opacity = Number(event.target.value) / 100;
  $('opacityValue').textContent = event.target.value + '%';
});
$('colorInput').addEventListener('input', event => {
  color = event.target.value;
  $('hexValue').textContent = color.toUpperCase();
});
document.querySelectorAll('[data-color]').forEach(button => {
  button.addEventListener('click', () => {
    color = button.dataset.color;
    $('colorInput').value = color;
    $('hexValue').textContent = color.toUpperCase();
  });
});

$('undoBtn').addEventListener('click', undo);
$('redoBtn').addEventListener('click', redo);

$('addLayerBtn').addEventListener('click', () => {
  layers.push(makeLayer('Layer ' + (layers.length + 1)));
  activeLayer = layers.length - 1;
  renderLayers();
  syncCanvas();
  saveHistory();
  toast('New layer added');
});

$('duplicateLayerBtn').addEventListener('click', () => {
  const source = layers[activeLayer];
  const copy = makeLayer(source.name + ' copy');
  copy.visible = source.visible;
  copy.ctx.drawImage(source.canvas, 0, 0);
  layers.splice(activeLayer + 1, 0, copy);
  activeLayer++;
  renderLayers();
  syncCanvas();
  saveHistory();
  toast('Layer duplicated');
});

$('layersList').addEventListener('dblclick', event => {
  if (!event.target.classList.contains('layer-name')) return;
  const row = event.target.closest('.layer-item');
  const rows = [...$('layersList').children];
  const index = layers.length - 1 - rows.indexOf(row);
  const name = prompt('Rename this layer', layers[index].name);
  if (name && name.trim()) {
    layers[index].name = name.trim();
    renderLayers();
    saveHistory();
  }
});

$('clearBtn').addEventListener('click', () => {
  if (activeLayerLocked()) { toast('Unlock this layer before clearing'); return; }
  layers[activeLayer].ctx.clearRect(0, 0, canvas.width, canvas.height);
  syncCanvas();
  saveHistory();
  toast('Active layer cleared');
});

$('newBtn').addEventListener('click', () => {
  if (!confirm('Start a new artwork? Your current canvas will be cleared.')) return;
  layers.forEach(layer => layer.ctx.clearRect(0, 0, canvas.width, canvas.height));
  $('documentName').value = 'Untitled masterpiece';
  syncCanvas();
  saveHistory();
  toast('Fresh canvas, fresh ideas ✿');
});

function exportArtwork(type = 'image/png') {
  const output = document.createElement('canvas');
  output.width = canvas.width;
  output.height = canvas.height;
  const context = output.getContext('2d');
  if (type !== 'image/png' || !$('transparentToggle').checked) {
    context.fillStyle = '#fff';
    context.fillRect(0, 0, output.width, output.height);
  }
  layers.forEach(layer => {
    if (layer.visible) context.drawImage(layer.canvas, 0, 0);
  });
  const anchor = document.createElement('a');
  const filename = ($('documentName').value.trim() || 'doodle')
    .replace(/[^a-z0-9-_]+/gi, '-');
  const extension = type === 'image/jpeg' ? 'jpg' : 'png';
  anchor.download = filename + '.' + extension;
  anchor.href = output.toDataURL(type, 0.92);
  anchor.click();
  toast('Artwork exported as ' + extension.toUpperCase());
}

function exportPNG() { exportArtwork('image/png'); }
$('exportBtn').addEventListener('click', exportPNG);
$('exportJpgBtn').addEventListener('click', () => exportArtwork('image/jpeg'));

$('resizeBtn').addEventListener('click', () => {
  const width = Math.max(100, Math.min(3000, Number($('widthInput').value) || 1200));
  const height = Math.max(100, Math.min(3000, Number($('heightInput').value) || 800));
  layers.forEach(layer => {
    const previous = document.createElement('canvas');
    previous.width = layer.canvas.width;
    previous.height = layer.canvas.height;
    previous.getContext('2d').drawImage(layer.canvas, 0, 0);
    layer.canvas.width = width;
    layer.canvas.height = height;
    layer.ctx.drawImage(previous, 0, 0);
  });
  canvas.width = preview.width = width;
  canvas.height = preview.height = height;
  syncCanvas();
  fitCanvas();
  saveHistory();
  toast('Canvas resized');
});

$('gridBtn').addEventListener('click', () => {
  grid = !grid;
  paper.classList.toggle('grid', grid);
  $('gridBtn').style.color = grid ? 'var(--berry)' : '';
});

$('fitBtn').addEventListener('click', () => {
  fitCanvas();
  toast('Canvas fitted to workspace');
});
$('zoomInBtn').addEventListener('click', () => applyZoom(zoom * 1.2));
$('zoomOutBtn').addEventListener('click', () => applyZoom(zoom / 1.2));
$('quickEraserBtn').addEventListener('click', () => setTool('eraser'));
$('settingsToggleBtn').addEventListener('click', () => $('inspectorPanel').classList.toggle('mobile-open'));
wrap.addEventListener('wheel', event => {
  if (!event.ctrlKey && !event.metaKey) return;
  event.preventDefault();
  applyZoom(zoom * (event.deltaY < 0 ? 1.1 : 1 / 1.1), event.clientX, event.clientY);
}, { passive: false });
window.addEventListener('resize', () => {
  if (zoom > 1 || paper.offsetWidth > wrap.clientWidth || paper.offsetHeight > wrap.clientHeight) fitCanvas();
});

$('fullscreenBtn').addEventListener('click', async () => {
  try {
    if (!document.fullscreenElement) await wrap.requestFullscreen();
    else await document.exitFullscreen();
  } catch {
    toast('Fullscreen is not available in this browser');
  }
});

$('imageBtn').addEventListener('click', () => $('imageInput').click());
$('imageInput').addEventListener('change', event => {
  const file = event.target.files[0];
  if (!file) return;
  if (activeLayerLocked()) { toast('Unlock this layer before importing'); event.target.value = ''; return; }
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.onload = () => {
    const scale = Math.min(canvas.width / image.width, canvas.height / image.height, 1);
    const width = image.width * scale;
    const height = image.height * scale;
    layers[activeLayer].ctx.drawImage(
      image, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height
    );
    URL.revokeObjectURL(url);
    syncCanvas();
    saveHistory();
    toast('Reference image imported');
  };
  image.onerror = () => {
    URL.revokeObjectURL(url);
    toast('Could not open that image');
  };
  image.src = url;
  event.target.value = '';
});

$('eyedropperBtn').addEventListener('click', () => setTool('eyedropper'));
$('transparentToggle').addEventListener('change', event => {
  paper.classList.toggle('transparent', event.target.checked);
});

document.addEventListener('keyup', event => {
  if (event.code === 'Space') { spaceDown = false; wrap.classList.remove('pan-ready'); }
});

document.addEventListener('keydown', event => {
  const typing = ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName);
  if (event.code === 'Space' && !typing) {
    spaceDown = true;
    wrap.classList.add('pan-ready');
    event.preventDefault();
  }
  if (typing) return;
  const key = event.key.toLowerCase();
  const modifier = event.ctrlKey || event.metaKey;
  if (modifier && key === 'z') {
    event.preventDefault();
    undo();
  } else if (modifier && key === 'y') {
    event.preventDefault();
    redo();
  } else if (modifier && key === 's') {
    event.preventDefault();
    exportPNG();
  } else if (!modifier) {
    const shortcuts = {
      b: 'brush', p: 'pencil', m: 'marker', e: 'eraser',
      l: 'line', r: 'rect', o: 'circle', g: 'fill', t: 'text'
    };
    if (shortcuts[key]) setTool(shortcuts[key]);
  }
});

let toastTimer;
function toast(message) {
  const element = $('toast');
  element.textContent = message;
  element.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.classList.remove('show'), 1900);
}

init();
requestAnimationFrame(fitCanvas);
