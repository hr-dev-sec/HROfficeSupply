import type { OverheadInventoryItem, ReportCheckRow, ReportInventoryRow } from '../types';
import { formatPeriodShort } from './format';

export type RemarkLevel = 'CRITICAL' | 'WARNING' | 'WATCH' | 'SAFE';

export type RemarkRuleCode =
  | 'OUT_OF_STOCK'
  | 'BELOW_MIN'
  | 'AT_MIN'
  | 'HIGH_USAGE'
  | 'NEAR_MIN'
  | 'SLOW_MOVING'
  | 'RESTOCKED'
  | 'SAFE';

export interface AutoRemarkResult {
  text: string;
  level: RemarkLevel;
  ruleCode: RemarkRuleCode;
  recommendedOrderQty: number;
  targetIdealStock: number;
  shortfall: number;
}

export interface ResolvedCheckRowRemark {
  text: string;
  isManual: boolean;
  auto: AutoRemarkResult;
}

export interface AutoRemarkSchemeRule {
  code: RemarkRuleCode;
  level: RemarkLevel;
  conditionId: string;
  conditionEn: string;
  resultTemplateId: string;
  resultTemplateEn: string;
}

/**
 * Transparent calculation scheme displayed to Admins / Management
 * explaining how automatic "Keterangan" values are derived per item.
 */
export const AUTO_REMARK_SCHEME_RULES: AutoRemarkSchemeRule[] = [
  {
    code: 'OUT_OF_STOCK',
    level: 'CRITICAL',
    conditionId: 'Stock Akhir <= 0',
    conditionEn: 'Closing Stock <= 0',
    resultTemplateId: 'Stok habis · Order ±[Rekomendasi] [UOM]',
    resultTemplateEn: 'Stok habis · Order ±[Recommended] [UOM]',
  },
  {
    code: 'BELOW_MIN',
    level: 'CRITICAL',
    conditionId: '0 < Stock Akhir < Minimum Stok',
    conditionEn: '0 < Closing Stock < Minimum Stock',
    resultTemplateId: 'Di bawah min. (-[Selisih]) · Order ±[Rekomendasi] [UOM]',
    resultTemplateEn: 'Di bawah min. (-[Shortfall]) · Order ±[Recommended] [UOM]',
  },
  {
    code: 'AT_MIN',
    level: 'WARNING',
    conditionId: 'Minimum Stok > 0 dan Stock Akhir = Minimum Stok',
    conditionEn: 'Minimum Stock > 0 and Closing Stock = Minimum Stock',
    resultTemplateId: 'Batas min. · Siapkan order ±[Rekomendasi] [UOM]',
    resultTemplateEn: 'Batas min. · Siapkan order ±[Recommended] [UOM]',
  },
  {
    code: 'HIGH_USAGE',
    level: 'WATCH',
    conditionId: 'Stock Akhir > Min. Stok, namun Stock Akhir < Pakai bulan ini',
    conditionEn: 'Closing Stock > Min. Stock, but Closing Stock < Monthly Usage',
    resultTemplateId: 'Pemakaian tinggi · Pantau (<1 bln)',
    resultTemplateEn: 'Pemakaian tinggi · Pantau (<1 bln)',
  },
  {
    code: 'NEAR_MIN',
    level: 'WATCH',
    conditionId: 'Stock Akhir > Min. Stok dan <= 125% Minimum Stok',
    conditionEn: 'Closing Stock > Min. Stock and <= 125% of Minimum Stock',
    resultTemplateId: 'Mendekati min. · Pantau stok',
    resultTemplateEn: 'Mendekati min. · Pantau stok',
  },
  {
    code: 'SAFE',
    level: 'SAFE',
    conditionId: 'Stock Akhir > 125% Minimum Stok & cukup >= 1 bulan pakai',
    conditionEn: 'Closing Stock > 125% Min. Stock & covers >= 1 month usage',
    resultTemplateId:
      'Stok aman (otomatis mendeteksi "Slow moving" jika >= 4× Min. & Pakai = 0, atau "Baru restock" jika Terima > 0 & Pakai = 0)',
    resultTemplateEn:
      'Stok aman (auto-flags "Slow moving" if >= 4× Min. & Usage = 0, or "Baru restock" if Receive > 0 & Usage = 0)',
  },
];

const LEGACY_AUTO_PHRASES = new Set([
  '',
  '-',
  'stok min.',
  'stok min',
  'stok habis',
  'stok aman',
  'perlu pengisian ulang stok',
  'perlu restock',
  'order ulang',
]);

