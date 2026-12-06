import ExcelJS from 'exceljs';
import html2canvas from 'html2canvas-pro';
import { jsPDF } from 'jspdf';
import { getStoredLanguage, trMsg } from '../context/LanguageContext';
import {
  FORECAST_MONTH_KEYS,
  type CompanySettings,
  type MonthlyReport,
  type PkkMedicineTransaction,
  type PkkPurchaseRequest,
  type RollingForecastData,
  type SupplyItem,
} from '../types';
import {
  buildPkkPurchaseArchiveMeta,
  generatePkkPurchasePdfFile,
  rasterizeImageToPngDataUrl,
} from './autoArchivePdf';
import { formatDateTimeIndo, formatPeriodLong, formatPeriodShort } from './format';
import {
  computePkkPurchaseHash,
  ensurePkkPurchaseSignatureGroups,
} from './pkkAccess';
import {
  evaluatePkkExpiry,
  formatPkkExpiredLabel,
  getDaysInPeriod,
  isPkkNearOrExpired,
} from './pkkExpiry';
import { resolveCheckRowRemark } from './reportRemarks';

// ============================================================================
// PDF Export Helpers (Tailwind v4 oklch-safe via html2canvas-pro + Smart A3)
// ============================================================================

function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function savePdfAsDownload(pdf: jsPDF, fileName: string): void {
  const finalName = fileName.endsWith('.pdf') ? fileName : `${fileName}.pdf`;
  const blob = pdf.output('blob');
  triggerBlobDownload(blob, finalName);
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Failed to read image blob'));
    };
    reader.onerror = () => reject(reader.error || new Error('FileReader error'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Pre-fetches <img> URLs inside the target element into data: URLs so html2canvas
 * never produces a tainted canvas (CORS SecurityError) when rendering Supabase
 * Storage logos or digital signatures.
 */
async function preloadImagesAsDataUrls(root: HTMLElement): Promise<Map<string, string>> {
  const cache = new Map<string, string>();
  const imgs = Array.from(root.querySelectorAll<HTMLImageElement>('img'));

  await Promise.all(
    imgs.map(async (img) => {
      const rawSrc = img.getAttribute('src') || img.src;
      if (!rawSrc || rawSrc.startsWith('data:') || rawSrc.startsWith('blob:') || cache.has(rawSrc)) {
        return;
      }
      try {
        const res = await fetch(rawSrc, { mode: 'cors', credentials: 'omit' });
        if (!res.ok) return;
        const blob = await res.blob();
        const dataUrl = await blobToDataUrl(blob);
        cache.set(rawSrc, dataUrl);
        if (img.src && img.src !== rawSrc) {
          cache.set(img.src, dataUrl);
        }
      } catch {
        // Fallback handled safely in onclone (same-origin still renders; unreachable images hidden)
      }
    })
  );

  return cache;
}

/**
 * Collects safe vertical page-break positions (in CSS px relative to root top)
 * aligned to table row bottom edges and signature/footer block boundaries so
 * multi-page A3 slicing never cuts a row or signature in half.
 */
function collectSafeBreakOffsets(root: HTMLElement): number[] {
  const rootRect = root.getBoundingClientRect();
  const offsets = new Set<number>();

  const candidates = root.querySelectorAll<HTMLElement>(
    'tbody tr, .signature-print-block, .a3-footer-block'
  );
  candidates.forEach((el) => {
    const r = el.getBoundingClientRect();
    const top = Math.round(r.top - rootRect.top);
    const bottom = Math.round(r.bottom - rootRect.top);
    if (top > 20) offsets.add(top);
    if (bottom > 20) offsets.add(bottom);
  });

  return Array.from(offsets).sort((a, b) => a - b);
}

async function captureElementForPdf(element: HTMLElement): Promise<{
  canvas: HTMLCanvasElement;
  safeBreaksCanvasPx: number[];
}> {
  // Wait for fonts & visible images to settle
  if (typeof document !== 'undefined' && 'fonts' in document) {
    try {
      await document.fonts.ready;
    } catch {
      // Ignore font readiness issues
    }
  }

  const imageDataMap = await preloadImagesAsDataUrls(element);
  const safeBreaksCssPx = collectSafeBreakOffsets(element);

  // Compute full unclipped dimensions (even if element is inside overflow-x-auto on small screen)
  const measuredWidth = Math.max(element.scrollWidth, element.offsetWidth, 1060);
  const measuredHeight = Math.max(element.scrollHeight, element.offsetHeight, 400);

  // Clamp scale to prevent exceeding browser max canvas dimension (~16384px)
  const maxCanvasDim = 14000;
  let scale = 2;
  if (measuredWidth * scale > maxCanvasDim || measuredHeight * scale > maxCanvasDim) {
    scale = Math.max(
      1,
      Math.min(maxCanvasDim / measuredWidth, maxCanvasDim / measuredHeight)
    );
  }

  const captureId = `pdf-capture-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  element.setAttribute('data-pdf-capture-id', captureId);

  try {
    const canvas = await html2canvas(element, {
      scale,
      useCORS: true,
      allowTaint: false,
      backgroundColor: '#FFFFFF',
      logging: false,
      width: measuredWidth,
      height: measuredHeight,
      windowWidth: Math.max(window.innerWidth, measuredWidth + 80),
      windowHeight: Math.max(window.innerHeight, measuredHeight + 80),
      scrollX: 0,
      scrollY: 0,
      onclone: (clonedDoc) => {
        // Force light mode on cloned document so Dark Mode never leaks into printed PDF
        clonedDoc.documentElement.classList.remove('dark');
        clonedDoc.body.classList.remove('dark');
        clonedDoc.body.style.backgroundColor = '#FFFFFF';
        clonedDoc.body.style.color = '#111827';

        const target = clonedDoc.querySelector<HTMLElement>(
          `[data-pdf-capture-id="${captureId}"]`
        );
        if (!target) return;

        // Expand ancestors so horizontal scroll never clips wide tables
        let parent = target.parentElement;
        while (parent && parent !== clonedDoc.body) {
          parent.style.overflow = 'visible';
          parent.style.maxWidth = 'none';
          parent = parent.parentElement;
        }

        target.style.width = `${measuredWidth}px`;
        target.style.maxWidth = 'none';
        target.style.overflow = 'visible';
        target.style.backgroundColor = '#FFFFFF';
        target.style.boxShadow = 'none';

        // Expand inner horizontal scroll wrappers
        target.querySelectorAll<HTMLElement>('.overflow-x-auto, .overflow-hidden').forEach((el) => {
          el.style.overflow = 'visible';
        });

        // Hide interactive print-excluded controls (e.g. "Tanda Tangani" buttons)
        target.querySelectorAll<HTMLElement>('.no-print').forEach((el) => {
          el.style.display = 'none';
        });

        // Swap preloaded CORS-safe image data URLs and hide broken external images
        target.querySelectorAll<HTMLImageElement>('img').forEach((img) => {
          const rawSrc = img.getAttribute('src') || img.src;
          const cached = imageDataMap.get(rawSrc) || imageDataMap.get(img.src);
          if (cached) {
            img.src = cached;
            img.removeAttribute('srcset');
          } else if (rawSrc && /^https?:\/\//i.test(rawSrc) && !rawSrc.startsWith(window.location.origin)) {
            // Unreachable cross-origin image could taint canvas; hide safely
            img.style.visibility = 'hidden';
          }
        });

        // Ensure SVG elements (QRCodeSVG, icons) have explicit numeric width/height attributes
        target.querySelectorAll<SVGSVGElement>('svg').forEach((svg) => {
          const rect = svg.getBoundingClientRect();
          if (rect.width > 0 && !svg.getAttribute('width')) {
            svg.setAttribute('width', String(Math.round(rect.width)));
          }
          if (rect.height > 0 && !svg.getAttribute('height')) {
            svg.setAttribute('height', String(Math.round(rect.height)));
          }
        });
      },
    });

    const ratioY = measuredHeight > 0 ? canvas.height / measuredHeight : scale;
    const safeBreaksCanvasPx = safeBreaksCssPx
      .map((y) => Math.round(y * ratioY))
      .filter((y) => y > 0 && y < canvas.height);

    return { canvas, safeBreaksCanvasPx };
  } finally {
    element.removeAttribute('data-pdf-capture-id');
  }
}

/**
 * Renders a captured canvas onto one or more A3 Landscape PDF pages.
 * - Fits cleanly on 1 A3 page if full-width height is within 1.15x of printable A3 height.
 * - Automatically slices across multiple A3 pages at full readable width for tall tables
 *   (e.g. 58-item Office Supplies), snapping breaks cleanly between table rows.
 */
function appendCanvasToA3Pdf(
  pdf: jsPDF,
  canvas: HTMLCanvasElement,
  safeBreaksCanvasPx: number[],
  addPageFirst: boolean
): void {
  const pageWidth = pdf.internal.pageSize.getWidth(); // 420 mm
  const pageHeight = pdf.internal.pageSize.getHeight(); // 297 mm
  const marginX = 8;
  const marginY = 8;
  const maxWidth = pageWidth - marginX * 2; // 404 mm
  const maxHeight = pageHeight - marginY * 2; // 281 mm

  const imgRatio = canvas.width / canvas.height;
  const fullWidthHeightMm = maxWidth / imgRatio;

  // Case 1: Fits comfortably on 1 single A3 Landscape page
  if (fullWidthHeightMm <= maxHeight * 1.15) {
    if (addPageFirst) pdf.addPage('a3', 'landscape');
    let renderW = maxWidth;
    let renderH = fullWidthHeightMm;
    if (renderH > maxHeight) {
      renderH = maxHeight;
      renderW = renderH * imgRatio;
    }
    const offsetX = (pageWidth - renderW) / 2;
    const imgData = canvas.toDataURL('image/jpeg', 0.95);
    pdf.addImage(imgData, 'JPEG', offsetX, marginY, renderW, renderH, undefined, 'FAST');
    return;
  }

  // Case 2: Tall document — render at full readable A3 width and slice across pages cleanly
  const mmPerPx = maxWidth / canvas.width;
  const usableHeightMm = maxHeight - 4; // reserve 4mm bottom for subtle page indicator
  const maxSlicePx = Math.floor(usableHeightMm / mmPerPx);

  const slices: Array<{ startY: number; endY: number }> = [];
  let cursorY = 0;

  while (cursorY < canvas.height - 2) {
    const idealEnd = Math.min(canvas.height, cursorY + maxSlicePx);
    if (idealEnd >= canvas.height) {
      slices.push({ startY: cursorY, endY: canvas.height });
      break;
    }

    // Snap cut to nearest safe row/block boundary within the lower 35% of the page
    const minAcceptableBreak = cursorY + Math.floor(maxSlicePx * 0.65);
    let chosenEnd = idealEnd;
    for (let i = safeBreaksCanvasPx.length - 1; i >= 0; i--) {
      const b = safeBreaksCanvasPx[i];
      if (b <= idealEnd && b >= minAcceptableBreak) {
        chosenEnd = b;
        break;
      }
    }

    slices.push({ startY: cursorY, endY: chosenEnd });
    cursorY = chosenEnd;
  }

  const sliceCanvas = document.createElement('canvas');
  const sliceCtx = sliceCanvas.getContext('2d');
  if (!sliceCtx) {
    // Fallback single scaled page if 2D context unavailable
    if (addPageFirst) pdf.addPage('a3', 'landscape');
    const renderH = maxHeight;
    const renderW = renderH * imgRatio;
    pdf.addImage(
      canvas.toDataURL('image/jpeg', 0.95),
      'JPEG',
      (pageWidth - renderW) / 2,
      marginY,
      renderW,
      renderH,
      undefined,
      'FAST'
    );
    return;
  }

  slices.forEach((slice, idx) => {
    if (addPageFirst || idx > 0) pdf.addPage('a3', 'landscape');
    const sliceH = Math.max(1, slice.endY - slice.startY);
    sliceCanvas.width = canvas.width;
    sliceCanvas.height = sliceH;
    sliceCtx.fillStyle = '#FFFFFF';
    sliceCtx.fillRect(0, 0, sliceCanvas.width, sliceCanvas.height);
    sliceCtx.drawImage(
      canvas,
      0,
      slice.startY,
      canvas.width,
      sliceH,
      0,
      0,
      canvas.width,
      sliceH
    );

    const renderH = sliceH * mmPerPx;
    const sliceImg = sliceCanvas.toDataURL('image/jpeg', 0.95);
    pdf.addImage(sliceImg, 'JPEG', marginX, marginY, maxWidth, renderH, undefined, 'FAST');

    if (slices.length > 1) {
      pdf.setFontSize(8);
      pdf.setTextColor(100, 100, 100);
      pdf.text(`${trMsg('Hal.', 'Page')} ${idx + 1} / ${slices.length}`, pageWidth - marginX, pageHeight - 4, {
        align: 'right',
      });
    }
  });
}

export async function exportElementToA3Pdf(element: HTMLElement, fileName: string): Promise<void> {
  const { canvas, safeBreaksCanvasPx } = await captureElementForPdf(element);
  const pdf = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a3',
    compress: true,
  });

  appendCanvasToA3Pdf(pdf, canvas, safeBreaksCanvasPx, false);
  savePdfAsDownload(pdf, fileName);
}

export async function exportElementsToMultiPageA3Pdf(
  elements: HTMLElement[],
  fileName: string
): Promise<void> {
  if (elements.length === 0) {
    throw new Error(trMsg('Tidak ada halaman dokumen yang siap diekspor.', 'No document pages are ready to export.'));
  }

  const pdf = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a3',
    compress: true,
  });

  for (let i = 0; i < elements.length; i++) {
    const { canvas, safeBreaksCanvasPx } = await captureElementForPdf(elements[i]);
    appendCanvasToA3Pdf(pdf, canvas, safeBreaksCanvasPx, i > 0);
  }

  savePdfAsDownload(pdf, fileName);
}

export async function exportQrLabelsToPdf(element: HTMLElement, fileName: string): Promise<void> {
  const { canvas } = await captureElementForPdf(element);
  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidth = pdf.internal.pageSize.getWidth(); // 210 mm
  const pageHeight = pdf.internal.pageSize.getHeight(); // 297 mm
  const margin = 10;
  const maxWidth = pageWidth - margin * 2;
  const maxHeight = pageHeight - margin * 2;
  const imgRatio = canvas.width / canvas.height;
  let renderW = maxWidth;
  let renderH = renderW / imgRatio;
  if (renderH > maxHeight) {
    renderH = maxHeight;
    renderW = renderH * imgRatio;
  }
  const offsetX = (pageWidth - renderW) / 2;
  pdf.addImage(
    canvas.toDataURL('image/jpeg', 0.95),
    'JPEG',
    offsetX,
    margin,
    renderW,
    renderH,
    undefined,
    'FAST'
  );
  savePdfAsDownload(pdf, fileName);
}

// ============================================================================
// Excel Styling Helpers (Crisp Outline Borders, Merges & Print Layout)
// ============================================================================

const BLACK = { argb: 'FF000000' };
const THIN_BLACK: Partial<ExcelJS.Border> = { style: 'thin', color: BLACK };
const MEDIUM_BLACK: Partial<ExcelJS.Border> = { style: 'medium', color: BLACK };

const HEADER_FILL: ExcelJS.FillPattern = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFF3F4F6' },
};

const ACTIVE_MONTH_FILL: ExcelJS.FillPattern = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFFFFF00' },
};

const CRITICAL_ROW_FILL: ExcelJS.FillPattern = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFFEF2F2' },
};

async function saveWorkbookAsXlsx(wb: ExcelJS.Workbook, fileName: string): Promise<void> {
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  triggerBlobDownload(blob, fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`);
}

function sanitizeSheetName(name: string): string {
  const cleaned = (name || 'Sheet1').replace(/[\\/?*[\]:]/g, ' ').trim();
  return (cleaned || 'Sheet1').slice(0, 31);
}

function appendSignatureBlockToWorksheet(
  ws: ExcelJS.Worksheet,
  report: MonthlyReport,
  sigStartRow: number,
  totalCols: number
): void {
  const placeDateCol = Math.max(1, totalCols - 3);
  ws.getCell(sigStartRow, placeDateCol).value = report.placeDateText || '';
  ws.getCell(sigStartRow, placeDateCol).font = {
    name: 'Calibri',
    size: 9.5,
    bold: true,
    color: BLACK,
  };

  const sortedGroups = [...(report.signatureGroups || [])].sort((a, b) => a.order - b.order);
  if (sortedGroups.length === 0) return;

  const sigBlockRow = sigStartRow + 1;
  const totalSlots = sortedGroups.reduce((sum, g) => sum + Math.max(1, g.slots.length), 0);
  const colsPerSlot = totalSlots * 2 + Math.max(0, sortedGroups.length - 1) <= totalCols ? 2 : 1;
  const gapCols =
    totalSlots * colsPerSlot + Math.max(0, sortedGroups.length - 1) <= totalCols ? 1 : 0;

  let colCursor = 1;
  sortedGroups.forEach((grp) => {
    if (colCursor > totalCols) return;
    const slots = [...grp.slots].sort((a, b) => a.order - b.order);
    const slotCount = Math.max(1, slots.length);
    const desiredSpan = Math.max(colsPerSlot, slotCount * colsPerSlot);
    const endCol = Math.min(totalCols, colCursor + desiredSpan - 1);

    if (endCol > colCursor) {
      ws.mergeCells(sigBlockRow, colCursor, sigBlockRow, endCol);
    }
    const gHeader = ws.getCell(sigBlockRow, colCursor);
    gHeader.value = grp.label;
    gHeader.font = { name: 'Calibri', size: 9.5, bold: true, color: BLACK };
    gHeader.fill = HEADER_FILL;
    gHeader.alignment = { horizontal: 'center', vertical: 'middle' };

    slots.forEach((slot, sIdx) => {
      const slotStart = colCursor + sIdx * colsPerSlot;
      if (slotStart > endCol) return;
      const slotEnd = Math.min(endCol, slotStart + colsPerSlot - 1);
      if (slotEnd > slotStart) {
        ws.mergeCells(sigBlockRow + 1, slotStart, sigBlockRow + 1, slotEnd);
        ws.mergeCells(sigBlockRow + 2, slotStart, sigBlockRow + 2, slotEnd);
      }
      const statusCell = ws.getCell(sigBlockRow + 1, slotStart);
      statusCell.value =
        slot.status === 'SIGNED'
          ? trMsg(
              `TTD Digital\n(${slot.signedAt ? slot.signedAt.slice(0, 10) : 'Sah'})`,
              `Signed Digitally\n(${slot.signedAt ? slot.signedAt.slice(0, 10) : 'Valid'})`
            )
          : trMsg('Menunggu TTD', 'Pending Sign');
      statusCell.font = {
        name: 'Calibri',
        size: 8.5,
        italic: slot.status !== 'SIGNED',
        color: slot.status === 'SIGNED' ? { argb: 'FF047857' } : { argb: 'FF6B7280' },
      };
      statusCell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };

      const nameCell = ws.getCell(sigBlockRow + 2, slotStart);
      nameCell.value = `${slot.name}\n${slot.jabatan}`;
      nameCell.font = { name: 'Calibri', size: 8.5, bold: true, color: BLACK };
      nameCell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    });

    ws.getRow(sigBlockRow).height = 20;
    ws.getRow(sigBlockRow + 1).height = 34;
    ws.getRow(sigBlockRow + 2).height = 28;
    applyTableOutlines(ws, sigBlockRow, sigBlockRow + 2, colCursor, endCol, sigBlockRow);
    colCursor = endCol + 1 + gapCols;
  });
}

