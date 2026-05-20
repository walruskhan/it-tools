<script setup lang="ts">
import { Crosshair, HandMove } from '@vicons/tabler';
import { useCopy } from '@/composable/copy';
import { recognizeCanvas, terminateWorker } from './ocr.service';

// --- Refs ---
const viewerContainer = ref<HTMLDivElement>();
const imageCanvas = ref<HTMLCanvasElement>();
const selectionCanvas = ref<HTMLCanvasElement>();

// --- State ---
const hasImage = ref(false);
const isProcessing = ref(false);
const ocrStatus = ref('');
const extractedText = ref('');
const viewerHeight = ref('400px');

// --- Zoom / Pan ---
const zoom = ref(1);
const panX = ref(0);
const panY = ref(0);
const MIN_ZOOM = 0.05;
const MAX_ZOOM = 20;

// --- Interaction mode ---
const isPanMode = ref(false);

// --- Selection state ---
const isDragging = ref(false);
const selectionStart = ref({ x: 0, y: 0 });
const selectionEnd = ref({ x: 0, y: 0 });

// --- Pan state ---
const isPanning = ref(false);
const panStartPos = ref({ x: 0, y: 0 });

// --- Clipboard ---
const { copy, isJustCopied } = useCopy({
  source: extractedText,
  text: 'Text copied to clipboard',
});

const computedCursor = computed(() => {
  if (isPanning.value) return 'grabbing';
  if (isPanMode.value) return 'grab';
  return 'crosshair';
});

// --- File upload ---
function onFileUpload(file: File) {
  if (!file.type.startsWith('image/')) {
    return;
  }

  const img = new Image();
  const url = URL.createObjectURL(file);

  img.onload = async () => {
    hasImage.value = true;
    extractedText.value = '';
    isPanMode.value = false;

    await nextTick();

    const canvas = imageCanvas.value;
    if (!canvas) {
      return;
    }

    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return;
    }
    ctx.drawImage(img, 0, 0);

    const selCanvas = selectionCanvas.value;
    if (selCanvas) {
      selCanvas.width = img.naturalWidth;
      selCanvas.height = img.naturalHeight;
    }

    fitImage();
    clearSelection();
    URL.revokeObjectURL(url);
  };

  img.src = url;
}

// --- Zoom / Pan controls ---
function applyZoom(newZoom: number, origin: { clientX: number; clientY: number } | null) {
  const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, newZoom));
  if (origin) {
    const container = viewerContainer.value;
    if (!container) {
      return;
    }
    const rect = container.getBoundingClientRect();
    const mx = origin.clientX - rect.left;
    const my = origin.clientY - rect.top;
    panX.value = mx - (mx - panX.value) * (clamped / zoom.value);
    panY.value = my - (my - panY.value) * (clamped / zoom.value);
  }
  zoom.value = clamped;
}

function zoomIn() {
  applyZoom(zoom.value * 1.25, null);
}

function zoomOut() {
  applyZoom(zoom.value / 1.25, null);
}

function fitImage() {
  const canvas = imageCanvas.value;
  const container = viewerContainer.value;
  if (!canvas || !container) {
    return;
  }
  const maxW = container.clientWidth || 800;
  const maxH = 500;
  const fitZoom = Math.min(1, maxW / canvas.width, maxH / canvas.height);
  zoom.value = fitZoom;
  panX.value = 0;
  panY.value = 0;
  viewerHeight.value = `${Math.max(150, Math.min(500, Math.round(canvas.height * fitZoom)))}px`;
}

function onWheel(event: WheelEvent) {
  const factor = event.deltaY > 0 ? 0.9 : 1.1;
  applyZoom(zoom.value * factor, event);
}

// --- Coordinate conversion: container-relative mouse → image-buffer coords ---
function toImageCoords(event: MouseEvent) {
  const container = viewerContainer.value;
  if (!container) {
    return { x: 0, y: 0 };
  }
  const rect = container.getBoundingClientRect();
  return {
    x: Math.round((event.clientX - rect.left - panX.value) / zoom.value),
    y: Math.round((event.clientY - rect.top - panY.value) / zoom.value),
  };
}

