import { jsPDF } from 'jspdf';
import {
  FORECAST_MONTH_KEYS,
  type CompanySettings,
  type DocumentCategory,
  type DocumentLinkedModule,
  type ForecastMonthKey,
  type MonthlyReport,
  type PkkPurchaseRequest,
  type RollingForecastData,
} from '../types';
import { formatDateIndo, formatDateTimeIndo, formatPeriodLong } from './format';
import { ensurePkkPurchaseSignatureGroups } from './pkkAccess';
import { evaluatePkkExpiry, formatPkkExpiredLabel, isPkkNearOrExpired } from './pkkExpiry';
import { resolveCheckRowRemark } from './reportRemarks';

// ============================================================================
// Standard Naming & Metadata Helpers (Sesuai Format File Upload di Sistem)
// ============================================================================

export interface AutoArchiveMeta {
  docId: string;
  title: string;
  fileName: string;
  category: DocumentCategory;
  linkedModule: DocumentLinkedModule;
  period: string;
  linkedReportId?: string;
}

const FORECAST_MONTH_TO_NUM: Record<string, string> = {
  Jan: '01',
  Feb: '02',
  Mar: '03',
  Apr: '04',
  May: '05',
  Jun: '06',
  Jul: '07',
  Aug: '08',
  Sep: '09',
  Oct: '10',
  Nov: '11',
  Dec: '12',
};

export function forecastMonthKeyToPeriod(monthKey: ForecastMonthKey): string {
  const [mon, yr] = monthKey.split('-');
  const mm = FORECAST_MONTH_TO_NUM[mon] || '01';
  const yyyy = yr && yr.length === 2 ? `20${yr}` : yr || '2026';
  return `${yyyy}-${mm}`;
}

function sanitizeFileSegment(text: string): string {
  return text
    .trim()
    .replace(/\s+/g, '_')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_');
}

function formatFiscalYearSpaced(fyLabel: string): string {
  const clean = (fyLabel || 'FY2026').trim();
  const match = clean.match(/^FY\s*(\d{4})$/i);
  if (match) return `FY ${match[1]}`;
  return clean;
}

export function buildFinalReportArchiveMeta(report: MonthlyReport): AutoArchiveMeta {
  const periodLong = formatPeriodLong(report.period, 'id'); // e.g., "September 2026", "November 2026"
  const periodSlug = sanitizeFileSegment(periodLong); // e.g., "September_2026"

  if (report.jenis === 'OBAT_PKK') {
    return {
      docId: `doc-auto-rep-${report.id}`,
      title: `Report Monitoring Obat PKK - ${periodLong}`,
      fileName: `Report_Monitoring_Obat_PKK_-_${periodSlug}.pdf`,
      category: 'LAPORAN_OBAT_PKK',
      linkedModule: 'PKK',
      period: report.period,
      linkedReportId: report.id,
    };
  }

  if (report.jenis === 'OVERHEAD_GOODS') {
    return {
      docId: `doc-auto-rep-${report.id}`,
      title: `Laporan Overhead Goods - ${periodLong}`,
      fileName: `Laporan_Overhead_Goods_-_${periodSlug}.pdf`,
      category: 'LAPORAN_OVERHEAD_GOODS',
      linkedModule: 'REPORTS',
      period: report.period,
      linkedReportId: report.id,
    };
  }

  if (report.jenis === 'INVENTARIS_OVERHEAD') {
    return {
      docId: `doc-auto-rep-${report.id}`,
      title: `Laporan Inventaris Overhead - ${periodLong}`,
      fileName: `Laporan_Inventaris_Overhead_-_${periodSlug}.pdf`,
      category: 'LAPORAN_INVENTARIS',
      linkedModule: 'REPORTS',
      period: report.period,
      linkedReportId: report.id,
    };
  }

  // Default: OFFICE_SUPPLIES
  return {
    docId: `doc-auto-rep-${report.id}`,
    title: `Laporan Office Supplies - ${periodLong}`,
    fileName: `Laporan_Office_Supplies_-_${periodSlug}.pdf`,
    category: 'LAPORAN_OFFICE_SUPPLIES',
    linkedModule: 'REPORTS',
    period: report.period,
    linkedReportId: report.id,
  };
}

export function buildRollingForecastArchiveMeta(
  rf: RollingForecastData,
  month: ForecastMonthKey
): AutoArchiveMeta {
  const fySpaced = formatFiscalYearSpaced(rf.fiscalYearLabel); // "FY 2026"
  const fyUnderscore = sanitizeFileSegment(fySpaced); // "FY_2026"
  const fyIdCompact = (rf.fiscalYearLabel || 'FY2026').replace(/[^a-zA-Z0-9]/g, '');
  const period = forecastMonthKeyToPeriod(month);

  return {
    docId: `doc-auto-rf-${fyIdCompact}-${month}`,
    title: `RF Office Supplies request by GA Dept - RF ${fySpaced} (${month})`,
    fileName: `RF_Office_Supplies_request_by_GA_Dept_-_RF_${fyUnderscore}_${month}.pdf`,
    category: 'ROLLING_FORECAST_GA',
    linkedModule: 'FORECAST',
    period,
  };
}

