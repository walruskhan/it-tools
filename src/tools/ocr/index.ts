import { Scan } from '@vicons/tabler';
import { defineTool } from '../tool';

export const tool = defineTool({
  name: 'OCR - Image to Text',
  path: '/ocr',
  description: 'Extract text from images using optical character recognition. Upload an image, draw a selection rectangle, and copy the extracted text.',
  keywords: ['ocr', 'image', 'text', 'recognition', 'extract', 'scan', 'optical'],
  component: () => import('./ocr.vue'),
  icon: Scan,
  createdAt: new Date('2026-05-19'),
});