const BORDER_RANK: Record<string, number> = {
  thin: 1,
  medium: 2,
  thick: 3,
};

function setCellEdgeBorder(
  cell: ExcelJS.Cell,
  side: 'top' | 'bottom' | 'left' | 'right',
  next: Partial<ExcelJS.Border>
): void {
  const target = cell.master || cell;
  const current = target.border || {};
  const curStyle = current[side]?.style;
  const curRank = curStyle ? BORDER_RANK[curStyle] || 1 : 0;
  const nextRank = next.style ? BORDER_RANK[next.style] || 1 : 0;
  if (nextRank >= curRank) {
    target.border = {
      ...current,
      [side]: next,
    };
  }
}

/**
 * Applies thin inner grid borders to every cell in [startRow..endRow, startCol..endCol]
 * and medium outer box outline + header separator border, safely handling merged cells.
 */
function applyTableOutlines(
  ws: ExcelJS.Worksheet,
  startRow: number,
  endRow: number,
  startCol: number,
  endCol: number,
  headerEndRow: number
): void {
  for (let r = startRow; r <= endRow; r++) {
    for (let c = startCol; c <= endCol; c++) {
      const cell = ws.getCell(r, c);
      setCellEdgeBorder(cell, 'top', r === startRow ? MEDIUM_BLACK : THIN_BLACK);
      setCellEdgeBorder(
        cell,
        'bottom',
        r === endRow || r === headerEndRow ? MEDIUM_BLACK : THIN_BLACK
      );
      setCellEdgeBorder(cell, 'left', c === startCol ? MEDIUM_BLACK : THIN_BLACK);
      setCellEdgeBorder(cell, 'right', c === endCol ? MEDIUM_BLACK : THIN_BLACK);
    }
  }
}

/**
 * Adds medium top/bottom separator borders between category/jenis groups so each group block
 * has a distinct outer box outline matching the PDF.
 */
function applyGroupRowOutlines(
  ws: ExcelJS.Worksheet,
  groupStartRow: number,
  groupEndRow: number,
  startCol: number,
  endCol: number
): void {
  for (let c = startCol; c <= endCol; c++) {
    setCellEdgeBorder(ws.getCell(groupStartRow, c), 'top', MEDIUM_BLACK);
    setCellEdgeBorder(ws.getCell(groupEndRow, c), 'bottom', MEDIUM_BLACK);
  }
}

function estimateWrappedRowHeight(texts: Array<{ value: string; colWidth: number }>, baseHeight = 17): number {
  let maxLines = 1;
  texts.forEach(({ value, colWidth }) => {
    if (!value) return;
    const explicitLines = value.split(/\r?\n/);
    let totalLines = 0;
    const effectiveCharsPerLine = Math.max(8, Math.floor(colWidth * 0.92));
    explicitLines.forEach((line) => {
      totalLines += Math.max(1, Math.ceil(line.length / effectiveCharsPerLine));
    });
    if (totalLines > maxLines) maxLines = totalLines;
  });
  return Math.max(baseHeight, maxLines * 13.5 + 4);
}

// ============================================================================
// 1. Laporan Bulanan Excel (Meniru PDF Laporan Bulanan + Garis Outline Lengkap)
// ============================================================================