function clampToCanvas(x: number, y: number) {
  const canvas = imageCanvas.value;
  if (!canvas) {
    return { x, y };
  }
  return {
    x: Math.max(0, Math.min(canvas.width, x)),
    y: Math.max(0, Math.min(canvas.height, y)),
  };
}

// --- Container mouse events (handle both pan and select) ---
function onContainerMouseDown(event: MouseEvent) {
  event.preventDefault();

  // Right-click always pans
  if (event.button === 2) {
    isPanning.value = true;
    panStartPos.value = { x: event.clientX - panX.value, y: event.clientY - panY.value };
    return;
  }

  if (event.button !== 0) {
    return;
  }

  if (isPanMode.value) {
    isPanning.value = true;
    panStartPos.value = { x: event.clientX - panX.value, y: event.clientY - panY.value };
  }
  else {
    const raw = toImageCoords(event);
    const coords = clampToCanvas(raw.x, raw.y);
    selectionStart.value = coords;
    selectionEnd.value = coords;
    isDragging.value = true;
  }
}

function onContainerMouseMove(event: MouseEvent) {
  if (isPanning.value) {
    panX.value = event.clientX - panStartPos.value.x;
    panY.value = event.clientY - panStartPos.value.y;
    return;
  }

  if (isDragging.value) {
    const raw = toImageCoords(event);
    selectionEnd.value = clampToCanvas(raw.x, raw.y);
    drawSelectionRect();
  }
}

function onContainerMouseUp(event: MouseEvent) {
  if (isPanning.value && (event.button === 2 || event.button === 0)) {
    isPanning.value = false;
    return;
  }

  if (isDragging.value) {
    isDragging.value = false;
    const raw = toImageCoords(event);
    selectionEnd.value = clampToCanvas(raw.x, raw.y);
    drawSelectionRect();

    const { x, y, width, height } = getNormalizedRect();
    if (width > 5 && height > 5) {
      runOcrOnRegion(x, y, width, height);
    }
  }
}

function onContainerMouseLeave() {
  isPanning.value = false;
  if (isDragging.value) {
    isDragging.value = false;
    drawSelectionRect();
  }
}

// --- Selection drawing ---
function getNormalizedRect() {
  const x = Math.min(selectionStart.value.x, selectionEnd.value.x);
  const y = Math.min(selectionStart.value.y, selectionEnd.value.y);
  const width = Math.abs(selectionEnd.value.x - selectionStart.value.x);
  const height = Math.abs(selectionEnd.value.y - selectionStart.value.y);
  return { x, y, width, height };
}

function drawSelectionRect() {
  const canvas = selectionCanvas.value;
  if (!canvas) {
    return;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return;
  }

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const { x, y, width, height } = getNormalizedRect();
  if (width < 2 || height < 2) {
    return;
  }

  ctx.save();
  ctx.strokeStyle = '#18a058';
  ctx.lineWidth = Math.max(2, canvas.width / 500);
  ctx.setLineDash([6, 3]);
  ctx.strokeRect(x, y, width, height);
  ctx.fillStyle = 'rgba(24, 160, 88, 0.08)';
  ctx.fillRect(x, y, width, height);
  ctx.restore();
}

function clearSelection() {
  selectionStart.value = { x: 0, y: 0 };
  selectionEnd.value = { x: 0, y: 0 };
  const canvas = selectionCanvas.value;
  if (canvas) {
    canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
  }
}

// --- OCR ---
async function runOcrOnRegion(x: number, y: number, width: number, height: number) {
  const imgCanvas = imageCanvas.value;
  if (!imgCanvas) {
    return;
  }

  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = width;
  cropCanvas.height = height;
  const ctx = cropCanvas.getContext('2d');
  if (!ctx) {
    return;
  }
  ctx.drawImage(imgCanvas, x, y, width, height, 0, 0, width, height);
  await runOcr(cropCanvas);
}

async function runOcrOnFullImage() {
  const imgCanvas = imageCanvas.value;
  if (!imgCanvas) {
    return;
  }
  clearSelection();
  await runOcr(imgCanvas);
}

