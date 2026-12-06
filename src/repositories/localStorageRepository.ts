import { buildSeedStore } from '../data/seedData';
import { buildRollingForecastSeed } from '../data/forecastSeed';
import { buildPkkOrderSeedData } from '../data/pkkOrderSeed';
import {
  buildPkkSeedData,
  SEED_PKK_SIGNATURE_TEMPLATE,
  SEED_PKK_USERS,
} from '../data/pkkSeed';
import type { SupplyHubStore } from '../types';
import { isPkkOnlyUser, normalizePkkPurchaseOrder } from '../utils/pkkAccess';
import type { ISupplyHubRepository } from './types';

const STORAGE_KEY = 'hr_supplyhub_ajinomoto_v1';

function normalizeStore(parsed: SupplyHubStore): SupplyHubStore {
  const next: SupplyHubStore = { ...parsed };
  if (!next.rollingForecast || !Array.isArray(next.rollingForecast.rows)) {
    next.rollingForecast = buildRollingForecastSeed();
  }
  if (!Array.isArray(next.documents)) {
    next.documents = [];
  }
  if (!Array.isArray(next.employees)) {
    next.employees = buildSeedStore().employees;
  }
  // Auto-seed Modul Obat PKK pada cache lokal lama tanpa menghapus data existing
  if (!Array.isArray(next.pkkMedicines) || !Array.isArray(next.pkkTransactions)) {
    const pkkSeed = buildPkkSeedData();
    if (!Array.isArray(next.pkkMedicines)) next.pkkMedicines = pkkSeed.pkkMedicines;
    if (!Array.isArray(next.pkkTransactions)) next.pkkTransactions = pkkSeed.pkkTransactions;
    if (Array.isArray(next.templates) && !next.templates.some((t) => t.jenis === 'OBAT_PKK')) {
      next.templates = [...next.templates, SEED_PKK_SIGNATURE_TEMPLATE];
    }
    if (Array.isArray(next.reports) && !next.reports.some((r) => r.jenis === 'OBAT_PKK')) {
      next.reports = [pkkSeed.pkkReportNov2026, ...next.reports];
    }
  }
  // Selalu pastikan 3 akun PKK (Niswatul Khusnah, dr. Farah Shania, Siti Wulan Refsi Pertiwi) ada & berperan PKK_STAFF
  if (Array.isArray(next.users)) {
    const cleanedUsers = next.users
      .filter((u) => u.id !== 'usr-ppc' && (u.role as string) !== 'VIEWER' && u.username !== 'ppc')
      .map((u) => {
        if (u.id === 'usr-siti-wulan') {
          const fixedName =
            u.name === 'Siti Wulan Resipertiwi' ? 'Siti Wulan Refsi Pertiwi' : u.name;
          const fixedJabatan =
            u.jabatan === 'Supporting Nakes PKK' ? 'Supporting Nakes PKK / Outsourcing' : u.jabatan;
          return { ...u, name: fixedName, jabatan: fixedJabatan, role: 'PKK_STAFF' as const };
        }
        if (u.id === 'usr-niswatul') {
          const fixedJabatan =
            u.jabatan === 'GL Administration & Opr.'
              ? 'GL Administration/Opr. & Paramedis'
              : u.jabatan;
          return { ...u, jabatan: fixedJabatan, role: 'PKK_STAFF' as const };
        }
        if (isPkkOnlyUser(u) && u.role !== 'PKK_STAFF') {
          return { ...u, role: 'PKK_STAFF' as const };
        }
        return u;
      });
    const existingIds = new Set(cleanedUsers.map((u) => u.id));
    const missingPkkUsers = SEED_PKK_USERS.filter((u) => !existingIds.has(u.id));
    next.users = missingPkkUsers.length > 0 ? [...cleanedUsers, ...missingPkkUsers] : cleanedUsers;
  }
  if (Array.isArray(next.templates)) {
    next.templates = next.templates.map((t) =>
      t.id === 'tpl-obat-pkk-default'
        ? {
            ...t,
            groups: t.groups.map((g) => ({
              ...g,
              slots: g.slots.map((s) =>
                s.id === 'slot-pkk-wulan' && s.name === 'Siti Wulan Resipertiwi'
                  ? {
                      ...s,
                      name: 'Siti Wulan Refsi Pertiwi',
                      jabatan: 'Supporting Nakes PKK / Outsourcing',
                    }
                  : s.id === 'slot-pkk-niswatul' && s.jabatan === 'GL Administration & Opr.'
                  ? { ...s, jabatan: 'GL Administration/Opr. & Paramedis' }
                  : s
              ),
            })),
          }
        : t
    );
  }
  if (!Array.isArray(next.pkkPurchaseRequests)) {
    next.pkkPurchaseRequests = buildPkkOrderSeedData();
  } else {
    next.pkkPurchaseRequests = next.pkkPurchaseRequests.map((order) =>
      normalizePkkPurchaseOrder(order, next.users)
    );
  }
  // Normalize legacy non-HR department requests into 2 HR sections
  if (Array.isArray(next.itemRequests)) {
    next.itemRequests = next.itemRequests.map((req) => {
      if (req.requesterSection === 'Production Dept.') {
        return { ...req, requesterSection: 'HR Development' };
      }
      if (req.requesterSection === 'QA & Laboratory') {
        return { ...req, requesterSection: 'Administration & Operation' };
      }
      return req;
    });
  }
  // Clean legacy PPC Dept wording & refresh companyName from cached settings
  if (next.settings) {
    next.settings = {
      ...next.settings,
      companyName:
        next.settings.companyName === 'PT Ajinomoto Indonesia'
          ? 'PT Ajinomoto Indonesia - PT Ajinex International'
          : next.settings.companyName,
      instructionsCheck: Array.isArray(next.settings.instructionsCheck)
        ? next.settings.instructionsCheck.map((line) =>
            /ppc/i.test(line)
              ? 'Laporan dibuat setiap awal bulan dan sign oleh PIC + dicheck oleh SM dan diketahui oleh DM, untuk selanjutnya diarsipkan di HR Dept'
              : line
          )
        : [],
    };
  }
  // Clean legacy PPC Dept notifications / VIEWER targetRoles
  if (Array.isArray(next.notifications)) {
    next.notifications = next.notifications.map((n) => ({
      ...n,
      message: /ppc/i.test(n.message)
        ? n.message.replace(/dan siap diunduh PPC Dept\.?/i, 'dan terkunci sebagai arsip resmi HR Dept.')
        : /Production Dept\./i.test(n.message)
        ? n.message.replace(/Production Dept\./gi, 'HR Development')
        : n.message,
      targetRoles: n.targetRoles
        ? n.targetRoles.filter((r) => (r as string) !== 'VIEWER')
        : undefined,
    }));
  }
  return next;
}

