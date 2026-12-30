import { format, parseISO } from "date-fns";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

import { formatMoney } from "#/domain/money";

import { readReceipt } from "../storage";
import { winAnsi } from "./text";

type BundleItem = {
  id: number;
  date: string;
  amount: number;
  category: string;
  description: string | null;
  mime: string;
  path: string;
};

const A4 = { w: 595.28, h: 841.89 };
const MARGIN = 36;
const CAPTION_H = 40;

/**
 * Merge receipts into one PDF: image receipts get an A4 page with a caption,
 * PDF receipts have their pages copied in as-is.
 */
export async function buildReceiptBundle(
  items: BundleItem[],
  meta: { businessName: string; currency: string },
): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  out.setTitle(winAnsi(`Receipts - ${meta.businessName}`));
  out.setCreator("BizTrack");
  const font = await out.embedFont(StandardFonts.Helvetica);
  const bold = await out.embedFont(StandardFonts.HelveticaBold);

  for (const item of items) {
    const bytes = await readReceipt(item.path);
    const caption = winAnsi(
      `#${item.id} · ${format(parseISO(item.date), "d MMM yyyy")} · ${item.category} · ${formatMoney(item.amount, meta.currency)}`,
    );

    if (item.mime === "application/pdf") {
      const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
      const pages = await out.copyPages(src, src.getPageIndices());
      for (const p of pages) out.addPage(p);
      continue;
    }

    const img = item.mime === "image/png" ? await out.embedPng(bytes) : await out.embedJpg(bytes);
    const page = out.addPage([A4.w, A4.h]);
    page.drawText(caption, { x: MARGIN, y: A4.h - MARGIN - 12, size: 11, font: bold });
    if (item.description)
      page.drawText(winAnsi(item.description).slice(0, 110), {
        x: MARGIN,
        y: A4.h - MARGIN - 28,
        size: 9,
        font,
        color: rgb(0.33, 0.33, 0.33),
      });
    const maxW = A4.w - MARGIN * 2;
    const maxH = A4.h - MARGIN * 2 - CAPTION_H;
    const scale = Math.min(maxW / img.width, maxH / img.height, 1);
    const w = img.width * scale;
    const h = img.height * scale;
    page.drawImage(img, {
      x: MARGIN + (maxW - w) / 2,
      y: MARGIN + (maxH - h),
      width: w,
      height: h,
    });
  }
  return out.save();
}