export function buildPkkPurchaseArchiveMeta(order: PkkPurchaseRequest): AutoArchiveMeta {
  const periodLong = formatPeriodLong(order.period, 'id'); // e.g. "Desember 2026"
  const periodSlug = sanitizeFileSegment(periodLong); // e.g. "Desember_2026"

  return {
    docId: `doc-auto-pkk-order-${order.id}`,
    title: `Daftar Pembelian Obat & Alat Medis PKK - ${periodLong}`,
    fileName: `Daftar_Pembelian_Obat_PKK_-_${periodSlug}.pdf`,
    category: 'REQUEST_OBAT_PKK',
    linkedModule: 'PKK',
    period: order.period,
  };
}

// ============================================================================
// Safe Image Rasterizer (Supports SVG data URLs, PNG/JPEG, & Supabase URLs)
// ============================================================================

export async function rasterizeImageToPngDataUrl(
  src?: string,
  maxWidth = 320,
  maxHeight = 140
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  if (!src || typeof document === 'undefined') return null;

  try {
    let resolvedSrc = src;
    if (src.startsWith('http://') || src.startsWith('https://') || src.startsWith('/')) {
      try {
        const res = await fetch(src, { mode: 'cors', credentials: 'omit' });
        if (res.ok) {
          const blob = await res.blob();
          resolvedSrc = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () =>
              typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Read failed'));
            reader.onerror = () => reject(new Error('Reader error'));
            reader.readAsDataURL(blob);
          });
        }
      } catch {
        // Continue and attempt direct Image load
      }
    }

    return await new Promise((resolve) => {
      const img = new window.Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const naturalW = img.naturalWidth || img.width || maxWidth;
          const naturalH = img.naturalHeight || img.height || maxHeight;
          const scale = Math.min(1, maxWidth / naturalW, maxHeight / naturalH);
          const w = Math.max(1, Math.round(naturalW * scale));
          const h = Math.max(1, Math.round(naturalH * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(null);
            return;
          }
          ctx.clearRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          resolve({ dataUrl: canvas.toDataURL('image/png'), width: w, height: h });
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = resolvedSrc;
    });
  } catch {
    return null;
  }
}

