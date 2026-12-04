import type { PkkMedicineItem, PkkMedicineTransaction, ReportPkkRow } from '../types';

const MONTHS_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

const MONTHS_EN = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const MONTH_ALIAS_MAP: Record<string, number> = {
  jan: 1,
  januari: 1,
  january: 1,
  feb: 2,
  februari: 2,
  february: 2,
  mar: 3,
  maret: 3,
  march: 3,
  apr: 4,
  april: 4,
  mei: 5,
  may: 5,
  jun: 6,
  juni: 6,
  june: 6,
  jul: 7,
  juli: 7,
  july: 7,
  agu: 8,
  agt: 8,
  aug: 8,
  agustus: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  deptember: 9, // handles OCR/source typo in PDF
  okt: 10,
  oct: 10,
  oktober: 10,
  october: 10,
  nov: 11,
  november: 11,
  nop: 11,
  nopember: 11,
  des: 12,
  dec: 12,
  desember: 12,
  december: 12,
};

export type PkkExpiryLevel = 'EXPIRED' | 'CRITICAL_3M' | 'WARNING_6M' | 'SAFE' | 'NO_EXPIRY';

export interface PkkExpiryEvaluation {
  level: PkkExpiryLevel;
  monthsRemaining: number | null;
  labelId: string;
  labelEn: string;
}

/**
 * Parses either YYYY-MM or Indonesian/English month-year text like "Agustus 2030" into "YYYY-MM".
 * Returns "" if non-expiring ("-" or empty).
 */
export function normalizePkkExpiredDate(raw: string | undefined | null): string {
  const s = String(raw ?? '').trim();
  if (!s || s === '-' || s === '—') return '';
  if (/^\d{4}-\d{2}$/.test(s)) return s;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s.slice(0, 7);

  const parts = s.replace(/,/g, ' ').split(/\s+/);
  if (parts.length >= 2) {
    const mKey = parts[0].toLowerCase();
    const yNum = Number(parts[parts.length - 1]);
    const mNum = MONTH_ALIAS_MAP[mKey];
    if (mNum && Number.isFinite(yNum) && yNum >= 2000 && yNum <= 2100) {
      return `${yNum}-${String(mNum).padStart(2, '0')}`;
    }
  }
  return '';
}

export function formatPkkExpiredLabel(expiredDate: string, lang: 'id' | 'en' = 'id'): string {
  const norm = normalizePkkExpiredDate(expiredDate);
  if (!norm) return '-';
  const [yStr, mStr] = norm.split('-');
  const mIdx = Number(mStr) - 1;
  const monthName = (lang === 'en' ? MONTHS_EN : MONTHS_ID)[mIdx];
  if (!monthName || !yStr) return norm;
  return `${monthName} ${yStr}`;
}

/**
 * Computes signed month difference: targetYM - refYM.
 * Example: ref="2026-11", target="2026-10" => -1 (expired)
 * Example: ref="2026-11", target="2026-11" => 0 (expires this month)
 * Example: ref="2026-11", target="2027-03" => 4 (< 6 months)
 */
export function diffMonthsYM(refYM: string, targetYM: string): number | null {
  const refNorm = normalizePkkExpiredDate(refYM);
  const tgtNorm = normalizePkkExpiredDate(targetYM);
  if (!refNorm || !tgtNorm) return null;
  const [ry, rm] = refNorm.split('-').map(Number);
  const [ty, tm] = tgtNorm.split('-').map(Number);
  if (!ry || !rm || !ty || !tm) return null;
  return (ty - ry) * 12 + (tm - rm);
}

