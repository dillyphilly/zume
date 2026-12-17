import * as mupdf from "mupdf";
import { readFileSync } from "fs";

const BOTTOM_MARGIN_PT = 36; // 0.5in, matches template geometry

export interface Measure { pages: number; /** inches of free space between last ink and the bottom margin (last page) */ slackIn: number }

export function measurePDF(path: string): Measure {
  const doc = mupdf.Document.openDocument(readFileSync(path), "application/pdf");
  const pages = doc.countPages();
  const page = doc.loadPage(pages - 1);
  const pix = page.toPixmap(mupdf.Matrix.scale(1, 1), mupdf.ColorSpace.DeviceGray, false, true);
  const w = pix.getWidth(), h = pix.getHeight(), px = pix.getPixels();
  let last = 0;
  for (let y = h - 1; y >= 0 && !last; y--) for (let x = 0; x < w; x++) if (px[y * w + x]! < 200) { last = y + 1; break; }
  return { pages, slackIn: Math.max(0, (h - BOTTOM_MARGIN_PT - last) / 72) };
}
