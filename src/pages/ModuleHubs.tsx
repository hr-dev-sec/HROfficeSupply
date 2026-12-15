import React, { useMemo } from 'react';
import {
  ArrowLeftRight,
  Box,
  CalendarRange,
  ClipboardCheck,
  ClipboardList,
  FileSpreadsheet,
  History,
  Package,
  PenTool,
  Pill,
  Settings,
} from 'lucide-react';
import { ModuleHubTabs, type HubTabItem } from '../components/layout/ModuleHubTabs';
import { useAuth } from '../context/AuthContext';
import { useSupplyHub } from '../context/SupplyHubContext';
import { evaluatePkkExpiry } from '../utils/pkkExpiry';
import {
  ensurePkkPurchaseSignatureGroups,
  hasPkkItemsInRequest,
  isPkkOrderSlotReadyToSign,
} from '../utils/pkkAccess';
import { buildPkkOrderRecommendations } from '../utils/pkkOrderRecommendation';
import { AuditLogPage } from './AuditLogPage';
import { ForecastPage } from './ForecastPage';
import { MasterItemsPage } from './MasterItemsPage';
import { OpnamePage } from './OpnamePage';
import { OverheadInventoryPage } from './OverheadInventoryPage';
import { PkkMedicinePage } from './PkkMedicinePage';
import { PkkPurchasePage } from './PkkPurchasePage';
import { ReportsPage } from './ReportsPage';
import { RequestsPage } from './RequestsPage';
import { SettingsPage } from './SettingsPage';
import { SignaturesPage } from './SignaturesPage';
import { TransactionsPage } from './TransactionsPage';

// ============================================================================
// 1. STOK & INVENTORI (Master Item + Transaksi + Stock Opname)
// ============================================================================
export const InventoryOpsHubPage: React.FC<{ active: 'items' | 'transactions' | 'opname' }> = ({
  active,
}) => {
  const tabs: HubTabItem[] = [
    {
      to: '/app/items',
      label: 'Master Item',
      labelEn: 'Item Master',
      icon: Package,
    },
    {
      to: '/app/transactions',
      label: 'Transaksi Stok',
      labelEn: 'Stock Transactions',
      icon: ArrowLeftRight,
    },
    {
      to: '/app/opname',
      label: 'Stock Opname',
      labelEn: 'Stock Opname',
      icon: ClipboardCheck,
    },
  ];

  return (
    <ModuleHubTabs tabs={tabs}>
      {active === 'transactions' ? (
        <TransactionsPage />
      ) : active === 'opname' ? (
        <OpnamePage />
      ) : (
        <MasterItemsPage />
      )}
    </ModuleHubTabs>
  );
};

// ============================================================================
// 2. ASET & OBAT PKK (Inventaris Overhead + Monitoring Obat PKK)
// ============================================================================
export const AssetsPkkHubPage: React.FC<{ active: 'inventory' | 'pkk' }> = ({ active }) => {
  const { isPkkOnly } = useAuth();
  const { store } = useSupplyHub();

  const pkkAlertCount = useMemo(() => {
    return (store.pkkMedicines || []).filter((m) => {
      if (m.archived || !m.expiredDate) return false;
      const ev = evaluatePkkExpiry(m.expiredDate);
      return ev.level === 'EXPIRED' || ev.level === 'CRITICAL_3M' || ev.level === 'WARNING_6M';
    }).length;
  }, [store.pkkMedicines]);

  const tabs: HubTabItem[] = [
    ...(!isPkkOnly
      ? [
          {
            to: '/app/inventory',
            label: 'Inventaris Overhead',
            labelEn: 'Overhead Inventory',
            icon: Box,
          },
        ]
      : []),
    {
      to: '/app/pkk-medicines',
      label: 'Monitoring Obat PKK',
      labelEn: 'PKK Medicines',
      icon: Pill,
      badge: pkkAlertCount,
      badgeTone: pkkAlertCount > 0 ? 'red' : 'primary',
    },
  ];

  return (
    <ModuleHubTabs tabs={tabs}>
      {isPkkOnly || active === 'pkk' ? <PkkMedicinePage /> : <OverheadInventoryPage />}
    </ModuleHubTabs>
  );
};

