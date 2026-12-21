import React, { createContext, useContext, useState, useEffect } from 'react';
import { api } from '../api/client';
import { UserRole } from '@tendertrace/shared';

export interface User {
  id: string;
  email: string;
  fullName: string;
  role: UserRole | string;
  walletAddress?: string;
  departmentId?: string;
  contractorId?: string;
}

interface AuthContextType {
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (email: string, password?: string) => Promise<User>;
  quickLoginAsRole: (role: UserRole | string) => Promise<void>;
  logout: () => void;
  updateUserWallet: (walletAddress: string) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// Preset demo accounts for all 7 roles for instant review and demonstration
export const DEMO_USERS: Record<string, { email: string; label: string; roleName: string }> = {
  [UserRole.GOVERNMENT_ADMIN]: {
    email: 'admin@tendertrace.gov.in',
    label: 'Dr. Rajesh Sharma (Govt Administrator)',
    roleName: 'Government Admin',
  },
  [UserRole.DEPARTMENT_OFFICER]: {
    email: 'officer@pwd.gov.in',
    label: 'Sunil Deshmukh (PWD Executive Engineer)',
    roleName: 'Department Officer',
  },
  [UserRole.CONTRACTOR]: {
    email: 'contact@apexinfra.com',
    label: 'Vikram Mehta (Apex Infra Projects)',
    roleName: 'Contractor 1 (Apex Infra)',
  },
  CONTRACTOR_2: {
    email: 'contact@bharatinfra.com',
    label: 'Suresh Nair (Bharat Infrastructure Consortium)',
    roleName: 'Contractor 2 (Bharat Infra)',
  },
  [UserRole.ENGINEER]: {
    email: 'engineer@inspections.gov.in',
    label: 'Er. Priya Kulkarni (Quality Inspector)',
    roleName: 'Authorized Engineer',
  },
  [UserRole.FINANCE_OFFICER]: {
    email: 'finance@treasury.gov.in',
    label: 'Anand Verma (Chief Accounts Officer)',
    roleName: 'Finance Approver 1',
  },
  FINANCE_OFFICER_2: {
    email: 'finance2@treasury.gov.in',
    label: 'Kavita Iyer (Deputy Finance Director)',
    roleName: 'Finance Approver 2',
  },
  [UserRole.AUDITOR]: {
    email: 'auditor@cag.gov.in',
    label: 'Meenakshi Sundaram (CAG Auditor)',
    roleName: 'Independent Auditor',
  },
  [UserRole.PUBLIC]: {
    email: 'citizen@mumbai.org',
    label: 'Aarav Patel (Citizen Advocate)',
    roleName: 'Public Citizen',
  },
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(localStorage.getItem('tendertrace_token'));
  const [isLoading, setIsLoading] = useState<boolean>(true);

  useEffect(() => {
    const savedUser = localStorage.getItem('tendertrace_user');
    if (savedUser && token) {
      try {
        setUser(JSON.parse(savedUser));
      } catch {
        localStorage.removeItem('tendertrace_user');
      }
    }
    setIsLoading(false);
  }, [token]);

  const login = async (email: string, password = 'Password@123'): Promise<User> => {
    setIsLoading(true);
    try {
      const res = await api.post('/auth/login', { email, password });
      const { user: userData, tokens } = res.data.data;
      setUser(userData);
      setToken(tokens.accessToken);
      localStorage.setItem('tendertrace_token', tokens.accessToken);
      localStorage.setItem('tendertrace_user', JSON.stringify(userData));
      return userData;
    } finally {
      setIsLoading(false);
    }
  };

  const quickLoginAsRole = async (role: UserRole | string) => {
    const demo = DEMO_USERS[role];
    if (demo) {
      await login(demo.email, 'Password@123');
    }
  };

  const logout = () => {
    setUser(null);
    setToken(null);
    localStorage.removeItem('tendertrace_token');
    localStorage.removeItem('tendertrace_user');
  };

  const updateUserWallet = (walletAddress: string) => {
    if (user) {
      const updated = { ...user, walletAddress };
      setUser(updated);
      localStorage.setItem('tendertrace_user', JSON.stringify(updated));
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        isAuthenticated: !!user && !!token,
        isLoading,
        login,
        quickLoginAsRole,
        logout,
        updateUserWallet,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
