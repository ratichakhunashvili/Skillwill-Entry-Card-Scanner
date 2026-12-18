/** Reused Tesseract workers: Georgian text, and numbers. Settings never cross over. */
import { createWorker, OEM, PSM, type Worker } from 'tesseract.js';
import type { Gray } from '../vision/image';
import type { LineKind, LineReader, LineResult } from './reader';

function toCanvas(img: Gray): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const context = canvas.getContext('2d')!;
  const pixels = context.createImageData(img.width, img.height);
  for (let i = 0; i < img.data.length; i++) {
    const v = img.data[i]!;
    pixels.data.set([v, v, v, 255], i * 4);
  }
  context.putImageData(pixels, 0, 0);
  return canvas;
}

/** A worker that does one job at a time; jobs for the same worker wait in line. */
interface Lane { worker: Worker; chain: Promise<unknown>; waiting: number }

/**
 * A second text lane reads a name and a programme side by side, which saves a few tenths of a
 * second. It loads after the first is ready, so it never delays the start or blocks reading.
 */
const TEXT_LANES = 2;

export class OcrEngine implements LineReader {
  private texts: Lane[] = [];
  private numbers: Lane | null = null;
  private loading: Promise<void> | null = null;

  /** Loads workers and language data once. A failed load can be retried. */
  load(): Promise<void> {
    this.loading ??= this.create().catch((error) => {
      this.loading = null;
      throw error;
    });
    return this.loading;
  }

  private async create(): Promise<void> {
    const base = new URL('ocr/', document.baseURI).href;
    const options = {
      workerPath: `${base}worker.min.js`,
      corePath: `${base}core`,
      langPath: `${base}lang`,
      workerBlobURL: false,
      // HTTP caching handles the models; nothing is written to IndexedDB.
      cacheMethod: 'none',
      gzip: true,
      // Errors are reported without any recognised text.
      errorHandler: () => console.warn('OCR worker error'),
    };
    const text = async () => {
      const worker = await createWorker('kat', OEM.LSTM_ONLY, options);
      await worker.setParameters({
        tessedit_pageseg_mode: PSM.SINGLE_LINE,
        preserve_interword_spaces: '1',
        user_defined_dpi: '300',
      });
      return worker;
    };
    const number = async () => {
      const worker = await createWorker('eng', OEM.LSTM_ONLY, options, { load_system_dawg: '0', load_freq_dawg: '0' });
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE, user_defined_dpi: '300' });
      return worker;
    };
    const lane = (worker: Worker): Lane => ({ worker, chain: Promise.resolve(), waiting: 0 });
    const [numbers, first] = await Promise.all([number(), text()]);
    this.numbers = lane(numbers);
    this.texts = [lane(first)];
    // Extra text lanes join later; if one cannot load, reading carries on without it.
    for (let i = 1; i < TEXT_LANES; i++) {
      void text().then((worker) => { this.texts.push(lane(worker)); }).catch(() => undefined);
    }
  }

  async read(img: Gray, kind: LineKind): Promise<LineResult> {
    await this.load();
    const lane = kind === 'text' ? this.texts.reduce((a, b) => (b.waiting < a.waiting ? b : a)) : this.numbers!;
    lane.waiting++;
    const job = lane.chain.then(async () => {
      const canvas = toCanvas(img);
      try {
        const { worker } = lane;
        if (kind !== 'text') {
          const allowed = { latin: '', digits: '0123456789', code: '0123456789,' }[kind];
          await worker.setParameters({ tessedit_char_whitelist: allowed });
        }
        const { data } = await worker.recognize(canvas);
        return { text: data.text.trim(), confidence: data.confidence };
      } finally {
        canvas.width = canvas.height = 0;
      }
    });
    lane.chain = job.catch(() => undefined).then(() => { lane.waiting--; });
    return job;
  }
}
