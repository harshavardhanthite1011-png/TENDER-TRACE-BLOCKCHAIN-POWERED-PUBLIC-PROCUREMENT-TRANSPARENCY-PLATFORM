import React, { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { DESIGNATED_SUPER_ADMIN_EMAIL } from '@tendertrace/shared';
import { ShieldAlert, Lock, Mail, Eye, EyeOff, AlertCircle, ExternalLink } from 'lucide-react';

export const LoginPage: React.FC = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const { login } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const publicPortalUrl = import.meta.env.VITE_PUBLIC_PORTAL_URL || 'http://localhost:5173';

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const normalizedEmail = email.trim().toLowerCase();
    if (normalizedEmail !== DESIGNATED_SUPER_ADMIN_EMAIL) {
      setError(
        `Access denied: Only the single designated Super Admin account (${DESIGNATED_SUPER_ADMIN_EMAIL}) can sign in to the Governance Portal.`
      );
      return;
    }
    setLoading(true);

    try {
      await login(normalizedEmail, password);
      navigate('/', { replace: true });
    } catch (err: any) {
      setError(
        err.response?.data?.error ||
          err.message ||
          'Authentication failed. Verify your Super Admin credentials.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
      <div className="max-w-md w-full space-y-6">
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-teal-600 to-brand-700 flex items-center justify-center mx-auto shadow-lg">
            <ShieldAlert className="w-7 h-7 text-white" />
          </div>
          <h1 className="text-2xl font-bold text-white">TenderTrace Governance Console</h1>
          <p className="text-xs text-slate-400">
            Restricted Super Admin & PostgreSQL Oversight Portal
          </p>
        </div>

        {searchParams.get('expired') && (
          <div className="p-3 bg-amber-950/60 border border-amber-700 rounded-xl text-amber-200 text-xs flex items-center space-x-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0 text-amber-400" />
            <span>Your Super Admin session expired. Please authenticate again.</span>
          </div>
        )}

        {error && (
          <div className="p-3 bg-rose-950/60 border border-rose-700 rounded-xl text-rose-200 text-xs flex items-center space-x-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0 text-rose-400" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleLogin} className="bg-slate-900 p-6 rounded-2xl border border-slate-800 shadow-xl space-y-4">
          <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-[11px] text-slate-300 flex items-start space-x-2">
            <Lock className="w-4 h-4 text-teal-400 flex-shrink-0 mt-0.5" />
            <span>
              Server-side RBAC restricts this portal strictly to verified <strong className="text-teal-300">SUPER_ADMIN</strong> accounts provisioned via bootstrap CLI.
            </span>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-200 block">Super Admin Email</label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={DESIGNATED_SUPER_ADMIN_EMAIL}
                className="w-full pl-9 pr-3 py-2 text-xs text-white bg-slate-950 border border-slate-700 rounded-xl focus:ring-2 focus:ring-teal-500 focus:border-teal-500 outline-none placeholder-slate-500"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-200 block">Password</label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
              <input
                type={showPassword ? 'text' : 'password'}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter Super Admin password"
                className="w-full pl-9 pr-9 py-2 text-xs text-white bg-slate-950 border border-slate-700 rounded-xl focus:ring-2 focus:ring-teal-500 focus:border-teal-500 outline-none placeholder-slate-500"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-200"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-white text-xs font-bold rounded-xl shadow transition-colors"
          >
            {loading ? 'Verifying Credentials...' : 'Sign In to Governance Portal'}
          </button>
        </form>

        <div className="text-center">
          <a
            href={publicPortalUrl}
            className="inline-flex items-center space-x-1.5 text-xs text-slate-400 hover:text-teal-300 transition-colors"
          >
            <span>Return to TenderTrace Public Application</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>
    </div>
  );
};