// ============================================================================
// 3. PENGAMBILAN & FORECAST (Pengambilan & Approval + Rolling Forecast GA + Request Obat PKK)
// ============================================================================
export const DemandHubPage: React.FC<{ active: 'requests' | 'forecast' | 'pkk-orders' }> = ({
  active,
}) => {
  const { isPkkOnly } = useAuth();
  const { store } = useSupplyHub();

  const pkkMedIds = useMemo(
    () => new Set((store.pkkMedicines || []).map((m) => m.id)),
    [store.pkkMedicines]
  );

  const pendingReqCount = useMemo(
    () =>
      (store.itemRequests || []).filter((r) => {
        if (r.status !== 'MENUNGGU') return false;
        return isPkkOnly ? hasPkkItemsInRequest(r, pkkMedIds) : true;
      }).length,
    [isPkkOnly, pkkMedIds, store.itemRequests]
  );

  const urgentPkkOrderBadge = useMemo(() => {
    const latestOrder = [...(store.pkkPurchaseRequests || [])].sort((a, b) =>
      b.period.localeCompare(a.period)
    )[0];
    const recs = buildPkkOrderRecommendations(
      store.pkkMedicines || [],
      store.pkkTransactions || [],
      latestOrder?.rows || [],
      latestOrder?.period
    );
    return recs.filter(
      (r) =>
        !r.alreadyInOrder &&
        (r.reason === 'ZERO_STOCK' || r.reason === 'EXPIRY_REPLACEMENT' || r.reason === 'LOW_STOCK')
    ).length;
  }, [store.pkkMedicines, store.pkkPurchaseRequests, store.pkkTransactions]);

  const tabs: HubTabItem[] = [
    {
      to: '/app/requests',
      label: isPkkOnly ? 'Approval Obat PKK' : 'Pengambilan & Approval',
      labelEn: isPkkOnly ? 'PKK Pickup Approval' : 'Requests & Approval',
      icon: ClipboardList,
      badge: pendingReqCount,
      badgeTone: 'amber' as const,
    },
    ...(!isPkkOnly
      ? [
          {
            to: '/app/forecast',
            label: 'Rolling Forecast GA',
            labelEn: 'GA Rolling Forecast',
            icon: CalendarRange,
          },
        ]
      : []),
    {
      to: '/app/pkk-orders',
      label: 'Request Obat PKK',
      labelEn: 'PKK Purchase Orders',
      icon: Pill,
      badge: urgentPkkOrderBadge,
      badgeTone: urgentPkkOrderBadge > 0 ? 'red' : 'primary',
    },
  ];

  return (
    <ModuleHubTabs tabs={tabs}>
      {active === 'pkk-orders' ? (
        <PkkPurchasePage />
      ) : active === 'forecast' && !isPkkOnly ? (
        <ForecastPage />
      ) : (
        <RequestsPage />
      )}
    </ModuleHubTabs>
  );
};