export async function exportReportToExcel(report: MonthlyReport): Promise<void> {
  const lang = getStoredLanguage();
  const isEn = lang === 'en';
  const resolvedPeriodLabel =
    report.jenis === 'OBAT_PKK' || report.jenis === 'INVENTARIS_OVERHEAD'
      ? formatPeriodLong(report.period, lang)
      : formatPeriodShort(report.period, lang);

  const wb = new ExcelJS.Workbook();
  wb.creator = 'HR SupplyHub - PT Ajinomoto Indonesia - PT Ajinex International, Mojokerto Factory';
  wb.created = new Date();

  const ws = wb.addWorksheet(isEn ? 'Report' : 'Laporan', {
    pageSetup: {
      paperSize: 8 as ExcelJS.PaperSize, // A3
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 },
    },
    views: [{ showGridLines: true }],
  });

  if (report.jenis === 'OBAT_PKK') {
    const daysCount = getDaysInPeriod(report.period);
    const dayNumbers = Array.from({ length: daysCount }, (_, i) => i + 1);
    const pkkRows = report.pkkRows || [];
    const nearExpiredRows = pkkRows.filter(
      (r) => isPkkNearOrExpired(r.expiredDate, report.period) || r.isNearExpiredSection
    );

    const totalCols = 7 + daysCount + 4; // NO..RECEIVED (7) + days + 4 totals
    ws.name = isEn ? 'PKK Medicine Report' : 'Laporan Obat PKK';
    ws.views = [{ showGridLines: true, state: 'frozen', xSplit: 3, ySplit: 9 }];

    const colWidths = [
      4.5, // NO
      11, // NO ID OBAT
      32, // JENIS OBAT
      16, // EXPIRED DATE
      9, // SATUAN
      8, // STOCK AWAL
      8, // RECEIVED
      ...dayNumbers.map(() => 3.5), // 1..30/31
      10, // TOTAL Pemakaian PKK
      9, // STOCK AKHIR
      10, // Total Pemakaian Dept
      10, // Total / P3K Dept
    ];
    ws.columns = colWidths.map((w) => ({ width: w }));

    // Kop
    ws.mergeCells(1, 1, 1, totalCols);
    const cTitle = ws.getCell(1, 1);
    cTitle.value = report.title.toUpperCase();
    cTitle.font = { name: 'Calibri', size: 14, bold: true, color: BLACK };
    cTitle.alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getRow(1).height = 24;

    ws.mergeCells(2, 1, 2, totalCols);
    const cSub = ws.getCell(2, 1);
    cSub.value = isEn
      ? `PT AJINOMOTO INDONESIA / PT AJINEX INTERNATIONAL — MOJOKERTO FACTORY · ${resolvedPeriodLabel.toUpperCase()}`
      : `PT AJINOMOTO INDONESIA / PT AJINEX INTERNATIONAL — MOJOKERTO FACTORY · BULAN ${resolvedPeriodLabel.toUpperCase()}`;
    cSub.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FF374151' } };
    cSub.alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getRow(2).height = 18;

    const pkkMeta: Array<[string, string]> = [
      [isEn ? 'Department' : 'Departemen', report.department],
      [isEn ? 'Section' : 'Seksi', report.section],
      [isEn ? 'Month Period' : 'Periode Bulan', `${resolvedPeriodLabel} (${report.period})`],
      [isEn ? 'Document ID' : 'ID Dokumen', `${report.documentId} · Status: ${report.status}`],
    ];
    pkkMeta.forEach(([lbl, val], idx) => {
      const r = 3 + idx;
      ws.mergeCells(r, 1, r, 2);
      ws.getCell(r, 1).value = lbl;
      ws.getCell(r, 1).font = { name: 'Calibri', size: 9.5, bold: true, color: BLACK };
      ws.mergeCells(r, 3, r, 10);
      ws.getCell(r, 3).value = `: ${val}`;
      ws.getCell(r, 3).font = { name: 'Calibri', size: 9.5, bold: idx >= 2, color: BLACK };
      ws.getRow(r).height = 15.5;
    });

    const h1 = 8;
    const h2 = 9;
    ws.getRow(h1).height = 19;
    ws.getRow(h2).height = 22;

    const fixedLeftHeaders = isEn
      ? ['NO', 'MED\nID', 'MEDICINE NAME', 'EXPIRED\nDATE', 'UOM\n(Order)', 'OPENING\nSTOCK', 'RECEIVED']
      : ['NO', 'NO ID\nOBAT', 'JENIS OBAT', 'EXPIRED\nDATE', 'SATUAN\n(Order)', 'STOCK\nAWAL', 'RECEIVED'];
    fixedLeftHeaders.forEach((lbl, i) => {
      const col = i + 1;
      ws.mergeCells(h1, col, h2, col);
      const cell = ws.getCell(h1, col);
      cell.value = lbl;
      cell.font = { name: 'Calibri', size: 8.5, bold: true, color: BLACK };
      cell.fill = HEADER_FILL;
      cell.alignment = { horizontal: i === 2 ? 'left' : 'center', vertical: 'middle', wrapText: true };
      ws.getCell(h2, col).fill = HEADER_FILL;
    });

    ws.mergeCells(h1, 8, h1, 7 + daysCount);
    const tglGroup = ws.getCell(h1, 8);
    tglGroup.value = isEn
      ? `DAILY PKK CLINIC USAGE — DAY (1 to ${daysCount})`
      : `PEMAKAIAN HARIAN PKK — TANGGAL (1 s/d ${daysCount})`;
    tglGroup.font = { name: 'Calibri', size: 8.5, bold: true, color: BLACK };
    tglGroup.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE5E7EB' } };
    tglGroup.alignment = { horizontal: 'center', vertical: 'middle' };

    dayNumbers.forEach((d, idx) => {
      const col = 8 + idx;
      const cell = ws.getCell(h2, col);
      cell.value = d;
      cell.font = { name: 'Calibri', size: 8, bold: true, color: BLACK };
      cell.fill = HEADER_FILL;
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
    });

    const rightHeaders = isEn
      ? ['TOTAL\nPKK\nUsage', 'CLOSING\nSTOCK', 'Total\nDept\nUsage', 'Total']
      : ['TOTAL\nPemakaian\nPKK', 'STOCK\nAKHIR', 'Total\nPemakaian\nDept', 'Total'];
    rightHeaders.forEach((lbl, i) => {
      const col = 8 + daysCount + i;
      ws.mergeCells(h1, col, h2, col);
      const cell = ws.getCell(h1, col);
      cell.value = lbl;
      cell.font = { name: 'Calibri', size: 8.5, bold: true, color: BLACK };
      cell.fill = HEADER_FILL;
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      ws.getCell(h2, col).fill = HEADER_FILL;
    });

    const dataStartRow = 10;
    let sumAwal = 0;
    let sumRec = 0;
    let sumPkk = 0;
    let sumAkhir = 0;
    let sumDept = 0;
    let sumTotal = 0;

    pkkRows.forEach((row, idx) => {
      const rIdx = dataStartRow + idx;
      const excelRow = ws.getRow(rIdx);
      const ev = evaluatePkkExpiry(row.expiredDate, report.period);

      sumAwal += row.stockAwal;
      sumRec += row.received;
      sumPkk += row.totalPemakaianPkk;
      sumAkhir += row.stockAkhir;
      sumDept += row.totalPemakaianDept;
      sumTotal += row.total;

      const vals: Array<string | number> = [
        idx + 1,
        row.codeObat,
        row.namaObat,
        formatPkkExpiredLabel(row.expiredDate, lang) !== '-' ? formatPkkExpiredLabel(row.expiredDate, lang) : row.expiredLabel || '-',
        row.uom,
        row.stockAwal,
        row.received || '',
        ...dayNumbers.map((d) => (row.dailyUsage?.[d] ? row.dailyUsage[d] : '')),
        row.totalPemakaianPkk,
        row.stockAkhir,
        row.totalPemakaianDept,
        row.total,
      ];

      vals.forEach((v, cZero) => {
        const col = cZero + 1;
        const cell = excelRow.getCell(col);
        cell.value = v;
        const isExpCol = col === 4;
        const isTotalPkkCol = col === 8 + daysCount;
        const isStockAkhirCol = col === 9 + daysCount;
        const isTotalCol = col === 11 + daysCount;

        cell.font = {
          name: 'Calibri',
          size: 8.5,
          bold: isTotalPkkCol || isStockAkhirCol || isTotalCol || (isExpCol && ev.level !== 'SAFE' && ev.level !== 'NO_EXPIRY'),
          color:
            isExpCol && ev.level === 'EXPIRED'
              ? { argb: 'FFB91C1C' }
              : isExpCol && (ev.level === 'CRITICAL_3M' || ev.level === 'WARNING_6M')
              ? { argb: 'FF92400E' }
              : isTotalPkkCol && row.totalPemakaianPkk > 0
              ? { argb: 'FFB91C1C' }
              : BLACK,
        };
        if (isExpCol && ev.level === 'EXPIRED') {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
        } else if (isExpCol && (ev.level === 'CRITICAL_3M' || ev.level === 'WARNING_6M')) {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
        } else if (ev.level === 'EXPIRED') {
          cell.fill = CRITICAL_ROW_FILL;
        }
        cell.alignment = {
          horizontal: col === 3 ? 'left' : 'center',
          vertical: 'middle',
          wrapText: col === 3 || col === 4,
        };
      });
      excelRow.height = estimateWrappedRowHeight([{ value: row.namaObat, colWidth: colWidths[2] }], 15.5);
    });

    const totalRowIdx = dataStartRow + pkkRows.length;
    ws.mergeCells(totalRowIdx, 1, totalRowIdx, 5);
    ws.getCell(totalRowIdx, 1).value = isEn
      ? `GRAND TOTAL (${pkkRows.length} MEDICINE ITEMS)`
      : `TOTAL KESELURUHAN (${pkkRows.length} ITEM OBAT)`;
    ws.getCell(totalRowIdx, 1).alignment = { horizontal: 'right', vertical: 'middle' };
    ws.getCell(totalRowIdx, 6).value = sumAwal;
    ws.getCell(totalRowIdx, 7).value = sumRec;
    ws.mergeCells(totalRowIdx, 8, totalRowIdx, 7 + daysCount);
    ws.getCell(totalRowIdx, 8).value = isEn
      ? `Period Summary ${resolvedPeriodLabel}`
      : `Rekap Periode ${resolvedPeriodLabel}`;
    ws.getCell(totalRowIdx, 8 + daysCount).value = sumPkk;
    ws.getCell(totalRowIdx, 9 + daysCount).value = sumAkhir;
    ws.getCell(totalRowIdx, 10 + daysCount).value = sumDept;
    ws.getCell(totalRowIdx, 11 + daysCount).value = sumTotal;
    for (let c = 1; c <= totalCols; c++) {
      const cell = ws.getCell(totalRowIdx, c);
      cell.font = { name: 'Calibri', size: 8.5, bold: true, color: BLACK };
      cell.fill = HEADER_FILL;
      if (c >= 6) cell.alignment = { horizontal: 'center', vertical: 'middle' };
    }
    ws.getRow(totalRowIdx).height = 19;
    applyTableOutlines(ws, h1, totalRowIdx, 1, totalCols, h2);

    // Section 2: Obat Yang Akan Expired Date < 6 Bulan
    const sec2TitleRow = totalRowIdx + 2;
    ws.mergeCells(sec2TitleRow, 1, sec2TitleRow, totalCols);
    const sec2Title = ws.getCell(sec2TitleRow, 1);
    sec2Title.value = isEn
      ? `MEDICINES EXPIRING IN < 6 MONTHS (${nearExpiredRows.length} ITEMS)`
      : `OBAT YANG AKAN EXPIRED DATE < 6 BULAN (${nearExpiredRows.length} ITEM)`;
    sec2Title.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FFB91C1C' } };
    sec2Title.alignment = { horizontal: 'left', vertical: 'middle' };
    ws.getRow(sec2TitleRow).height = 20;

    const s2h1 = sec2TitleRow + 1;
    const s2h2 = sec2TitleRow + 2;
    ws.getRow(s2h1).height = 18;
    ws.getRow(s2h2).height = 22;

    const s2Left = isEn
      ? ['NO', 'MED\nID', 'MEDICINE NAME', 'EXPIRED\nDATE', 'UOM', 'OPENING\nSTOCK', 'RECEIVED']
      : ['NO', 'NO ID\nOBAT', 'JENIS OBAT', 'EXPIRED\nDATE', 'SATUAN', 'STOCK\nAWAL', 'RECEIVED'];
    const s2Fill: ExcelJS.FillPattern = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF2F2' } };
    s2Left.forEach((lbl, i) => {
      const col = i + 1;
      ws.mergeCells(s2h1, col, s2h2, col);
      const cell = ws.getCell(s2h1, col);
      cell.value = lbl;
      cell.font = { name: 'Calibri', size: 8.5, bold: true, color: BLACK };
      cell.fill = s2Fill;
      cell.alignment = { horizontal: i === 2 ? 'left' : 'center', vertical: 'middle', wrapText: true };
      ws.getCell(s2h2, col).fill = s2Fill;
    });

    ws.mergeCells(s2h1, 8, s2h1, 7 + daysCount);
    const s2Tgl = ws.getCell(s2h1, 8);
    s2Tgl.value = isEn ? `DAY (1 to ${daysCount})` : `TANGGAL (1 s/d ${daysCount})`;
    s2Tgl.font = { name: 'Calibri', size: 8.5, bold: true, color: BLACK };
    s2Tgl.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
    s2Tgl.alignment = { horizontal: 'center', vertical: 'middle' };

    dayNumbers.forEach((d, idx) => {
      const col = 8 + idx;
      const cell = ws.getCell(s2h2, col);
      cell.value = d;
      cell.font = { name: 'Calibri', size: 8, bold: true, color: BLACK };
      cell.fill = s2Fill;
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
    });

    const s2Right = isEn
      ? ['TOTAL\nUsage', 'CLOSING\nSTOCK', 'Total\nDept\nUsage', 'Total\nFirst-Aid\nDEPT.']
      : ['TOTAL\nPemakaian', 'STOCK\nAKHIR', 'Total\nPemakaian\nDepartemen', 'Total\nPemakaian\nP3K DEPT.'];
    s2Right.forEach((lbl, i) => {
      const col = 8 + daysCount + i;
      ws.mergeCells(s2h1, col, s2h2, col);
      const cell = ws.getCell(s2h1, col);
      cell.value = lbl;
      cell.font = { name: 'Calibri', size: 8.5, bold: true, color: BLACK };
      cell.fill = s2Fill;
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      ws.getCell(s2h2, col).fill = s2Fill;
    });

    const s2DataStart = s2h2 + 1;
    nearExpiredRows.forEach((row, idx) => {
      const rIdx = s2DataStart + idx;
      const excelRow = ws.getRow(rIdx);
      const ev = evaluatePkkExpiry(row.expiredDate, report.period);
      const expText = formatPkkExpiredLabel(row.expiredDate, lang) !== '-' ? formatPkkExpiredLabel(row.expiredDate, lang) : row.expiredLabel || '-';
      const vals: Array<string | number> = [
        idx + 1,
        row.codeObat,
        row.namaObat,
        `${expText} (${isEn ? ev.labelEn : ev.labelId})`,
        row.uom,
        row.stockAwal,
        row.received || '',
        ...dayNumbers.map((d) => (row.dailyUsage?.[d] ? row.dailyUsage[d] : '')),
        row.totalPemakaianPkk,
        row.stockAkhir,
        row.totalPemakaianDept,
        row.totalPemakaianP3k || 0,
      ];
      vals.forEach((v, cZero) => {
        const col = cZero + 1;
        const cell = excelRow.getCell(col);
        cell.value = v;
        cell.font = {
          name: 'Calibri',
          size: 8.5,
          bold: col === 4 || col === 9 + daysCount,
          color: col === 4 ? (ev.level === 'EXPIRED' ? { argb: 'FFB91C1C' } : { argb: 'FF92400E' }) : BLACK,
        };
        cell.fill =
          ev.level === 'EXPIRED'
            ? CRITICAL_ROW_FILL
            : { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFBEB' } };
        cell.alignment = {
          horizontal: col === 3 ? 'left' : 'center',
          vertical: 'middle',
          wrapText: col === 3 || col === 4,
        };
      });
      excelRow.height = 17;
    });

    const s2EndRow = nearExpiredRows.length > 0 ? s2DataStart + nearExpiredRows.length - 1 : s2h2;
    applyTableOutlines(ws, s2h1, s2EndRow, 1, totalCols, s2h2);

    const sigStartRow = s2EndRow + 2;
    appendSignatureBlockToWorksheet(ws, report, sigStartRow, totalCols);

    // Sheet 2: Ringkasan Monitoring Expired < 6 Bulan
    const wsExp = wb.addWorksheet(isEn ? 'Expiry Monitor' : 'Monitoring Expired', {
      pageSetup: {
        paperSize: 9 as ExcelJS.PaperSize,
        orientation: 'landscape',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
      },
      views: [{ showGridLines: true, state: 'frozen', ySplit: 3 }],
    });
    wsExp.columns = [
      { width: 6 },
      { width: 14 },
      { width: 34 },
      { width: 18 },
      { width: 22 },
      { width: 10 },
      { width: 12 },
      { width: 36 },
    ];
    wsExp.mergeCells(1, 1, 1, 8);
    wsExp.getCell(1, 1).value = isEn
      ? `PKK MEDICINE EXPIRY MONITORING (< 6 MONTHS) — PERIOD ${resolvedPeriodLabel.toUpperCase()}`
      : `MONITORING EXPIRED DATE OBAT PKK (< 6 BULAN) — PERIODE ${resolvedPeriodLabel.toUpperCase()}`;
    wsExp.getCell(1, 1).font = { name: 'Calibri', size: 12, bold: true, color: BLACK };
    wsExp.getCell(1, 1).alignment = { horizontal: 'center', vertical: 'middle' };
    wsExp.getRow(1).height = 22;

    const expHeaders = isEn
      ? ['No.', 'Med ID', 'Medicine Name', 'Expired Date', 'Expiry Status', 'UOM', 'Closing Stock', 'Recommended Action']
      : ['No.', 'No ID Obat', 'Jenis Obat', 'Expired Date', 'Status Expired', 'Satuan', 'Stock Akhir', 'Rekomendasi Tindak Lanjut'];
    wsExp.getRow(3).height = 22;
    expHeaders.forEach((h, i) => {
      const c = wsExp.getCell(3, i + 1);
      c.value = h;
      c.font = { name: 'Calibri', size: 9.5, bold: true, color: BLACK };
      c.fill = HEADER_FILL;
      c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    });

    nearExpiredRows.forEach((row, idx) => {
      const rIdx = 4 + idx;
      const ev = evaluatePkkExpiry(row.expiredDate, report.period);
      const action = isEn
        ? ev.level === 'EXPIRED'
          ? 'QUARANTINE / DISPOSE IMMEDIATELY — Do not dispense'
          : ev.level === 'CRITICAL_3M'
          ? 'FEFO PRIORITY — Use first / prepare replacement order'
          : 'MONITOR FEFO (< 6 months) — Prioritize issuing this batch'
        : ev.level === 'EXPIRED'
        ? 'SEGERA KARANTINA / MUSNAHKAN (Disposal) — Jangan didistribusikan'
        : ev.level === 'CRITICAL_3M'
        ? 'PRIORITAS FEFO — Segera habiskan / siapkan order pengganti'
        : 'PANTAU FEFO (< 6 bulan) — Dahulukan pengeluaran stok ini';
      const vals = [
        idx + 1,
        row.codeObat,
        row.namaObat,
        formatPkkExpiredLabel(row.expiredDate, lang) !== '-' ? formatPkkExpiredLabel(row.expiredDate, lang) : row.expiredLabel || '-',
        isEn ? ev.labelEn : ev.labelId,
        row.uom,
        row.stockAkhir,
        action,
      ];
      vals.forEach((v, cIdx) => {
        const c = wsExp.getCell(rIdx, cIdx + 1);
        c.value = v;
        c.font = {
          name: 'Calibri',
          size: 9.5,
          bold: cIdx === 4,
          color: cIdx === 4 ? (ev.level === 'EXPIRED' ? { argb: 'FFB91C1C' } : { argb: 'FF92400E' }) : BLACK,
        };
        if (ev.level === 'EXPIRED') c.fill = CRITICAL_ROW_FILL;
        c.alignment = {
          horizontal: cIdx === 2 || cIdx === 7 ? 'left' : 'center',
          vertical: 'middle',
          wrapText: true,
        };
      });
      wsExp.getRow(rIdx).height = 20;
    });

    applyTableOutlines(wsExp, 3, Math.max(3, 3 + nearExpiredRows.length), 1, 8, 3);
    await saveWorkbookAsXlsx(wb, `${report.documentId}_${report.period}.xlsx`);
    return;
  }

  const isCheckTable = report.jenis !== 'INVENTARIS_OVERHEAD';
  const totalCols = isCheckTable ? 13 : 9;

  // Kop Laporan
  ws.mergeCells(1, 1, 1, totalCols);
  const titleCell = ws.getCell(1, 1);
  titleCell.value = report.title.toUpperCase();
  titleCell.font = { name: 'Calibri', size: 14, bold: true, color: BLACK };
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(1).height = 24;

  const metaRows: Array<[string, string, string]> = [
    [isEn ? 'Department' : 'Departemen', ':', report.department],
    [isEn ? 'Section' : 'Seksi', ':', report.section],
    [isEn ? 'Month Period' : 'Periode Bulan', ':', resolvedPeriodLabel],
    [isEn ? 'Document ID' : 'ID Dokumen', ':', `${report.documentId} (Status: ${report.status})`],
  ];
  metaRows.forEach(([label, sep, val], idx) => {
    const r = 3 + idx;
    ws.getCell(r, 1).value = label;
    ws.getCell(r, 1).font = { name: 'Calibri', size: 10, bold: true, color: BLACK };
    ws.getCell(r, 2).value = sep;
    ws.getCell(r, 2).alignment = { horizontal: 'center' };
    ws.mergeCells(r, 3, r, 6);
    ws.getCell(r, 3).value = val;
    ws.getCell(r, 3).font = { name: 'Calibri', size: 10, bold: idx >= 2, color: BLACK };
    ws.getRow(r).height = 17;
  });

  const headerRowIdx = 8;

  if (isCheckTable) {
    const headers = isEn
      ? ['No.', 'Category', 'No.', 'Code Item', 'Item_Name', 'UOM', 'Opening Stock', 'Receive', 'Usage', 'Closing Stock', 'Min. Stock', 'Location', 'Remarks']
      : ['No.', 'Kategori', 'No.', 'Code Item', 'Item_Name', 'UOM', 'Stok Awal', 'Terima', 'Pakai', 'Stock Akhir', 'Minimum Stok', 'Lokasi Simpan', 'Keterangan'];
    const colWidths = [5, 22, 5, 11, 34, 7, 10, 9, 9, 11, 11, 20, 24];
    ws.columns = colWidths.map((w) => ({ width: w }));

    const hRow = ws.getRow(headerRowIdx);
    hRow.height = 26;
    headers.forEach((h, i) => {
      const cell = hRow.getCell(i + 1);
      cell.value = h;
      cell.font = { name: 'Calibri', size: 9.5, bold: true, color: BLACK };
      cell.fill = HEADER_FILL;
      cell.alignment = {
        horizontal: i === 4 ? 'left' : 'center',
        vertical: 'middle',
        wrapText: true,
      };
    });

    const rows = report.checkRows || [];
    const dataStartRow = headerRowIdx + 1;
    let catNo = 0;
    let lastCat = '';
    let groupStartRow = dataStartRow;

    rows.forEach((row, idx) => {
      const rIdx = dataStartRow + idx;
      if (row.kategori !== lastCat) {
        if (idx > 0) {
          if (rIdx - 1 > groupStartRow) {
            ws.mergeCells(groupStartRow, 1, rIdx - 1, 1);
            ws.mergeCells(groupStartRow, 2, rIdx - 1, 2);
          }
          applyGroupRowOutlines(ws, groupStartRow, rIdx - 1, 1, totalCols);
        }
        catNo += 1;
        lastCat = row.kategori;
        groupStartRow = rIdx;
      }

      const isCritical = row.stockAkhir <= row.minStock;
      const resolvedRemark = resolveCheckRowRemark(row, lang);
      const excelRow = ws.getRow(rIdx);
      const values: Array<string | number> = [
        catNo,
        row.kategori,
        idx + 1,
        row.codeItem || '',
        row.itemName,
        row.uom,
        row.stokAwal,
        row.terima,
        row.pakai,
        row.stockAkhir,
        row.minStock,
        row.location,
        resolvedRemark.text,
      ];

      values.forEach((v, cIdx) => {
        const cell = excelRow.getCell(cIdx + 1);
        cell.value = v;
        const isRemarkCol = cIdx === 12;
        const remarkColor =
          isRemarkCol && !resolvedRemark.isManual
            ? resolvedRemark.auto.level === 'CRITICAL'
              ? { argb: 'FFB91C1C' }
              : resolvedRemark.auto.level === 'WARNING' || resolvedRemark.auto.level === 'WATCH'
              ? { argb: 'FF92400E' }
              : { argb: 'FF15803D' }
            : null;
        cell.font = {
          name: 'Calibri',
          size: 9.5,
          bold: cIdx === 0 || cIdx === 9,
          color: isCritical && cIdx === 9 ? { argb: 'FFB91C1C' } : remarkColor || BLACK,
        };
        if (isCritical) cell.fill = CRITICAL_ROW_FILL;
        cell.alignment = {
          horizontal:
            cIdx === 1 || cIdx === 4 || cIdx === 11 || cIdx === 12 ? 'left' : 'center',
          vertical: 'middle',
          wrapText: true,
        };
      });

      excelRow.height = estimateWrappedRowHeight([
        { value: row.itemName, colWidth: colWidths[4] },
        { value: resolvedRemark.text, colWidth: colWidths[12] },
      ]);
    });

    const dataEndRow = dataStartRow + rows.length - 1;
    if (rows.length > 0) {
      if (dataEndRow > groupStartRow) {
        ws.mergeCells(groupStartRow, 1, dataEndRow, 1);
        ws.mergeCells(groupStartRow, 2, dataEndRow, 2);
      }
      applyTableOutlines(ws, headerRowIdx, dataEndRow, 1, totalCols, headerRowIdx);
      applyGroupRowOutlines(ws, groupStartRow, dataEndRow, 1, totalCols);
    } else {
      applyTableOutlines(ws, headerRowIdx, headerRowIdx, 1, totalCols, headerRowIdx);
    }

    // Blok Tanda Tangan di bawah tabel
    const sigStartRow = Math.max(headerRowIdx + 2, dataEndRow + 2);
    appendSignatureBlockToWorksheet(ws, report, sigStartRow, totalCols);
  } else {
    const headers = isEn
      ? ['No.', 'Category', 'Part_Id', 'Item name', 'QTY', 'UOM', 'Location', 'Condition', 'Remarks']
      : ['No.', 'Kategori', 'Part_Id', 'Item name', 'QTY', 'UOM', 'Lokasi Simpan', 'Kondisi', 'Keterangan'];
    const colWidths = [5, 22, 16, 36, 9, 8, 22, 12, 28];
    ws.columns = colWidths.map((w) => ({ width: w }));

    const hRow = ws.getRow(headerRowIdx);
    hRow.height = 24;
    headers.forEach((h, i) => {
      const cell = hRow.getCell(i + 1);
      cell.value = h;
      cell.font = { name: 'Calibri', size: 9.5, bold: true, color: BLACK };
      cell.fill = HEADER_FILL;
      cell.alignment = { horizontal: i === 3 ? 'left' : 'center', vertical: 'middle', wrapText: true };
    });

    const rows = report.inventoryRows || [];
    const dataStartRow = headerRowIdx + 1;
    let groupStartRow = dataStartRow;
    let lastCat = '';

    rows.forEach((row, idx) => {
      const rIdx = dataStartRow + idx;
      if (row.kategori !== lastCat) {
        if (idx > 0) {
          if (rIdx - 1 > groupStartRow) {
            ws.mergeCells(groupStartRow, 2, rIdx - 1, 2);
          }
          applyGroupRowOutlines(ws, groupStartRow, rIdx - 1, 1, totalCols);
        }
        lastCat = row.kategori;
        groupStartRow = rIdx;
      }

      const excelRow = ws.getRow(rIdx);
      const values: Array<string | number> = [
        idx + 1,
        row.kategori,
        row.partId,
        row.itemName,
        row.qty,
        row.uom,
        row.location,
        row.condition === 'BAGUS' ? (isEn ? 'Good' : 'Bagus') : isEn ? 'Damaged' : 'Rusak',
        row.notes || '',
      ];
      values.forEach((v, cIdx) => {
        const cell = excelRow.getCell(cIdx + 1);
        cell.value = v;
        cell.font = { name: 'Calibri', size: 9.5, bold: cIdx === 2, color: BLACK };
        cell.alignment = {
          horizontal: cIdx === 1 || cIdx === 3 || cIdx === 6 || cIdx === 8 ? 'left' : 'center',
          vertical: 'middle',
          wrapText: true,
        };
      });
      excelRow.height = estimateWrappedRowHeight([
        { value: row.itemName, colWidth: colWidths[3] },
        { value: row.notes || '', colWidth: colWidths[8] },
      ]);
    });

    const dataEndRow = dataStartRow + rows.length - 1;
    if (rows.length > 0) {
      if (dataEndRow > groupStartRow) {
        ws.mergeCells(groupStartRow, 2, dataEndRow, 2);
      }
      applyTableOutlines(ws, headerRowIdx, dataEndRow, 1, totalCols, headerRowIdx);
      applyGroupRowOutlines(ws, groupStartRow, dataEndRow, 1, totalCols);
    } else {
      applyTableOutlines(ws, headerRowIdx, headerRowIdx, 1, totalCols, headerRowIdx);
    }

    // Blok Tanda Tangan di bawah tabel Inventaris Overhead
    const sigStartRow = Math.max(headerRowIdx + 2, dataEndRow + 2);
    appendSignatureBlockToWorksheet(ws, report, sigStartRow, totalCols);
  }

  await saveWorkbookAsXlsx(wb, `${report.documentId}_${report.period}.xlsx`);
}