export class LocalStorageSupplyHubRepository implements ISupplyHubRepository {
  loadStore(): SupplyHubStore {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        const seed = buildSeedStore();
        this.saveStore(seed);
        return seed;
      }
      const parsed = JSON.parse(raw) as SupplyHubStore;
      if (!parsed || !Array.isArray(parsed.items) || !Array.isArray(parsed.users)) {
        const seed = buildSeedStore();
        this.saveStore(seed);
        return seed;
      }
      const normalized = normalizeStore(parsed);
      if (normalized !== parsed) {
        this.saveStore(normalized);
      }
      return normalized;
    } catch {
      const seed = buildSeedStore();
      this.saveStore(seed);
      return seed;
    }
  }

  saveStore(store: SupplyHubStore): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch (err) {
      console.error('Gagal menyimpan data ke localStorage:', err);
    }
  }

  resetDemoData(): SupplyHubStore {
    const fresh = buildSeedStore();
    this.saveStore(fresh);
    return fresh;
  }

  exportJson(): string {
    const store = this.loadStore();
    return JSON.stringify(store, null, 2);
  }

  importJson(rawJson: string): SupplyHubStore {
    const parsed = JSON.parse(rawJson) as SupplyHubStore;
    if (
      !parsed ||
      !Array.isArray(parsed.users) ||
      !Array.isArray(parsed.items) ||
      !Array.isArray(parsed.reports)
    ) {
      throw new Error(
        typeof window !== 'undefined' &&
          window.localStorage.getItem('hr_supplyhub_language') === 'en'
          ? 'Invalid HR SupplyHub JSON backup file format.'
          : 'Format berkas backup JSON HR SupplyHub tidak valid.'
      );
    }
    const normalized = normalizeStore(parsed);
    this.saveStore(normalized);
    return normalized;
  }
}
