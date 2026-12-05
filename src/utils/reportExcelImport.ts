import ExcelJS from 'exceljs';
import { trMsg } from '../context/LanguageContext';
import type {
  OverheadInventoryItem,
  ReportCheckRow,
  ReportInventoryRow,
  ReportType,
  SupplyItem,
} from '../types';

export interface ParsedCheckRowPreview extends ReportCheckRow {
  matchedMaster: boolean;
  excelRowNumber: number;
}

export interface ParsedInventoryRowPreview extends ReportInventoryRow {
  matchedMaster: boolean;
  excelRowNumber: number;
}

export interface ParsedReportExcelResult {
  fileName: string;
  sheetName: string;
  detectedJenis: ReportType;
  detectedPeriod: string | null;
  checkRows: ParsedCheckRowPreview[];
  inventoryRows: ParsedInventoryRowPreview[];
  matchedCount: number;
  unmatchedCount: number;
  warnings: string[];
}

const MONTH_ALIASES: Record<string, string> = {
  jan: '01',
  januari: '01',
  january: '01',
  feb: '02',
  februari: '02',
  february: '02',
  mar: '03',
  maret: '03',
  march: '03',
  apr: '04',
  april: '04',
  mei: '05',
  may: '05',
  jun: '06',
  juni: '06',
  june: '06',
  jul: '07',
  juli: '07',
  july: '07',
  agu: '08',
  agt: '08',
  aug: '08',
  agustus: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  okt: '10',
  oct: '10',
  oktober: '10',
  october: '10',
  nov: '11',
  november: '11',
  des: '12',
  dec: '12',
  desember: '12',
  december: '12',
};

function norm(v: string): string {
  return v.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function normLabel(v: string): string {
  return v.toLowerCase().replace(/\s+/g, ' ').trim();
}

function unwrapCellValue(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : '';
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  if (typeof val === 'object') {
    if ('result' in val && val.result !== undefined && val.result !== null) {
      return unwrapCellValue(val.result as ExcelJS.CellValue);
    }
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((part) => part.text || '').join('').trim();
    }
    if ('text' in val && typeof val.text === 'string') {
      return val.text.trim();
    }
  }
  return String(val).trim();
}

