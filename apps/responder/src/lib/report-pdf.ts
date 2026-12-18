import { code128Bars } from "./code128";
import { stripBidiIsolates } from "./report-pdf-lines";

export type ReportSheetFact = {
  label: string;
  value: string;
  /** Draw the value as a left-to-right run (times, percents, coordinates). */
  ltr?: boolean;
};

export type ReportSheetBreakdownRow = {
  factor: string;
  points: string;
  reason: string;
};

export type ReportSheet = {
  dir: "rtl" | "ltr";
  appName: string;
  title: string;
  /** Handling line. The sheet holds a precise location and the citizen's own words. */
  internalUse: string;
  hazard: string;
  localId: string;
  /** Level word (critical/high/medium/low) in the page language. */
  priorityLabel: string;
  /** Closed enum used only for greyscale fill; the word is in priorityLabel. */
  priority: "critical" | "high" | "medium" | "low";
  /** Isolated "87 / 100". */
  scoreOutOf: string;
  facts: ReportSheetFact[];
  breakdownHeading: string;
  breakdownColumns: { factor: string; points: string; reason: string };
  breakdown: ReportSheetBreakdownRow[];
  /** Present only when the raw total exceeded 100. */
  capNote?: string;
  extras: string[];
  weatherHeading: string;
  /** Weather sentence without the trailing signed points. */
  weatherLead: string;
  /** Isolated "+15" / "+0", drawn as an LTR run so the plus stays before the digits. */
  weatherPoints: string;
  weatherNote: string | null;
  noteLabel: string;
  note: string;
  locationLabel: string;
  locationDetail: string;
  /** Coordinates stored in the barcode, or null when the report has no fix. */
  barcode: string | null;
  barcodeCaption: string;
  noBarcode: string;
};

const PAGE_W = 595;
const PAGE_H = 842;
const PAD = 28;
const FONT = "'IBM Plex Sans Arabic', sans-serif";
const INK = "#111111";
const MUTED = "#555555";
const RULE = "#b5b5b5";
const BAND = "#ececec";
const ROW_BG = "#f3f3f3";

const PRIORITY_BOX: Record<ReportSheet["priority"], { fill: string; ink: string }> = {
  critical: { fill: "#111111", ink: "#ffffff" },
  high: { fill: "#333333", ink: "#ffffff" },
  medium: { fill: "#6a6a6a", ink: "#ffffff" },
  low: { fill: "#d8d8d8", ink: "#111111" },
};

const LRI_CHAR = "\u2066";
const RLI_CHAR = "\u2067";
const FSI_CHAR = "\u2068";
/** LRI/FSI runs, or a number/date/time/percent that must stay left-to-right. */
const BIDI_TOKEN = /[\u2066\u2067\u2068]([\s\S]*?)\u2069|[+]?\d+(?:[.,]\d+)*(?:[:.-]\d+)*%?/g;

function protectIsolates(text: string): string {
  return text.replace(/[\u2066\u2067\u2068][\s\S]*?\u2069/g, (run) => run.replace(/ /g, "\u00a0"));
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  return wrapLines(ctx, protectIsolates(text), maxWidth, maxWidth);
}