function truncateText(pdf: jsPDF, text: string, maxWidth: number): string {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return '-';
  if (pdf.getTextWidth(clean) <= maxWidth) return clean;
  let out = clean;
  while (out.length > 1 && pdf.getTextWidth(`${out}…`) > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

// ============================================================================
// 1. Official Final Signed Monthly Report PDF Generator (A3 Landscape)
// ============================================================================

export async function generateFinalReportPdfFile(
  report: MonthlyReport,
  settings: CompanySettings
): Promise<{ file: File; meta: AutoArchiveMeta }> {
  const meta = buildFinalReportArchiveMeta(report);
  const pdf = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a3',
    compress: true,
  });

  const pageW = pdf.internal.pageSize.getWidth(); // 420mm
  const pageH = pdf.internal.pageSize.getHeight(); // 297mm
  const marginX = 12;
  const contentW = pageW - marginX * 2; // 396mm

  // Preload logo and all signed signature images in parallel
  const logoPng = await rasterizeImageToPngDataUrl(settings.logoUrl || '/logo-ajinomoto.png', 180, 90);
  const sigImageMap = new Map<string, { dataUrl: string; width: number; height: number }>();
  const sigTasks: Promise<void>[] = [];
  report.signatureGroups.forEach((grp) => {
    grp.slots.forEach((slot) => {
      if (slot.signatureImageUrl) {
        sigTasks.push(
          rasterizeImageToPngDataUrl(slot.signatureImageUrl, 280, 110).then((res) => {
            if (res) sigImageMap.set(slot.id, res);
          })
        );
      }
    });
  });
  await Promise.all(sigTasks);

  const periodLong = formatPeriodLong(report.period, 'id');
  const accentColor: [number, number, number] =
    report.jenis === 'OBAT_PKK'
      ? [5, 122, 85]
      : report.jenis === 'INVENTARIS_OVERHEAD'
      ? [15, 76, 129]
      : [184, 0, 14];

  let pageNumber = 1;

  const drawPageHeader = (isContinuation: boolean) => {
    // Top crimson/brand bar
    pdf.setFillColor(...accentColor);
    pdf.rect(0, 0, pageW, 3.2, 'F');

    let textStartX = marginX;
    if (logoPng) {
      const targetH = 11;
      const targetW = Math.min(28, (logoPng.width / logoPng.height) * targetH);
      pdf.addImage(logoPng.dataUrl, 'PNG', marginX, 7.5, targetW, targetH);
      textStartX = marginX + targetW + 4;
    }

    pdf.setTextColor(31, 35, 40);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(13);
    pdf.text(report.title || meta.title.toUpperCase(), textStartX, 12.2);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.5);
    pdf.setTextColor(95, 102, 112);
    pdf.text(
      `${settings.companyName} · ${settings.factoryName} · ${settings.department} (${settings.section})`,
      textStartX,
      17
    );

    // Right-side official metadata block
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.5);
    pdf.setTextColor(...accentColor);
    pdf.text(`STATUS: FINAL & DISAHKAN`, pageW - marginX, 10.5, { align: 'right' });

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8);
    pdf.setTextColor(55, 65, 81);
    pdf.text(
      `Doc ID: ${report.documentId}  |  Periode: ${periodLong}  |  Hal. ${pageNumber}${isContinuation ? ' (Lanjutan)' : ''}`,
      pageW - marginX,
      15.2,
      { align: 'right' }
    );
    pdf.setFontSize(7);
    pdf.setTextColor(120, 128, 138);
    pdf.text(`Hash Verifikasi: ${report.docHash}  |  ${report.placeDateText}`, pageW - marginX, 19.2, {
      align: 'right',
    });

    pdf.setDrawColor(210, 215, 222);
    pdf.setLineWidth(0.35);
    pdf.line(marginX, 22, pageW - marginX, 22);
  };

  const drawPageFooter = () => {
    pdf.setDrawColor(225, 229, 235);
    pdf.setLineWidth(0.25);
    pdf.line(marginX, pageH - 10, pageW - marginX, pageH - 10);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.2);
    pdf.setTextColor(125, 132, 142);
    pdf.text(
      `Arsip Digital Resmi HR SupplyHub · ${report.documentId} · ${meta.fileName}`,
      marginX,
      pageH - 6
    );
    pdf.text(
      `Terkunci secara digital · ${formatDateTimeIndo(report.updatedAt, 'id')}`,
      pageW - marginX,
      pageH - 6,
      { align: 'right' }
    );
  };

  interface ColDef {
    label: string;
    width: number;
    align: 'left' | 'center' | 'right';
  }

  let columns: ColDef[] = [];
  let rows: string[][] = [];

  if (report.jenis === 'INVENTARIS_OVERHEAD') {
    columns = [
      { label: 'No', width: 12, align: 'center' },
      { label: 'Part ID', width: 34, align: 'left' },
      { label: 'Nama Barang Inventaris', width: 108, align: 'left' },
      { label: 'QTY', width: 20, align: 'right' },
      { label: 'UOM', width: 20, align: 'center' },
      { label: 'Lokasi', width: 62, align: 'left' },
      { label: 'Kondisi', width: 28, align: 'center' },
      { label: 'Keterangan', width: 112, align: 'left' },
    ];
    rows = (report.inventoryRows || []).map((r, i) => [
      String(i + 1),
      r.partId || '-',
      r.itemName || '-',
      String(r.qty ?? 0),
      r.uom || '-',
      r.location || '-',
      r.condition === 'BAGUS' ? 'Bagus' : 'Rusak',
      r.notes || '-',
    ]);
  } else if (report.jenis === 'OBAT_PKK') {
    columns = [
      { label: 'No', width: 11, align: 'center' },
      { label: 'ID Obat', width: 24, align: 'left' },
      { label: 'Jenis / Nama Obat PKK', width: 88, align: 'left' },
      { label: 'Expired Date', width: 32, align: 'center' },
      { label: 'Satuan', width: 22, align: 'center' },
      { label: 'Stock Awal', width: 23, align: 'right' },
      { label: 'Received', width: 22, align: 'right' },
      { label: 'PKK', width: 19, align: 'right' },
      { label: 'Dept', width: 19, align: 'right' },
      { label: 'P3K', width: 19, align: 'right' },
      { label: 'Total Out', width: 23, align: 'right' },
      { label: 'Stock Akhir', width: 24, align: 'right' },
      { label: 'Status ED', width: 70, align: 'left' },
    ];
    rows = (report.pkkRows || []).map((r, i) => {
      const ev = evaluatePkkExpiry(r.expiredDate);
      const edText = r.expiredLabel || formatPkkExpiredLabel(r.expiredDate) || '-';
      const nearFlag = isPkkNearOrExpired(r.expiredDate, report.period);
      const remLabel = ev.monthsRemaining !== null ? ` (${ev.monthsRemaining} bln)` : '';
      const statusText =
        ev.level === 'EXPIRED'
          ? `EXPIRED${remLabel}`
          : nearFlag
          ? `${ev.labelId}${remLabel}`
          : ev.labelId;
      const pkkOut = r.totalPemakaianPkk ?? 0;
      const deptOut = r.totalPemakaianDept ?? 0;
      const p3kOut = r.totalPemakaianP3k ?? 0;
      const totalOut = pkkOut + deptOut + p3kOut;
      return [
        String(i + 1),
        r.codeObat || '-',
        r.namaObat || '-',
        edText,
        r.uom || '-',
        String(r.stockAwal ?? 0),
        String(r.received ?? 0),
        String(pkkOut),
        String(deptOut),
        String(p3kOut),
        String(totalOut),
        String(r.stockAkhir ?? 0),
        statusText,
      ];
    });
  } else {
    // OFFICE_SUPPLIES or OVERHEAD_GOODS
    columns = [
      { label: 'No', width: 11, align: 'center' },
      { label: 'Code Item', width: 26, align: 'left' },
      { label: 'Nama Barang', width: 88, align: 'left' },
      { label: 'Kategori', width: 40, align: 'left' },
      { label: 'UOM', width: 18, align: 'center' },
      { label: 'Stock Awal', width: 22, align: 'right' },
      { label: 'Terima', width: 20, align: 'right' },
      { label: 'Pakai', width: 20, align: 'right' },
      { label: 'Stock Akhir', width: 23, align: 'right' },
      { label: 'Min', width: 18, align: 'right' },
      { label: 'Status', width: 24, align: 'center' },
      { label: 'Remark / Catatan', width: 86, align: 'left' },
    ];
    rows = (report.checkRows || []).map((r, i) => {
      const remark = resolveCheckRowRemark(r).text;
      const statusText =
        r.stockAkhir <= 0 ? 'HABIS' : r.stockAkhir <= r.minStock ? 'KRITIS' : 'AMAN';
      return [
        String(i + 1),
        r.codeItem || '-',
        r.itemName || '-',
        r.kategori || '-',
        r.uom || '-',
        String(r.stokAwal ?? 0),
        String(r.terima ?? 0),
        String(r.pakai ?? 0),
        String(r.stockAkhir ?? 0),
        String(r.minStock ?? 0),
        statusText,
        remark || '-',
      ];
    });
  }

  // Scale columns cleanly to exact contentW
  const totalColW = columns.reduce((s, c) => s + c.width, 0);
  const scaleFactor = contentW / totalColW;
  const scaledCols = columns.map((c) => ({ ...c, width: c.width * scaleFactor }));

  const drawTableHeader = (y: number): number => {
    const headerH = 7.5;
    pdf.setFillColor(31, 35, 40);
    pdf.rect(marginX, y, contentW, headerH, 'F');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.6);
    pdf.setTextColor(255, 255, 255);

    let x = marginX;
    scaledCols.forEach((col) => {
      const tx =
        col.align === 'center'
          ? x + col.width / 2
          : col.align === 'right'
          ? x + col.width - 1.8
          : x + 1.8;
      pdf.text(col.label, tx, y + 5, { align: col.align });
      x += col.width;
    });
    return y + headerH;
  };

  drawPageHeader(false);
  let cursorY = 25;
  cursorY = drawTableHeader(cursorY);

  const rowH = 6.2;
  const bottomLimit = pageH - 16;

  rows.forEach((row, idx) => {
    if (cursorY + rowH > bottomLimit) {
      drawPageFooter();
      pdf.addPage('a3', 'landscape');
      pageNumber += 1;
      drawPageHeader(true);
      cursorY = drawTableHeader(25);
    }

    if (idx % 2 === 1) {
      pdf.setFillColor(248, 250, 252);
      pdf.rect(marginX, cursorY, contentW, rowH, 'F');
    }

    pdf.setDrawColor(229, 233, 240);
    pdf.setLineWidth(0.18);
    pdf.rect(marginX, cursorY, contentW, rowH, 'S');

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.4);
    pdf.setTextColor(31, 35, 40);

    let x = marginX;
    scaledCols.forEach((col, cIdx) => {
      if (cIdx > 0) {
        pdf.line(x, cursorY, x, cursorY + rowH);
      }
      const val = truncateText(pdf, row[cIdx] ?? '-', col.width - 3);
      const tx =
        col.align === 'center'
          ? x + col.width / 2
          : col.align === 'right'
          ? x + col.width - 1.8
          : x + 1.8;
      pdf.text(val, tx, cursorY + 4.3, { align: col.align });
      x += col.width;
    });

    cursorY += rowH;
  });

  // Official Signature Approval Block (needs ~50mm height)
  const sigBlockHeight = 48;
  if (cursorY + sigBlockHeight + 8 > bottomLimit) {
    drawPageFooter();
    pdf.addPage('a3', 'landscape');
    pageNumber += 1;
    drawPageHeader(true);
    cursorY = 28;
  } else {
    cursorY += 7;
  }

  // Place & Date right-aligned line
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.2);
  pdf.setTextColor(31, 35, 40);
  pdf.text(report.placeDateText || `Mojokerto, ${formatDateIndo(report.updatedAt, 'id')}`, pageW - marginX, cursorY, {
    align: 'right',
  });
  cursorY += 4;

  // Flatten groups into proportional columns
  const totalSlots = Math.max(
    1,
    report.signatureGroups.reduce((sum, g) => sum + Math.max(1, g.slots.length), 0)
  );
  const slotW = contentW / totalSlots;
  let gx = marginX;
  const groupHeaderH = 6.5;
  const sigBoxH = 34;

  report.signatureGroups.forEach((grp) => {
    const grpSpan = Math.max(1, grp.slots.length);
    const grpW = grpSpan * slotW;

    // Group Header
    pdf.setFillColor(243, 245, 248);
    pdf.setDrawColor(195, 202, 212);
    pdf.setLineWidth(0.28);
    pdf.rect(gx, cursorY, grpW, groupHeaderH, 'FD');

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8);
    pdf.setTextColor(31, 35, 40);
    pdf.text(grp.label.replace(/,$/, ''), gx + grpW / 2, cursorY + 4.5, { align: 'center' });

    // Slots inside group
    grp.slots.forEach((slot, sIdx) => {
      const sx = gx + sIdx * slotW;
      const sy = cursorY + groupHeaderH;
      pdf.setFillColor(255, 255, 255);
      pdf.rect(sx, sy, slotW, sigBoxH, 'FD');

      const sigImg = sigImageMap.get(slot.id);
      if (sigImg) {
        const maxImgW = slotW - 14;
        const maxImgH = 16;
        const ratio = Math.min(maxImgW / sigImg.width, maxImgH / sigImg.height);
        const iw = sigImg.width * ratio;
        const ih = sigImg.height * ratio;
        pdf.addImage(sigImg.dataUrl, 'PNG', sx + (slotW - iw) / 2, sy + 2.5 + (maxImgH - ih) / 2, iw, ih);
      } else if (slot.status === 'SIGNED') {
        pdf.setFont('helvetica', 'italic');
        pdf.setFontSize(8.5);
        pdf.setTextColor(5, 122, 85);
        pdf.text('✓ Ditandatangani Secara Digital', sx + slotW / 2, sy + 12, { align: 'center' });
      }

      // Signer Name
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(8);
      pdf.setTextColor(31, 35, 40);
      pdf.text(truncateText(pdf, slot.name, slotW - 4), sx + slotW / 2, sy + 23.5, { align: 'center' });

      // Jabatan
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(7.2);
      pdf.setTextColor(95, 102, 112);
      pdf.text(truncateText(pdf, slot.jabatan, slotW - 4), sx + slotW / 2, sy + 27.6, { align: 'center' });

      // Signed Timestamp
      if (slot.signedAt) {
        pdf.setFontSize(6.6);
        pdf.setTextColor(5, 122, 85);
        pdf.text(
          `Signed: ${formatDateTimeIndo(slot.signedAt, 'id')}`,
          sx + slotW / 2,
          sy + 31.6,
          { align: 'center' }
        );
      }
    });

    gx += grpW;
  });

  drawPageFooter();

  const blob = pdf.output('blob');
  const file = new File([blob], meta.fileName, { type: 'application/pdf' });
  return { file, meta };
}

