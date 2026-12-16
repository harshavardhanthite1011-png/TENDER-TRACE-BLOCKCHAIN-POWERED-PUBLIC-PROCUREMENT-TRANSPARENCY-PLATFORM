import React from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { ShieldAlert, ExternalLink, LogOut, Lock } from 'lucide-react';

export const AdminHeader: React.FC = () => {
  const { user, logout } = useAuth();
  const publicPortalUrl = import.meta.env.VITE_PUBLIC_PORTAL_URL || 'http://localhost:5173';

  return (
    <header className="sticky top-0 z-50 bg-slate-950 border-b border-slate-800 text-white shadow-sm">
      <div className="px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
        <div className="flex items-center space-x-3">
          <Link to="/" className="flex items-center space-x-2.5 group">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-tr from-teal-600 to-brand-700 flex items-center justify-center shadow">
              <ShieldAlert className="w-4 h-4 text-white" />
            </div>
            <div>
              <div className="text-sm font-extrabold tracking-tight text-white flex items-center space-x-1.5">
                <span>TenderTrace</span>
                <span className="text-teal-400">Admin</span>
              </div>
              <div className="text-[10px] text-slate-400">
                Sepolia (Chain ID 11155111) • Governance & Oversight Console
              </div>
            </div>
          </Link>
        </div>

        <div className="flex items-center space-x-3">
          <span className="hidden md:inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-full bg-slate-900 border border-slate-700 text-[11px] font-medium text-teal-300">
            <Lock className="w-3 h-3" />
            <span>SUPER_ADMIN Enforced</span>
          </span>

          <a
            href={publicPortalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="hidden sm:inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-medium text-slate-200 transition-colors"
          >
            <span>Public Frontend</span>
            <ExternalLink className="w-3 h-3 text-slate-400" />
          </a>

          {user && (
            <div className="flex items-center space-x-2.5 pl-3 border-l border-slate-800">
              <div className="text-right hidden sm:block">
                <div className="text-xs font-semibold text-white leading-tight">{user.fullName}</div>
                <div className="text-[10px] text-teal-400 font-mono">{user.email}</div>
              </div>
              <button
                onClick={logout}
                className="inline-flex items-center space-x-1 px-2.5 py-1.5 rounded-lg bg-rose-950/50 hover:bg-rose-900/70 border border-rose-800/60 text-rose-300 text-xs font-semibold transition-colors"
                title="Sign Out"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
