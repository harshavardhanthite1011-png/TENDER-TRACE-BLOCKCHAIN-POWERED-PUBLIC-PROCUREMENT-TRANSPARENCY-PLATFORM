import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { Web3Provider } from './context/Web3Context';
import { Navbar } from './components/Navbar';
import { Footer } from './components/Footer';

// Pages
import { LandingPage } from './pages/LandingPage';
import { LoginPage } from './pages/LoginPage';
import { PublicTransparencyPage } from './pages/PublicTransparencyPage';
import { PublicProjectDetailPage } from './pages/PublicProjectDetailPage';
import { ContractDetailPage } from './pages/ContractDetailPage';
import { GovernmentDashboard } from './pages/GovernmentDashboard';
import { ContractorDashboard } from './pages/ContractorDashboard';
import { EngineerDashboard } from './pages/EngineerDashboard';
import { FinanceDashboard } from './pages/FinanceDashboard';
import { AuditorDashboard } from './pages/AuditorDashboard';

// Protected Route Component
const ProtectedRoute: React.FC<{ children: React.ReactNode; allowedRoles?: string[] }> = ({
  children,
  allowedRoles,
}) => {
  const { user, isAuthenticated, isLoading } = useAuth();

  if (isLoading) {
    return <div className="p-8 text-center text-xs text-slate-500">Checking credentials...</div>;
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  if (allowedRoles && user && !allowedRoles.includes(user.role)) {
    return <Navigate to="/transparency" replace />;
  }

  return <>{children}</>;
};

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Web3Provider>
          <div className="flex flex-col min-h-screen bg-slate-50 font-sans">
            <Navbar />
            <main className="flex-grow">
              <Routes>
                {/* Public Zero-Wallet Routes */}
                <Route path="/" element={<LandingPage />} />
                <Route path="/transparency" element={<PublicTransparencyPage />} />
                <Route path="/projects/:id" element={<PublicProjectDetailPage />} />
                <Route path="/login" element={<LoginPage />} />

                {/* Authenticated Contract Details & Milestone Oversight */}
                <Route
                  path="/contracts/:id"
                  element={
                    <ProtectedRoute
                      allowedRoles={[
                        'GOVERNMENT_ADMIN',
                        'DEPARTMENT_OFFICER',
                        'CONTRACTOR',
                        'ENGINEER',
                        'FINANCE_OFFICER',
                        'AUDITOR',
                      ]}
                    >
                      <ContractDetailPage />
                    </ProtectedRoute>
                  }
                />

                {/* Role Protected Dashboards */}
                <Route
                  path="/dashboard/admin"
                  element={
                    <ProtectedRoute allowedRoles={['GOVERNMENT_ADMIN']}>
                      <GovernmentDashboard />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/dashboard/government"
                  element={
                    <ProtectedRoute allowedRoles={['GOVERNMENT_ADMIN', 'DEPARTMENT_OFFICER']}>
                      <GovernmentDashboard />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/dashboard/contractor"
                  element={
                    <ProtectedRoute allowedRoles={['CONTRACTOR']}>
                      <ContractorDashboard />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/dashboard/engineer"
                  element={
                    <ProtectedRoute allowedRoles={['ENGINEER']}>
                      <EngineerDashboard />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/dashboard/finance"
                  element={
                    <ProtectedRoute allowedRoles={['FINANCE_OFFICER']}>
                      <FinanceDashboard />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/dashboard/auditor"
                  element={
                    <ProtectedRoute allowedRoles={['AUDITOR', 'GOVERNMENT_ADMIN']}>
                      <AuditorDashboard />
                    </ProtectedRoute>
                  }
                />

                {/* Catch-all Fallback */}
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </main>
            <Footer />
          </div>
        </Web3Provider>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
