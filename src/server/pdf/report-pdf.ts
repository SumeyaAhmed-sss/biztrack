/**
 * Server-only PDF rendering for reports, with pdf-lib (pure JS).
 * Built-in Helvetica: Latin text only (Amharic names would need an embedded
 * Ethiopic font — see note in the reports route).
 */
import { format, parseISO } from "date-fns";
import { type PDFFont, type PDFPage, PDFDocument, StandardFonts, rgb } from "pdf-lib";

import type { SeriesPoint } from "#/domain/dashboard";
import { APP_TIMEZONE } from "#/domain/dates";
import { formatMoney } from "#/domain/money";

import type { Report, ReportOf } from "../services/reports";
import { winAnsi } from "./text";

const hex = (h: string) =>
  rgb(
    Number.parseInt(h.slice(1, 3), 16) / 255,
    Number.parseInt(h.slice(3, 5), 16) / 255,
    Number.parseInt(h.slice(5, 7), 16) / 255,
  );
const C = {
  ink: hex("#111111"),
  muted: hex("#555555"),
  line: hex("#dddddd"),
  zebra: hex("#f6f6f6"),
  revenue: hex("#2a78d6"),
  expense: hex("#eb6834"),
};

const A4 = { w: 595.28, h: 841.89 };
const M = { x: 36, top: 36, bottom: 54 };
const CONTENT_W = A4.w - M.x * 2;
const BODY = 9;
const LINE = 12;

type Col<R> = { label: string; width: number; align?: "right"; render: (r: R) => string };
type Money = (c: number) => string;

/** A tiny flowing layout: a cursor that moves down and breaks pages. */
class Writer {
  pages: PDFPage[] = [];
  page!: PDFPage;
  y = 0;
  constructor(
    private doc: PDFDocument,
    readonly font: PDFFont,
    readonly bold: PDFFont,
    private header: (w: Writer) => void,
  ) {
    this.newPage();
  }

  newPage() {
    this.page = this.doc.addPage([A4.w, A4.h]);
    this.pages.push(this.page);
    this.y = A4.h - M.top;
    this.header(this);
  }

  /** Make sure `h` points fit on this page, else start a new one. Returns true on a break. */
  ensure(h: number) {
    if (this.y - h < M.bottom) {
      this.newPage();
      return true;
    }
    return false;
  }

  width(text: string, size = BODY, font = this.font) {
    return font.widthOfTextAtSize(winAnsi(text), size);
  }

  text(
    text: string,
    x: number,
    y: number,
    opts: { size?: number; font?: PDFFont; color?: ReturnType<typeof rgb> } = {},
  ) {
    this.page.drawText(winAnsi(text), {
      x,
      y,
      size: opts.size ?? BODY,
      font: opts.font ?? this.font,
      color: opts.color ?? C.ink,
    });
  }