// ============================================================================
// 2. Official GA Rolling Forecast PDF Generator (A3 Landscape)
// ============================================================================

export async function generateRollingForecastPdfFile(
  rf: RollingForecastData,
  month: ForecastMonthKey,
  settings: CompanySettings,
  validationMeta?: { validatedBy: string; validatedAt: string; note?: string }
): Promise<{ file: File; meta: AutoArchiveMeta }> {
  const meta = buildRollingForecastArchiveMeta(rf, month);
  const pdf = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a3',
    compress: true,
  });

  const pageW = pdf.internal.pageSize.getWidth(); // 420mm
  const pageH = pdf.internal.pageSize.getHeight(); // 297mm
  const marginX = 10;
  const contentW = pageW - marginX * 2; // 400mm

  const logoPng = await rasterizeImageToPngDataUrl(settings.logoUrl || '/logo-ajinomoto.png', 180, 90);
  const sortedRows = [...rf.rows].sort((a, b) => a.itemNo - b.itemNo);
  const activeMonthIdx = FORECAST_MONTH_KEYS.indexOf(month);
  const filledCount = sortedRows.filter((r) => (r.months[month] || 0) > 0).length;
  const totalUnits = sortedRows.reduce((s, r) => s + (r.months[month] || 0), 0);

  let pageNumber = 1;

  const drawHeader = (isContinuation: boolean) => {
    pdf.setFillColor(5, 122, 85);
    pdf.rect(0, 0, pageW, 3.2, 'F');

    let textStartX = marginX;
    if (logoPng) {
      const targetH = 10.5;
      const targetW = Math.min(26, (logoPng.width / logoPng.height) * targetH);
      pdf.addImage(logoPng.dataUrl, 'PNG', marginX, 7, targetW, targetH);
      textStartX = marginX + targetW + 4;
    }

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(12.5);
    pdf.setTextColor(31, 35, 40);
    pdf.text(meta.title, textStartX, 11.8);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.2);
    pdf.setTextColor(95, 102, 112);
    pdf.text(
      `${settings.companyName} · ${rf.department} (${rf.section}) · Periode ${rf.periodRangeLabel}`,
      textStartX,
      16.5
    );

    // Validation badge block on right
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.5);
    pdf.setTextColor(5, 122, 85);
    pdf.text(`TERVALIDASI & TERSIMPAN (${month})`, pageW - marginX, 10.2, { align: 'right' });

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.8);
    pdf.setTextColor(55, 65, 81);
    pdf.text(
      `Total Order ${month}: ${filledCount} item (${totalUnits} unit)  |  Hal. ${pageNumber}${isContinuation ? ' (Lanjutan)' : ''}`,
      pageW - marginX,
      14.8,
      { align: 'right' }
    );
    pdf.setFontSize(7);
    pdf.setTextColor(120, 128, 138);
    const valLine = validationMeta
      ? `Divalidasi oleh ${validationMeta.validatedBy} · ${formatDateTimeIndo(validationMeta.validatedAt, 'id')}`
      : `Diperbarui oleh ${rf.lastUpdatedBy} · ${formatDateTimeIndo(rf.lastUpdatedAt, 'id')}`;
    pdf.text(valLine, pageW - marginX, 18.8, { align: 'right' });

    pdf.setDrawColor(210, 215, 222);
    pdf.setLineWidth(0.35);
    pdf.line(marginX, 21.5, pageW - marginX, 21.5);
  };

  const drawFooter = () => {
    pdf.setDrawColor(225, 229, 235);
    pdf.setLineWidth(0.25);
    pdf.line(marginX, pageH - 10, pageW - marginX, pageH - 10);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.2);
    pdf.setTextColor(125, 132, 142);
    const noteText = validationMeta?.note ? ` · Catatan: ${validationMeta.note}` : '';
    pdf.text(
      truncateText(pdf, `Arsip Otomatis GA Rolling Forecast · ${meta.fileName}${noteText}`, contentW - 85),
      marginX,
      pageH - 6
    );
    pdf.text(
      `HR SupplyHub · ${rf.fiscalYearLabel}`,
      pageW - marginX,
      pageH - 6,
      { align: 'right' }
    );
  };

  // Column widths summing to 400mm
  const colDefs: Array<{ label: string; width: number; align: 'left' | 'center' | 'right'; isMonthIdx?: number }> = [
    { label: 'No', width: 9, align: 'center' },
    { label: 'Jenis', width: 32, align: 'left' },
    { label: 'Code', width: 17, align: 'left' },
    { label: 'Item Description', width: 66, align: 'left' },
    { label: 'UOM', width: 12, align: 'center' },
    { label: 'R/M', width: 12, align: 'right' },
    ...FORECAST_MONTH_KEYS.map((mk, idx) => ({
      label: mk,
      width: 14.5,
      align: 'right' as const,
      isMonthIdx: idx,
    })),
    { label: 'Est. Pemakaian', width: 34, align: 'left' },
    { label: 'Keterangan', width: 44, align: 'left' },
  ];

  const totalW = colDefs.reduce((s, c) => s + c.width, 0);
  const scale = contentW / totalW;
  const cols = colDefs.map((c) => ({ ...c, width: c.width * scale }));

  const drawTableHeader = (y: number): number => {
    const h = 7.5;
    let x = marginX;
    cols.forEach((col) => {
      const isHighlight = col.isMonthIdx === activeMonthIdx;
      pdf.setFillColor(isHighlight ? 180 : 31, isHighlight ? 83 : 35, isHighlight ? 9 : 40);
      pdf.rect(x, y, col.width, h, 'F');
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(6.8);
      pdf.setTextColor(255, 255, 255);
      const tx =
        col.align === 'center'
          ? x + col.width / 2
          : col.align === 'right'
          ? x + col.width - 1.2
          : x + 1.2;
      pdf.text(col.label, tx, y + 4.9, { align: col.align });
      x += col.width;
    });
    return y + h;
  };

  drawHeader(false);
  let cursorY = drawTableHeader(24.5);

  const rowH = 5.6;
  const bottomLimit = pageH - 16;

  sortedRows.forEach((row, idx) => {
    if (cursorY + rowH > bottomLimit) {
      drawFooter();
      pdf.addPage('a3', 'landscape');
      pageNumber += 1;
      drawHeader(true);
      cursorY = drawTableHeader(24.5);
    }

    const rowValues: string[] = [
      String(row.itemNo || idx + 1),
      row.jenis || '-',
      row.codeItem || '-',
      row.itemDescription || row.itemName || '-',
      row.uom || '-',
      row.rmStock != null ? String(row.rmStock) : '-',
      ...FORECAST_MONTH_KEYS.map((mk) => {
        const v = row.months[mk];
        return v && v > 0 ? String(v) : '-';
      }),
      row.estPemakaian || '-',
      row.keterangan || '-',
    ];

    let x = marginX;
    cols.forEach((col, cIdx) => {
      const isHighlight = col.isMonthIdx === activeMonthIdx;
      if (isHighlight) {
        pdf.setFillColor(254, 243, 199);
        pdf.rect(x, cursorY, col.width, rowH, 'F');
      } else if (idx % 2 === 1) {
        pdf.setFillColor(248, 250, 252);
        pdf.rect(x, cursorY, col.width, rowH, 'F');
      }

      pdf.setDrawColor(229, 233, 240);
      pdf.setLineWidth(0.16);
      pdf.rect(x, cursorY, col.width, rowH, 'S');

      const val = truncateText(pdf, rowValues[cIdx], col.width - 2.2);
      pdf.setFont('helvetica', isHighlight && val !== '-' ? 'bold' : 'normal');
      pdf.setFontSize(6.8);
      pdf.setTextColor(isHighlight && val !== '-' ? 146 : 31, isHighlight && val !== '-' ? 64 : 35, isHighlight && val !== '-' ? 14 : 40);

      const tx =
        col.align === 'center'
          ? x + col.width / 2
          : col.align === 'right'
          ? x + col.width - 1.2
          : x + 1.2;
      pdf.text(val, tx, cursorY + 3.9, { align: col.align });
      x += col.width;
    });

    cursorY += rowH;
  });

  // Grand total row
  if (cursorY + 7 > bottomLimit) {
    drawFooter();
    pdf.addPage('a3', 'landscape');
    pageNumber += 1;
    drawHeader(true);
    cursorY = drawTableHeader(24.5);
  }

  let tx = marginX;
  const totalRowH = 6.8;
  cols.forEach((col, cIdx) => {
    const isHighlight = col.isMonthIdx === activeMonthIdx;
    pdf.setFillColor(isHighlight ? 253 : 239, isHighlight ? 230 : 242, isHighlight ? 138 : 246);
    pdf.setDrawColor(190, 198, 208);
    pdf.setLineWidth(0.25);
    pdf.rect(tx, cursorY, col.width, totalRowH, 'FD');

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7);
    pdf.setTextColor(31, 35, 40);

    let cellText = '';
    if (cIdx === 3) {
      cellText = `TOTAL UNIT PER BULAN (${sortedRows.length} item)`;
    } else if (col.isMonthIdx !== undefined) {
      const mk = FORECAST_MONTH_KEYS[col.isMonthIdx];
      const sum = sortedRows.reduce((s, r) => s + (r.months[mk] || 0), 0);
      cellText = sum > 0 ? String(sum) : '-';
    }

    if (cellText) {
      const alignX =
        col.align === 'center'
          ? tx + col.width / 2
          : col.align === 'right'
          ? tx + col.width - 1.2
          : tx + 1.2;
      pdf.text(cellText, alignX, cursorY + 4.5, { align: col.align });
    }
    tx += col.width;
  });

  drawFooter();

  const blob = pdf.output('blob');
  const file = new File([blob], meta.fileName, { type: 'application/pdf' });
  return { file, meta };
}