// ============================================================================
// 2. Rolling Forecast GA FY2026 Excel (Persis 2 PDF GA + Garis Outline & Kuning)
// ============================================================================

export async function exportRollingForecastToExcel(rf: RollingForecastData): Promise<void> {
  const isEn = getStoredLanguage() === 'en';
  const wb = new ExcelJS.Workbook();
  wb.creator = 'HR SupplyHub - PT Ajinomoto Indonesia - PT Ajinex International, Mojokerto Factory';
  wb.created = new Date();

  const sortedRows = [...rf.rows].sort((a, b) => a.itemNo - b.itemNo);

  // --------------------------------------------------------------------------
  // Sheet 1: RF FY2026 (Meniru persis RF Office Supplies request by GA Dept)
  // --------------------------------------------------------------------------
  const wsRf = wb.addWorksheet(`RF ${rf.fiscalYearLabel}`, {
    pageSetup: {
      paperSize: 8 as ExcelJS.PaperSize, // A3
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: { left: 0.25, right: 0.25, top: 0.35, bottom: 0.35, header: 0.2, footer: 0.2 },
    },
    views: [{ showGridLines: true, state: 'frozen', ySplit: 9 }],
  });

  const rfColWidths = [
    5, // A: No. (Jenis)
    24, // B: Jenis
    5, // C: No. (Item)
    8.5, // D: Code
    36, // E: item_description
    6.5, // F: UOM
    8, // G: R/M Stock
    ...FORECAST_MONTH_KEYS.map(() => 7.5), // H..S: 12 months
    24, // T: Est. Pemakaian per bulan
    32, // U: Keterangan
  ];
  wsRf.columns = rfColWidths.map((w) => ({ width: w }));

  // Kop Dokumen (Rows 1..6)
  wsRf.mergeCells(1, 1, 1, 10);
  wsRf.getCell(1, 1).value = `Rolling Forecast Office Supplies ${rf.fiscalYearLabel}`;
  wsRf.getCell(1, 1).font = { name: 'Calibri', size: 13, bold: true, color: BLACK };
  wsRf.getRow(1).height = 20;

  wsRf.mergeCells(2, 1, 2, 10);
  wsRf.getCell(2, 1).value = rf.periodRangeLabel;
  wsRf.getCell(2, 1).font = { name: 'Calibri', size: 11, bold: true, color: BLACK };
  wsRf.getRow(2).height = 17;

  wsRf.getRow(3).height = 8;

  const rfMeta: Array<[string, string, string]> = [
    [isEn ? 'Department' : 'Departemen', ':', rf.department],
    [isEn ? 'Section' : 'Seksi', ':', rf.section],
    [isEn ? 'Active Update Month' : 'Bulan Aktif Update', ':', rf.activeMonth],
  ];
  rfMeta.forEach(([lbl, sep, val], idx) => {
    const r = 4 + idx;
    wsRf.getCell(r, 1).value = lbl;
    wsRf.getCell(r, 1).font = { name: 'Calibri', size: 9.5, color: BLACK };
    wsRf.getCell(r, 2).value = sep;
    wsRf.getCell(r, 2).alignment = { horizontal: 'right' };
    wsRf.mergeCells(r, 3, r, 10);
    wsRf.getCell(r, 3).value = val;
    wsRf.getCell(r, 3).font = { name: 'Calibri', size: 9.5, bold: idx === 2, color: BLACK };
    wsRf.getRow(r).height = 15;
  });

  wsRf.getRow(7).height = 8;

  // Header Table (Rows 8..9)
  const hRow1 = wsRf.getRow(8);
  const hRow2 = wsRf.getRow(9);
  hRow1.height = 18;
  hRow2.height = 18;

  const fixedHeaders: Array<{ col: number; label: string }> = [
    { col: 1, label: 'No.' },
    { col: 2, label: isEn ? 'Category' : 'Jenis' },
    { col: 3, label: 'No.' },
    { col: 4, label: 'Code' },
    { col: 5, label: 'item_description' },
    { col: 6, label: 'UOM' },
    { col: 7, label: 'R/M\nStock' },
    { col: 20, label: isEn ? 'Est. Monthly Usage' : 'Est. Pemakaian per bulan' },
    { col: 21, label: isEn ? 'Remarks' : 'Keterangan' },
  ];

  fixedHeaders.forEach(({ col, label }) => {
    wsRf.mergeCells(8, col, 9, col);
    const c = wsRf.getCell(8, col);
    c.value = label;
    c.font = { name: 'Calibri', size: 9, bold: true, color: BLACK };
    c.fill = HEADER_FILL;
    c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    wsRf.getCell(9, col).fill = HEADER_FILL;
  });

  // Group header RF FY2026 across cols 8..19
  wsRf.mergeCells(8, 8, 8, 19);
  const rfGroupHeader = wsRf.getCell(8, 8);
  rfGroupHeader.value = `RF ${rf.fiscalYearLabel}`;
  rfGroupHeader.font = { name: 'Calibri', size: 9, bold: true, color: BLACK };
  rfGroupHeader.fill = HEADER_FILL;
  rfGroupHeader.alignment = { horizontal: 'center', vertical: 'middle' };

  const activeMonthIdx = FORECAST_MONTH_KEYS.indexOf(rf.activeMonth);
  const activeMonthCol = activeMonthIdx >= 0 ? 8 + activeMonthIdx : -1;

  FORECAST_MONTH_KEYS.forEach((monthKey, mIdx) => {
    const col = 8 + mIdx;
    const cell = hRow2.getCell(col);
    cell.value = monthKey;
    cell.font = { name: 'Calibri', size: 9, bold: true, color: BLACK };
    cell.fill = col === activeMonthCol ? ACTIVE_MONTH_FILL : HEADER_FILL;
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
  });

  // Data Rows (starting Row 10)
  const rfDataStart = 10;
  let rfGroupStart = rfDataStart;

  sortedRows.forEach((row, idx) => {
    const rIdx = rfDataStart + idx;
    const excelRow = wsRf.getRow(rIdx);

    const rowValues: Array<string | number> = [
      row.jenisNo,
      row.jenis,
      row.itemNo,
      row.codeItem,
      row.itemDescription,
      row.uom,
      row.rmStock === null ? '' : row.rmStock,
      ...FORECAST_MONTH_KEYS.map((m) => (row.months[m] !== undefined ? row.months[m]! : '')),
      row.estPemakaian || '',
      row.keterangan || '',
    ];

    rowValues.forEach((val, cZero) => {
      const col = cZero + 1;
      const cell = excelRow.getCell(col);
      cell.value = val;
      cell.font = {
        name: 'Calibri',
        size: 9,
        bold: col === 1 || (col === activeMonthCol && val !== ''),
        color: BLACK,
      };
      if (col === activeMonthCol) {
        cell.fill = ACTIVE_MONTH_FILL;
      }
      cell.alignment = {
        horizontal: col === 2 || col === 5 || col === 20 || col === 21 ? 'left' : 'center',
        vertical: 'middle',
        wrapText: true,
      };
    });

    excelRow.height = estimateWrappedRowHeight(
      [
        { value: row.itemDescription, colWidth: rfColWidths[4] },
        { value: row.estPemakaian || '', colWidth: rfColWidths[19] },
        { value: row.keterangan || '', colWidth: rfColWidths[20] },
      ],
      16.5
    );

    const next = sortedRows[idx + 1];
    if (!next || next.jenisNo !== row.jenisNo || next.jenis !== row.jenis) {
      if (rIdx > rfGroupStart) {
        wsRf.mergeCells(rfGroupStart, 1, rIdx, 1);
        wsRf.mergeCells(rfGroupStart, 2, rIdx, 2);
      }
      rfGroupStart = rIdx + 1;
    }
  });

  const rfDataEnd = rfDataStart + sortedRows.length - 1;
  applyTableOutlines(wsRf, 8, Math.max(9, rfDataEnd), 1, 21, 9);

  // Add crisp horizontal outline between each Jenis group matching PDF blocks
  let outlineGroupStart = rfDataStart;
  sortedRows.forEach((row, idx) => {
    const rIdx = rfDataStart + idx;
    const next = sortedRows[idx + 1];
    if (!next || next.jenisNo !== row.jenisNo || next.jenis !== row.jenis) {
      applyGroupRowOutlines(wsRf, outlineGroupStart, rIdx, 1, 21);
      outlineGroupStart = rIdx + 1;
    }
  });

  // --------------------------------------------------------------------------
  // Sheet 2: List Item GA (Meniru persis List Item Office Supplies PDF)
  // --------------------------------------------------------------------------
  const wsCat = wb.addWorksheet('List Item GA', {
    pageSetup: {
      paperSize: 9 as ExcelJS.PaperSize, // A4
      orientation: 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 },
    },
    views: [{ showGridLines: true, state: 'frozen', ySplit: 3 }],
  });

  const catColWidths = [9, 24, 6, 11, 38, 38, 8];
  wsCat.columns = catColWidths.map((w) => ({ width: w }));

  wsCat.mergeCells(1, 1, 1, 7);
  const catTitle = wsCat.getCell(1, 1);
  catTitle.value = 'List Item Office Supplies (Request Melalui GA Dept.)';
  catTitle.font = { name: 'Calibri', size: 12, bold: true, color: BLACK };
  catTitle.alignment = { horizontal: 'center', vertical: 'middle' };
  wsCat.getRow(1).height = 22;
  wsCat.getRow(2).height = 8;

  const catHeaders = ['No.\nurut', 'Jenis', 'No.', 'Code\nItem', 'Item_name', 'item_description', 'UOM'];
  const catHeaderRow = wsCat.getRow(3);
  catHeaderRow.height = 26;
  catHeaders.forEach((h, i) => {
    const cell = catHeaderRow.getCell(i + 1);
    cell.value = h;
    cell.font = { name: 'Calibri', size: 9.5, bold: true, color: BLACK };
    cell.fill = HEADER_FILL;
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  });

  const catDataStart = 4;
  let catGroupStart = catDataStart;

  sortedRows.forEach((row, idx) => {
    const rIdx = catDataStart + idx;
    const excelRow = wsCat.getRow(rIdx);
    const vals: Array<string | number> = [
      row.jenisNo,
      row.jenis,
      row.itemNo,
      row.codeItem,
      row.itemName,
      row.itemDescription,
      row.uom,
    ];
    vals.forEach((v, cZero) => {
      const col = cZero + 1;
      const cell = excelRow.getCell(col);
      cell.value = v;
      cell.font = { name: 'Calibri', size: 9.5, bold: col === 1, color: BLACK };
      cell.alignment = {
        horizontal: col === 2 || col === 5 || col === 6 ? 'left' : 'center',
        vertical: 'middle',
        wrapText: true,
      };
    });
    excelRow.height = estimateWrappedRowHeight(
      [
        { value: row.itemName, colWidth: catColWidths[4] },
        { value: row.itemDescription, colWidth: catColWidths[5] },
      ],
      18
    );

    const next = sortedRows[idx + 1];
    if (!next || next.jenisNo !== row.jenisNo || next.jenis !== row.jenis) {
      if (rIdx > catGroupStart) {
        wsCat.mergeCells(catGroupStart, 1, rIdx, 1);
        wsCat.mergeCells(catGroupStart, 2, rIdx, 2);
      }
      catGroupStart = rIdx + 1;
    }
  });

  const catDataEnd = catDataStart + sortedRows.length - 1;
  applyTableOutlines(wsCat, 3, Math.max(3, catDataEnd), 1, 7, 3);

  let catOutlineStart = catDataStart;
  sortedRows.forEach((row, idx) => {
    const rIdx = catDataStart + idx;
    const next = sortedRows[idx + 1];
    if (!next || next.jenisNo !== row.jenisNo || next.jenis !== row.jenis) {
      applyGroupRowOutlines(wsCat, catOutlineStart, rIdx, 1, 7);
      catOutlineStart = rIdx + 1;
    }
  });

  await saveWorkbookAsXlsx(wb, `RF_Office_Supplies_GA_${rf.fiscalYearLabel}_${rf.activeMonth}.xlsx`);
}