  /** Split text into lines that fit `maxW`. */
  wrap(text: string, maxW: number, size = BODY, font = this.font): string[] {
    const words = winAnsi(text).split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let cur = "";
    for (const word of words) {
      const next = cur ? `${cur} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= maxW) cur = next;
      else {
        if (cur) lines.push(cur);
        // a single word longer than the column: cut it
        let w = word;
        while (font.widthOfTextAtSize(w, size) > maxW && w.length > 1) w = w.slice(0, -1);
        cur = w;
      }
    }
    if (cur) lines.push(cur);
    return lines.length ? lines : [""];
  }

  h2(title: string, opts: { pageBreak?: boolean } = {}) {
    if (opts.pageBreak && this.y < A4.h - M.top - 80) this.newPage();
    this.ensure(40);
    this.y -= 14 + 11;
    this.text(title, M.x, this.y, { size: 11, font: this.bold });
    this.y -= 6;
  }

  note(text: string) {
    for (const line of this.wrap(text, CONTENT_W)) {
      this.ensure(LINE);
      this.y -= LINE;
      this.text(line, M.x, this.y + 3, { color: C.muted });
    }
  }

  tiles(items: { label: string; value: string }[]) {
    const gap = 8;
    const h = 40;
    const w = (CONTENT_W - gap * (items.length - 1)) / items.length;
    this.ensure(h + 4);
    const top = this.y;
    items.forEach((t, i) => {
      const x = M.x + i * (w + gap);
      this.page.drawRectangle({
        x,
        y: top - h,
        width: w,
        height: h,
        borderColor: C.line,
        borderWidth: 1,
      });
      this.text(t.label, x + 8, top - 15, { size: 8, color: C.muted });
      this.text(t.value, x + 8, top - 32, { size: 13, font: this.bold });
    });
    this.y = top - h - 4;
  }

  table<R>(cols: Col<R>[], rows: R[], empty = "No data in this period.") {
    if (rows.length === 0) return this.note(empty);
    const pad = 4;
    const widths = cols.map((c) => (c.width / 100) * CONTENT_W);
    const xs = widths.map((_, i) => M.x + widths.slice(0, i).reduce((a, b) => a + b, 0));

    const cell = (text: string, i: number, y: number, font: PDFFont, align?: "right") => {
      const x =
        align === "right" ? xs[i] + widths[i] - pad - this.width(text, BODY, font) : xs[i] + pad;
      this.text(text, x, y, { font });
    };
    const head = () => {
      this.y -= 16;
      cols.forEach((c, i) => cell(c.label, i, this.y + 5, this.bold, c.align));
      this.page.drawLine({
        start: { x: M.x, y: this.y },
        end: { x: M.x + CONTENT_W, y: this.y },
        thickness: 0.5,
        color: C.ink,
      });
    };

    this.ensure(16 + LINE * 2);
    head();
    rows.forEach((r, ri) => {
      const cells = cols.map((c, i) =>
        c.align === "right" ? [winAnsi(c.render(r))] : this.wrap(c.render(r), widths[i] - pad * 2),
      );
      const h = Math.max(...cells.map((l) => l.length)) * LINE + 3;
      if (this.ensure(h)) head(); // repeat the header on a new page
      const top = this.y;
      if (ri % 2)
        this.page.drawRectangle({
          x: M.x,
          y: top - h,
          width: CONTENT_W,
          height: h,
          color: C.zebra,
        });
      cells.forEach((lines, i) =>
        lines.forEach((line, li) =>
          cell(line, i, top - (li + 1) * LINE + 2, this.font, cols[i].align),
        ),
      );
      this.y = top - h;
      this.page.drawLine({
        start: { x: M.x, y: this.y },
        end: { x: M.x + CONTENT_W, y: this.y },
        thickness: 0.5,
        color: C.line,
      });
    });
  }

  /** Weekly profit bars around a zero line (positive = blue, negative = orange). */
  profitTrend(data: SeriesPoint[], money: Money) {
    const W = Math.min(520, CONTENT_W);
    const H = 140;
    const pad = { top: 10, bottom: 22, left: 4, right: 4 };
    this.ensure(H + LINE);
    const top = this.y;
    const maxAbs = Math.max(1, ...data.map((d) => Math.abs(d.profit)));
    const hasNeg = data.some((d) => d.profit < 0);
    const plotH = H - pad.top - pad.bottom;
    // pdf-lib's origin is bottom-left: convert from the top-down chart coordinates
    const Y = (fromTop: number) => top - fromTop;
    const zero = pad.top + (hasNeg ? plotH / 2 : plotH);
    const scale = (hasNeg ? plotH / 2 : plotH) / maxAbs;
    const slot = (W - pad.left - pad.right) / Math.max(data.length, 1);
    const barW = Math.min(28, slot * 0.6);
    const every = Math.ceil(data.length / 12);
    data.forEach((d, i) => {
      const h = Math.max(Math.abs(d.profit) * scale, 0.5);
      const x = M.x + pad.left + i * slot + (slot - barW) / 2;
      this.page.drawRectangle({
        x,
        y: d.profit >= 0 ? Y(zero) : Y(zero) - h,
        width: barW,
        height: h,
        color: d.profit >= 0 ? C.revenue : C.expense,
      });
      if (i % every === 0) {
        const cx = M.x + pad.left + i * slot + slot / 2;
        this.text(d.label, cx - this.width(d.label, 7) / 2, Y(H - 6), { size: 7, color: C.muted });
      }
    });
    this.page.drawLine({
      start: { x: M.x + pad.left, y: Y(zero) },
      end: { x: M.x + W - pad.right, y: Y(zero) },
      thickness: 0.75,
      color: C.ink,
    });
    this.y = top - H;
    this.note(`Blue bars = profit, orange bars = loss. Largest week: ${money(maxAbs)}.`);
  }
}

const share = (n: number) => `${n}%`;

/** Generation time in the business timezone (the server runs in UTC). */
const generatedText = (d: Date) =>
  `${new Intl.DateTimeFormat("en-GB", {
    timeZone: APP_TIMEZONE,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d)} (EAT)`;

const breakdown = (label: string, money: Money) =>
  [
    { label, width: 55, render: (x) => x.label },
    { label: "Entries", width: 15, align: "right", render: (x) => String(x.count) },
    { label: "Amount", width: 20, align: "right", render: (x) => money(x.amount) },
    { label: "Share", width: 10, align: "right", render: (x) => share(x.share) },
  ] as Col<{ label: string; count: number; amount: number; share: number }>[];

function pnlBody(w: Writer, r: ReportOf<"pnl">, money: Money) {
  const d = r.data;
  w.tiles([
    { label: "Revenue", value: money(d.totals.revenue) },
    { label: "Gross profit", value: money(d.totals.grossProfit) },
    { label: d.totals.profit < 0 ? "Net loss" : "Net profit", value: money(d.totals.profit) },
    { label: "Profit margin", value: d.totals.margin == null ? "-" : `${d.totals.margin}%` },
  ]);
  w.h2("Profit statement");
  w.table(
    [
      { label: "", width: 70, render: (x) => x.label },
      { label: "Amount", width: 30, align: "right", render: (x) => money(x.value) },
    ],
    [
      { label: "Sales", value: d.totals.revenue },
      { label: "Cost of goods sold", value: -d.totals.cogs },
      {
        label: `Gross profit${d.totals.grossMargin == null ? "" : ` (${d.totals.grossMargin}%)`}`,
        value: d.totals.grossProfit,
      },
      { label: "Operating expenses", value: -d.totals.expenses },
      { label: "Damaged, expired or lost stock", value: -d.totals.stockLosses },
      { label: d.totals.profit < 0 ? "Net loss" : "Net profit", value: d.totals.profit },
    ],
  );
  w.note(
    `Stock purchases paid in this period: ${money(d.totals.stockPurchases)}. They are not expenses: their cost counts when the goods sell.`,
  );
  w.h2("Weekly profit trend");
  w.profitTrend(d.weekly, money);

  w.h2("Revenue by category");
  w.table(breakdown("Category", money), d.revenueByCategory);
  w.h2("Revenue by source");
  w.table(breakdown("Source", money), d.revenueBySource);
  w.h2("Operating expenses by category");
  w.table(breakdown("Category", money), d.expensesByCategory);

  w.h2("Owner equity", { pageBreak: true });
  w.tiles([
    { label: "Opening equity", value: money(d.equity.opening) },
    { label: "Closing equity", value: money(d.equity.closing) },
    { label: "Change", value: money(d.equity.closing - d.equity.opening) },
  ]);
  for (const k of ["monthly", "yearly"] as const) {
    w.h2(k === "monthly" ? "By month" : "By year");
    w.table(
      [
        { label: k === "monthly" ? "Month" : "Year", width: 20, render: (x) => x.label },
        { label: "Opening", width: 16, align: "right", render: (x) => money(x.opening) },
        { label: "Capital in", width: 16, align: "right", render: (x) => money(x.contributions) },
        { label: "Withdrawn", width: 16, align: "right", render: (x) => money(x.drawings) },
        { label: "Profit", width: 16, align: "right", render: (x) => money(x.profit) },
        { label: "Closing", width: 16, align: "right", render: (x) => money(x.closing) },
      ],
      d.equity[k],
    );
  }

  w.h2("Daily sales and costs", { pageBreak: true });
  w.table(
    [
      { label: "Date", width: 25, render: (x) => format(parseISO(x.date), "EEE d MMM yyyy") },
      { label: "Sales", width: 25, align: "right", render: (x) => money(x.revenue) },
      { label: "Costs", width: 25, align: "right", render: (x) => money(x.expenses) },
      { label: "Profit", width: 25, align: "right", render: (x) => money(x.profit) },
    ],
    d.daily,
    "No transactions in this period.",
  );
}

function expensesBody(w: Writer, r: ReportOf<"expenses">, money: Money) {
  const d = r.data;
  w.tiles([
    { label: "Total spent", value: money(d.total) },
    { label: "Entries", value: String(d.count) },
    { label: "Categories", value: String(d.byCategory.length) },
  ]);
  w.h2("By category");
  w.table(breakdown("Category", money), d.byCategory);
  w.h2("By payment method");
  w.table(breakdown("Method", money), d.byMethod);
  w.h2("Largest expenses");
  w.table(
    [
      { label: "Date", width: 18, render: (x) => format(parseISO(x.date), "d MMM yyyy") },
      { label: "Category", width: 22, render: (x) => x.category },
      { label: "Description", width: 40, render: (x) => x.description ?? "" },
      { label: "Amount", width: 20, align: "right", render: (x) => money(x.amount) },
    ],
    d.largest,
  );
}

function revenueBody(w: Writer, r: ReportOf<"revenue">, money: Money) {
  const d = r.data;
  w.tiles([
    { label: "Total received", value: money(d.total) },
    { label: "Entries", value: String(d.count) },
    { label: "Sources", value: String(d.bySource.length) },
  ]);
  w.h2("By source");
  w.table(breakdown("Source", money), d.bySource);
  w.h2("By category");
  w.table(breakdown("Category", money), d.byCategory);
  w.h2("By payment method");
  w.table(breakdown("Method", money), d.byMethod);
}

function productsBody(w: Writer, r: ReportOf<"products">, money: Money) {
  const d = r.data;
  w.tiles([
    { label: "Items sold", value: String(d.totalSold) },
    { label: "Sales value", value: money(d.totalValue) },
    { label: "Products", value: String(d.productCount) },
  ]);
  w.h2("Top sellers (by sales value)");
  w.table(
    [
      { label: "#", width: 6, render: (x) => String(d.top.indexOf(x) + 1) },
      { label: "Product", width: 44, render: (x) => x.name },
      { label: "Sales value", width: 20, align: "right", render: (x) => money(x.salesValue) },
      { label: "Qty sold", width: 15, align: "right", render: (x) => String(x.qtySold) },
      { label: "In stock", width: 15, align: "right", render: (x) => String(x.inStock) },
    ],
    d.top,
    "No product sales in this period.",
  );
  w.h2("Slowest movers (by quantity sold)");
  w.table(
    [
      { label: "Product", width: 40, render: (x) => x.name },
      { label: "Qty sold", width: 15, align: "right", render: (x) => String(x.qtySold) },
      {
        label: "Days since last sale",
        width: 25,
        align: "right",
        render: (x) => (x.daysSinceLastSale == null ? "Never sold" : String(x.daysSinceLastSale)),
      },
      { label: "In stock", width: 20, align: "right", render: (x) => String(x.inStock) },
    ],
    d.slow,
    "No other products.",
  );
  w.h2("Restocking suggestions");
  w.table(
    [
      { label: "Product", width: 35, render: (x) => x.name },
      { label: "Suggestion", width: 65, render: (x) => x.text },
    ],
    d.suggestions,
    "Stock levels look fine for current sales.",
  );
}

export async function renderReportPdf(report: Report): Promise<Uint8Array> {
  const money = (c: number) => formatMoney(c, report.business.currency);
  const range = `${format(parseISO(report.range.from), "d MMM yyyy")} - ${format(parseISO(report.range.to), "d MMM yyyy")}`;

  const doc = await PDFDocument.create();
  doc.setTitle(winAnsi(`${report.title} - ${report.business.name}`));
  doc.setAuthor("BizTrack");
  doc.setCreator("BizTrack");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const w = new Writer(doc, font, bold, (wr) => {
    wr.text(report.business.name, M.x, wr.y - 16, { size: 16, font: bold });
    wr.text(report.title, M.x, wr.y - 31, { size: 12 });
    wr.text(`${range} · Amounts in ${report.business.currency}`, M.x, wr.y - 44, {
      color: C.muted,
    });
    wr.page.drawLine({
      start: { x: M.x, y: wr.y - 52 },
      end: { x: A4.w - M.x, y: wr.y - 52 },
      thickness: 1,
      color: C.ink,
    });
    wr.y -= 52 + 16;
  });

  switch (report.type) {
    case "pnl":
      pnlBody(w, report, money);
      break;
    case "expenses":
      expensesBody(w, report, money);
      break;
    case "revenue":
      revenueBody(w, report, money);
      break;
    case "products":
      productsBody(w, report, money);
      break;
  }

  const generated = `Generated by BizTrack on ${generatedText(report.generatedAt)}`;
  w.pages.forEach((page, i) => {
    const label = `Page ${i + 1} of ${w.pages.length}`;
    page.drawText(winAnsi(generated), { x: M.x, y: 24, size: 8, font, color: C.muted });
    page.drawText(label, {
      x: A4.w - M.x - font.widthOfTextAtSize(label, 8),
      y: 24,
      size: 8,
      font,
      color: C.muted,
    });
  });
  return doc.save();
}

export function reportFilename(report: Report): string {
  const slug = (v: string) =>
    v
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
  return `${slug(report.business.name) || "business"}-${slug(report.title)}-${report.range.from}-to-${report.range.to}.pdf`;
}
