/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AppShell } from './components/layout/AppShell';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LanguageProvider } from './context/LanguageContext';
import { SupplyHubProvider } from './context/SupplyHubContext';
import { ThemeProvider } from './context/ThemeContext';
import { ToastProvider } from './context/ToastContext';
import { AssistantPage } from './pages/AssistantPage';
import { DashboardPage } from './pages/DashboardPage';
import { DocumentsPage } from './pages/DocumentsPage';
import { ExecutiveBriefingPage } from './pages/ExecutiveBriefingPage';
import { LandingPage } from './pages/LandingPage';
import { LoginPage } from './pages/LoginPage';
import {
  AssetsPkkHubPage,
  DemandHubPage,
  InventoryOpsHubPage,
  ReportsGovernanceHubPage,
  SystemAdminHubPage,
} from './pages/ModuleHubs';
import { PublicRequestPage } from './pages/PublicRequestPage';
import { VerifyReportPage } from './pages/VerifyReportPage';
import type { UserRole } from './types';
import { canAccessPathForUser } from './utils/pkkAccess';

const RoleGuard: React.FC<{ roles?: UserRole[]; children: React.ReactNode }> = ({
  roles,
  children,
}) => {
  const { user } = useAuth();
  const location = useLocation();
  if (!user) return <Navigate to="/login" replace />;
  if (!canAccessPathForUser(user, location.pathname)) {
    return <Navigate to="/app/dashboard" replace />;
  }
  if (roles && !roles.includes(user.role)) {
    return <Navigate to="/app/reports" replace />;
  }
  return <>{children}</>;
};

export default function App() {
  return (
    <ThemeProvider>
      <LanguageProvider>
        <ToastProvider>
          <SupplyHubProvider>
            <AuthProvider>
              <BrowserRouter>
              <Routes>
                <Route path="/" element={<LandingPage />} />
                <Route path="/pengambilan" element={<PublicRequestPage />} />
                <Route path="/login" element={<LoginPage />} />
                <Route path="/verifikasi/:id" element={<VerifyReportPage />} />

                <Route path="/app" element={<AppShell />}>
                  <Route index element={<Navigate to="/app/dashboard" replace />} />

                  {/* 1. Dashboard & 2. Report to Management (terpisah) */}
                  <Route path="dashboard" element={<DashboardPage />} />
                  <Route path="executive-briefing" element={<ExecutiveBriefingPage />} />

                  {/* 2. Stok & Inventori */}
                  <Route
                    path="items"
                    element={
                      <RoleGuard roles={['SUPER_ADMIN', 'STAFF', 'SECTION_MANAGER', 'DEPT_MANAGER']}>
                        <InventoryOpsHubPage active="items" />
                      </RoleGuard>
                    }
                  />
                  <Route
                    path="transactions"
                    element={
                      <RoleGuard roles={['SUPER_ADMIN', 'STAFF', 'SECTION_MANAGER', 'DEPT_MANAGER']}>
                        <InventoryOpsHubPage active="transactions" />
                      </RoleGuard>
                    }
                  />
                  <Route
                    path="opname"
                    element={
                      <RoleGuard roles={['SUPER_ADMIN', 'STAFF', 'SECTION_MANAGER', 'DEPT_MANAGER']}>
                        <InventoryOpsHubPage active="opname" />
                      </RoleGuard>
                    }
                  />

                  {/* 3. Aset & Obat PKK */}
                  <Route
                    path="inventory"
                    element={
                      <RoleGuard roles={['SUPER_ADMIN', 'STAFF', 'SECTION_MANAGER', 'DEPT_MANAGER']}>
                        <AssetsPkkHubPage active="inventory" />
                      </RoleGuard>
                    }
                  />
                  <Route
                    path="pkk-medicines"
                    element={
                      <RoleGuard
                        roles={['SUPER_ADMIN', 'STAFF', 'SECTION_MANAGER', 'DEPT_MANAGER', 'PKK_STAFF']}
                      >
                        <AssetsPkkHubPage active="pkk" />
                      </RoleGuard>
                    }
                  />

                  {/* 4. Pengambilan & Forecast */}
                  <Route
                    path="requests"
                    element={
                      <RoleGuard
                        roles={['SUPER_ADMIN', 'STAFF', 'SECTION_MANAGER', 'DEPT_MANAGER', 'PKK_STAFF']}
                      >
                        <DemandHubPage active="requests" />
                      </RoleGuard>
                    }
                  />
                  <Route
                    path="forecast"
                    element={
                      <RoleGuard roles={['SUPER_ADMIN', 'STAFF', 'SECTION_MANAGER', 'DEPT_MANAGER']}>
                        <DemandHubPage active="forecast" />
                      </RoleGuard>
                    }
                  />
                  <Route
                    path="pkk-orders"
                    element={
                      <RoleGuard
                        roles={['SUPER_ADMIN', 'STAFF', 'SECTION_MANAGER', 'DEPT_MANAGER', 'PKK_STAFF']}
                      >
                        <DemandHubPage active="pkk-orders" />
                      </RoleGuard>
                    }
                  />

                  {/* 6. Laporan & Pengesahan */}
                  <Route
                    path="reports"
                    element={
                      <RoleGuard
                        roles={['SUPER_ADMIN', 'STAFF', 'SECTION_MANAGER', 'DEPT_MANAGER', 'PKK_STAFF']}
                      >
                        <ReportsGovernanceHubPage active="reports" />
                      </RoleGuard>
                    }
                  />
                  <Route
                    path="signatures"
                    element={
                      <RoleGuard
                        roles={['SUPER_ADMIN', 'STAFF', 'SECTION_MANAGER', 'DEPT_MANAGER', 'PKK_STAFF']}
                      >
                        <ReportsGovernanceHubPage active="signatures" />
                      </RoleGuard>
                    }
                  />

                  {/* 7. Arsip Dokumen (terpisah) */}
                  <Route
                    path="documents"
                    element={
                      <RoleGuard roles={['SUPER_ADMIN', 'STAFF', 'SECTION_MANAGER', 'DEPT_MANAGER']}>
                        <DocumentsPage />
                      </RoleGuard>
                    }
                  />

                  {/* 6. HR Assistant */}
                  <Route
                    path="assistant"
                    element={
                      <RoleGuard
                        roles={['SUPER_ADMIN', 'STAFF', 'SECTION_MANAGER', 'DEPT_MANAGER', 'PKK_STAFF']}
                      >
                        <AssistantPage />
                      </RoleGuard>
                    }
                  />

                  {/* 7. Pengaturan & Audit */}
                  <Route
                    path="settings"
                    element={
                      <RoleGuard
                        roles={['SUPER_ADMIN', 'STAFF', 'SECTION_MANAGER', 'DEPT_MANAGER', 'PKK_STAFF']}
                      >
                        <SystemAdminHubPage active="settings" />
                      </RoleGuard>
                    }
                  />
                  <Route
                    path="audit"
                    element={
                      <RoleGuard roles={['SUPER_ADMIN', 'SECTION_MANAGER', 'DEPT_MANAGER']}>
                        <SystemAdminHubPage active="audit" />
                      </RoleGuard>
                    }
                  />
                </Route>

                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
              </BrowserRouter>
            </AuthProvider>
          </SupplyHubProvider>
        </ToastProvider>
      </LanguageProvider>
    </ThemeProvider>
  );
}