function parseNumberOrNull(raw: string): number | null {
  const cleaned = raw.replace(/,/g, '.').replace(/[^0-9.\-]/g, '');
  if (!cleaned || cleaned === '-' || cleaned === '.') return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function parsePeriodFromText(text: string): string | null {
  const trimmed = text.trim();
  const ym = trimmed.match(/\b(20\d{2})[-/](\d{1,2})\b/);
  if (ym) {
    return `${ym[1]}-${ym[2].padStart(2, '0')}`;
  }
  // e.g. "Okt-26", "Sep-26", "Oktober 2026", "September 2026"
  const mMatch = trimmed.match(
    /\b(januari|january|jan|februari|february|feb|maret|march|mar|april|apr|mei|may|juni|june|jun|juli|july|jul|agustus|august|agu|agt|aug|september|sept|sep|oktober|october|okt|oct|november|nov|desember|december|des|dec)[\s\-/]+(20\d{2}|\d{2})\b/i
  );
  if (mMatch) {
    const mon = MONTH_ALIASES[mMatch[1].toLowerCase()];
    const rawYear = mMatch[2];
    const year = rawYear.length === 2 ? `20${rawYear}` : rawYear;
    if (mon) return `${year}-${mon}`;
  }
  return null;
}

function isFooterMarker(rowText: string): boolean {
  const low = rowText.toLowerCase();
  return (
    low.includes('mengetahui') ||
    low.includes('dicheck') ||
    low.includes('dilaporkan') ||
    low.includes('petunjuk pengisian') ||
    low.includes('dibuat oleh') ||
    low.includes('disetujui oleh') ||
    /^mojokerto\s*,/i.test(low.trim())
  );
}

function parseCsvToMatrix(csvText: string): string[][] {
  const lines = csvText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const firstNonEmpty = lines.find((l) => l.trim().length > 0) || '';
  const delimiter =
    (firstNonEmpty.match(/;/g)?.length || 0) > (firstNonEmpty.match(/,/g)?.length || 0)
      ? ';'
      : ',';

  const matrix: string[][] = [];
  for (const line of lines) {
    if (!line.trim()) {
      matrix.push([]);
      continue;
    }
    const row: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delimiter && !inQuotes) {
        row.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    row.push(current.trim());
    matrix.push(row);
  }
  return matrix;
}

interface DetectedHeader {
  rowIndex: number;
  kind: 'CHECK' | 'INVENTORY';
  cols: Record<string, number>;
}

function detectHeaderRow(matrix: string[][]): DetectedHeader | null {
  const maxScan = Math.min(matrix.length, 30);

  for (let r = 0; r < maxScan; r++) {
    const cells = matrix[r] || [];
    const cols: Record<string, number> = {};

    cells.forEach((rawCell, cIdx) => {
      const label = normLabel(rawCell);
      if (!label) return;

      if (label === 'kategori' || label === 'category') {
        if (cols.kategori === undefined) cols.kategori = cIdx;
      } else if (
        label === 'part_id' ||
        label === 'part id' ||
        label === 'partid' ||
        label === 'kode aset' ||
        label === 'id aset'
      ) {
        cols.partId = cIdx;
      } else if (
        label === 'code item' ||
        label === 'code_item' ||
        label === 'kode item' ||
        label === 'kode barang' ||
        label === 'kode' ||
        label === 'code'
      ) {
        if (cols.codeItem === undefined) cols.codeItem = cIdx;
      } else if (
        label === 'item_name' ||
        label === 'item name' ||
        label === 'nama barang' ||
        label === 'nama item' ||
        label === 'nama aset' ||
        label === 'item'
      ) {
        if (cols.itemName === undefined) cols.itemName = cIdx;
      } else if (label === 'uom' || label === 'satuan' || label === 'unit') {
        if (cols.uom === undefined) cols.uom = cIdx;
      } else if (
        label === 'stok awal' ||
        label === 'stock awal' ||
        label === 'saldo awal' ||
        label === 'opening stock' ||
        label === 'opening'
      ) {
        cols.stokAwal = cIdx;
      } else if (label === 'terima' || label === 'masuk' || label === 'receive' || label === 'received' || label === 'in') {
        cols.terima = cIdx;
      } else if (label === 'pakai' || label === 'keluar' || label === 'usage' || label === 'used' || label === 'out') {
        cols.pakai = cIdx;
      } else if (
        label === 'stock akhir' ||
        label === 'stok akhir' ||
        label === 'saldo akhir' ||
        label === 'closing stock' ||
        label === 'closing'
      ) {
        cols.stockAkhir = cIdx;
      } else if (
        label.includes('minimum') ||
        label.includes('minim') ||
        label === 'min stok' ||
        label === 'min. stok' ||
        label === 'min stock' ||
        label === 'min. stock' ||
        label === 'min'
      ) {
        cols.minStock = cIdx;
      } else if (label === 'qty' || label === 'quantity' || label === 'jumlah') {
        cols.qty = cIdx;
      } else if (label === 'kondisi' || label === 'condition') {
        cols.condition = cIdx;
      } else if (
        label === 'lokasi simpan' ||
        label === 'lokasi' ||
        label === 'location' ||
        label === 'lemari' ||
        label === 'penyimpanan'
      ) {
        cols.location = cIdx;
      } else if (
        label === 'keterangan' ||
        label === 'catatan' ||
        label === 'notes' ||
        label === 'note' ||
        label === 'remarks'
      ) {
        cols.notes = cIdx;
      }
    });

    // Inventory header signature
    if (cols.partId !== undefined && cols.itemName !== undefined) {
      return { rowIndex: r, kind: 'INVENTORY', cols };
    }
    if (cols.itemName !== undefined && cols.qty !== undefined && cols.condition !== undefined) {
      return { rowIndex: r, kind: 'INVENTORY', cols };
    }

    // Stock Check header signature
    const checkSignals = [
      cols.stokAwal,
      cols.terima,
      cols.pakai,
      cols.stockAkhir,
      cols.minStock,
    ].filter((x) => x !== undefined).length;
    if (cols.itemName !== undefined && checkSignals >= 2) {
      return { rowIndex: r, kind: 'CHECK', cols };
    }
  }

  return null;
}

/**
 * Reads an uploaded Excel (.xlsx) or CSV report file and automatically maps it into
 * HR SupplyHub MonthlyReport rows matched against Master Item / Overhead Inventory.
 */
export async function parseReportExcelFile(
  file: File,
  defaultJenis: ReportType,
  masterItems: SupplyItem[],
  masterInventories: OverheadInventoryItem[]
): Promise<ParsedReportExcelResult> {
  const lowerName = file.name.toLowerCase();
  let matrix: string[][] = [];
  let sheetName = 'Sheet1';

  if (lowerName.endsWith('.csv')) {
    const text = await file.text();
    matrix = parseCsvToMatrix(text);
    sheetName = 'CSV';
  } else {
    const buffer = await file.arrayBuffer();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    const ws = wb.worksheets[0];
    if (!ws) {
      throw new Error(
        trMsg('File Excel tidak memiliki worksheet yang dapat dibaca.', 'Excel file has no readable worksheet.')
      );
    }
    sheetName = ws.name;
    const rowCount = ws.rowCount;
    const colCount = Math.max(ws.columnCount, 15);
    for (let r = 1; r <= rowCount; r++) {
      const excelRow = ws.getRow(r);
      const rowValues: string[] = [];
      for (let c = 1; c <= colCount; c++) {
        rowValues.push(unwrapCellValue(excelRow.getCell(c).value));
      }
      matrix.push(rowValues);
    }
  }

  const header = detectHeaderRow(matrix);
  if (!header) {
    throw new Error(
      trMsg(
        'Header tabel laporan tidak dikenali. Pastikan file Excel memiliki kolom seperti "Item_Name", "Stok Awal", "Terima", "Pakai", "Stock Akhir", "Minimum Stok" (atau "Part_Id", "QTY", "Kondisi" untuk Inventaris Overhead).',
        'Report table header not recognized. Ensure the Excel file has columns like "Item_Name", "Stok Awal", "Terima", "Pakai", "Stock Akhir", "Minimum Stok" (or "Part_Id", "QTY", "Kondisi" for Overhead Inventory).'
      )
    );
  }

  // Scan rows above header to detect report type and period
  const metaText = matrix
    .slice(0, header.rowIndex)
    .map((r) => r.filter(Boolean).join(' '))
    .join('\n');
  const metaLower = metaText.toLowerCase();

  let detectedJenis: ReportType = defaultJenis;
  if (header.kind === 'INVENTORY' || metaLower.includes('inventaris overhead')) {
    detectedJenis = 'INVENTARIS_OVERHEAD';
  } else if (metaLower.includes('overhead goods')) {
    detectedJenis = 'OVERHEAD_GOODS';
  } else if (metaLower.includes('office supplies')) {
    detectedJenis = 'OFFICE_SUPPLIES';
  }

  let detectedPeriod: string | null = null;
  for (let r = 0; r < header.rowIndex; r++) {
    const line = (matrix[r] || []).filter(Boolean).join(' ');
    if (/periode|bulan|month|period/i.test(line)) {
      const p = parsePeriodFromText(line);
      if (p) {
        detectedPeriod = p;
        break;
      }
    }
  }
  if (!detectedPeriod) {
    detectedPeriod = parsePeriodFromText(metaText) || parsePeriodFromText(file.name);
  }

  const warnings: string[] = [];
  let matchedCount = 0;
  let unmatchedCount = 0;

  if (header.kind === 'INVENTORY') {
    const invByPart = new Map<string, OverheadInventoryItem>();
    const invByName = new Map<string, OverheadInventoryItem>();
    masterInventories.forEach((inv) => {
      if (inv.partId) invByPart.set(norm(inv.partId), inv);
      invByName.set(norm(inv.itemName), inv);
    });

    const inventoryRows: ParsedInventoryRowPreview[] = [];
    let lastKategori = '';
    const { cols } = header;

    for (let r = header.rowIndex + 1; r < matrix.length; r++) {
      const row = matrix[r] || [];
      const joined = row.filter(Boolean).join(' ').trim();
      if (!joined) continue;
      if (isFooterMarker(joined)) break;

      const itemName = (cols.itemName !== undefined ? row[cols.itemName] : '').trim();
      const partIdRaw = (cols.partId !== undefined ? row[cols.partId] : '').trim();
      if (!itemName && !partIdRaw) continue;

      const rawCat = (cols.kategori !== undefined ? row[cols.kategori] : '').trim();
      if (rawCat) lastKategori = rawCat;

      const matched =
        (partIdRaw ? invByPart.get(norm(partIdRaw)) : undefined) ||
        (itemName ? invByName.get(norm(itemName)) : undefined);

      if (matched) matchedCount += 1;
      else unmatchedCount += 1;

      const qtyVal =
        cols.qty !== undefined ? parseNumberOrNull(row[cols.qty] || '') : null;
      const rawCond = (cols.condition !== undefined ? row[cols.condition] : '').toLowerCase();
      const condition: 'BAGUS' | 'RUSAK' =
        rawCond.includes('rusak') || rawCond.includes('damaged') ? 'RUSAK' : 'BAGUS';

      inventoryRows.push({
        inventoryId: matched ? matched.id : `inv-imp-${Date.now()}-${r}`,
        kategori: lastKategori || matched?.kategori || 'Umum',
        partId: partIdRaw || matched?.partId || `AST-${inventoryRows.length + 1}`,
        itemName: itemName || matched?.itemName || '-',
        qty: Math.max(0, qtyVal ?? matched?.qty ?? 1),
        uom: (cols.uom !== undefined ? row[cols.uom] : '').trim() || matched?.uom || 'Unit',
        location: (cols.location !== undefined ? row[cols.location] : '').trim() || matched?.location || '-',
        condition,
        notes: (cols.notes !== undefined ? row[cols.notes] : '').trim(),
        matchedMaster: Boolean(matched),
        excelRowNumber: r + 1,
      });
    }

    if (inventoryRows.length === 0) {
      throw new Error(
        trMsg(
          'Tidak ditemukan baris data aset Inventaris Overhead yang valid pada file.',
          'No valid Overhead Inventory asset rows found in the file.'
        )
      );
    }

    return {
      fileName: file.name,
      sheetName,
      detectedJenis: 'INVENTARIS_OVERHEAD',
      detectedPeriod,
      checkRows: [],
      inventoryRows,
      matchedCount,
      unmatchedCount,
      warnings,
    };
  }

  // CHECK TABLE (OFFICE_SUPPLIES or OVERHEAD_GOODS)
  const scopedMaster = masterItems.filter((i) => !i.archived && i.jenis === detectedJenis);
  const allMaster = masterItems.filter((i) => !i.archived);

  const byCodeScoped = new Map<string, SupplyItem>();
  const byNameScoped = new Map<string, SupplyItem>();
  const byCodeAll = new Map<string, SupplyItem>();
  const byNameAll = new Map<string, SupplyItem>();

  scopedMaster.forEach((item) => {
    if (item.codeItem) byCodeScoped.set(norm(item.codeItem), item);
    byNameScoped.set(norm(item.itemName), item);
  });
  allMaster.forEach((item) => {
    if (item.codeItem && !byCodeAll.has(norm(item.codeItem))) byCodeAll.set(norm(item.codeItem), item);
    if (!byNameAll.has(norm(item.itemName))) byNameAll.set(norm(item.itemName), item);
  });

  const checkRows: ParsedCheckRowPreview[] = [];
  let lastKategori = '';
  const { cols } = header;

  for (let r = header.rowIndex + 1; r < matrix.length; r++) {
    const row = matrix[r] || [];
    const joined = row.filter(Boolean).join(' ').trim();
    if (!joined) continue;
    if (isFooterMarker(joined)) break;

    const itemName = (cols.itemName !== undefined ? row[cols.itemName] : '').trim();
    const codeItem = (cols.codeItem !== undefined ? row[cols.codeItem] : '').trim();
    if (!itemName) continue;

    // Skip repeated header rows or total rows
    const lowName = itemName.toLowerCase();
    if (lowName === 'item_name' || lowName === 'item name' || lowName === 'total') continue;

    const rawCat = (cols.kategori !== undefined ? row[cols.kategori] : '').trim();
    if (rawCat) lastKategori = rawCat;

    const matched =
      (codeItem ? byCodeScoped.get(norm(codeItem)) || byCodeAll.get(norm(codeItem)) : undefined) ||
      byNameScoped.get(norm(itemName)) ||
      byNameAll.get(norm(itemName));

    if (matched) matchedCount += 1;
    else unmatchedCount += 1;

    const parsedAwal = cols.stokAwal !== undefined ? parseNumberOrNull(row[cols.stokAwal] || '') : null;
    const parsedTerima = cols.terima !== undefined ? parseNumberOrNull(row[cols.terima] || '') : null;
    const parsedPakai = cols.pakai !== undefined ? parseNumberOrNull(row[cols.pakai] || '') : null;
    const parsedAkhir = cols.stockAkhir !== undefined ? parseNumberOrNull(row[cols.stockAkhir] || '') : null;
    const parsedMin = cols.minStock !== undefined ? parseNumberOrNull(row[cols.minStock] || '') : null;

    let stokAwal = parsedAwal ?? 0;
    const terima = Math.max(0, parsedTerima ?? 0);
    const pakai = Math.max(0, parsedPakai ?? 0);

    // If Excel only filled Stock Akhir without Stok Awal/Terima/Pakai, preserve Stock Akhir
    if (parsedAwal === null && parsedTerima === null && parsedPakai === null && parsedAkhir !== null) {
      stokAwal = parsedAkhir;
    }

    const calculatedAkhir = stokAwal + terima - pakai;
    const stockAkhir = parsedAkhir !== null ? parsedAkhir : calculatedAkhir;

    // If Excel had an explicit Stock Akhir that differs slightly from formula, align Stok Awal only when Stok Awal wasn't given
    if (parsedAkhir !== null && parsedAwal === null) {
      stokAwal = Math.max(0, parsedAkhir - terima + pakai);
    }

    const minStock = Math.max(0, parsedMin ?? matched?.minStock ?? 0);
    const uom = (cols.uom !== undefined ? row[cols.uom] : '').trim() || matched?.uom || 'PC';
    const location =
      (cols.location !== undefined ? row[cols.location] : '').trim() || matched?.location || '-';
    const notes = (cols.notes !== undefined ? row[cols.notes] : '').trim();

    checkRows.push({
      itemId: matched ? matched.id : `item-imp-${Date.now()}-${r}`,
      kategori: lastKategori || matched?.kategori || 'Lain-lain',
      codeItem: codeItem || matched?.codeItem || '',
      itemName,
      uom,
      stokAwal,
      terima,
      pakai,
      stockAkhir,
      minStock,
      location,
      notes,
      matchedMaster: Boolean(matched),
      excelRowNumber: r + 1,
    });
  }

  if (checkRows.length === 0) {
    throw new Error(
      trMsg(
        'Tidak ditemukan baris item yang valid pada file Excel tersebut.',
        'No valid item rows found in the Excel file.'
      )
    );
  }

  if (cols.minStock === undefined) {
    warnings.push(
      trMsg(
        'Kolom "Minimum Stok" tidak ditemukan di Excel — nilai Minimum Stok diambil dari Master Item.',
        '"Minimum Stok" column not found in Excel — Minimum Stock values were pulled from Master Items.'
      )
    );
  }

  return {
    fileName: file.name,
    sheetName,
    detectedJenis,
    detectedPeriod,
    checkRows,
    inventoryRows: [],
    matchedCount,
    unmatchedCount,
    warnings,
  };
}
