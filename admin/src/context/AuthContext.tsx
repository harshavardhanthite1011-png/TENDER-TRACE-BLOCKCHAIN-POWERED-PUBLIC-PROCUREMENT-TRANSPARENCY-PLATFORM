import React, { createContext, useContext, useState, useEffect } from 'react';
import { api, ADMIN_TOKEN_KEY, ADMIN_USER_KEY } from '../api/client';
import { isDesignatedSuperAdminUser } from '@tendertrace/shared';

export interface AdminUser {
  id: string;
  email: string;
  fullName: string;
  role: string;
  walletAddress?: string;
}

interface AuthContextType {
  user: AdminUser | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<AdminUser>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AdminUser | null>(null);
  const [token, setToken] = useState<string | null>(localStorage.getItem(ADMIN_TOKEN_KEY));
  const [isLoading, setIsLoading] = useState<boolean>(true);

  useEffect(() => {
    const restoreVerifiedSession = async () => {
      const savedToken = localStorage.getItem(ADMIN_TOKEN_KEY);
      if (!savedToken) {
        localStorage.removeItem(ADMIN_USER_KEY);
        setUser(null);
        setToken(null);
        setIsLoading(false);
        return;
      }

      try {
        // Server-side verification prevents client-side storage role tampering
        const res = await api.get('/auth/me');
        const verifiedUser: AdminUser | undefined = res.data?.data;
        if (!verifiedUser || !isDesignatedSuperAdminUser(verifiedUser)) {
          localStorage.removeItem(ADMIN_TOKEN_KEY);
          localStorage.removeItem(ADMIN_USER_KEY);
          setUser(null);
          setToken(null);
        } else {
          setUser(verifiedUser);
          setToken(savedToken);
          localStorage.setItem(ADMIN_USER_KEY, JSON.stringify(verifiedUser));
        }
      } catch {
        localStorage.removeItem(ADMIN_TOKEN_KEY);
        localStorage.removeItem(ADMIN_USER_KEY);
        setUser(null);
        setToken(null);
      } finally {
        setIsLoading(false);
      }
    };

    void restoreVerifiedSession();
  }, []);

  const login = async (email: string, password: string): Promise<AdminUser> => {
    setIsLoading(true);
    try {
      const res = await api.post('/auth/login', { email, password });
      const { user: userData, tokens } = res.data.data;

      if (!isDesignatedSuperAdminUser(userData)) {
        throw new Error(
          'Access denied: Only the single designated SUPER_ADMIN account may sign in to the Governance Portal.'
        );
      }

      setUser(userData);
      setToken(tokens.accessToken);
      localStorage.setItem(ADMIN_TOKEN_KEY, tokens.accessToken);
      localStorage.setItem(ADMIN_USER_KEY, JSON.stringify(userData));
      return userData;
    } finally {
      setIsLoading(false);
    }
  };

  const logout = () => {
    setUser(null);
    setToken(null);
    localStorage.removeItem(ADMIN_TOKEN_KEY);
    localStorage.removeItem(ADMIN_USER_KEY);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        isAuthenticated: !!user && !!token && isDesignatedSuperAdminUser(user),
        isLoading,
        login,
        logout,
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