// ============================================================================
// 3. Master Item & Generic Table Export (Dengan Garis Outline Lengkap)
// ============================================================================

export async function exportItemsToExcel(
  items: SupplyItem[],
  fileName = 'Master_Item_HR_SupplyHub.xlsx'
): Promise<void> {
  const isEn = getStoredLanguage() === 'en';
  const rows = items.map((item, idx) =>
    isEn
      ? {
          No: idx + 1,
          Type: item.jenis === 'OFFICE_SUPPLIES' ? 'Office Supplies' : 'Overhead Goods',
          Category: item.kategori,
          'Code Item': item.codeItem,
          Item_Name: item.itemName,
          UOM: item.uom,
          'Current Stock': item.currentStock,
          'Minimum Stock': item.minStock,
          Location: item.location,
          Notes: item.notes,
          Status: item.archived ? 'Archived' : 'Active',
        }
      : {
          No: idx + 1,
          Jenis: item.jenis === 'OFFICE_SUPPLIES' ? 'Office Supplies' : 'Overhead Goods',
          Kategori: item.kategori,
          'Code Item': item.codeItem,
          Item_Name: item.itemName,
          UOM: item.uom,
          'Stok Saat Ini': item.currentStock,
          'Minimum Stok': item.minStock,
          'Lokasi Simpan': item.location,
          Keterangan: item.notes,
          Status: item.archived ? 'Arsip' : 'Aktif',
        }
  );
  await exportRowsToExcel(rows, isEn ? 'Master Items' : 'Master Item', fileName);
}

