import { createWorker } from 'tesseract.js';
import type { Worker } from 'tesseract.js';

let workerInstance: Worker | null = null;
let workerInitPromise: Promise<Worker> | null = null;

export type ProgressCallback = (progress: number, status: string) => void;

async function getWorker(onProgress?: ProgressCallback): Promise<Worker> {
  if (workerInstance) {
    return workerInstance;
  }
  if (workerInitPromise) {
    return workerInitPromise;
  }

  workerInitPromise = createWorker('eng', undefined, {
    logger: (m) => {
      if (onProgress && typeof m.progress === 'number') {
        onProgress(m.progress, m.status);
      }
    },
  }).then((w) => {
    workerInstance = w;
    workerInitPromise = null;
    return w;
  });

  return workerInitPromise;
}

export async function terminateWorker(): Promise<void> {
  if (workerInstance) {
    await workerInstance.terminate();
    workerInstance = null;
  }
  workerInitPromise = null;
}

export async function recognizeCanvas(
  canvas: HTMLCanvasElement,
  onProgress?: ProgressCallback,
): Promise<string> {
  const worker = await getWorker(onProgress);
  const result = await worker.recognize(canvas);
  return result.data.text.trim();
}
