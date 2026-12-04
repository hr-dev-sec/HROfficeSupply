/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/layout/AppShell';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LanguageProvider } from './context/LanguageContext';
import { SupplyHubProvider } from './context/SupplyHubContext';
import { ThemeProvider } from './context/ThemeContext';
import { ToastProvider } from './context/ToastContext';
import { AssistantPage } from './pages/AssistantPage';
import { LandingPage } from './pages/LandingPage';
import { LoginPage } from './pages/LoginPage';
import {
  AssetsPkkHubPage,
  DashboardHubPage,
  DemandHubPage,
  InventoryOpsHubPage,
  ReportsGovernanceHubPage,
  SystemAdminHubPage,
} from './pages/ModuleHubs';
import { PublicRequestPage } from './pages/PublicRequestPage';
import { VerifyReportPage } from './pages/VerifyReportPage';
import type { UserRole } from './types';

const RoleGuard: React.FC<{ roles?: UserRole[]; children: React.ReactNode }> = ({
  roles,
  children,
}) => {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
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

                  {/* 1. Dashboard & Eksekutif */}
                  <Route path="dashboard" element={<DashboardHubPage active="dashboard" />} />
                  <Route path="executive-briefing" element={<DashboardHubPage active="executive" />} />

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
                      <RoleGuard roles={['SUPER_ADMIN', 'STAFF', 'SECTION_MANAGER', 'DEPT_MANAGER']}>
                        <AssetsPkkHubPage active="pkk" />
                      </RoleGuard>
                    }
                  />

                  {/* 4. Pengambilan & Forecast */}
                  <Route
                    path="requests"
                    element={
                      <RoleGuard roles={['SUPER_ADMIN', 'STAFF', 'SECTION_MANAGER', 'DEPT_MANAGER']}>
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

                  {/* 5. Laporan & Pengesahan */}
                  <Route path="reports" element={<ReportsGovernanceHubPage active="reports" />} />
                  <Route
                    path="signatures"
                    element={
                      <RoleGuard roles={['SUPER_ADMIN', 'STAFF', 'SECTION_MANAGER', 'DEPT_MANAGER']}>
                        <ReportsGovernanceHubPage active="signatures" />
                      </RoleGuard>
                    }
                  />
                  <Route
                    path="documents"
                    element={
                      <RoleGuard roles={['SUPER_ADMIN', 'STAFF', 'SECTION_MANAGER', 'DEPT_MANAGER']}>
                        <ReportsGovernanceHubPage active="documents" />
                      </RoleGuard>
                    }
                  />

                  {/* 6. HR Assistant */}
                  <Route
                    path="assistant"
                    element={
                      <RoleGuard roles={['SUPER_ADMIN', 'STAFF', 'SECTION_MANAGER', 'DEPT_MANAGER']}>
                        <AssistantPage />
                      </RoleGuard>
                    }
                  />

                  {/* 7. Pengaturan & Audit */}
                  <Route
                    path="settings"
                    element={
                      <RoleGuard roles={['SUPER_ADMIN', 'STAFF', 'SECTION_MANAGER', 'DEPT_MANAGER']}>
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
