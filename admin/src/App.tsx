import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { isDesignatedSuperAdminUser } from '@tendertrace/shared';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AdminHeader } from './components/AdminHeader';
import { LoginPage } from './pages/LoginPage';
import { SuperAdminPortalPage } from './pages/SuperAdminPortalPage';

const ProtectedSuperAdminRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, isAuthenticated, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-100 flex items-center justify-center text-xs text-slate-600">
        Verifying Super Admin session...
      </div>
    );
  }

  if (!isAuthenticated || !isDesignatedSuperAdminUser(user)) {
    return <Navigate to="/login" replace />;
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-100">
      <AdminHeader />
      <div className="flex-1">{children}</div>
    </div>
  );
};

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route
            path="/"
            element={
              <ProtectedSuperAdminRoute>
                <SuperAdminPortalPage />
              </ProtectedSuperAdminRoute>
            }
          />
          <Route
            path="/tenders/:id"
            element={
              <ProtectedSuperAdminRoute>
                <SuperAdminPortalPage />
              </ProtectedSuperAdminRoute>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