export async function exportRowsToExcel(
  rows: Array<Record<string, unknown>>,
  sheetName: string,
  fileName: string
): Promise<void> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'HR SupplyHub - PT Ajinomoto Indonesia - PT Ajinex International, Mojokerto Factory';
  wb.created = new Date();

  const ws = wb.addWorksheet(sanitizeSheetName(sheetName), {
    pageSetup: {
      paperSize: 9 as ExcelJS.PaperSize,
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
    views: [{ showGridLines: true, state: 'frozen', ySplit: 1 }],
  });

  if (rows.length === 0) {
    await saveWorkbookAsXlsx(wb, fileName);
    return;
  }

  const keys = Object.keys(rows[0]);
  const colWidths = keys.map((k) => {
    const maxDataLen = rows.reduce((max, r) => {
      const s = String(r[k] ?? '');
      return Math.max(max, Math.min(42, s.length));
    }, k.length);
    return Math.max(8, Math.min(44, maxDataLen + 4));
  });
  ws.columns = colWidths.map((w) => ({ width: w }));

  const headerRow = ws.getRow(1);
  headerRow.height = 24;
  keys.forEach((k, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = k;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: BLACK };
    cell.fill = HEADER_FILL;
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  });

  rows.forEach((rowObj, rIdx) => {
    const excelRow = ws.getRow(rIdx + 2);
    keys.forEach((k, cIdx) => {
      const val = rowObj[k];
      const cell = excelRow.getCell(cIdx + 1);
      cell.value = (val ?? '') as ExcelJS.CellValue;
      cell.font = { name: 'Calibri', size: 9.5, color: BLACK };
      cell.alignment = {
        horizontal: typeof val === 'number' ? 'center' : 'left',
        vertical: 'middle',
        wrapText: true,
      };
    });
    excelRow.height = estimateWrappedRowHeight(
      keys.map((k, idx) => ({ value: String(rowObj[k] ?? ''), colWidth: colWidths[idx] })),
      18
    );
  });

  applyTableOutlines(ws, 1, rows.length + 1, 1, keys.length, 1);

  await saveWorkbookAsXlsx(wb, fileName);
}

// ============================================================================
// Logbook Obat PKK — Export Excel (.xlsx) & PDF (Landscape A4)
// ============================================================================
const PKK_LOGBOOK_TYPE_LABELS: Record<
  PkkMedicineTransaction['type'],
  { id: string; en: string; isIn: boolean; fillArgb: string; fontArgb: string }
> = {
  TERIMA: {
    id: 'Terima / Restock',
    en: 'Receive / Restock',
    isIn: true,
    fillArgb: 'FFD1FAE5',
    fontArgb: 'FF065F46',
  },
  PAKAI_PKK: {
    id: 'Pemakaian Klinik PKK',
    en: 'PKK Clinic Usage',
    isIn: false,
    fillArgb: 'FFE0F2FE',
    fontArgb: 'FF075985',
  },
  PAKAI_DEPT: {
    id: 'Pemakaian Departemen',
    en: 'Department Usage',
    isIn: false,
    fillArgb: 'FFEDE9FE',
    fontArgb: 'FF5B21B6',
  },
  PAKAI_P3K: {
    id: 'Pengisian P3K Dept',
    en: 'Dept First-Aid (P3K)',
    isIn: false,
    fillArgb: 'FFFEF3C7',
    fontArgb: 'FF92400E',
  },
  EXPIRED_DISPOSAL: {
    id: 'Penarikan / Disposal ED',
    en: 'Expired Disposal',
    isIn: false,
    fillArgb: 'FFFEE2E2',
    fontArgb: 'FF991B1B',
  },
  OPNAME_ADJ: {
    id: 'Penyesuaian Opname',
    en: 'Opname Adjustment',
    isIn: true,
    fillArgb: 'FFF3F4F6',
    fontArgb: 'FF374151',
  },
};