async function runOcr(source: HTMLCanvasElement) {
  isProcessing.value = true;
  ocrStatus.value = 'Initializing...';
  extractedText.value = '';

  try {
    const text = await recognizeCanvas(source, (_progress, status) => {
      ocrStatus.value = status;
    });
    extractedText.value = text || 'No text detected.';
  }
  catch (err) {
    extractedText.value = `Error: ${(err as Error).message}`;
  }
  finally {
    isProcessing.value = false;
    ocrStatus.value = '';
  }
}

// --- Clear ---
function clearAll() {
  hasImage.value = false;
  extractedText.value = '';
  clearSelection();
  zoom.value = 1;
  panX.value = 0;
  panY.value = 0;
  const canvas = imageCanvas.value;
  if (canvas) {
    canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
  }
}

onUnmounted(() => {
  terminateWorker();
});
</script>

<template>
  <c-card title="OCR - Image to Text">
    <div v-if="!hasImage">
      <c-file-upload
        accept="image/*"
        title="Drag and drop an image here, or click to select one..."
        @file-upload="onFileUpload"
      />
    </div>

    <div v-else>
      <!-- Toolbar -->
      <div flex items-center gap-1 mb-2 flex-wrap>
        <n-button size="small" :disabled="isProcessing" @click="zoomOut">
          −
        </n-button>
        <span w-14 text-center text-sm op-70>{{ Math.round(zoom * 100) }}%</span>
        <n-button size="small" :disabled="isProcessing" @click="zoomIn">
          +
        </n-button>
        <n-button size="small" @click="fitImage">
          Fit
        </n-button>
        <div flex-1 />
        <n-tooltip>
          <template #trigger>
            <n-button
              size="small"
              :type="isPanMode ? 'primary' : 'default'"
              @click="isPanMode = !isPanMode"
            >
              <template #icon>
                <n-icon :component="isPanMode ? HandMove : Crosshair" />
              </template>
            </n-button>
          </template>
          {{ isPanMode ? 'Pan mode (click to switch to Select)' : 'Select mode (click to switch to Pan)' }}
        </n-tooltip>
      </div>

      <p op-50 text-xs mb-2>
        <template v-if="isPanMode">
          Left drag to pan · Right drag to pan · Scroll to zoom
        </template>
        <template v-else>
          Left drag to select text region · Right drag to pan · Scroll to zoom
        </template>
      </p>

      <!-- Viewer -->
      <div
        ref="viewerContainer"
        :style="{
          height: viewerHeight,
          overflow: 'hidden',
          position: 'relative',
          cursor: computedCursor,
          borderRadius: '4px',
          background: 'rgba(128,128,128,0.08)',
        }"
        @wheel.prevent="onWheel"
        @mousedown="onContainerMouseDown"
        @mousemove="onContainerMouseMove"
        @mouseup="onContainerMouseUp"
        @mouseleave="onContainerMouseLeave"
        @contextmenu.prevent
      >
        <div
          :style="{
            position: 'absolute',
            top: 0,
            left: 0,
            transformOrigin: '0 0',
            transform: `translate(${panX}px, ${panY}px) scale(${zoom})`,
          }"
        >
          <canvas ref="imageCanvas" style="display: block;" />
          <canvas
            ref="selectionCanvas"
            style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; pointer-events: none;"
          />
        </div>
      </div>

      <div v-if="isProcessing" mt-3 flex items-center gap-3>
        <n-spin size="small" />
        <span op-60 text-sm capitalize>{{ ocrStatus || 'Processing...' }}</span>
      </div>

      <div flex gap-2 mt-3>
        <c-button :disabled="isProcessing" @click="runOcrOnFullImage">
          Recognize full image
        </c-button>
        <c-button :disabled="isProcessing" @click="clearAll">
          Clear
        </c-button>
      </div>
    </div>

    <div v-if="extractedText" mt-4>
      <c-input-text
        :value="extractedText"
        label="Extracted text"
        multiline
        readonly
        :rows="6"
      />
      <div flex justify-end mt-2>
        <c-button @click="copy()">
          {{ isJustCopied ? 'Copied!' : 'Copy to clipboard' }}
        </c-button>
      </div>
    </div>
  </c-card>
</template>

<style lang="less" scoped>
</style>