export function isLegacyOrEmptyRemark(notes?: string): boolean {
  const normalized = (notes || '').trim().toLowerCase();
  if (LEGACY_AUTO_PHRASES.has(normalized)) return true;
  // Also recognize remarks previously produced by this auto engine
  if (
    normalized.startsWith('stok habis · order') ||
    normalized.startsWith('stok habis (0') ||
    normalized.startsWith('di bawah min. (-') ||
    normalized.startsWith('batas min. · siapkan order') ||
    normalized.startsWith('pemakaian tinggi · pantau') ||
    normalized.startsWith('mendekati min. · pantau') ||
    normalized.startsWith('stok aman · slow moving') ||
    normalized.startsWith('stok aman · baru restock')
  ) {
    return true;
  }
  return false;
}

/**
 * Computes the most relevant operational remark for a monthly stock check row.
 *
 * Formula:
 *   Target Stok Ideal = max(2 × Minimum Stok, Minimum Stok + Pemakaian Bulan Ini)
 *   Rekomendasi Order = max(1, Target Stok Ideal - max(0, Stock Akhir))
 */
export function computeAutoCheckRowRemark(
  row: Pick<ReportCheckRow, 'stokAwal' | 'terima' | 'pakai' | 'stockAkhir' | 'minStock' | 'uom'>
): AutoRemarkResult {
  const akhir = Number.isFinite(row.stockAkhir) ? row.stockAkhir : 0;
  const min = Math.max(0, Number.isFinite(row.minStock) ? row.minStock : 0);
  const pakai = Math.max(0, Number.isFinite(row.pakai) ? row.pakai : 0);
  const terima = Math.max(0, Number.isFinite(row.terima) ? row.terima : 0);
  const uom = (row.uom || '').trim();
  const uomSuffix = uom ? ` ${uom}` : '';

  const targetIdealStock = Math.max(min * 2, min + pakai);
  const shortfall = Math.max(0, min - akhir);
  const recommendedOrderQty =
    min === 0 && akhir <= 0
      ? Math.max(1, pakai)
      : Math.max(1, targetIdealStock - Math.max(0, akhir));

  // 1. Out of stock (Stock Akhir <= 0)
  if (akhir <= 0) {
    if (min > 0 || pakai > 0) {
      return {
        text: `Stok habis · Order ±${recommendedOrderQty}${uomSuffix}`,
        level: 'CRITICAL',
        ruleCode: 'OUT_OF_STOCK',
        recommendedOrderQty,
        targetIdealStock,
        shortfall,
      };
    }
    return {
      text: `Stok habis (0${uomSuffix})`,
      level: 'CRITICAL',
      ruleCode: 'OUT_OF_STOCK',
      recommendedOrderQty: 0,
      targetIdealStock,
      shortfall,
    };
  }

  // 2. Below minimum stock
  if (min > 0 && akhir < min) {
    return {
      text: `Di bawah min. (-${shortfall}) · Order ±${recommendedOrderQty}${uomSuffix}`,
      level: 'CRITICAL',
      ruleCode: 'BELOW_MIN',
      recommendedOrderQty,
      targetIdealStock,
      shortfall,
    };
  }

  // 3. Exactly at minimum stock threshold
  if (min > 0 && akhir === min) {
    return {
      text: `Batas min. · Siapkan order ±${recommendedOrderQty}${uomSuffix}`,
      level: 'WARNING',
      ruleCode: 'AT_MIN',
      recommendedOrderQty,
      targetIdealStock,
      shortfall: 0,
    };
  }

  // 4. High consumption: closing stock won't cover next month's usage rate
  if (pakai > 0 && akhir < pakai) {
    return {
      text: 'Pemakaian tinggi · Pantau (<1 bln)',
      level: 'WATCH',
      ruleCode: 'HIGH_USAGE',
      recommendedOrderQty: Math.max(1, targetIdealStock - akhir),
      targetIdealStock,
      shortfall: 0,
    };
  }

  // 5. Near minimum buffer (within +25% of minimum stock)
  if (min > 0 && akhir <= Math.ceil(min * 1.25)) {
    return {
      text: 'Mendekati min. · Pantau stok',
      level: 'WATCH',
      ruleCode: 'NEAR_MIN',
      recommendedOrderQty: Math.max(0, targetIdealStock - akhir),
      targetIdealStock,
      shortfall: 0,
    };
  }

  // 6. Safe stock — refine with movement insight
  if (min > 0 && akhir >= min * 4 && pakai === 0) {
    return {
      text: 'Stok aman · Slow moving',
      level: 'SAFE',
      ruleCode: 'SLOW_MOVING',
      recommendedOrderQty: 0,
      targetIdealStock,
      shortfall: 0,
    };
  }

  if (terima > 0 && pakai === 0) {
    return {
      text: `Stok aman · Baru restock (+${terima})`,
      level: 'SAFE',
      ruleCode: 'RESTOCKED',
      recommendedOrderQty: 0,
      targetIdealStock,
      shortfall: 0,
    };
  }

  return {
    text: 'Stok aman',
    level: 'SAFE',
    ruleCode: 'SAFE',
    recommendedOrderQty: 0,
    targetIdealStock,
    shortfall: 0,
  };
}

