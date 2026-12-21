import React, { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth, DEMO_USERS } from '../context/AuthContext';
import { ShieldCheck, Lock, Mail, Eye, EyeOff, UserCheck, AlertCircle } from 'lucide-react';
import { UserRole } from '@tendertrace/shared';

export const LoginPage: React.FC = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('Password@123');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const { login, quickLoginAsRole } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const routeForRole = (role: string) => {
    switch (role) {
      case 'GOVERNMENT_ADMIN':
        return '/dashboard/admin';
      case 'DEPARTMENT_OFFICER':
        return '/dashboard/government';
      case 'CONTRACTOR':
      case 'CONTRACTOR_2':
        return '/dashboard/contractor';
      case 'ENGINEER':
        return '/dashboard/engineer';
      case 'FINANCE_OFFICER':
      case 'FINANCE_OFFICER_2':
        return '/dashboard/finance';
      case 'AUDITOR':
        return '/dashboard/auditor';
      default:
        return '/transparency';
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const loggedInUser = await login(email, password);
      if (loggedInUser.role === 'SUPER_ADMIN') {
        const adminPortalUrl = import.meta.env.VITE_ADMIN_URL || 'http://localhost:5174';
        window.location.href = adminPortalUrl;
        return;
      }
      navigate(routeForRole(loggedInUser.role));
    } catch (err: any) {
      setError(err.response?.data?.error || 'Authentication failed. Please verify your credentials.');
    } finally {
      setLoading(false);
    }
  };

  const handleQuickRoleSelect = async (role: UserRole | string) => {
    setError(null);
    setLoading(true);
    try {
      await quickLoginAsRole(role);
      navigate(routeForRole(role));
    } catch (err: any) {
      setError(err.response?.data?.error || 'Quick login failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="max-w-md w-full space-y-6">
        {/* Header Branding */}
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-brand-900 to-accent-600 flex items-center justify-center mx-auto shadow-md">
            <ShieldCheck className="w-7 h-7 text-white" />
          </div>
          <h2 className="text-2xl font-bold text-slate-900">Sign in to TenderTrace</h2>
          <p className="text-xs text-slate-500">
            Secure administrative and public procurement transparency portal
          </p>
        </div>

        {searchParams.get('expired') && (
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-800 text-xs flex items-center space-x-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>Your session has expired. Please sign in again.</span>
          </div>
        )}

        {error && (
          <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs flex items-center space-x-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Quick Demo Role Selector Panel */}
        <div className="bg-slate-100 p-4 rounded-2xl border border-slate-200 space-y-2.5">
          <div className="flex items-center space-x-1.5 text-xs font-bold text-slate-700">
            <UserCheck className="w-4 h-4 text-emerald-600" />
            <span>Instant Role Demonstration (1-Click Login)</span>
          </div>
          <p className="text-[11px] text-slate-500 leading-normal">
            Select any registered participant persona to inspect their tailored governance workflow:
          </p>
          <div className="grid grid-cols-2 gap-2 pt-1">
            {Object.entries(DEMO_USERS).map(([roleKey, data]) => (
              <button
                key={roleKey}
                onClick={() => handleQuickRoleSelect(roleKey)}
                disabled={loading}
                className="px-2.5 py-1.5 rounded-lg text-left bg-white hover:bg-slate-50 border border-slate-200/80 shadow-sm transition-all text-[11px] flex flex-col group hover:border-brand-500"
              >
                <span className="font-semibold text-slate-800 group-hover:text-brand-700 truncate">
                  {data.roleName}
                </span>
                <span className="text-[9px] text-slate-400 truncate">{data.email}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Standard Credentials Form */}
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Official Email Address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  placeholder="e.g. officer@pwd.gov.in"
                  className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-xl focus:ring-2 focus:ring-brand-500 focus:border-brand-500 outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  className="w-full pl-9 pr-10 py-2 text-xs border border-slate-300 rounded-xl focus:ring-2 focus:ring-brand-500 focus:border-brand-500 outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 rounded-xl text-xs font-semibold bg-brand-800 hover:bg-brand-900 text-white transition-colors shadow-sm disabled:opacity-50"
            >
              {loading ? 'Authenticating...' : 'Sign In with Credentials'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