export async function exportPkkLogbookToExcel(
  transactions: PkkMedicineTransaction[],
  options?: { periodLabel?: string; language?: 'id' | 'en'; fileName?: string }
): Promise<void> {
  const lang = options?.language ?? 'id';
  const periodLabel = options?.periodLabel || (lang === 'en' ? 'All Periods' : 'Semua Periode');
  const wb = new ExcelJS.Workbook();
  wb.creator = 'HR SupplyHub — Klinik PKK';
  wb.created = new Date();

  const ws = wb.addWorksheet(lang === 'en' ? 'PKK Medicine Logbook' : 'Logbook Obat PKK', {
    pageSetup: {
      paperSize: 9, // A4
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
    views: [{ showGridLines: true, state: 'frozen', ySplit: 5 }],
  });

  const colWidths = [6, 13, 10, 23, 12, 30, 11, 10, 18, 22, 32];
  ws.columns = colWidths.map((w) => ({ width: w }));

  // Title Block
  ws.mergeCells('A1:K1');
  const titleCell = ws.getCell('A1');
  titleCell.value =
    lang === 'en'
      ? 'OCCUPATIONAL HEALTH CLINIC (PKK) — MEDICINE TRANSACTION LOGBOOK'
      : 'BUKU LOG TRANSAKSI & PEMAKAIAN OBAT PELAYANAN KESEHATAN KERJA (PKK)';
  titleCell.font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFB91C1C' } };
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(1).height = 26;

  ws.mergeCells('A2:K2');
  const subCell = ws.getCell('A2');
  subCell.value = `PT Ajinomoto Indonesia - PT Ajinex International, Mojokerto Factory · HR Dept. · ${
    lang === 'en' ? 'Period' : 'Periode'
  }: ${periodLabel} · ${lang === 'en' ? 'Exported' : 'Diekspor'}: ${new Date().toLocaleString('id-ID')}`;
  subCell.font = { name: 'Calibri', size: 9.5, italic: true, color: BLACK };
  subCell.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(2).height = 18;

  // Summary strip row 3
  let totalIn = 0;
  let totalPkk = 0;
  let totalDeptP3k = 0;
  let totalDisposal = 0;
  for (const tx of transactions) {
    if (tx.type === 'TERIMA') totalIn += tx.qty;
    else if (tx.type === 'PAKAI_PKK') totalPkk += tx.qty;
    else if (tx.type === 'PAKAI_DEPT' || tx.type === 'PAKAI_P3K') totalDeptP3k += tx.qty;
    else if (tx.type === 'EXPIRED_DISPOSAL') totalDisposal += tx.qty;
  }
  ws.mergeCells('A3:K3');
  const summaryCell = ws.getCell('A3');
  summaryCell.value =
    lang === 'en'
      ? `Total Records: ${transactions.length}   |   Received (+): ${totalIn}   |   PKK Clinic (-): ${totalPkk}   |   Dept & P3K (-): ${totalDeptP3k}   |   Expired Disposal (-): ${totalDisposal}`
      : `Total Catatan: ${transactions.length}   |   Terima (+): ${totalIn}   |   Pakai Klinik PKK (-): ${totalPkk}   |   Dept & P3K (-): ${totalDeptP3k}   |   Disposal ED (-): ${totalDisposal}`;
  summaryCell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FF1F2937' } };
  summaryCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3F4F6' } };
  summaryCell.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(3).height = 20;
  ws.getRow(4).height = 8;

  const headers =
    lang === 'en'
      ? ['No', 'Date', 'Period', 'Transaction Type', 'Med Code', 'Medicine Name', 'Qty', 'UOM', 'Reference', 'Recorded By', 'Notes']
      : ['No', 'Tanggal', 'Periode', 'Jenis Transaksi', 'No ID Obat', 'Nama Obat PKK', 'Qty', 'Satuan', 'No. Referensi', 'Dicatat Oleh', 'Keterangan'];

  const headerRow = ws.getRow(5);
  headerRow.height = 24;
  headers.forEach((h, idx) => {
    const c = headerRow.getCell(idx + 1);
    c.value = h;
    c.font = { name: 'Calibri', size: 10, bold: true, color: BLACK };
    c.fill = HEADER_FILL;
    c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  });

  transactions.forEach((tx, idx) => {
    const r = ws.getRow(6 + idx);
    const meta = PKK_LOGBOOK_TYPE_LABELS[tx.type];
    const signedQty = tx.type === 'OPNAME_ADJ' ? tx.qty : meta.isIn ? tx.qty : -tx.qty;
    const vals: ExcelJS.CellValue[] = [
      idx + 1,
      tx.date,
      tx.period,
      lang === 'en' ? meta.en : meta.id,
      tx.codeObat,
      tx.namaObat,
      signedQty,
      tx.uom,
      tx.referenceNo || '-',
      tx.recordedByName,
      tx.note || '-',
    ];

    vals.forEach((v, cIdx) => {
      const cell = r.getCell(cIdx + 1);
      cell.value = v;
      cell.font = { name: 'Calibri', size: 9.5, color: BLACK };
      cell.alignment = {
        horizontal: cIdx === 0 || cIdx === 1 || cIdx === 2 || cIdx === 4 || cIdx === 6 || cIdx === 7 ? 'center' : 'left',
        vertical: 'middle',
        wrapText: true,
      };
      if (cIdx === 3) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: meta.fillArgb } };
        cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: meta.fontArgb } };
      }
      if (cIdx === 6) {
        cell.numFmt = '+#,##0;-#,##0;0';
        cell.font = {
          name: 'Calibri',
          size: 9.5,
          bold: true,
          color: { argb: signedQty >= 0 ? 'FF065F46' : 'FFB91C1C' },
        };
      }
    });

    r.height = estimateWrappedRowHeight(
      vals.map((v, cIdx) => ({ value: String(v ?? ''), colWidth: colWidths[cIdx] })),
      19
    );
  });

  if (transactions.length > 0) {
    applyTableOutlines(ws, 5, 5 + transactions.length, 1, headers.length, 5);
  }

  const safePeriod = periodLabel.replace(/[^a-zA-Z0-9_-]/g, '_');
  const fileName = options?.fileName || `Logbook_Obat_PKK_${safePeriod}.xlsx`;
  await saveWorkbookAsXlsx(wb, fileName);
}

export function exportPkkLogbookToPdf(
  transactions: PkkMedicineTransaction[],
  options?: { periodLabel?: string; language?: 'id' | 'en'; fileName?: string }
): void {
  const lang = options?.language ?? 'id';
  const periodLabel = options?.periodLabel || (lang === 'en' ? 'All Periods' : 'Semua Periode');
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const marginX = 12;

  const drawHeader = (pageNum: number) => {
    pdf.setFillColor(185, 28, 28);
    pdf.rect(marginX, 10, pageWidth - marginX * 2, 11, 'F');
    pdf.setTextColor(255, 255, 255);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(11);
    pdf.text(
      lang === 'en'
        ? 'OCCUPATIONAL HEALTH CLINIC (PKK) — MEDICINE LOGBOOK'
        : 'BUKU LOG TRANSAKSI & PEMAKAIAN OBAT PKK',
      pageWidth / 2,
      16.8,
      { align: 'center' }
    );

    pdf.setTextColor(60, 60, 60);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8);
    pdf.text(
      `PT Ajinomoto Indonesia - PT Ajinex International, Mojokerto Factory  |  ${
        lang === 'en' ? 'Period' : 'Periode'
      }: ${periodLabel}  |  Total: ${transactions.length}`,
      marginX,
      25.5
    );
    pdf.text(`${lang === 'en' ? 'Page' : 'Hal.'} ${pageNum}`, pageWidth - marginX, 25.5, {
      align: 'right',
    });
  };

  const cols = [
    { key: 'no', label: 'No', width: 9, align: 'center' as const },
    { key: 'date', label: lang === 'en' ? 'Date' : 'Tanggal', width: 22, align: 'center' as const },
    { key: 'type', label: lang === 'en' ? 'Type' : 'Jenis Transaksi', width: 38, align: 'left' as const },
    { key: 'code', label: 'ID Obat', width: 18, align: 'center' as const },
    { key: 'name', label: lang === 'en' ? 'Medicine' : 'Nama Obat PKK', width: 58, align: 'left' as const },
    { key: 'qty', label: 'Qty', width: 22, align: 'right' as const },
    { key: 'by', label: lang === 'en' ? 'Recorded By' : 'Pencatat', width: 35, align: 'left' as const },
    { key: 'note', label: lang === 'en' ? 'Notes' : 'Keterangan', width: 71, align: 'left' as const },
  ];

  const drawTableHeader = (y: number): number => {
    pdf.setFillColor(241, 245, 249);
    pdf.setDrawColor(180, 188, 198);
    pdf.rect(marginX, y, pageWidth - marginX * 2, 7.5, 'FD');
    pdf.setTextColor(30, 41, 59);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.8);
    let x = marginX;
    for (const c of cols) {
      const txX = c.align === 'center' ? x + c.width / 2 : c.align === 'right' ? x + c.width - 1.5 : x + 1.5;
      pdf.text(c.label, txX, y + 5, { align: c.align });
      x += c.width;
    }
    return y + 7.5;
  };

  let pageNum = 1;
  drawHeader(pageNum);
  let y = drawTableHeader(29);

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7.5);

  transactions.forEach((tx, idx) => {
    const meta = PKK_LOGBOOK_TYPE_LABELS[tx.type];
    const sign = tx.type === 'OPNAME_ADJ' ? (tx.qty >= 0 ? '+' : '') : meta.isIn ? '+' : '-';
    const nameLines = pdf.splitTextToSize(tx.namaObat, cols[4].width - 3);
    const noteLines = pdf.splitTextToSize(tx.note || '-', cols[7].width - 3);
    const maxLines = Math.max(1, Math.min(3, Math.max(nameLines.length, noteLines.length)));
    const rowH = Math.max(6.2, maxLines * 3.6 + 2.2);

    if (y + rowH > pageHeight - 12) {
      pdf.addPage();
      pageNum += 1;
      drawHeader(pageNum);
      y = drawTableHeader(29);
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(7.5);
    }

    if (idx % 2 === 1) {
      pdf.setFillColor(249, 250, 251);
      pdf.rect(marginX, y, pageWidth - marginX * 2, rowH, 'F');
    }
    pdf.setDrawColor(226, 232, 240);
    pdf.rect(marginX, y, pageWidth - marginX * 2, rowH, 'S');

    let x = marginX;
    const cells = [
      String(idx + 1),
      tx.date,
      lang === 'en' ? meta.en : meta.id,
      tx.codeObat,
      nameLines.slice(0, 3),
      `${sign}${tx.qty} ${tx.uom}`,
      tx.recordedByName,
      noteLines.slice(0, 3),
    ];

    cells.forEach((val, cIdx) => {
      const c = cols[cIdx];
      if (cIdx === 5) {
        pdf.setFont('helvetica', 'bold');
        if (meta.isIn) pdf.setTextColor(5, 122, 85);
        else pdf.setTextColor(185, 28, 28);
      } else {
        pdf.setFont('helvetica', 'normal');
        pdf.setTextColor(31, 35, 40);
      }
      const txX = c.align === 'center' ? x + c.width / 2 : c.align === 'right' ? x + c.width - 1.5 : x + 1.5;
      if (Array.isArray(val)) {
        pdf.text(val, txX, y + 4.1);
      } else {
        const clipped = pdf.splitTextToSize(val, c.width - 3)[0] || '';
        pdf.text(clipped, txX, y + 4.1, { align: c.align });
      }
      x += c.width;
    });

    y += rowH;
  });

  const safePeriod = periodLabel.replace(/[^a-zA-Z0-9_-]/g, '_');
  const fileName = options?.fileName || `Logbook_Obat_PKK_${safePeriod}.pdf`;
  savePdfAsDownload(pdf, fileName);
}

// ============================================================================
// Export Daftar Pembelian Obat / Alat Medis PKK (Excel & PDF)
// ============================================================================