/** The first line can be shorter so a Latin value still fits beside it. */
function wrapLines(ctx: CanvasRenderingContext2D, text: string, firstMax: number, restMax: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  const limit = () => (lines.length === 0 ? firstMax : restMax);
  const pushLong = (word: string) => {
    let chunk = "";
    for (const ch of word) {
      if (chunk && ctx.measureText(chunk + ch).width > limit()) {
        lines.push(chunk);
        chunk = ch;
      } else chunk += ch;
    }
    line = chunk;
  };
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= limit()) line = next;
    else {
      if (line) lines.push(line);
      if (ctx.measureText(word).width > limit()) pushLong(word);
      else line = word;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

function pdfFromJpeg(jpeg: Uint8Array, pageW: number, pageH: number, imgW: number, imgH: number): Uint8Array {
  const parts: Uint8Array[] = [];
  let pos = 0;
  const enc = new TextEncoder();
  const add = (data: string | Uint8Array) => {
    const bytes = typeof data === "string" ? enc.encode(data) : data;
    parts.push(bytes);
    pos += bytes.length;
  };
  add("%PDF-1.4\n%\xFF\xFF\xFF\xFF\n");
  const offsets: number[] = [];
  const obj = (body: string, stream?: Uint8Array) => {
    offsets.push(pos);
    add(`${offsets.length} 0 obj\n${body}\n`);
    if (stream) {
      add("stream\n");
      add(stream);
      add("\nendstream\n");
    }
    add("endobj\n");
  };
  obj("<< /Type /Catalog /Pages 2 0 R >>");
  obj("<< /Type /Pages /Count 1 /Kids [3 0 R] >>");
  obj(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Contents 4 0 R /Resources << /XObject << /Im 5 0 R >> >> >>`);
  const content = new TextEncoder().encode(`q\n${pageW} 0 0 ${pageH} 0 0 cm\n/Im Do\nQ\n`);
  obj(`<< /Length ${content.length} >>`, content);
  obj(`<< /Type /XObject /Subtype /Image /Width ${imgW} /Height ${imgH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`, jpeg);
  const xrefAt = pos;
  let xref = `xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) xref += `${String(offset).padStart(10, "0")} 00000 n \n`;
  add(xref);
  add(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF`);
  const out = new Uint8Array(pos);
  let cursor = 0;
  for (const part of parts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}

function startX(dir: "rtl" | "ltr", left: number, right: number) {
  return dir === "rtl" ? right : left;
}

function fillStart(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  dir: "rtl" | "ltr",
) {
  ctx.direction = dir;
  ctx.textAlign = dir === "rtl" ? "right" : "left";
  ctx.fillText(stripBidiIsolates(text), x, y);
}

/** Numbers, signs, times: always a left-to-right run, anchored at the start of the cell. */
function fillLtr(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  dir: "rtl" | "ltr",
) {
  ctx.direction = "ltr";
  ctx.textAlign = dir === "rtl" ? "right" : "left";
  ctx.fillText(stripBidiIsolates(text), x, y);
}

function bidiParts(text: string): Array<{ text: string; ltr: boolean }> {
  const parts: Array<{ text: string; ltr: boolean }> = [];
  let last = 0;
  for (const match of text.matchAll(BIDI_TOKEN)) {
    const index = match.index ?? 0;
    if (index > last) parts.push({ text: text.slice(last, index), ltr: false });
    if (match[0].startsWith(LRI_CHAR)) parts.push({ text: match[1], ltr: true });
    else if (match[0].startsWith(RLI_CHAR)) parts.push({ text: match[1], ltr: false });
    else if (match[0].startsWith(FSI_CHAR)) parts.push(...bidiParts(match[1]));
    else parts.push({ text: match[0], ltr: true });
    last = index + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), ltr: false });
  return parts.filter((part) => part.text.length > 0);
}

function measurePart(ctx: CanvasRenderingContext2D, part: { text: string; ltr: boolean }, dir: "rtl" | "ltr"): number {
  ctx.direction = part.ltr ? "ltr" : dir;
  return ctx.measureText(part.text).width;
}

/**
 * Draw mixed Arabic/English with numbers and signs isolated as LTR runs.
 * Canvas RTL fillText of "+15" otherwise paints as "15+".
 */
function fillBidi(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  dir: "rtl" | "ltr",
) {
  const parts = bidiParts(text);
  if (parts.length === 0) return;
  if (parts.every((part) => !part.ltr)) {
    fillStart(ctx, text, x, y, dir);
    return;
  }
  const widths = parts.map((part) => measurePart(ctx, part, dir));
  if (dir === "ltr") {
    let cursor = x;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      ctx.direction = part.ltr ? "ltr" : dir;
      ctx.textAlign = "left";
      ctx.fillText(part.text, cursor, y);
      cursor += widths[i];
    }
    return;
  }
  let cursor = x;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const width = widths[i];
    if (part.ltr) {
      ctx.direction = "ltr";
      ctx.textAlign = "left";
      ctx.fillText(part.text, cursor - width, y);
    } else {
      ctx.direction = "rtl";
      ctx.textAlign = "right";
      ctx.fillText(part.text, cursor, y);
    }
    cursor -= width;
  }
}

function measureBidi(ctx: CanvasRenderingContext2D, text: string, dir: "rtl" | "ltr"): number {
  return bidiParts(text).reduce((sum, part) => sum + measurePart(ctx, part, dir), 0);
}

/** Head in page direction, signed/numeric tail as a separate LTR run on the last line. */
function fillLeadWithLtrTail(
  ctx: CanvasRenderingContext2D,
  head: string,
  tail: string,
  x: number,
  y: number,
  dir: "rtl" | "ltr",
  maxWidth: number,
  lineHeight: number,
): number {
  const tailText = stripBidiIsolates(tail);
  ctx.direction = "ltr";
  const tailWidth = tailText ? ctx.measureText(tailText).width + 6 : 0;
  const lines = wrap(ctx, head, Math.max(48, maxWidth - tailWidth));
  let cursorY = y;
  lines.forEach((line, index) => {
    fillBidi(ctx, line, x, cursorY, dir);
    if (index === lines.length - 1 && tailText) {
      const leadWidth = measureBidi(ctx, line, dir);
      const tailX = dir === "rtl" ? x - leadWidth - 6 : x + leadWidth + 6;
      fillLtr(ctx, tailText, tailX, cursorY, dir);
    }
    cursorY += lineHeight;
  });
  return lines.length * lineHeight;
}

function strokeBox(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
}

function drawBarcode(
  ctx: CanvasRenderingContext2D,
  payload: string,
  y: number,
  maxText: number,
): number {
  const bars = code128Bars(payload);
  const quiet = 10;
  const modules = bars.reduce((total, width) => total + width, 0) + quiet * 2;
  const moduleW = Math.min(1.6, maxText / modules);
  const barcodeW = modules * moduleW;
  const barcodeH = 40;
  let x = (PAGE_W - barcodeW) / 2 + quiet * moduleW;
  ctx.fillStyle = INK;
  let barOn = true;
  for (const width of bars) {
    const px = width * moduleW;
    if (barOn) ctx.fillRect(x, y, px, barcodeH);
    x += px;
    barOn = !barOn;
  }
  return y + barcodeH;
}

/** Draws the report sheet. Returned so a download and a visual check share one picture. */
export async function drawReportSheet(copy: ReportSheet): Promise<HTMLCanvasElement> {
  await document.fonts.load(`700 28px ${FONT}`);
  await document.fonts.ready;
  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = PAGE_W * scale;
  canvas.height = PAGE_H * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas");
  ctx.scale(scale, scale);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, PAGE_W, PAGE_H);
  ctx.textBaseline = "top";

  const dir = copy.dir;
  const left = PAD;
  const right = PAGE_W - PAD;
  const contentW = right - left;
  const origin = startX(dir, left, right);
  const lineH = (size: number) => Math.round(size * 1.35);
  const colGap = 28;
  const colW = (contentW - colGap) / 2;
  const col0 = dir === "rtl" ? left + colW + colGap : left;
  const col1 = dir === "rtl" ? left : left + colW + colGap;

  const footerBand = 20;
  const footerH = copy.barcode ? 148 : 58;
  const footerTop = PAGE_H - footerH - footerBand;

  // Internal-use band
  ctx.fillStyle = BAND;
  ctx.fillRect(0, 0, PAGE_W, 22);
  ctx.fillStyle = INK;
  ctx.font = `700 11px ${FONT}`;
  ctx.direction = dir;
  ctx.textAlign = "center";
  ctx.fillText(copy.internalUse, PAGE_W / 2, 5);

  let y = 28;
  ctx.fillStyle = MUTED;
  ctx.font = `600 10px ${FONT}`;
  ctx.textAlign = "center";
  ctx.fillText(`${copy.appName} · ${copy.title}`, PAGE_W / 2, y);
  y += 16;

  // Header: hazard + id | priority box
  const boxW = 118;
  const boxH = 58;
  const boxX = dir === "rtl" ? left : right - boxW;
  const titleRight = dir === "rtl" ? right : boxX - 12;
  const titleLeft = dir === "rtl" ? boxX + boxW + 12 : left;
  const titleW = titleRight - titleLeft;
  const titleStart = startX(dir, titleLeft, titleRight);

  ctx.font = `700 22px ${FONT}`;
  ctx.fillStyle = INK;
  const hazardLines = wrap(ctx, copy.hazard, titleW);
  const shownHazard = hazardLines.slice(0, 2);
  shownHazard.forEach((line, i) => fillStart(ctx, line, titleStart, y + i * lineH(22), dir));
  let headerBottom = y + shownHazard.length * lineH(22) + 4;
  ctx.font = `600 11px ${FONT}`;
  ctx.fillStyle = MUTED;
  fillLtr(ctx, copy.localId, titleStart, headerBottom, dir);
  headerBottom += 16;

  const box = PRIORITY_BOX[copy.priority];
  const boxY = y;
  ctx.fillStyle = box.fill;
  ctx.fillRect(boxX, boxY, boxW, boxH);
  strokeBox(ctx, boxX, boxY, boxW, boxH);
  ctx.fillStyle = box.ink;
  ctx.font = `700 13px ${FONT}`;
  ctx.direction = dir;
  ctx.textAlign = "center";
  ctx.fillText(copy.priorityLabel, boxX + boxW / 2, boxY + 10);
  ctx.font = `700 16px ${FONT}`;
  ctx.direction = "ltr";
  ctx.textAlign = "center";
  ctx.fillText(copy.scoreOutOf, boxX + boxW / 2, boxY + 32);

  y = Math.max(headerBottom, boxY + boxH) + 12;

  // Facts grid
  const factH = (fact: ReportSheetFact, cellX: number) => {
    ctx.font = `500 9px ${FONT}`;
    const labels = wrap(ctx, fact.label, colW);
    ctx.font = `700 12px ${FONT}`;
    const values = wrap(ctx, fact.value || "—", colW);
    return 2 + labels.length * 13 + 2 + values.length * 16;
  };
  const drawFact = (fact: ReportSheetFact, cellX: number, cellY: number) => {
    const cellStart = startX(dir, cellX, cellX + colW);
    ctx.font = `500 9px ${FONT}`;
    ctx.fillStyle = MUTED;
    const labels = wrap(ctx, fact.label, colW);
    let cy = cellY;
    for (const line of labels) {
      fillStart(ctx, line, cellStart, cy, dir);
      cy += 13;
    }
    cy += 2;
    ctx.font = `700 12px ${FONT}`;
    ctx.fillStyle = INK;
    const values = wrap(ctx, fact.value || "—", colW);
    for (const line of values) {
      if (fact.ltr) fillLtr(ctx, line, cellStart, cy, dir);
      else fillBidi(ctx, line, cellStart, cy, dir);
      cy += 16;
    }
    return cy - cellY;
  };

  for (let i = 0; i < copy.facts.length; i += 2) {
    const a = copy.facts[i];
    const b = copy.facts[i + 1];
    const ha = factH(a, col0);
    const hb = b ? factH(b, col1) : 0;
    const rowH = Math.max(ha, hb);
    if (y + rowH > footerTop - 8) break;
    drawFact(a, col0, y);
    if (b) drawFact(b, col1, y);
    y += rowH + 6;
  }

  y += 4;
  ctx.strokeStyle = RULE;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(left, y);
  ctx.lineTo(right, y);
  ctx.stroke();
  y += 10;

  // Score table
  ctx.fillStyle = INK;
  ctx.font = `700 12px ${FONT}`;
  fillStart(ctx, copy.breakdownHeading, origin, y, dir);
  y += 18;

  const pointsW = 52;
  const factorW = 132;
  const reasonW = contentW - pointsW - factorW - 16;
  const factorX = dir === "rtl" ? right : left;
  const pointsRight = dir === "rtl" ? right - factorW - 8 : left + factorW + pointsW;
  const reasonStart = dir === "rtl" ? left + reasonW : left + factorW + pointsW + 8;

  const drawTableRow = (
    row: ReportSheetBreakdownRow,
    rowY: number,
    header: boolean,
    shade: boolean,
  ) => {
    ctx.font = header ? `700 9px ${FONT}` : `600 10px ${FONT}`;
    const factorLines = wrap(ctx, row.factor, factorW);
    ctx.font = header ? `700 9px ${FONT}` : `400 10px ${FONT}`;
    const reasonLines = wrap(ctx, row.reason || "—", reasonW);
    const h = Math.max(16, Math.max(factorLines.length, reasonLines.length) * 13 + 6);
    if (shade) {
      ctx.fillStyle = ROW_BG;
      ctx.fillRect(left, rowY, contentW, h);
    }
    ctx.fillStyle = header ? MUTED : INK;
    ctx.font = header ? `700 9px ${FONT}` : `600 10px ${FONT}`;
    let fy = rowY + 4;
    for (const line of factorLines) {
      fillStart(ctx, line, factorX, fy, dir);
      fy += 13;
    }
    ctx.font = header ? `700 9px ${FONT}` : `700 10px ${FONT}`;
    ctx.direction = header ? dir : "ltr";
    ctx.textAlign = "right";
    ctx.fillText(stripBidiIsolates(row.points), pointsRight, rowY + 4);
    ctx.fillStyle = header ? MUTED : INK;
    ctx.font = header ? `700 9px ${FONT}` : `400 10px ${FONT}`;
    let ry = rowY + 4;
    for (const line of reasonLines) {
      fillBidi(ctx, line, reasonStart, ry, dir);
      ry += 13;
    }
    ctx.strokeStyle = RULE;
    ctx.beginPath();
    ctx.moveTo(left, rowY + h);
    ctx.lineTo(right, rowY + h);
    ctx.stroke();
    return h;
  };

  y += drawTableRow(
    { factor: copy.breakdownColumns.factor, points: copy.breakdownColumns.points, reason: copy.breakdownColumns.reason },
    y,
    true,
    false,
  );
  copy.breakdown.forEach((row, i) => {
    if (y + 20 > footerTop - 8) return;
    y += drawTableRow(row, y, false, i % 2 === 0);
  });

  if (copy.capNote) {
    y += 6;
    ctx.font = `600 10px ${FONT}`;
    ctx.fillStyle = INK;
    for (const line of wrap(ctx, copy.capNote, contentW)) {
      if (y + 14 > footerTop - 8) break;
      fillBidi(ctx, line, origin, y, dir);
      y += 14;
    }
  }

  for (const extra of copy.extras) {
    y += 4;
    ctx.font = `400 10px ${FONT}`;
    ctx.fillStyle = INK;
    for (const line of wrap(ctx, extra, contentW)) {
      if (y + 14 > footerTop - 8) break;
      fillBidi(ctx, line, origin, y, dir);
      y += 14;
    }
  }

  y += 10;
  // Weather
  ctx.fillStyle = BAND;
  ctx.font = `400 11px ${FONT}`;
  ctx.direction = "ltr";
  const weatherTail = stripBidiIsolates(copy.weatherPoints);
  const weatherTailW = weatherTail ? ctx.measureText(weatherTail).width + 6 : 0;
  const weatherLines = wrap(ctx, copy.weatherLead, Math.max(48, contentW - 16 - weatherTailW));
  const noteWeather = copy.weatherNote ? wrap(ctx, copy.weatherNote, contentW - 16) : [];
  const weatherH = 18 + weatherLines.length * 14 + noteWeather.length * 13 + 10;
  if (y + weatherH < footerTop - 8) {
    ctx.fillRect(left, y, contentW, weatherH);
    strokeBox(ctx, left, y, contentW, weatherH);
    ctx.fillStyle = INK;
    ctx.font = `700 11px ${FONT}`;
    fillStart(ctx, copy.weatherHeading, startX(dir, left + 8, right - 8), y + 6, dir);
    let wy = y + 20;
    ctx.font = `400 11px ${FONT}`;
    fillLeadWithLtrTail(
      ctx,
      copy.weatherLead,
      copy.weatherPoints,
      startX(dir, left + 8, right - 8),
      wy,
      dir,
      contentW - 16,
      14,
    );
    wy += weatherLines.length * 14;
    if (copy.weatherNote) {
      ctx.fillStyle = MUTED;
      ctx.font = `600 10px ${FONT}`;
      for (const line of noteWeather) {
        fillBidi(ctx, line, startX(dir, left + 8, right - 8), wy, dir);
        wy += 13;
      }
    }
    y += weatherH + 10;
  }

  // Citizen note
  const notePad = 8;
  ctx.font = `400 11px ${FONT}`;
  const maxNoteH = Math.max(36, footerTop - y - 8);
  const noteLines = wrap(ctx, copy.note, contentW - notePad * 2);
  const noteBodyH = Math.min(noteLines.length * 15, Math.max(15, maxNoteH - 22));
  const noteH = 20 + noteBodyH + notePad;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(left, y, contentW, noteH);
  strokeBox(ctx, left, y, contentW, noteH);
  ctx.fillStyle = INK;
  ctx.font = `700 11px ${FONT}`;
  fillStart(ctx, copy.noteLabel, startX(dir, left + notePad, right - notePad), y + 6, dir);
  ctx.font = `400 11px ${FONT}`;
  let ny = y + 22;
  const maxNoteLines = Math.max(1, Math.floor(noteBodyH / 15));
  for (const line of noteLines.slice(0, maxNoteLines)) {
    fillBidi(ctx, line, startX(dir, left + notePad, right - notePad), ny, dir);
    ny += 15;
  }

  // Footer: coordinates + barcode, pinned to the page bottom
  let fy = footerTop + 4;
  ctx.strokeStyle = RULE;
  ctx.beginPath();
  ctx.moveTo(left, fy);
  ctx.lineTo(right, fy);
  ctx.stroke();
  fy += 8;
  ctx.fillStyle = INK;
  ctx.font = `700 11px ${FONT}`;
  fillStart(ctx, copy.locationLabel, origin, fy, dir);
  fy += 15;
  ctx.font = `600 11px ${FONT}`;
  for (const line of wrap(ctx, copy.locationDetail, contentW)) {
    fillBidi(ctx, line, origin, fy, dir);
    fy += 14;
  }
  if (copy.barcode) {
    fy = drawBarcode(ctx, copy.barcode, fy + 2, contentW);
    fy += 6;
    ctx.direction = "ltr";
    ctx.textAlign = "center";
    ctx.fillStyle = INK;
    ctx.font = `600 11px ${FONT}`;
    ctx.fillText(copy.barcode, PAGE_W / 2, fy);
    fy += 15;
    ctx.fillStyle = MUTED;
    ctx.font = `400 10px ${FONT}`;
    ctx.direction = dir;
    ctx.textAlign = "center";
    ctx.fillText(copy.barcodeCaption, PAGE_W / 2, fy);
  } else {
    ctx.fillStyle = MUTED;
    ctx.font = `400 11px ${FONT}`;
    fillStart(ctx, copy.noBarcode, origin, fy, dir);
  }

  ctx.fillStyle = BAND;
  ctx.fillRect(0, PAGE_H - footerBand, PAGE_W, footerBand);
  ctx.fillStyle = INK;
  ctx.font = `700 9px ${FONT}`;
  ctx.direction = dir;
  ctx.textAlign = "center";
  ctx.fillText(copy.internalUse, PAGE_W / 2, PAGE_H - footerBand + 5);
  return canvas;
}

/** Build the PDF bytes for a sheet (used by download and sample generation). */
export async function reportPdfBytes(copy: ReportSheet): Promise<Uint8Array> {
  const canvas = await drawReportSheet(copy);
  const jpeg = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("jpeg"))), "image/jpeg", 0.92);
  });
  const bytes = new Uint8Array(await jpeg.arrayBuffer());
  const pdf = pdfFromJpeg(bytes, PAGE_W, PAGE_H, canvas.width, canvas.height);
  const file = new Uint8Array(pdf.byteLength);
  file.set(pdf);
  return file;
}

export async function downloadReportPdf(copy: ReportSheet, filename: string): Promise<void> {
  const file = await reportPdfBytes(copy);
  const blob = new Blob([Uint8Array.from(file)], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