// ============================================================================
// 4. LAPORAN & PENGESAHAN (Laporan Bulanan A3 + Tanda Tangan Digital)
// ============================================================================
export const ReportsGovernanceHubPage: React.FC<{
  active: 'reports' | 'signatures';
}> = ({ active }) => {
  const { user, isSuperAdmin, isPkkOnly } = useAuth();
  const { store } = useSupplyHub();

  const canAccessSignatures = Boolean(
    user &&
      ['SUPER_ADMIN', 'STAFF', 'SECTION_MANAGER', 'DEPT_MANAGER', 'PKK_STAFF'].includes(user.role)
  );

  const pendingSigCount = useMemo(() => {
    if (!user || !canAccessSignatures) return 0;
    let count = 0;
    const scopedReports = isPkkOnly
      ? store.reports.filter((r) => r.jenis === 'OBAT_PKK')
      : store.reports;

    scopedReports
      .filter((r) => !r.locked)
      .forEach((rep) => {
        const dilGroup = rep.signatureGroups.find((g) => g.stage === 'DILAPORKAN');
        const dicGroup = rep.signatureGroups.find((g) => g.stage === 'DICHECK');
        const dilDone = !dilGroup || dilGroup.slots.every((s) => s.status === 'SIGNED');
        const dicDone = !dicGroup || dicGroup.slots.every((s) => s.status === 'SIGNED');
        rep.signatureGroups.forEach((g) => {
          const ready =
            g.stage === 'DILAPORKAN' ||
            (g.stage === 'DICHECK' && dilDone) ||
            (g.stage === 'MENGETAHUI' && dilDone && dicDone);
          if (!ready) return;
          g.slots.forEach((s) => {
            if (s.status === 'PENDING' && (isSuperAdmin || s.allowedUserId === user.id)) {
              count += 1;
            }
          });
        });
      });

    (store.pkkPurchaseRequests || [])
      .filter((o) => !o.locked)
      .forEach((order) => {
        const groups = ensurePkkPurchaseSignatureGroups(order, store.users);
        groups.forEach((g) => {
          if (!isPkkOrderSlotReadyToSign(groups, g.stage)) return;
          g.slots.forEach((s) => {
            if (s.status === 'PENDING' && (isSuperAdmin || s.allowedUserId === user.id)) {
              count += 1;
            }
          });
        });
      });

    return count;
  }, [canAccessSignatures, isPkkOnly, isSuperAdmin, store.pkkPurchaseRequests, store.reports, store.users, user]);

  const tabs: HubTabItem[] = [
    {
      to: '/app/reports',
      label: isPkkOnly ? 'Laporan Obat PKK' : 'Laporan Bulanan A3',
      labelEn: isPkkOnly ? 'PKK Medicine Reports' : 'A3 Monthly Reports',
      icon: FileSpreadsheet,
    },
    ...(canAccessSignatures
      ? [
          {
            to: '/app/signatures',
            label: isPkkOnly ? 'TTD Digital PKK' : 'Tanda Tangan Digital',
            labelEn: isPkkOnly ? 'PKK Digital Signatures' : 'Digital Signatures',
            icon: PenTool,
            badge: pendingSigCount,
            badgeTone: 'amber' as const,
          },
        ]
      : []),
  ];

  return (
    <ModuleHubTabs tabs={tabs}>
      {active === 'signatures' && canAccessSignatures ? <SignaturesPage /> : <ReportsPage />}
    </ModuleHubTabs>
  );
};

// ============================================================================
// 5. PENGATURAN & AUDIT (Pengaturan Sistem + Audit Log)
// ============================================================================
export const SystemAdminHubPage: React.FC<{ active: 'settings' | 'audit' }> = ({ active }) => {
  const { user, isPkkOnly } = useAuth();
  const canViewAudit = Boolean(
    user && !isPkkOnly && ['SUPER_ADMIN', 'SECTION_MANAGER', 'DEPT_MANAGER'].includes(user.role)
  );

  const tabs: HubTabItem[] = [
    {
      to: '/app/settings',
      label: 'Pengaturan Sistem',
      labelEn: 'System Settings',
      icon: Settings,
    },
    ...(canViewAudit
      ? [
          {
            to: '/app/audit',
            label: 'Audit Log',
            labelEn: 'Audit Log',
            icon: History,
          },
        ]
      : []),
  ];

  return (
    <ModuleHubTabs tabs={tabs}>
      {active === 'audit' && canViewAudit ? <AuditLogPage /> : <SettingsPage />}
    </ModuleHubTabs>
  );
};
