import React, { useMemo } from 'react';
import {
  ArrowLeftRight,
  Box,
  CalendarRange,
  ClipboardCheck,
  ClipboardList,
  FileSpreadsheet,
  FolderUp,
  History,
  LayoutDashboard,
  Package,
  PenTool,
  Pill,
  Presentation,
  Settings,
} from 'lucide-react';
import { ModuleHubTabs, type HubTabItem } from '../components/layout/ModuleHubTabs';
import { useAuth } from '../context/AuthContext';
import { useSupplyHub } from '../context/SupplyHubContext';
import { evaluatePkkExpiry } from '../utils/pkkExpiry';
import { AuditLogPage } from './AuditLogPage';
import { DashboardPage } from './DashboardPage';
import { DocumentsPage } from './DocumentsPage';
import { ExecutiveBriefingPage } from './ExecutiveBriefingPage';
import { ForecastPage } from './ForecastPage';
import { MasterItemsPage } from './MasterItemsPage';
import { OpnamePage } from './OpnamePage';
import { OverheadInventoryPage } from './OverheadInventoryPage';
import { PkkMedicinePage } from './PkkMedicinePage';
import { ReportsPage } from './ReportsPage';
import { RequestsPage } from './RequestsPage';
import { SettingsPage } from './SettingsPage';
import { SignaturesPage } from './SignaturesPage';
import { TransactionsPage } from './TransactionsPage';

// ============================================================================
// 1. DASHBOARD & EKSEKUTIF (Dashboard + Report to Management)
// ============================================================================
export const DashboardHubPage: React.FC<{ active: 'dashboard' | 'executive' }> = ({ active }) => {
  const tabs: HubTabItem[] = [
    {
      to: '/app/dashboard',
      label: 'Dashboard Operasional',
      labelEn: 'Operations Dashboard',
      icon: LayoutDashboard,
    },
    {
      to: '/app/executive-briefing',
      label: 'Report to Management',
      labelEn: 'Report to Management',
      icon: Presentation,
    },
  ];

  return (
    <ModuleHubTabs tabs={tabs}>
      {active === 'executive' ? <ExecutiveBriefingPage /> : <DashboardPage />}
    </ModuleHubTabs>
  );
};

// ============================================================================
// 2. STOK & INVENTORI (Master Item + Transaksi + Stock Opname)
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
// 3. ASET & OBAT PKK (Inventaris Overhead + Monitoring Obat PKK)
// ============================================================================
export const AssetsPkkHubPage: React.FC<{ active: 'inventory' | 'pkk' }> = ({ active }) => {
  const { store } = useSupplyHub();

  const pkkAlertCount = useMemo(() => {
    return (store.pkkMedicines || []).filter((m) => {
      if (m.archived || !m.expiredDate) return false;
      const ev = evaluatePkkExpiry(m.expiredDate);
      return ev.level === 'EXPIRED' || ev.level === 'CRITICAL_3M' || ev.level === 'WARNING_6M';
    }).length;
  }, [store.pkkMedicines]);

  const tabs: HubTabItem[] = [
    {
      to: '/app/inventory',
      label: 'Inventaris Overhead',
      labelEn: 'Overhead Inventory',
      icon: Box,
    },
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
      {active === 'pkk' ? <PkkMedicinePage /> : <OverheadInventoryPage />}
    </ModuleHubTabs>
  );
};

// ============================================================================
// 4. PENGAMBILAN & FORECAST (Pengambilan & Approval + Rolling Forecast GA)
// ============================================================================
export const DemandHubPage: React.FC<{ active: 'requests' | 'forecast' }> = ({ active }) => {
  const { store } = useSupplyHub();

  const pendingReqCount = useMemo(
    () => (store.itemRequests || []).filter((r) => r.status === 'MENUNGGU').length,
    [store.itemRequests]
  );

  const tabs: HubTabItem[] = [
    {
      to: '/app/requests',
      label: 'Pengambilan & Approval',
      labelEn: 'Requests & Approval',
      icon: ClipboardList,
      badge: pendingReqCount,
      badgeTone: 'amber',
    },
    {
      to: '/app/forecast',
      label: 'Rolling Forecast GA',
      labelEn: 'GA Rolling Forecast',
      icon: CalendarRange,
    },
  ];

  return (
    <ModuleHubTabs tabs={tabs}>
      {active === 'forecast' ? <ForecastPage /> : <RequestsPage />}
    </ModuleHubTabs>
  );
};

// ============================================================================
// 5. LAPORAN & PENGESAHAN (Laporan Bulanan + Tanda Tangan Digital + Arsip Dokumen)
// ============================================================================
export const ReportsGovernanceHubPage: React.FC<{
  active: 'reports' | 'signatures' | 'documents';
}> = ({ active }) => {
  const { user, isSuperAdmin } = useAuth();
  const { store } = useSupplyHub();

  const canAccessGovernanceTabs = Boolean(
    user && ['SUPER_ADMIN', 'STAFF', 'SECTION_MANAGER', 'DEPT_MANAGER'].includes(user.role)
  );

  const pendingSigCount = useMemo(() => {
    if (!user || !canAccessGovernanceTabs) return 0;
    let count = 0;
    store.reports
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
    return count;
  }, [canAccessGovernanceTabs, isSuperAdmin, store.reports, user]);

  const tabs: HubTabItem[] = [
    {
      to: '/app/reports',
      label: 'Laporan Bulanan A3',
      labelEn: 'A3 Monthly Reports',
      icon: FileSpreadsheet,
    },
    ...(canAccessGovernanceTabs
      ? [
          {
            to: '/app/signatures',
            label: 'Tanda Tangan Digital',
            labelEn: 'Digital Signatures',
            icon: PenTool,
            badge: pendingSigCount,
            badgeTone: 'amber' as const,
          },
          {
            to: '/app/documents',
            label: 'Arsip Dokumen',
            labelEn: 'Document Archive',
            icon: FolderUp,
          },
        ]
      : []),
  ];

  return (
    <ModuleHubTabs tabs={tabs}>
      {active === 'signatures' && canAccessGovernanceTabs ? (
        <SignaturesPage />
      ) : active === 'documents' && canAccessGovernanceTabs ? (
        <DocumentsPage />
      ) : (
        <ReportsPage />
      )}
    </ModuleHubTabs>
  );
};

// ============================================================================
// 6. PENGATURAN & AUDIT (Pengaturan Sistem + Audit Log)
// ============================================================================
export const SystemAdminHubPage: React.FC<{ active: 'settings' | 'audit' }> = ({ active }) => {
  const { user } = useAuth();
  const canViewAudit = Boolean(
    user && ['SUPER_ADMIN', 'SECTION_MANAGER', 'DEPT_MANAGER'].includes(user.role)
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