// ============================================================================
// 3. Official Daftar Pembelian Obat / Alat Medis PKK PDF Generator (A4 Landscape)
// ============================================================================

export async function generatePkkPurchasePdfFile(
  order: PkkPurchaseRequest,
  settings: CompanySettings
): Promise<{ file: File; meta: AutoArchiveMeta }> {
  const meta = buildPkkPurchaseArchiveMeta(order);
  const pdf = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageW = pdf.internal.pageSize.getWidth(); // 297mm
  const pageH = pdf.internal.pageSize.getHeight(); // 210mm
  const marginX = 14;
  const contentW = pageW - marginX * 2; // 269mm

  const logoPng = await rasterizeImageToPngDataUrl(settings.logoUrl || '/logo-ajinomoto.png', 160, 80);
  const periodLongUpper = (order.periodLabel || formatPeriodLong(order.period, 'id')).toUpperCase();
  let pageNumber = 1;

  const drawHeader = (isContinuation: boolean) => {
    if (logoPng && !isContinuation) {
      const targetH = 8.5;
      const targetW = Math.min(22, (logoPng.width / logoPng.height) * targetH);
      pdf.addImage(logoPng.dataUrl, 'PNG', marginX, 7.5, targetW, targetH);
    }

    pdf.setFont('times', 'bold');
    pdf.setFontSize(11);
    pdf.setTextColor(17, 24, 39);
    pdf.text(
      'DAFTAR PEMBELIAN OBAT / ALAT MEDIS PKK (PELAYANAN KESEHATAN KERJA)',
      pageW / 2,
      11.5,
      { align: 'center' }
    );
    pdf.setFontSize(10.5);
    pdf.text(
      `PERIODE BULAN ${periodLongUpper}${isContinuation ? ` (Halaman ${pageNumber})` : ''}`,
      pageW / 2,
      16.5,
      { align: 'center' }
    );

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7);
    pdf.setTextColor(110, 118, 129);
    pdf.text(`${order.documentNo} · ${order.status}`, pageW - marginX, 11, { align: 'right' });
  };

  const cols: Array<{ label: string; width: number; align: 'left' | 'center' | 'right' }> = [
    { label: 'NO', width: 11, align: 'center' },
    { label: 'NAMA BARANG', width: 64, align: 'left' },
    { label: 'SATUAN', width: 22, align: 'center' },
    { label: 'STOK AKHIR', width: 24, align: 'center' },
    { label: 'REQUEST', width: 24, align: 'center' },
    { label: 'TOTAL ESTIMASI STOK', width: 38, align: 'center' },
    { label: 'KETERANGAN', width: 86, align: 'left' },
  ];
  const totalColW = cols.reduce((s, c) => s + c.width, 0);
  const scale = contentW / totalColW;
  const scaledCols = cols.map((c) => ({ ...c, width: c.width * scale }));

  const drawTableHeader = (y: number): number => {
    const h = 7;
    pdf.setFillColor(248, 250, 252);
    pdf.setDrawColor(17, 24, 39);
    pdf.setLineWidth(0.35);
    pdf.rect(marginX, y, contentW, h, 'FD');
    pdf.setFont('times', 'bold');
    pdf.setFontSize(8.5);
    pdf.setTextColor(17, 24, 39);

    let x = marginX;
    scaledCols.forEach((col, i) => {
      if (i > 0) pdf.line(x, y, x, y + h);
      const tx =
        col.align === 'center'
          ? x + col.width / 2
          : col.align === 'right'
          ? x + col.width - 1.5
          : x + 2;
      pdf.text(col.label, tx, y + 4.7, { align: col.align });
      x += col.width;
    });
    return y + h;
  };

  drawHeader(false);
  let y = drawTableHeader(21.5);
  const rowH = 5.4;
  const bottomLimit = pageH - 14;
  const sortedRows = [...order.rows].sort((a, b) => a.no - b.no);

  sortedRows.forEach((r, idx) => {
    if (y + rowH > bottomLimit) {
      pdf.addPage('a4', 'landscape');
      pageNumber += 1;
      drawHeader(true);
      y = drawTableHeader(21.5);
    }

    pdf.setDrawColor(17, 24, 39);
    pdf.setLineWidth(0.22);
    pdf.rect(marginX, y, contentW, rowH, 'S');
    pdf.setFont('times', 'normal');
    pdf.setFontSize(8.2);
    pdf.setTextColor(17, 24, 39);

    const vals = [
      String(idx + 1),
      r.namaBarang || '-',
      r.satuan || 'PCS',
      String(r.stokAkhir ?? 0),
      String(r.requestQty ?? 0),
      String((r.stokAkhir ?? 0) + (r.requestQty ?? 0)),
      r.keterangan || '-',
    ];

    let x = marginX;
    scaledCols.forEach((col, cIdx) => {
      if (cIdx > 0) pdf.line(x, y, x, y + rowH);
      const val = truncateText(pdf, vals[cIdx], col.width - 3);
      if (cIdx === 4 || cIdx === 5) pdf.setFont('times', 'bold');
      else pdf.setFont('times', 'normal');
      const tx =
        col.align === 'center'
          ? x + col.width / 2
          : col.align === 'right'
          ? x + col.width - 1.5
          : x + 2;
      pdf.text(val, tx, y + 3.8, { align: col.align });
      x += col.width;
    });

    y += rowH;
  });

  // Signature block (~38mm)
  if (y + 38 > bottomLimit) {
    pdf.addPage('a4', 'landscape');
    pageNumber += 1;
    drawHeader(true);
    y = 24;
  } else {
    y += 5;
  }

  const sigGroups = ensurePkkPurchaseSignatureGroups(order);
  const sigPngMap = new Map<string, { dataUrl: string; width: number; height: number }>();
  await Promise.all(
    sigGroups.flatMap((g) =>
      g.slots.map(async (s) => {
        if (s.signatureImageUrl) {
          const png = await rasterizeImageToPngDataUrl(s.signatureImageUrl, 240, 110);
          if (png) sigPngMap.set(s.id, png);
        }
      })
    )
  );
  const approverSlot = sigGroups.find((g) => g.stage === 'MENGETAHUI')?.slots[0];
  const doctorSlot = sigGroups.find((g) => g.stage === 'DICHECK')?.slots[0];
  const paramedicSlot = sigGroups.find((g) => g.stage === 'DILAPORKAN')?.slots[0];

  const leftCenterX = marginX + 42;
  const docRightCol1X = pageW - marginX - 92;
  const docRightCol2X = pageW - marginX - 30;
  const mengetahuiCenterX = (docRightCol1X + docRightCol2X) / 2;

  pdf.setFont('times', 'normal');
  pdf.setFontSize(8.5);
  pdf.setTextColor(17, 24, 39);
  pdf.text(order.placeDateText || `Mojokerto, ${formatDateIndo(order.updatedAt, 'id')}`, mengetahuiCenterX, y, {
    align: 'center',
  });

  y += 4.5;
  pdf.text('Menyetujui', leftCenterX, y, { align: 'center' });
  pdf.text('Mengetahui', mengetahuiCenterX, y, { align: 'center' });

  const sigImgTopY = y + 2;
  y += 19;
  const drawSigner = (
    cx: number,
    name: string,
    title: string,
    slot?: typeof approverSlot
  ) => {
    const img = slot ? sigPngMap.get(slot.id) : undefined;
    if (img) {
      const maxW = 36;
      const maxH = 14;
      const ratio = Math.min(maxW / img.width, maxH / img.height);
      const iw = img.width * ratio;
      const ih = img.height * ratio;
      pdf.addImage(img.dataUrl, 'PNG', cx - iw / 2, sigImgTopY + (maxH - ih) / 2, iw, ih);
    } else if (slot?.status === 'SIGNED') {
      pdf.setFont('helvetica', 'italic');
      pdf.setFontSize(7.5);
      pdf.setTextColor(5, 122, 85);
      pdf.text('✓ TTD Digital Terverifikasi', cx, sigImgTopY + 8, { align: 'center' });
    }

    pdf.setFont('times', 'bold');
    pdf.setFontSize(8.5);
    pdf.setTextColor(17, 24, 39);
    pdf.text(name || '-', cx, y, { align: 'center' });
    const nw = pdf.getTextWidth(name || '-');
    pdf.setDrawColor(17, 24, 39);
    pdf.setLineWidth(0.25);
    pdf.line(cx - nw / 2, y + 0.8, cx + nw / 2, y + 0.8);
    pdf.setFont('times', 'normal');
    pdf.setFontSize(8);
    pdf.setTextColor(17, 24, 39);
    pdf.text(title || '-', cx, y + 4.3, { align: 'center' });

    if (slot?.signedAt) {
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(6.5);
      pdf.setTextColor(5, 122, 85);
      pdf.text(`TTD Digital: ${formatDateTimeIndo(slot.signedAt, 'id')}`, cx, y + 7.6, {
        align: 'center',
      });
    }
  };

  drawSigner(leftCenterX, order.approverName, order.approverTitle, approverSlot);
  drawSigner(docRightCol1X, order.doctorName, order.doctorTitle, doctorSlot);
  drawSigner(docRightCol2X, order.paramedicName, order.paramedicTitle, paramedicSlot);

  // Lampiran section
  const lampiranItems = sortedRows.filter((r) => (r.lampiranFungsi || '').trim().length > 0);
  if (lampiranItems.length > 0) {
    y += 14;
    if (y + 14 > bottomLimit) {
      pdf.addPage('a4', 'landscape');
      pageNumber += 1;
      drawHeader(true);
      y = 24;
    }

    pdf.setFont('times', 'bold');
    pdf.setFontSize(8.5);
    pdf.setTextColor(17, 24, 39);
    pdf.text('Lampiran', marginX, y);
    y += 5;

    const labelW = 54;
    const descX = marginX + labelW;
    const descMaxW = contentW - labelW;

    lampiranItems.forEach((item) => {
      const wrapped = pdf.splitTextToSize(`: ${item.lampiranFungsi.trim()}`, descMaxW) as string[];
      const blockH = Math.max(4, wrapped.length * 3.8);
      if (y + blockH > bottomLimit) {
        pdf.addPage('a4', 'landscape');
        pageNumber += 1;
        drawHeader(true);
        y = 24;
      }
      pdf.setFont('times', 'normal');
      pdf.setFontSize(8);
      pdf.text(truncateText(pdf, item.namaBarang, labelW - 2), marginX, y);
      pdf.text(wrapped, descX, y);
      y += blockH + 0.6;
    });
  }

  // Footer note
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(6.8);
  pdf.setTextColor(125, 132, 142);
  pdf.text(
    `HR SupplyHub · ${settings.companyName} · ${meta.fileName}${order.docHash ? ` · Hash: ${order.docHash}` : ''}`,
    marginX,
    pageH - 6
  );
  pdf.text(
    `Diperbarui: ${formatDateTimeIndo(order.updatedAt, 'id')}`,
    pageW - marginX,
    pageH - 6,
    { align: 'right' }
  );

  const blob = pdf.output('blob');
  const file = new File([blob], meta.fileName, { type: 'application/pdf' });
  return { file, meta };
}