export async function exportPkkPurchaseToExcel(
  order: PkkPurchaseRequest,
  options?: { fileName?: string }
): Promise<void> {
  const lang = getStoredLanguage();
  const isEn = lang === 'en';
  const wb = new ExcelJS.Workbook();
  wb.creator = 'HR SupplyHub — PT Ajinomoto Indonesia';
  wb.created = new Date();

  const periodUpper = formatPeriodLong(order.period, lang).toUpperCase();
  const ws = wb.addWorksheet(isEn ? 'PKK Medicine Purchase List' : 'Daftar Pembelian Obat PKK', {
    pageSetup: {
      paperSize: 9, // A4
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 1,
    },
    views: [{ showGridLines: true }],
  });

  const colWidths = [6, 32, 13, 14, 14, 21, 36];
  colWidths.forEach((w, idx) => {
    ws.getColumn(idx + 1).width = w;
  });

  ws.mergeCells(1, 1, 1, 7);
  const titleCell = ws.getCell(1, 1);
  titleCell.value = isEn
    ? 'PKK MEDICINE / MEDICAL SUPPLIES PURCHASE LIST (OCCUPATIONAL HEALTH CLINIC)'
    : 'DAFTAR PEMBELIAN OBAT / ALAT MEDIS PKK (PELAYANAN KESEHATAN KERJA)';
  titleCell.font = { name: 'Times New Roman', size: 12, bold: true };
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(1).height = 22;

  ws.mergeCells(2, 1, 2, 7);
  const subCell = ws.getCell(2, 1);
  subCell.value = isEn ? `MONTHLY PERIOD ${periodUpper}` : `PERIODE BULAN ${periodUpper}`;
  subCell.font = { name: 'Times New Roman', size: 11, bold: true };
  subCell.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(2).height = 19;

  ws.mergeCells(3, 1, 3, 7);
  const metaCell = ws.getCell(3, 1);
  metaCell.value = isEn
    ? `Doc No: ${order.documentNo}  |  Status: ${order.status}  |  Date: ${order.placeDateText}`
    : `No. Dokumen: ${order.documentNo}  |  Status: ${order.status}  |  Tanggal: ${order.placeDateText}`;
  metaCell.font = { name: 'Calibri', size: 9, italic: true, color: { argb: 'FF475569' } };
  metaCell.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(3).height = 16;

  const headers = isEn
    ? ['NO', 'ITEM NAME', 'UOM', 'CLOSING STOCK', 'REQUEST', 'TOTAL EST. STOCK', 'REMARKS']
    : ['NO', 'NAMA BARANG', 'SATUAN', 'STOK AKHIR', 'REQUEST', 'TOTAL ESTIMASI STOK', 'KETERANGAN'];
  const headerRow = ws.getRow(5);
  headerRow.height = 22;
  headers.forEach((h, idx) => {
    const c = headerRow.getCell(idx + 1);
    c.value = h;
    c.font = { name: 'Times New Roman', size: 10, bold: true, color: { argb: 'FF111827' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    c.alignment = { horizontal: idx === 1 || idx === 6 ? 'left' : 'center', vertical: 'middle' };
    c.border = {
      top: { style: 'medium', color: { argb: 'FF111827' } },
      bottom: { style: 'medium', color: { argb: 'FF111827' } },
      left: { style: 'thin', color: { argb: 'FF111827' } },
      right: { style: 'thin', color: { argb: 'FF111827' } },
    };
  });

  const sortedRows = [...order.rows].sort((a, b) => a.no - b.no);
  let rCursor = 6;
  sortedRows.forEach((item, idx) => {
    const row = ws.getRow(rCursor);
    row.height = 19;
    const totalEst = (item.stokAkhir || 0) + (item.requestQty || 0);
    const vals: Array<string | number> = [
      idx + 1,
      item.namaBarang,
      item.satuan,
      item.stokAkhir,
      item.requestQty,
      totalEst,
      item.keterangan || '-',
    ];
    vals.forEach((v, cIdx) => {
      const cell = row.getCell(cIdx + 1);
      cell.value = v;
      cell.font = { name: 'Times New Roman', size: 10, bold: cIdx === 4 || cIdx === 5 };
      cell.alignment = {
        horizontal: cIdx === 1 || cIdx === 6 ? 'left' : 'center',
        vertical: 'middle',
      };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FF111827' } },
        bottom: { style: 'thin', color: { argb: 'FF111827' } },
        left: { style: 'thin', color: { argb: 'FF111827' } },
        right: { style: 'thin', color: { argb: 'FF111827' } },
      };
      if (cIdx === 4) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF9C3' } };
      }
    });
    rCursor += 1;
  });

  // Total Row
  const totalRow = ws.getRow(rCursor);
  totalRow.height = 20;
  const totalStok = sortedRows.reduce((s, r) => s + (r.stokAkhir || 0), 0);
  const totalReq = sortedRows.reduce((s, r) => s + (r.requestQty || 0), 0);
  const totalEst = sortedRows.reduce((s, r) => s + (r.stokAkhir || 0) + (r.requestQty || 0), 0);
  const totalTitle = isEn
    ? `TOTAL (${sortedRows.length} PKK MEDICINE / SUPPLY ITEMS)`
    : `TOTAL (${sortedRows.length} ITEM OBAT / ALKES PKK)`;
  ['', totalTitle, '', totalStok, totalReq, totalEst, ''].forEach(
    (v, cIdx) => {
      const cell = totalRow.getCell(cIdx + 1);
      cell.value = v;
      cell.font = { name: 'Times New Roman', size: 10, bold: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      cell.alignment = { horizontal: cIdx === 1 ? 'left' : 'center', vertical: 'middle' };
      cell.border = {
        top: { style: 'medium', color: { argb: 'FF111827' } },
        bottom: { style: 'medium', color: { argb: 'FF111827' } },
        left: { style: 'thin', color: { argb: 'FF111827' } },
        right: { style: 'thin', color: { argb: 'FF111827' } },
      };
    }
  );

  // Signature block with embedded digital signatures
  const signatureGroups = ensurePkkPurchaseSignatureGroups(order);
  const slotById = new Map(
    signatureGroups.flatMap((g) => g.slots.map((s) => [s.id, s] as const))
  );
  const approverSlot = slotById.get('slot-po-approver');
  const doctorSlot = slotById.get('slot-po-doctor');
  const paramedicSlot = slotById.get('slot-po-paramedic');

  rCursor += 2;
  ws.mergeCells(rCursor, 5, rCursor, 7);
  ws.getCell(rCursor, 5).value = order.placeDateText;
  ws.getCell(rCursor, 5).alignment = { horizontal: 'center' };
  ws.getCell(rCursor, 5).font = { name: 'Times New Roman', size: 10 };

  rCursor += 1;
  ws.getCell(rCursor, 2).value = isEn ? 'Approved By' : 'Menyetujui';
  ws.getCell(rCursor, 2).alignment = { horizontal: 'center' };
  ws.getCell(rCursor, 2).font = { name: 'Times New Roman', size: 10, bold: true };
  ws.mergeCells(rCursor, 6, rCursor, 7);
  ws.getCell(rCursor, 6).value = isEn ? 'Acknowledged By' : 'Mengetahui';
  ws.getCell(rCursor, 6).alignment = { horizontal: 'center' };
  ws.getCell(rCursor, 6).font = { name: 'Times New Roman', size: 10, bold: true };

  // Reserve 3 rows (rCursor + 1..3) for digital signature graphics
  const sigBoxStartRow = rCursor + 1;
  ws.getRow(sigBoxStartRow).height = 22;
  ws.getRow(sigBoxStartRow + 1).height = 22;
  ws.getRow(sigBoxStartRow + 2).height = 16;

  const sigSlotsLayout = [
    { slot: approverSlot, col: 2 },
    { slot: doctorSlot, col: 6 },
    { slot: paramedicSlot, col: 7 },
  ];

  await Promise.all(
    sigSlotsLayout.map(async ({ slot, col }) => {
      if (!slot) return;
      if (slot.signatureImageUrl) {
        const png = await rasterizeImageToPngDataUrl(slot.signatureImageUrl, 240, 100);
        if (png) {
          const base64 = png.dataUrl.split(',')[1];
          if (base64) {
            const imgId = wb.addImage({ base64, extension: 'png' });
            ws.addImage(imgId, {
              tl: { col: col - 1 + 0.12, row: sigBoxStartRow - 1 + 0.08 } as ExcelJS.Anchor,
              ext: { width: 112, height: 48 },
            });
          }
        }
      }
      const statusCell = ws.getCell(sigBoxStartRow + 2, col);
      statusCell.value =
        slot.status === 'SIGNED'
          ? `TTD Digital Terverifikasi${slot.signedAt ? ` (${formatDateTimeIndo(slot.signedAt, lang)})` : ''}`
          : isEn
          ? '(Pending Signature)'
          : '(Menunggu TTD)';
      statusCell.font = {
        name: 'Calibri',
        size: 8,
        italic: slot.status !== 'SIGNED',
        color: slot.status === 'SIGNED' ? { argb: 'FF047857' } : { argb: 'FF64748B' },
      };
      statusCell.alignment = { horizontal: 'center', vertical: 'middle' };
    })
  );

  rCursor = sigBoxStartRow + 3;
  ws.getCell(rCursor, 2).value = approverSlot?.name || order.approverName;
  ws.getCell(rCursor, 2).font = { name: 'Times New Roman', size: 10, bold: true, underline: true };
  ws.getCell(rCursor, 2).alignment = { horizontal: 'center' };
  ws.getCell(rCursor, 6).value = doctorSlot?.name || order.doctorName;
  ws.getCell(rCursor, 6).font = { name: 'Times New Roman', size: 10, bold: true, underline: true };
  ws.getCell(rCursor, 6).alignment = { horizontal: 'center' };
  ws.getCell(rCursor, 7).value = paramedicSlot?.name || order.paramedicName;
  ws.getCell(rCursor, 7).font = { name: 'Times New Roman', size: 10, bold: true, underline: true };
  ws.getCell(rCursor, 7).alignment = { horizontal: 'center' };

  rCursor += 1;
  ws.getCell(rCursor, 2).value = approverSlot?.jabatan || order.approverTitle;
  ws.getCell(rCursor, 2).alignment = { horizontal: 'center' };
  ws.getCell(rCursor, 6).value = doctorSlot?.jabatan || order.doctorTitle;
  ws.getCell(rCursor, 6).alignment = { horizontal: 'center' };
  ws.getCell(rCursor, 7).value = paramedicSlot?.jabatan || order.paramedicTitle;
  ws.getCell(rCursor, 7).alignment = { horizontal: 'center' };

  rCursor += 2;
  const docHash = order.docHash || computePkkPurchaseHash(order, signatureGroups);
  ws.mergeCells(rCursor, 1, rCursor, 7);
  ws.getCell(rCursor, 1).value = `Doc Hash: ${docHash}${order.locked ? ' · LOCKED (3/3 TTD Digital Lengkap)' : ''}`;
  ws.getCell(rCursor, 1).font = { name: 'Consolas', size: 8, color: { argb: 'FF64748B' } };
  ws.getCell(rCursor, 1).alignment = { horizontal: 'left' };

  // Sheet 2: Lampiran
  const wsLampiran = wb.addWorksheet(isEn ? 'Medicine Function Attachment' : 'Lampiran Fungsi Obat');
  wsLampiran.getColumn(1).width = 6;
  wsLampiran.getColumn(2).width = 30;
  wsLampiran.getColumn(3).width = 14;
  wsLampiran.getColumn(4).width = 90;
  const lh = wsLampiran.getRow(1);
  (isEn
    ? ['NO', 'ITEM NAME', 'UOM', 'CLINICAL FUNCTION / INDICATION (ATTACHMENT)']
    : ['NO', 'NAMA BARANG', 'SATUAN', 'FUNGSI / INDIKASI KLINIS (LAMPIRAN)']
  ).forEach((h, i) => {
    const c = lh.getCell(i + 1);
    c.value = h;
    c.font = { bold: true };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
  });
  sortedRows.forEach((item, idx) => {
    const row = wsLampiran.getRow(idx + 2);
    row.getCell(1).value = idx + 1;
    row.getCell(2).value = item.namaBarang;
    row.getCell(3).value = item.satuan;
    row.getCell(4).value = item.lampiranFungsi || '-';
    row.getCell(4).alignment = { wrapText: true, vertical: 'top' };
  });

  const meta = buildPkkPurchaseArchiveMeta(order);
  const fileName = options?.fileName || meta.fileName.replace(/\.pdf$/i, '.xlsx');
  await saveWorkbookAsXlsx(wb, fileName);
}

export async function exportPkkPurchaseToPdf(
  order: PkkPurchaseRequest,
  settings: CompanySettings
): Promise<string> {
  const { file, meta } = await generatePkkPurchasePdfFile(order, settings);
  triggerBlobDownload(file, meta.fileName);
  return meta.fileName;
}


