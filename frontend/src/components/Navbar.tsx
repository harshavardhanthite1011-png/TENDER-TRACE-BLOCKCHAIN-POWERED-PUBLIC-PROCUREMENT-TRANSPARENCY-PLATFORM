import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth, DEMO_USERS } from '../context/AuthContext';
import { useWeb3 } from '../context/Web3Context';
import { ShieldCheck, Wallet, LogOut, Search, UserCheck, Menu, X, Globe, AlertTriangle } from 'lucide-react';
import { truncateHash } from '@tendertrace/shared';

export const Navbar: React.FC = () => {
  const { user, isAuthenticated, logout, quickLoginAsRole } = useAuth();
  const {
    account,
    connectWallet,
    disconnectWallet,
    isConnected,
    isSupportedNetwork,
    isSepolia,
    chainName,
    switchToSepolia,
  } = useWeb3();
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const [roleDropdownOpen, setRoleDropdownOpen] = React.useState(false);
  const [walletDropdownOpen, setWalletDropdownOpen] = React.useState(false);
  const navigate = useNavigate();

  const adminPortalUrl = import.meta.env.VITE_ADMIN_URL || 'http://localhost:5174';

  const getDashboardRoute = () => {
    if (!user) return '/login';
    switch (user.role) {
      case 'GOVERNMENT_ADMIN':
        return '/dashboard/admin';
      case 'DEPARTMENT_OFFICER':
        return '/dashboard/government';
      case 'CONTRACTOR':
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

  return (
    <header className="sticky top-0 z-50 bg-slate-900 border-b border-slate-800 text-white shadow-sm">
      {/* Top Govt Bar */}
      <div className="bg-slate-950 py-1 px-4 text-xs text-slate-400 flex justify-between items-center border-b border-slate-800/60">
        <div className="flex items-center space-x-2">
          <span className="inline-block w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
          <span>National Public Procurement Transparency Infrastructure (Ethereum Sepolia • Chain ID 11155111)</span>
        </div>
        <div className="flex items-center space-x-4">
          <span className="hidden sm:inline">IST: {new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}</span>
          <span className="text-emerald-400 font-medium">Tamper-Evident Ledger Active</span>
        </div>
      </div>

      {/* Main Navigation Bar */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          {/* Brand Logo & Tagline */}
          <Link to="/" className="flex items-center space-x-3 group">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-brand-800 to-accent-600 flex items-center justify-center shadow-md">
              <ShieldCheck className="w-6 h-6 text-white" />
            </div>
            <div>
              <div className="text-xl font-bold tracking-tight text-white flex items-center space-x-1.5">
                <span>Tender</span>
                <span className="text-accent-500 font-extrabold">Trace</span>
              </div>
              <div className="text-[10px] text-slate-400 font-normal tracking-wide">
                Every Rupee. Every Milestone. Traceable.
              </div>
            </div>
          </Link>

          {/* Desktop Nav Links */}
          <nav className="hidden md:flex items-center space-x-1">
            <Link
              to="/transparency"
              className="px-3.5 py-2 text-sm font-medium text-slate-200 hover:text-white hover:bg-slate-800/80 rounded-lg transition-colors flex items-center space-x-1.5"
            >
              <Search className="w-4 h-4 text-accent-400" />
              <span>Public Transparency</span>
            </Link>

            {isAuthenticated && (
              user?.role === 'SUPER_ADMIN' ? (
                <a
                  href={adminPortalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3.5 py-2 text-sm font-medium text-teal-300 hover:text-white hover:bg-slate-800/80 rounded-lg transition-colors"
                >
                  Super Admin Portal ↗
                </a>
              ) : (
                <Link
                  to={getDashboardRoute()}
                  className="px-3.5 py-2 text-sm font-medium text-slate-200 hover:text-white hover:bg-slate-800/80 rounded-lg transition-colors"
                >
                  Role Dashboard
                </Link>
              )
            )}

            {/* Quick Demo Role Switcher Dropdown */}
            <div className="relative">
              <button
                onClick={() => setRoleDropdownOpen(!roleDropdownOpen)}
                className="px-3 py-1.5 text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg border border-slate-700 flex items-center space-x-1.5 transition-colors"
                title="Switch role for demonstration"
              >
                <UserCheck className="w-3.5 h-3.5 text-emerald-400" />
                <span>Switch Role ({user ? user.role.replace('_', ' ') : 'Select'})</span>
              </button>

              {roleDropdownOpen && (
                <div className="absolute right-0 mt-2 w-64 bg-slate-800 border border-slate-700 rounded-xl shadow-xl py-2 z-50">
                  <div className="px-3 py-1.5 text-[10px] font-bold text-slate-400 uppercase tracking-wider border-b border-slate-700">
                    Switch Active Persona (Instant Demo)
                  </div>
                  {Object.entries(DEMO_USERS).map(([roleKey, data]) => {
                    const targetRoute =
                      roleKey === 'FINANCE_OFFICER_2'
                        ? '/dashboard/finance'
                        : roleKey === 'CONTRACTOR_2'
                        ? '/dashboard/contractor'
                        : undefined;
                    return (
                    <button
                      key={roleKey}
                      onClick={async () => {
                        await quickLoginAsRole(roleKey);
                        setRoleDropdownOpen(false);
                        if (targetRoute) {
                          navigate(targetRoute);
                        } else {
                          const nextRoute =
                            roleKey === 'GOVERNMENT_ADMIN'
                              ? '/dashboard/admin'
                              : roleKey === 'DEPARTMENT_OFFICER'
                              ? '/dashboard/government'
                              : roleKey === 'CONTRACTOR'
                              ? '/dashboard/contractor'
                              : roleKey === 'ENGINEER'
                              ? '/dashboard/engineer'
                              : roleKey === 'FINANCE_OFFICER'
                              ? '/dashboard/finance'
                              : roleKey === 'AUDITOR'
                              ? '/dashboard/auditor'
                              : '/transparency';
                          navigate(nextRoute);
                        }
                      }}
                      className={`w-full text-left px-3.5 py-2 text-xs hover:bg-slate-700/80 flex flex-col transition-colors ${
                        user?.email === data.email ? 'bg-brand-900/40 text-emerald-400 font-semibold' : 'text-slate-200'
                      }`}
                    >
                      <span>{data.roleName}</span>
                      <span className="text-[10px] text-slate-400 truncate">{data.label}</span>
                    </button>
                    );
                  })}
                </div>
              )}
            </div>
          </nav>

          {/* Action Area: Wallet & Auth */}
          <div className="hidden md:flex items-center space-x-3">
            {/* MetaMask Wallet Connect & Network Switcher */}
            {isConnected ? (
              <div className="relative">
                <div className="flex items-center space-x-1.5">
                  {!isSupportedNetwork ? (
                    <button
                      onClick={switchToSepolia}
                      className="px-2.5 py-1 rounded-lg text-xs font-medium bg-amber-950/60 border border-amber-600 text-amber-300 hover:bg-amber-900/60 flex items-center space-x-1 transition-colors"
                      title="Wrong network detected. Click to switch to Ethereum Sepolia (Chain ID 11155111)"
                    >
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                      <span>Wrong Network • Switch to Sepolia</span>
                    </button>
                  ) : (
                    <span className="px-2 py-1 rounded-md text-[10px] font-mono font-medium border flex items-center space-x-1 bg-blue-950/50 border-blue-700 text-blue-300">
                      <span className="w-1.5 h-1.5 rounded-full bg-blue-400"></span>
                      <span>Sepolia (11155111)</span>
                    </span>
                  )}

                  <button
                    onClick={() => setWalletDropdownOpen(!walletDropdownOpen)}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-mono font-medium bg-emerald-950/60 border border-emerald-700 text-emerald-300 hover:bg-emerald-900/60 flex items-center space-x-1.5 transition-colors"
                    title="Connected MetaMask Wallet"
                  >
                    <Wallet className="w-3.5 h-3.5 text-accent-400" />
                    <span>{truncateHash(account)}</span>
                  </button>
                </div>

                {walletDropdownOpen && (
                  <div className="absolute right-0 mt-2 w-56 bg-slate-900 border border-slate-700 rounded-xl shadow-2xl py-2 z-50 text-xs text-slate-200">
                    <div className="px-3 py-1.5 border-b border-slate-800">
                      <div className="text-[10px] text-slate-400 uppercase font-semibold">Active Account</div>
                      <div className="font-mono text-[11px] text-emerald-400 truncate mt-0.5">{account}</div>
                    </div>
                    <div className="px-3 py-1.5 border-b border-slate-800 flex items-center justify-between">
                      <span className="text-[10px] text-slate-400">Network</span>
                      <span className="text-[11px] font-semibold text-white">{chainName}</span>
                    </div>
                    {!isSepolia && (
                      <button
                        onClick={() => {
                          switchToSepolia();
                          setWalletDropdownOpen(false);
                        }}
                        className="w-full text-left px-3 py-2 text-xs text-blue-400 hover:bg-slate-800 flex items-center space-x-1.5"
                      >
                        <Globe className="w-3.5 h-3.5" />
                        <span>Switch to Ethereum Sepolia (11155111)</span>
                      </button>
                    )}
                    <button
                      onClick={() => {
                        disconnectWallet();
                        setWalletDropdownOpen(false);
                      }}
                      className="w-full text-left px-3 py-2 text-xs text-rose-400 hover:bg-slate-800 flex items-center space-x-1.5"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>Disconnect Wallet</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <button
                onClick={connectWallet}
                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 flex items-center space-x-1.5 transition-colors"
              >
                <Wallet className="w-3.5 h-3.5 text-accent-400" />
                <span>Connect Wallet</span>
              </button>
            )}

            {isAuthenticated ? (
              <div className="flex items-center space-x-2 pl-2 border-l border-slate-800">
                <div className="text-right">
                  <div className="text-xs font-semibold text-white leading-tight truncate max-w-[130px]">
                    {user?.fullName}
                  </div>
                  <div className="text-[10px] text-accent-400 font-mono">
                    {user?.role}
                  </div>
                </div>
                <button
                  onClick={logout}
                  className="p-1.5 text-slate-400 hover:text-rose-400 hover:bg-slate-800 rounded-lg transition-colors"
                  title="Sign Out"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <Link
                to="/login"
                className="px-4 py-2 text-xs font-semibold bg-brand-600 hover:bg-brand-700 text-white rounded-lg shadow-sm transition-colors"
              >
                Sign In
              </Link>
            )}
          </div>

          {/* Mobile menu button */}
          <div className="flex md:hidden">
            <button
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="p-2 text-slate-400 hover:text-white rounded-lg"
            >
              {mobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
            </button>
          </div>
        </div>
      </div>

      {/* Mobile Menu Dropdown */}
      {mobileMenuOpen && (
        <div className="md:hidden bg-slate-900 border-b border-slate-800 px-4 pt-2 pb-4 space-y-2">
          <Link
            to="/transparency"
            onClick={() => setMobileMenuOpen(false)}
            className="block px-3 py-2 text-sm font-medium text-slate-200 hover:bg-slate-800 rounded-lg"
          >
            Public Transparency Portal
          </Link>
          {isAuthenticated && (
            user?.role === 'SUPER_ADMIN' ? (
              <a
                href={adminPortalUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setMobileMenuOpen(false)}
                className="block px-3 py-2 text-sm font-medium text-teal-300 hover:bg-slate-800 rounded-lg"
              >
                Super Admin Portal ↗
              </a>
            ) : (
              <Link
                to={getDashboardRoute()}
                onClick={() => setMobileMenuOpen(false)}
                className="block px-3 py-2 text-sm font-medium text-slate-200 hover:bg-slate-800 rounded-lg"
              >
                Dashboard
              </Link>
            )
          )}
          <div className="pt-2 border-t border-slate-800 flex justify-between items-center">
            {isAuthenticated ? (
              <button
                onClick={() => {
                  logout();
                  setMobileMenuOpen(false);
                }}
                className="text-xs text-rose-400 font-medium"
              >
                Sign Out ({user?.fullName})
              </button>
            ) : (
              <Link
                to="/login"
                onClick={() => setMobileMenuOpen(false)}
                className="text-xs bg-brand-600 text-white px-3 py-1.5 rounded-lg"
              >
                Sign In
              </Link>
            )}
            {isConnected ? (
              <button
                onClick={disconnectWallet}
                className="text-xs bg-emerald-950/60 text-emerald-300 px-3 py-1.5 rounded-lg border border-emerald-700"
                title="Click to disconnect"
              >
                Disconnect ({truncateHash(account)})
              </button>
            ) : (
              <button
                onClick={connectWallet}
                className="text-xs bg-slate-800 text-slate-300 px-3 py-1.5 rounded-lg border border-slate-700"
              >
                Connect Wallet
              </button>
            )}
          </div>
        </div>
      )}
    </header>
  );
};