/**
 * Resolves the final remark to display/export for a ReportCheckRow:
 * - Respects explicit admin manual overrides (`notesManual === true`) or custom non-legacy notes.
 * - Automatically computes the fresh, formula-driven remark otherwise.
 */
export function resolveCheckRowRemark(
  row: Pick<
    ReportCheckRow,
    'stokAwal' | 'terima' | 'pakai' | 'stockAkhir' | 'minStock' | 'uom' | 'notes' | 'notesManual'
  >
): ResolvedCheckRowRemark {
  const auto = computeAutoCheckRowRemark(row);

  if (row.notesManual === true) {
    return { text: row.notes, isManual: true, auto };
  }
  if (row.notesManual === false || isLegacyOrEmptyRemark(row.notes)) {
    return { text: auto.text, isManual: false, auto };
  }
  return { text: row.notes, isManual: true, auto };
}

export interface InventoryPeriodMutationSummary {
  inQty: number;
  outQty: number;
  conditionUpdates: number;
  totalEvents: number;
}

/**
 * Summarizes all mutations recorded for an Overhead Inventory asset within a given YYYY-MM period.
 */
export function summarizeInventoryPeriodMutations(
  inv: Pick<OverheadInventoryItem, 'mutations'>,
  period: string
): InventoryPeriodMutationSummary {
  let inQty = 0;
  let outQty = 0;
  let conditionUpdates = 0;
  let totalEvents = 0;

  for (const m of inv.mutations || []) {
    if (!m.date || !m.date.startsWith(period)) continue;
    totalEvents += 1;
    if (m.type === 'IN') inQty += Math.max(0, Number(m.qty) || 0);
    else if (m.type === 'OUT') outQty += Math.max(0, Number(m.qty) || 0);
    else if (m.type === 'KONDISI') conditionUpdates += 1;
  }

  return { inQty, outQty, conditionUpdates, totalEvents };
}

function isAutoInventoryRemark(notes?: string): boolean {
  const low = (notes || '').trim().toLowerCase();
  if (!low || low === '-') return true;
  return (
    low.startsWith('mutasi ') ||
    low.startsWith('kondisi rusak') ||
    low.startsWith('stok kosong') ||
    low.startsWith('update kondisi')
  );
}

/**
 * Builds a clean monthly ReportInventoryRow from a Master OverheadInventoryItem,
 * automatically reflecting monthly mutations (IN/OUT/KONDISI), damaged status,
 * or empty quantity when no custom admin note is set.
 */
export function buildInventoryReportRow(
  inv: OverheadInventoryItem,
  period: string,
  existingRow?: ReportInventoryRow
): ReportInventoryRow {
  const mut = summarizeInventoryPeriodMutations(inv, period);
  const periodShort = formatPeriodShort(period, 'id');

  const autoParts: string[] = [];
  if (mut.inQty > 0 || mut.outQty > 0) {
    const flow: string[] = [];
    if (mut.inQty > 0) flow.push(`+${mut.inQty}`);
    if (mut.outQty > 0) flow.push(`-${mut.outQty}`);
    autoParts.push(`Mutasi ${periodShort}: ${flow.join(' / ')}`);
  } else if (mut.conditionUpdates > 0) {
    autoParts.push(`Update kondisi (${periodShort})`);
  }

  if (inv.condition === 'RUSAK') {
    autoParts.push('Kondisi rusak · Perlu tindak lanjut');
  } else if (inv.qty === 0) {
    autoParts.push('Stok kosong / sudah terdistribusi');
  }

  const autoNote = autoParts.join(' · ');
  const masterNote = (inv.notes || '').trim();
  const existingCustomNote =
    existingRow?.notes && !isAutoInventoryRemark(existingRow.notes)
      ? existingRow.notes.trim()
      : '';

  const resolvedNotes =
    masterNote && !isAutoInventoryRemark(masterNote)
      ? autoParts.length > 0 && mut.totalEvents > 0 && !masterNote.includes(periodShort)
        ? `${masterNote} (${autoParts[0]})`
        : masterNote
      : existingCustomNote || autoNote || masterNote;

  return {
    inventoryId: inv.id,
    kategori: inv.kategori,
    partId: inv.partId,
    itemName: inv.itemName,
    qty: inv.qty,
    uom: inv.uom,
    location: inv.location,
    condition: inv.condition,
    notes: resolvedNotes,
  };
}