export function getCurrentYM(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * Evaluates medicine expiry risk relative to a reference period (YYYY-MM).
 * Defaults to current month if refPeriod is omitted.
 */
export function evaluatePkkExpiry(
  expiredDate: string | undefined | null,
  refPeriod?: string
): PkkExpiryEvaluation {
  const norm = normalizePkkExpiredDate(expiredDate);
  if (!norm) {
    return {
      level: 'NO_EXPIRY',
      monthsRemaining: null,
      labelId: 'Tanpa ED',
      labelEn: 'No Expiry',
    };
  }

  const ref = refPeriod && /^\d{4}-\d{2}$/.test(refPeriod) ? refPeriod : getCurrentYM();
  const months = diffMonthsYM(ref, norm);
  if (months === null) {
    return {
      level: 'NO_EXPIRY',
      monthsRemaining: null,
      labelId: 'Tanpa ED',
      labelEn: 'No Expiry',
    };
  }

  if (months < 0) {
    const overdue = Math.abs(months);
    return {
      level: 'EXPIRED',
      monthsRemaining: months,
      labelId: `Expired (${overdue} bln lalu)`,
      labelEn: `Expired (${overdue} mo ago)`,
    };
  }
  if (months === 0) {
    return {
      level: 'EXPIRED',
      monthsRemaining: 0,
      labelId: 'Expired Bulan Ini',
      labelEn: 'Expires This Month',
    };
  }
  if (months <= 3) {
    return {
      level: 'CRITICAL_3M',
      monthsRemaining: months,
      labelId: `Kritis (${months} bln lagi)`,
      labelEn: `Critical (${months} mo left)`,
    };
  }
  if (months < 6) {
    return {
      level: 'WARNING_6M',
      monthsRemaining: months,
      labelId: `Waspada < 6 bln (${months} bln)`,
      labelEn: `Warning < 6 mo (${months} mo)`,
    };
  }
  return {
    level: 'SAFE',
    monthsRemaining: months,
    labelId: `Aman (${months} bln)`,
    labelEn: `Safe (${months} mo)`,
  };
}

/**
 * True if expired or expiring in less than 6 months from refPeriod.
 */
export function isPkkNearOrExpired(
  expiredDate: string | undefined | null,
  refPeriod?: string
): boolean {
  const ev = evaluatePkkExpiry(expiredDate, refPeriod);
  return ev.level === 'EXPIRED' || ev.level === 'CRITICAL_3M' || ev.level === 'WARNING_6M';
}

export function getDaysInPeriod(period: string): number {
  const [yStr, mStr] = period.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  if (!y || !m) return 30;
  return new Date(y, m, 0).getDate();
}

/**
 * Recomputes derived totals on a ReportPkkRow keeping exact PKK report arithmetic:
 * - totalPemakaianPkk = sum of dailyUsage values (or explicit value if dailyUsage empty)
 * - stockAkhir = max(0, stockAwal + received - totalPemakaianPkk - totalPemakaianDept - (totalPemakaianP3k || 0))
 * - total = stockAkhir + totalPemakaianDept
 */
export function recalculatePkkReportRow(row: ReportPkkRow): ReportPkkRow {
  const dailySum = Object.values(row.dailyUsage || {}).reduce(
    (sum, v) => sum + (Number(v) > 0 ? Number(v) : 0),
    0
  );
  const totalPemakaianPkk =
    Object.keys(row.dailyUsage || {}).length > 0 ? dailySum : Math.max(0, Number(row.totalPemakaianPkk) || 0);
  const stockAwal = Math.max(0, Number(row.stockAwal) || 0);
  const received = Math.max(0, Number(row.received) || 0);
  const totalPemakaianDept = Math.max(0, Number(row.totalPemakaianDept) || 0);
  const totalPemakaianP3k = Math.max(0, Number(row.totalPemakaianP3k) || 0);
  const stockAkhir = Math.max(
    0,
    stockAwal + received - totalPemakaianPkk - totalPemakaianDept - totalPemakaianP3k
  );
  const total = stockAkhir + totalPemakaianDept;

  return {
    ...row,
    stockAwal,
    received,
    totalPemakaianPkk,
    totalPemakaianDept,
    totalPemakaianP3k: totalPemakaianP3k > 0 ? totalPemakaianP3k : row.totalPemakaianP3k,
    stockAkhir,
    total,
  };
}

/**
 * Builds a monthly ReportPkkRow from a PkkMedicineItem master record and all its transactions in `period`.
 */
export function buildPkkReportRow(
  med: PkkMedicineItem,
  period: string,
  allTransactions: PkkMedicineTransaction[],
  prevRow?: ReportPkkRow
): ReportPkkRow {
  const periodTxs = allTransactions.filter((t) => t.medicineId === med.id && t.period === period);
  const received = periodTxs
    .filter((t) => t.type === 'TERIMA')
    .reduce((s, t) => s + t.qty, 0);

  const dailyUsage: Record<number, number> = {};
  let totalPemakaianPkk = 0;
  let totalPemakaianDept = 0;
  let totalPemakaianP3k = 0;
  let disposal = 0;

  for (const tx of periodTxs) {
    if (tx.type === 'PAKAI_PKK') {
      const dayNum = Number(tx.date.slice(8, 10));
      if (dayNum >= 1 && dayNum <= 31) {
        dailyUsage[dayNum] = (dailyUsage[dayNum] || 0) + tx.qty;
      }
      totalPemakaianPkk += tx.qty;
    } else if (tx.type === 'PAKAI_DEPT') {
      totalPemakaianDept += tx.qty;
    } else if (tx.type === 'PAKAI_P3K') {
      totalPemakaianP3k += tx.qty;
    } else if (tx.type === 'EXPIRED_DISPOSAL') {
      disposal += tx.qty;
    }
  }

  const totalOut = totalPemakaianPkk + totalPemakaianDept + totalPemakaianP3k + disposal;
  const stockAwal = prevRow
    ? prevRow.stockAkhir
    : Math.max(0, med.currentStock - received + totalOut);

  const stockAkhir = Math.max(0, stockAwal + received - totalOut);
  const total = stockAkhir + totalPemakaianDept;
  const nearExp = isPkkNearOrExpired(med.expiredDate, period);

  return {
    medicineId: med.id,
    codeObat: med.codeObat,
    namaObat: med.namaObat,
    expiredDate: med.expiredDate,
    expiredLabel: med.expiredLabel || formatPkkExpiredLabel(med.expiredDate, 'id'),
    uom: med.uom,
    stockAwal,
    received,
    dailyUsage,
    totalPemakaianPkk,
    stockAkhir,
    totalPemakaianDept,
    totalPemakaianP3k: totalPemakaianP3k > 0 ? totalPemakaianP3k : undefined,
    total,
    isNearExpiredSection: nearExp,
    notes: med.notes || undefined,
  };
}
