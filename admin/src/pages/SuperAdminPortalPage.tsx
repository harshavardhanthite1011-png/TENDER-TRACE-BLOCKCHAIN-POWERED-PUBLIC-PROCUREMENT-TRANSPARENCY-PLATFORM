import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../api/client';
import { StatusBadge } from '../components/StatusBadge';
import { BlockchainTxBadge } from '../components/BlockchainTxBadge';
import { Modal } from '../components/Modal';
import { SEPOLIA_EXPLORER_BASE_URL, formatPaiseToINR } from '@tendertrace/shared';
import {
  ShieldAlert,
  ShieldCheck,
  LayoutDashboard,
  FileCheck2,
  Database,
  Users,
  ScrollText,
  Search,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  PauseCircle,
  Ban,
  Archive,
  Trash2,
  Download,
  Eye,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Flag,
  Lock,
  ExternalLink,
  Loader2,
  UserX,
  UserCheck,
  Menu,
  X,
} from 'lucide-react';

type PortalTab = 'overview' | 'tenders' | 'database' | 'users' | 'audit';

const DB_ENTITIES = [
  { key: 'users', label: 'Users' },
  { key: 'departments', label: 'Departments' },
  { key: 'contractors', label: 'Contractors' },
  { key: 'tenders', label: 'Tenders' },
  { key: 'bids', label: 'Bids' },
  { key: 'projects', label: 'Projects' },
  { key: 'milestones', label: 'Milestones' },
  { key: 'evidence', label: 'Evidence' },
  { key: 'payments', label: 'Payments' },
  { key: 'approvals', label: 'Finance Approvals' },
  { key: 'auditLogs', label: 'Audit Logs' },
] as const;

type CriticalActionKind =
  | 'REJECT'
  | 'SUSPEND'
  | 'CANCEL'
  | 'ARCHIVE'
  | 'FLAG_SUSPICIOUS'
  | 'CLEAR_SUSPICIOUS'
  | 'HARD_DELETE'
  | 'SUSPEND_USER'
  | 'REINSTATE_USER';

interface ActionModalState {
  open: boolean;
  kind: CriticalActionKind;
  targetId: string;
  targetLabel: string;
  requirePassword: boolean;
  requireReason: boolean;
}

export const SuperAdminPortalPage: React.FC = () => {
  const { id: routeTenderId } = useParams<{ id?: string }>();
  const navigate = useNavigate();

  const [activeTab, setActiveTab] = useState<PortalTab>(routeTenderId ? 'tenders' : 'overview');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Overview state
  const [overview, setOverview] = useState<any>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);

  // Tender queue state
  const [tenders, setTenders] = useState<any[]>([]);
  const [tenderTotal, setTenderTotal] = useState(0);
  const [tenderPage, setTenderPage] = useState(1);
  const [tenderTotalPages, setTenderTotalPages] = useState(1);
  const [tenderSearch, setTenderSearch] = useState('');
  const [tenderFilter, setTenderFilter] = useState('ALL');
  const [tendersLoading, setTendersLoading] = useState(false);
  const [syncingChain, setSyncingChain] = useState(false);

  // Selected tender detail state
  const [selectedTender, setSelectedTender] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // User oversight state
  const [users, setUsers] = useState<any[]>([]);
  const [userTotal, setUserTotal] = useState(0);
  const [userPage, setUserPage] = useState(1);
  const [userTotalPages, setUserTotalPages] = useState(1);
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState('ALL');
  const [userStatusFilter, setUserStatusFilter] = useState('ALL');
  const [usersLoading, setUsersLoading] = useState(false);

  // Database oversight state
  const [dbEntity, setDbEntity] = useState<string>('tenders');
  const [dbRows, setDbRows] = useState<any[]>([]);
  const [dbTotal, setDbTotal] = useState(0);
  const [dbPage, setDbPage] = useState(1);
  const [dbTotalPages, setDbTotalPages] = useState(1);
  const [dbSearch, setDbSearch] = useState('');
  const [dbStatus, setDbStatus] = useState('ALL');
  const [dbDateFrom, setDbDateFrom] = useState('');
  const [dbDateTo, setDbDateTo] = useState('');
  const [dbLoading, setDbLoading] = useState(false);
  const [dbExporting, setDbExporting] = useState(false);
  const [dbDetailRecord, setDbDetailRecord] = useState<any>(null);

  // Audit logs state
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditPage, setAuditPage] = useState(1);
  const [auditTotalPages, setAuditTotalPages] = useState(1);
  const [auditSearch, setAuditSearch] = useState('');
  const [auditResourceFilter, setAuditResourceFilter] = useState('ALL');
  const [auditLoading, setAuditLoading] = useState(false);

  // Confirmation + re-authentication modal state
  const [actionModal, setActionModal] = useState<ActionModalState | null>(null);
  const [actionReason, setActionReason] = useState('');
  const [actionPassword, setActionPassword] = useState('');
  const [actionSubmitting, setActionSubmitting] = useState(false);

  const notify = (type: 'success' | 'error', message: string) => {
    setBanner({ type, message });
    setTimeout(() => {
      setBanner((prev) => (prev?.message === message ? null : prev));
    }, 6000);
  };

  const fetchOverview = useCallback(async () => {
    setOverviewLoading(true);
    try {
      const res = await api.get('/super-admin/overview');
      if (res.data.success) setOverview(res.data.data);
    } catch (err: any) {
      notify('error', err.response?.data?.error || 'Failed to load governance overview.');
    } finally {
      setOverviewLoading(false);
    }
  }, []);

  const fetchTenders = useCallback(async () => {
    setTendersLoading(true);
    try {
      const res = await api.get('/super-admin/tenders', {
        params: {
          search: tenderSearch || undefined,
          filter: tenderFilter,
          page: tenderPage,
          limit: 12,
        },
      });
      if (res.data.success) {
        setTenders(res.data.records);
        setTenderTotal(res.data.total);
        setTenderTotalPages(res.data.totalPages);
      }
    } catch (err: any) {
      notify('error', err.response?.data?.error || 'Failed to load tender verification queue.');
    } finally {
      setTendersLoading(false);
    }
  }, [tenderSearch, tenderFilter, tenderPage]);

  const handleSyncFromBlockchain = async () => {
    setSyncingChain(true);
    try {
      const res = await api.post('/super-admin/tenders/sync', {});
      notify('success', res.data?.message || 'Synchronized confirmed on-chain tenders.');
      await Promise.all([fetchTenders(), fetchOverview()]);
    } catch (err: any) {
      notify('error', err.response?.data?.error || 'Failed to synchronize on-chain tenders.');
    } finally {
      setSyncingChain(false);
    }
  };

  const fetchTenderDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    try {
      const res = await api.get(`/super-admin/tenders/${id}`);
      if (res.data.success) {
        setSelectedTender(res.data.data);
      }
    } catch (err: any) {
      notify('error', err.response?.data?.error || 'Failed to inspect tender details.');
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const fetchUsers = useCallback(async () => {
    setUsersLoading(true);
    try {
      const res = await api.get('/super-admin/users', {
        params: {
          search: userSearch || undefined,
          role: userRoleFilter,
          status: userStatusFilter,
          page: userPage,
          limit: 15,
        },
      });
      if (res.data.success) {
        setUsers(res.data.records);
        setUserTotal(res.data.total);
        setUserTotalPages(res.data.totalPages);
      }
    } catch (err: any) {
      notify('error', err.response?.data?.error || 'Failed to load user oversight records.');
    } finally {
      setUsersLoading(false);
    }
  }, [userSearch, userRoleFilter, userStatusFilter, userPage]);

  const fetchDatabaseEntity = useCallback(async () => {
    setDbLoading(true);
    try {
      const res = await api.get(`/super-admin/database/${dbEntity}`, {
        params: {
          search: dbSearch || undefined,
          status: dbStatus !== 'ALL' ? dbStatus : undefined,
          dateFrom: dbDateFrom || undefined,
          dateTo: dbDateTo || undefined,
          page: dbPage,
          limit: 15,
        },
      });
      if (res.data.success) {
        setDbRows(res.data.records);
        setDbTotal(res.data.total);
        setDbTotalPages(res.data.totalPages);
      }
    } catch (err: any) {
      notify('error', err.response?.data?.error || `Failed to load ${dbEntity} table.`);
    } finally {
      setDbLoading(false);
    }
  }, [dbEntity, dbSearch, dbStatus, dbDateFrom, dbDateTo, dbPage]);

  const fetchAuditLogs = useCallback(async () => {
    setAuditLoading(true);
    try {
      const res = await api.get('/super-admin/audit-logs', {
        params: {
          search: auditSearch || undefined,
          resourceType: auditResourceFilter,
          page: auditPage,
          limit: 20,
        },
      });
      if (res.data.success) {
        setAuditLogs(res.data.records);
        setAuditTotal(res.data.total);
        setAuditTotalPages(res.data.totalPages);
      }
    } catch (err: any) {
      notify('error', err.response?.data?.error || 'Failed to load audit logs.');
    } finally {
      setAuditLoading(false);
    }
  }, [auditSearch, auditResourceFilter, auditPage]);

  useEffect(() => {
    if (routeTenderId) {
      setActiveTab('tenders');
      fetchTenderDetail(routeTenderId);
    } else {
      setSelectedTender(null);
    }
  }, [routeTenderId, fetchTenderDetail]);

  useEffect(() => {
    if (activeTab === 'overview') fetchOverview();
    if (activeTab === 'tenders' && !routeTenderId) fetchTenders();
    if (activeTab === 'users') fetchUsers();
    if (activeTab === 'database') fetchDatabaseEntity();
    if (activeTab === 'audit') fetchAuditLogs();
  }, [activeTab, routeTenderId, fetchOverview, fetchTenders, fetchUsers, fetchDatabaseEntity, fetchAuditLogs]);

  const handleQuickApprove = async (tender: any) => {
    try {
      const res = await api.post(`/super-admin/tenders/${tender.id}/approve`, {
        reason: 'Verified against department and blockchain records.',
      });
      notify('success', res.data.message || 'Tender verified successfully.');
      if (selectedTender?.id === tender.id) await fetchTenderDetail(tender.id);
      await fetchTenders();
      await fetchOverview();
    } catch (err: any) {
      notify('error', err.response?.data?.error || 'Failed to approve tender.');
    }
  };

  const openActionModal = (config: Omit<ActionModalState, 'open'>) => {
    setActionReason('');
    setActionPassword('');
    setActionModal({ ...config, open: true });
  };

  const handleConfirmCriticalAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionModal) return;
    setActionSubmitting(true);
    try {
      const { kind, targetId } = actionModal;
      let res;
      if (kind === 'REJECT') {
        res = await api.post(`/super-admin/tenders/${targetId}/reject`, { reason: actionReason });
      } else if (kind === 'SUSPEND') {
        res = await api.post(`/super-admin/tenders/${targetId}/suspend`, { reason: actionReason });
      } else if (kind === 'CANCEL') {
        res = await api.post(`/super-admin/tenders/${targetId}/cancel`, {
          reason: actionReason,
          confirmPassword: actionPassword,
        });
      } else if (kind === 'ARCHIVE') {
        res = await api.post(`/super-admin/tenders/${targetId}/archive`, {
          reason: actionReason,
          confirmPassword: actionPassword,
        });
      } else if (kind === 'FLAG_SUSPICIOUS' || kind === 'CLEAR_SUSPICIOUS') {
        res = await api.post(`/super-admin/tenders/${targetId}/flag-suspicious`, {
          isSuspicious: kind === 'FLAG_SUSPICIOUS',
          reason: actionReason,
        });
      } else if (kind === 'HARD_DELETE') {
        res = await api.delete(`/super-admin/tenders/${targetId}/test-record`, {
          data: { reason: actionReason, confirmPassword: actionPassword },
        });
      } else if (kind === 'SUSPEND_USER') {
        res = await api.post(`/super-admin/users/${targetId}/suspend`, {
          reason: actionReason,
          confirmPassword: actionPassword,
        });
      } else if (kind === 'REINSTATE_USER') {
        res = await api.post(`/super-admin/users/${targetId}/reinstate`, {
          reason: actionReason,
          confirmPassword: actionPassword,
        });
      }

      notify('success', res?.data?.message || 'Administrative action completed and logged.');
      setActionModal(null);

      if (kind === 'HARD_DELETE') {
        navigate('/');
        setSelectedTender(null);
      } else if (selectedTender && selectedTender.id === targetId) {
        await fetchTenderDetail(targetId);
      }

      if (activeTab === 'tenders') await fetchTenders();
      if (activeTab === 'users') await fetchUsers();
      await fetchOverview();
    } catch (err: any) {
      notify('error', err.response?.data?.error || 'Administrative action failed.');
    } finally {
      setActionSubmitting(false);
    }
  };

  const handleCsvExport = async () => {
    setDbExporting(true);
    try {
      const res = await api.get(`/super-admin/export/${dbEntity}`, {
        params: {
          search: dbSearch || undefined,
          status: dbStatus !== 'ALL' ? dbStatus : undefined,
          dateFrom: dbDateFrom || undefined,
          dateTo: dbDateTo || undefined,
        },
        responseType: 'blob',
      });
      const blobUrl = URL.createObjectURL(new Blob([res.data], { type: 'text/csv;charset=utf-8;' }));
      const link = document.createElement('a');
      link.href = blobUrl;
      link.setAttribute('download', `tendertrace-${dbEntity}-${new Date().toISOString().slice(0, 10)}.csv`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(blobUrl);
      notify('success', `Exported ${dbEntity} CSV and logged DATABASE_EXPORT event.`);
    } catch (err: any) {
      notify('error', err.response?.data?.error || 'Failed to export CSV.');
    } finally {
      setDbExporting(false);
    }
  };

  const inspectRecordDetail = async (entity: string, id: string) => {
    try {
      const res = await api.get(`/super-admin/database/${entity}/${id}`);
      if (res.data.success) {
        setDbDetailRecord(res.data.data);
      }
    } catch (err: any) {
      notify('error', err.response?.data?.error || 'Unable to load record details.');
    }
  };

  const switchTab = (tab: PortalTab) => {
    setActiveTab(tab);
    setSidebarOpen(false);
    if (routeTenderId) {
      navigate('/');
    }
  };

  const navItems: { key: PortalTab; label: string; icon: React.ReactNode }[] = [
    { key: 'overview', label: 'Governance Overview', icon: <LayoutDashboard className="w-4 h-4" /> },
    { key: 'tenders', label: 'Tender Verification Queue', icon: <FileCheck2 className="w-4 h-4" /> },
    { key: 'database', label: 'Database Oversight', icon: <Database className="w-4 h-4" /> },
    { key: 'users', label: 'User Oversight', icon: <Users className="w-4 h-4" /> },
    { key: 'audit', label: 'Immutable Audit Trail', icon: <ScrollText className="w-4 h-4" /> },
  ];

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col lg:flex-row">
      {/* Mobile Header Bar */}
      <div className="lg:hidden bg-slate-900 text-white px-4 py-3 flex items-center justify-between border-b border-slate-800">
        <div className="flex items-center space-x-2">
          <ShieldAlert className="w-5 h-5 text-teal-400" />
          <span className="font-bold text-sm">Super Admin Oversight</span>
        </div>
        <button
          onClick={() => setSidebarOpen(!sidebarOpen)}
          className="p-1.5 rounded-lg bg-slate-800 text-slate-200"
          aria-label="Toggle Governance Sidebar"
        >
          {sidebarOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
        </button>
      </div>

      {/* Dark Navy Governance Sidebar */}
      <aside
        className={`${
          sidebarOpen ? 'block' : 'hidden'
        } lg:block w-full lg:w-64 bg-slate-900 text-slate-100 border-r border-slate-800 flex-shrink-0`}
      >
        <div className="p-5 border-b border-slate-800">
          <div className="flex items-center space-x-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-teal-600 to-brand-700 flex items-center justify-center shadow">
              <ShieldAlert className="w-5 h-5 text-white" />
            </div>
            <div>
              <div className="text-sm font-extrabold tracking-tight text-white">Governance Portal</div>
              <div className="text-[11px] text-teal-400 font-semibold">SUPER_ADMIN Console</div>
            </div>
          </div>
          <p className="mt-3 text-[11px] text-slate-400 leading-relaxed">
            Read-only PostgreSQL oversight, tender authenticity verification, and immutable audit enforcement.
          </p>
        </div>

        <nav className="p-3 space-y-1">
          {navItems.map((item) => {
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                onClick={() => switchTab(item.key)}
                className={`w-full flex items-center space-x-3 px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-teal-600 text-white shadow-sm'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 mt-4 mx-3 rounded-xl bg-slate-950/70 border border-slate-800 text-[11px] text-slate-400 space-y-1.5">
          <div className="font-semibold text-teal-400 flex items-center space-x-1.5">
            <Lock className="w-3.5 h-3.5" />
            <span>Blockchain Safeguard</span>
          </div>
          <p>
            On-chain Sepolia records are immutable. Rejecting, cancelling, or archiving preserves original transaction hashes while surfacing public warnings.
          </p>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 p-4 sm:p-6 lg:p-8 overflow-x-hidden space-y-6">
        {banner && (
          <div
            className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center justify-between ${
              banner.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            <div className="flex items-center space-x-2">
              {banner.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-rose-600" />
              )}
              <span>{banner.message}</span>
            </div>
            <button onClick={() => setBanner(null)} className="text-slate-500 hover:text-slate-800">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* TAB 1: OVERVIEW */}
        {activeTab === 'overview' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h1 className="text-2xl font-extrabold text-slate-900">Governance & Verification Overview</h1>
                <p className="text-xs text-slate-500">
                  Live PostgreSQL telemetry across tenders, user registrations, and blockchain verification health.
                </p>
              </div>
              <button
                onClick={fetchOverview}
                className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center space-x-1.5 self-start"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${overviewLoading ? 'animate-spin' : ''}`} />
                <span>Refresh Telemetry</span>
              </button>
            </div>

            {overviewLoading && !overview ? (
              <div className="py-16 flex items-center justify-center text-xs text-slate-500 space-x-2">
                <Loader2 className="w-5 h-5 animate-spin text-teal-600" />
                <span>Loading PostgreSQL overview...</span>
              </div>
            ) : overview ? (
              <>
                <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4">
                  {[
                    { label: 'Total Registered Tenders', value: overview.totalTenders, accent: 'border-l-brand-700 text-slate-900' },
                    { label: 'Pending Reviews', value: overview.pendingReviewTenders, accent: 'border-l-amber-500 text-amber-700' },
                    { label: 'Verified Tenders', value: overview.verifiedTenders, accent: 'border-l-emerald-600 text-emerald-700' },
                    { label: 'Rejected Tenders', value: overview.rejectedTenders, accent: 'border-l-rose-600 text-rose-700' },
                    { label: 'Suspended Tenders', value: overview.suspendedTenders, accent: 'border-l-orange-500 text-orange-700' },
                    { label: 'Cancelled Tenders', value: overview.cancelledTenders, accent: 'border-l-rose-800 text-rose-900' },
                    { label: 'Archived Tenders', value: overview.archivedTenders, accent: 'border-l-slate-500 text-slate-700' },
                    { label: 'Total Registered Users', value: overview.totalUsers, accent: 'border-l-teal-600 text-teal-700' },
                    { label: 'Suspicious Tender Reports', value: overview.suspiciousTenders, accent: 'border-l-amber-600 text-amber-800' },
                    { label: 'Blockchain Verification Failures', value: overview.blockchainVerificationFailures, accent: 'border-l-red-600 text-red-700' },
                  ].map((card) => (
                    <div
                      key={card.label}
                      className={`bg-white p-4 rounded-2xl border border-slate-200 border-l-4 ${card.accent} shadow-sm`}
                    >
                      <div className="text-[11px] font-semibold text-slate-500">{card.label}</div>
                      <div className="text-2xl font-extrabold mt-1">{card.value}</div>
                    </div>
                  ))}
                </div>

                {/* Recent Administrative Activities */}
                <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                  <div className="p-4 border-b border-slate-100 flex items-center justify-between">
                    <h2 className="text-sm font-bold text-slate-900">Recent Administrative Activities</h2>
                    <button
                      onClick={() => switchTab('audit')}
                      className="text-xs font-semibold text-teal-700 hover:underline"
                    >
                      View Full Audit Trail
                    </button>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {(overview.recentAdminActivities || []).length === 0 ? (
                      <div className="p-8 text-center text-xs text-slate-400">
                        No administrative audit events recorded yet.
                      </div>
                    ) : (
                      overview.recentAdminActivities.map((act: any) => (
                        <div key={act.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                          <div className="space-y-0.5">
                            <div className="flex items-center space-x-2">
                              <span className="font-mono font-bold text-slate-900 bg-slate-100 px-2 py-0.5 rounded">
                                {act.action}
                              </span>
                              <span className="text-slate-600 font-medium">
                                {act.resourceType} {act.resourceId ? `(${act.resourceId})` : ''}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500">
                              Actor: {act.user?.fullName || act.userId || 'System'} ({act.userRole || 'N/A'})
                              {act.reason ? ` • Reason: ${act.reason}` : ''}
                            </div>
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {new Date(act.createdAt).toLocaleString('en-IN')}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </>
            ) : null}
          </div>
        )}

        {/* TAB 2A: TENDER VERIFICATION QUEUE */}
        {activeTab === 'tenders' && !selectedTender && !detailLoading && (
          <div className="space-y-5">
            <div>
              <h1 className="text-2xl font-extrabold text-slate-900">Tender Verification & Review Queue</h1>
              <p className="text-xs text-slate-500">
                Inspect registered tenders, flag anomalies, verify legitimacy, suspend/cancel compromised entries, or archive invalid submissions safely.
              </p>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-4">
              <div className="flex flex-col md:flex-row gap-3 justify-between">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                  <input
                    type="text"
                    value={tenderSearch}
                    onChange={(e) => {
                      setTenderSearch(e.target.value);
                      setTenderPage(1);
                    }}
                    placeholder="Search by Tender ID, number, title, department, or creator..."
                    className="w-full pl-9 pr-4 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>
                <button
                  onClick={handleSyncFromBlockchain}
                  disabled={syncingChain}
                  className="px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center space-x-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingChain ? 'animate-spin' : ''}`} />
                  <span>{syncingChain ? 'Syncing Sepolia...' : 'Sync On-Chain'}</span>
                </button>
                <button
                  onClick={fetchTenders}
                  className="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold inline-flex items-center space-x-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${tendersLoading ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                {[
                  { key: 'ALL', label: 'All Tenders' },
                  { key: 'PENDING_REVIEW', label: 'Pending Review' },
                  { key: 'VERIFIED', label: 'Verified' },
                  { key: 'REJECTED', label: 'Rejected' },
                  { key: 'SUSPICIOUS', label: 'Suspicious' },
                  { key: 'SUSPENDED', label: 'Suspended' },
                  { key: 'ARCHIVED', label: 'Archived' },
                ].map((f) => (
                  <button
                    key={f.key}
                    onClick={() => {
                      setTenderFilter(f.key);
                      setTenderPage(1);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      tenderFilter === f.key
                        ? 'bg-teal-600 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              {tendersLoading ? (
                <div className="py-12 flex items-center justify-center text-xs text-slate-500 space-x-2">
                  <Loader2 className="w-5 h-5 animate-spin text-teal-600" />
                  <span>Loading tenders...</span>
                </div>
              ) : tenders.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400">
                  No tenders matched the selected verification filter.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                      <tr>
                        <th className="py-3 px-3">Tender ID</th>
                        <th className="py-3 px-3">Title</th>
                        <th className="py-3 px-3">Department</th>
                        <th className="py-3 px-3">Created By</th>
                        <th className="py-3 px-3">Contractor</th>
                        <th className="py-3 px-3">Estimated Budget</th>
                        <th className="py-3 px-3">Created Date</th>
                        <th className="py-3 px-3">Verification</th>
                        <th className="py-3 px-3">Chain & Sync</th>
                        <th className="py-3 px-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {tenders.map((t) => (
                        <tr key={t.id} className="hover:bg-slate-50">
                          <td className="py-3 px-3 font-mono font-bold text-slate-900">
                            <div>{t.tenderNumber}</div>
                            <div className="text-[10px] text-slate-400 font-normal">{t.id.slice(0, 12)}...</div>
                          </td>
                          <td className="py-3 px-3 max-w-[200px]">
                            <button
                              onClick={() => navigate(`/tenders/${t.id}`)}
                              className="text-left font-semibold text-brand-800 hover:underline line-clamp-2"
                            >
                              {t.title}
                            </button>
                            {t.isSuspicious && (
                              <span className="inline-flex items-center space-x-1 mt-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                                <Flag className="w-2.5 h-2.5" />
                                <span>SUSPICIOUS</span>
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-3 text-slate-600">{t.department?.name || 'N/A'}</td>
                          <td className="py-3 px-3 text-slate-600">
                            {t.createdBy ? (
                              <div>
                                <div className="font-medium text-slate-800">{t.createdBy.fullName}</div>
                                <div className="text-[10px] text-slate-400">{t.createdBy.email}</div>
                              </div>
                            ) : (
                              <span className="text-slate-400">Seed / System</span>
                            )}
                          </td>
                          <td className="py-3 px-3 text-slate-600">
                            {t.award?.contractor?.companyName || <span className="text-slate-400">Unawarded</span>}
                          </td>
                          <td className="py-3 px-3 font-bold text-slate-900">
                            {t.estimatedBudgetFormatted}
                          </td>
                          <td className="py-3 px-3 text-slate-500">
                            {new Date(t.createdAt).toLocaleDateString('en-IN')}
                          </td>
                          <td className="py-3 px-3">
                            <StatusBadge status={t.verificationStatus} />
                            <div className="mt-1 text-[10px] text-slate-500 font-medium">
                              Status: {t.status}
                            </div>
                          </td>
                          <td className="py-3 px-3 space-y-1">
                            <div className="flex items-center space-x-1.5">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                  t.syncStatus === 'SYNCED'
                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                    : 'bg-slate-100 text-slate-600 border border-slate-200'
                                }`}
                              >
                                {t.syncStatus || 'LOCAL_ONLY'}
                              </span>
                              {t.onChainTenderId && (
                                <span className="font-mono text-[10px] text-slate-700 font-semibold">
                                  #{t.onChainTenderId}
                                </span>
                              )}
                            </div>
                            <BlockchainTxBadge txHash={t.blockchainTxHash} />
                            {t.blockchainNetwork && (
                              <div className="text-[10px] text-slate-400 font-mono">
                                {t.blockchainNetwork} ({t.chainId || '11155111'})
                                {t.contractAddress ? ` • ${t.contractAddress.slice(0, 8)}...` : ''}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3 text-right space-x-1 whitespace-nowrap">
                            <button
                              onClick={() => navigate(`/tenders/${t.id}`)}
                              className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold inline-flex items-center space-x-1"
                            >
                              <Eye className="w-3 h-3" />
                              <span>Inspect</span>
                            </button>
                            {!t.isArchived && (t.verificationStatus === 'PENDING_REVIEW' || t.verificationStatus === 'SUSPENDED') && (
                              <button
                                onClick={() => handleQuickApprove(t)}
                                className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold"
                              >
                                Approve
                              </button>
                            )}
                            {!t.isArchived && t.verificationStatus === 'PENDING_REVIEW' && (
                              <button
                                onClick={() =>
                                  openActionModal({
                                    kind: 'REJECT',
                                    targetId: t.id,
                                    targetLabel: `Reject ${t.tenderNumber}`,
                                    requirePassword: false,
                                    requireReason: true,
                                  })
                                }
                                className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold"
                              >
                                Reject
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="px-4 py-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                <span>
                  Showing page {tenderPage} of {tenderTotalPages} ({tenderTotal} total tenders)
                </span>
                <div className="flex items-center space-x-2">
                  <button
                    disabled={tenderPage <= 1}
                    onClick={() => setTenderPage((p) => Math.max(1, p - 1))}
                    className="p-1.5 rounded-lg border border-slate-200 disabled:opacity-40"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    disabled={tenderPage >= tenderTotalPages}
                    onClick={() => setTenderPage((p) => p + 1)}
                    className="p-1.5 rounded-lg border border-slate-200 disabled:opacity-40"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2B: DETAILED TENDER REVIEW SCREEN */}
        {activeTab === 'tenders' && (detailLoading || selectedTender) && (
          <div className="space-y-6">
            <button
              onClick={() => {
                setSelectedTender(null);
                navigate('/');
              }}
              className="inline-flex items-center space-x-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to Tender Verification Queue</span>
            </button>

            {detailLoading && !selectedTender ? (
              <div className="py-16 flex items-center justify-center text-xs text-slate-500 space-x-2">
                <Loader2 className="w-5 h-5 animate-spin text-teal-600" />
                <span>Loading comprehensive tender dossier & Sepolia verification...</span>
              </div>
            ) : selectedTender ? (
              <>
                {selectedTender.publicWarning && (
                  <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 text-xs flex items-start space-x-3">
                    <AlertTriangle className="w-5 h-5 text-rose-600 flex-shrink-0 mt-0.5" />
                    <div>
                      <div className="font-bold">Administrative Invalidity / Warning Status</div>
                      <div className="mt-0.5">{selectedTender.publicWarning}</div>
                    </div>
                  </div>
                )}

                <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-5">
                  <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 border-b border-slate-100 pb-5">
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold px-2.5 py-1 rounded bg-slate-900 text-white">
                          {selectedTender.tenderNumber}
                        </span>
                        <StatusBadge status={selectedTender.verificationStatus} />
                        <StatusBadge status={selectedTender.status} />
                        {selectedTender.isSuspicious && (
                          <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-300">
                            SUSPICIOUS FLAG
                          </span>
                        )}
                      </div>
                      <h2 className="text-xl font-extrabold text-slate-900">{selectedTender.title}</h2>
                      <p className="text-xs text-slate-600 leading-relaxed">{selectedTender.description}</p>
                    </div>

                    <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 min-w-[220px] text-right">
                      <div className="text-[11px] text-slate-500">Estimated Budget</div>
                      <div className="text-xl font-extrabold text-slate-900">{selectedTender.estimatedBudgetFormatted}</div>
                      <div className="text-[11px] text-slate-500 mt-1">
                        Created: {new Date(selectedTender.createdAt).toLocaleString('en-IN')}
                      </div>
                    </div>
                  </div>

                  {/* Action Controls Bar */}
                  <div className="flex flex-wrap gap-2">
                    {!selectedTender.isArchived &&
                      (selectedTender.verificationStatus === 'PENDING_REVIEW' ||
                        selectedTender.verificationStatus === 'SUSPENDED') && (
                        <button
                          onClick={() => handleQuickApprove(selectedTender)}
                          className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center space-x-1.5"
                        >
                          <ShieldCheck className="w-4 h-4" />
                          <span>Verify &amp; Approve</span>
                        </button>
                      )}

                    {!selectedTender.isArchived &&
                      (selectedTender.verificationStatus === 'PENDING_REVIEW' ||
                        selectedTender.verificationStatus === 'VERIFIED') && (
                        <button
                          onClick={() =>
                            openActionModal({
                              kind: 'REJECT',
                              targetId: selectedTender.id,
                              targetLabel: `Reject Tender ${selectedTender.tenderNumber}`,
                              requirePassword: false,
                              requireReason: true,
                            })
                          }
                          className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center space-x-1.5"
                        >
                          <XCircle className="w-4 h-4" />
                          <span>Reject</span>
                        </button>
                      )}

                    {!selectedTender.isArchived &&
                      (selectedTender.verificationStatus === 'VERIFIED' ||
                        selectedTender.verificationStatus === 'PENDING_REVIEW') && (
                        <button
                          onClick={() =>
                            openActionModal({
                              kind: 'SUSPEND',
                              targetId: selectedTender.id,
                              targetLabel: `Suspend Tender ${selectedTender.tenderNumber}`,
                              requirePassword: false,
                              requireReason: true,
                            })
                          }
                          className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center space-x-1.5"
                        >
                          <PauseCircle className="w-4 h-4" />
                          <span>Suspend</span>
                        </button>
                      )}

                    {!selectedTender.isArchived &&
                      selectedTender.verificationStatus !== 'REJECTED' &&
                      selectedTender.verificationStatus !== 'CANCELLED' && (
                        <button
                          onClick={() =>
                            openActionModal({
                              kind: 'CANCEL',
                              targetId: selectedTender.id,
                              targetLabel: `Cancel Tender ${selectedTender.tenderNumber} (Re-auth Required)`,
                              requirePassword: true,
                              requireReason: true,
                            })
                          }
                          className="px-3.5 py-2 rounded-xl bg-rose-800 hover:bg-rose-900 text-white text-xs font-semibold inline-flex items-center space-x-1.5"
                        >
                          <Ban className="w-4 h-4" />
                          <span>Cancel</span>
                        </button>
                      )}

                    {!selectedTender.isArchived &&
                      (selectedTender.verificationStatus === 'REJECTED' ||
                        selectedTender.verificationStatus === 'CANCELLED') && (
                        <button
                          onClick={() =>
                            openActionModal({
                              kind: 'ARCHIVE',
                              targetId: selectedTender.id,
                              targetLabel: `Soft-Archive Tender ${selectedTender.tenderNumber} (Re-auth Required)`,
                              requirePassword: true,
                              requireReason: true,
                            })
                          }
                          className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold inline-flex items-center space-x-1.5"
                        >
                          <Archive className="w-4 h-4" />
                          <span>Archive Record</span>
                        </button>
                      )}

                    <button
                      onClick={() =>
                        openActionModal({
                          kind: selectedTender.isSuspicious ? 'CLEAR_SUSPICIOUS' : 'FLAG_SUSPICIOUS',
                          targetId: selectedTender.id,
                          targetLabel: selectedTender.isSuspicious
                            ? `Clear Suspicious Flag on ${selectedTender.tenderNumber}`
                            : `Flag ${selectedTender.tenderNumber} as Suspicious`,
                          requirePassword: false,
                          requireReason: true,
                        })
                      }
                      className="px-3.5 py-2 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-900 text-xs font-semibold inline-flex items-center space-x-1.5"
                    >
                      <Flag className="w-4 h-4" />
                      <span>{selectedTender.isSuspicious ? 'Clear Suspicious Flag' : 'Flag Suspicious'}</span>
                    </button>

                    {(selectedTender.verificationStatus === 'REJECTED' || selectedTender.verificationStatus === 'ARCHIVED') &&
                      !selectedTender.onChainTenderId &&
                      !selectedTender.blockchainTxHash &&
                      (!selectedTender.bids || selectedTender.bids.length === 0) &&
                      !selectedTender.award &&
                      !selectedTender.project && (
                        <button
                          onClick={() =>
                            openActionModal({
                              kind: 'HARD_DELETE',
                              targetId: selectedTender.id,
                              targetLabel: `Hard-Delete Non-Blockchain Test Duplicate ${selectedTender.tenderNumber}`,
                              requirePassword: true,
                              requireReason: true,
                            })
                          }
                          className="px-3.5 py-2 rounded-xl bg-red-50 hover:bg-red-100 border border-red-300 text-red-700 text-xs font-semibold inline-flex items-center space-x-1.5"
                        >
                          <Trash2 className="w-4 h-4" />
                          <span>Delete Test Duplicate</span>
                        </button>
                      )}
                  </div>

                  {/* Metadata Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs pt-2">
                    <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                      <div className="text-slate-400 font-semibold">Department &amp; Creator</div>
                      <div className="font-bold text-slate-900 mt-1">{selectedTender.department?.name}</div>
                      <div className="text-slate-600 mt-1">
                        {selectedTender.createdBy
                          ? `${selectedTender.createdBy.fullName} (${selectedTender.createdBy.email})`
                          : 'System Seeded Record'}
                      </div>
                    </div>

                    <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                      <div className="text-slate-400 font-semibold">Blockchain &amp; Contract</div>
                      <div className="font-semibold text-slate-800 mt-1">
                        {selectedTender.blockchainVerification?.network} (Chain ID {selectedTender.blockchainVerification?.chainId})
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 mt-0.5 truncate">
                        Contract: {selectedTender.blockchainVerification?.contractAddress || 'N/A'}
                      </div>
                      <div className="mt-1">
                        Status: <strong className="text-slate-900">{selectedTender.blockchainVerification?.isValid ? 'VERIFIED ON-CHAIN' : selectedTender.blockchainVerification?.status || 'NOT ANCHORED'}</strong>
                      </div>
                      {selectedTender.blockchainTxHash && (
                        <a
                          href={`${SEPOLIA_EXPLORER_BASE_URL}/tx/${selectedTender.blockchainTxHash}`}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-1 inline-flex items-center space-x-1 text-teal-700 hover:underline font-mono text-[11px]"
                        >
                          <span>{selectedTender.blockchainTxHash.slice(0, 18)}...</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>

                    <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                      <div className="text-slate-400 font-semibold">Award &amp; Execution</div>
                      {selectedTender.award ? (
                        <>
                          <div className="font-bold text-slate-900 mt-1">
                            {selectedTender.award.contractor?.companyName || selectedTender.award.contractorId}
                          </div>
                          <div className="text-emerald-700 font-semibold mt-0.5">
                            Awarded: {formatPaiseToINR(selectedTender.award.awardedAmountPaise)}
                          </div>
                        </>
                      ) : (
                        <div className="text-slate-500 mt-1">No award recorded</div>
                      )}
                      <div className="text-slate-500 mt-1">
                        Bids: {selectedTender.bids?.length || 0} • Milestones: {selectedTender.project?.milestones?.length || 0}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Documents, Bids & Milestones */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
                    <h3 className="text-sm font-bold text-slate-900">Bidding &amp; Document Records</h3>
                    <div className="text-xs text-slate-500">
                      Documents attached: {selectedTender.documents?.length || 0}
                    </div>
                    {(selectedTender.bids || []).length === 0 ? (
                      <div className="text-xs text-slate-400 py-4">No bids submitted for this tender.</div>
                    ) : (
                      <div className="space-y-2">
                        {selectedTender.bids.map((b: any) => (
                          <div key={b.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs flex justify-between items-center">
                            <div>
                              <div className="font-bold text-slate-900">{b.contractor?.companyName || b.contractorId}</div>
                              <div className="font-mono text-[10px] text-slate-400">Commit: {b.commitmentHash?.slice(0, 22)}...</div>
                            </div>
                            <div className="text-right">
                              <StatusBadge status={b.status} />
                              <div className="mt-1 font-semibold text-slate-700">
                                {b.bidAmountPaise ? formatPaiseToINR(b.bidAmountPaise) : 'Sealed'}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
                    <h3 className="text-sm font-bold text-slate-900">Milestones &amp; Payments</h3>
                    {(selectedTender.project?.milestones || []).length === 0 ? (
                      <div className="text-xs text-slate-400 py-4">No project milestones created yet.</div>
                    ) : (
                      <div className="space-y-2">
                        {selectedTender.project.milestones.map((m: any) => (
                          <div key={m.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs flex justify-between items-center">
                            <div>
                              <div className="font-bold text-slate-900">
                                #{m.sequenceNumber}: {m.title}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                Evidence: {m.evidence?.length || 0} • Payments: {m.payments?.length || 0}
                              </div>
                            </div>
                            <div className="text-right">
                              <StatusBadge status={m.status} />
                              <div className="mt-1 font-semibold text-slate-800">
                                {formatPaiseToINR(m.allocatedAmountPaise)}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Review History */}
                <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
                  <h3 className="text-sm font-bold text-slate-900">Administrative Review History</h3>
                  {(selectedTender.reviewHistory || []).length === 0 ? (
                    <div className="text-xs text-slate-400 py-4">No review actions recorded for this tender yet.</div>
                  ) : (
                    <div className="space-y-2">
                      {selectedTender.reviewHistory.map((rh: any) => (
                        <div key={rh.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div>
                            <div className="font-bold text-slate-900">
                              {rh.action}: {rh.previousStatus} → {rh.newStatus}
                            </div>
                            <div className="text-slate-600 mt-0.5">
                              Admin: {rh.reviewer?.fullName || rh.reviewerId} ({rh.reviewer?.email || 'SUPER_ADMIN'})
                              {rh.reason ? ` • Reason: ${rh.reason}` : ''}
                            </div>
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {new Date(rh.createdAt).toLocaleString('en-IN')}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            ) : null}
          </div>
        )}

        {/* TAB 3: DATABASE OVERSIGHT */}
        {activeTab === 'database' && (
          <div className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h1 className="text-2xl font-extrabold text-slate-900">PostgreSQL Database Oversight</h1>
                <p className="text-xs text-slate-500">
                  Read-only Prisma-backed inspection across all 11 procurement tables. Passwords, hashes, keys, and tokens are strictly masked.
                </p>
              </div>
              <button
                onClick={handleCsvExport}
                disabled={dbExporting}
                className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold inline-flex items-center space-x-1.5 self-start"
              >
                <Download className="w-4 h-4" />
                <span>{dbExporting ? 'Exporting...' : `Export ${dbEntity} CSV`}</span>
              </button>
            </div>

            {/* Entity Selector */}
            <div className="flex flex-wrap gap-2">
              {DB_ENTITIES.map((ent) => (
                <button
                  key={ent.key}
                  onClick={() => {
                    setDbEntity(ent.key);
                    setDbPage(1);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    dbEntity === ent.key
                      ? 'bg-slate-900 text-white'
                      : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {ent.label}
                </button>
              ))}
            </div>

            {/* Search & Filters */}
            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm grid grid-cols-1 md:grid-cols-5 gap-3">
              <div className="md:col-span-2 relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={dbSearch}
                  onChange={(e) => {
                    setDbSearch(e.target.value);
                    setDbPage(1);
                  }}
                  placeholder={`Search ${dbEntity} by ID, name, or reference...`}
                  className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-none"
                />
              </div>
              <input
                type="text"
                value={dbStatus === 'ALL' ? '' : dbStatus}
                onChange={(e) => {
                  setDbStatus(e.target.value || 'ALL');
                  setDbPage(1);
                }}
                placeholder="Filter status (e.g. APPROVED)"
                className="px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-none"
              />
              <input
                type="date"
                value={dbDateFrom}
                onChange={(e) => {
                  setDbDateFrom(e.target.value);
                  setDbPage(1);
                }}
                className="px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-none"
              />
              <input
                type="date"
                value={dbDateTo}
                onChange={(e) => {
                  setDbDateTo(e.target.value);
                  setDbPage(1);
                }}
                className="px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-none"
              />
            </div>

            {/* Table */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              {dbLoading ? (
                <div className="py-12 flex items-center justify-center text-xs text-slate-500 space-x-2">
                  <Loader2 className="w-5 h-5 animate-spin text-teal-600" />
                  <span>Querying PostgreSQL records...</span>
                </div>
              ) : dbRows.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400">
                  No records matched in {dbEntity}.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                      <tr>
                        <th className="py-3 px-3">Record ID</th>
                        <th className="py-3 px-3">Summary / Name</th>
                        <th className="py-3 px-3">Status</th>
                        <th className="py-3 px-3">Related References</th>
                        <th className="py-3 px-3">Created</th>
                        <th className="py-3 px-3">Updated</th>
                        <th className="py-3 px-3 text-right">Detail</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {dbRows.map((row) => {
                        const summary =
                          row.title ||
                          row.fullName ||
                          row.companyName ||
                          row.name ||
                          row.paymentReference ||
                          row.action ||
                          row.tenderNumber ||
                          row.projectCode ||
                          row.id;
                        const statusVal =
                          row.verificationStatus ||
                          row.status ||
                          row.decision ||
                          (typeof row.isActive === 'boolean' ? (row.isActive ? 'ACTIVE' : 'SUSPENDED') : 'RECORDED');
                        const created = row.createdAt || row.submittedAt || row.requestedAt || row.approvedAt || row.timestamp;
                        const updated = row.updatedAt || row.revealedAt || row.settledAt || created;
                        const relRef =
                          row.tenderId ||
                          row.projectId ||
                          row.milestoneId ||
                          row.departmentId ||
                          row.contractorId ||
                          row.resourceId ||
                          row.email ||
                          '—';

                        return (
                          <tr key={row.id} className="hover:bg-slate-50">
                            <td className="py-3 px-3 font-mono text-[11px] text-slate-700">{row.id}</td>
                            <td className="py-3 px-3 font-semibold text-slate-900 max-w-xs truncate">{summary}</td>
                            <td className="py-3 px-3">
                              <StatusBadge status={String(statusVal)} />
                            </td>
                            <td className="py-3 px-3 font-mono text-[11px] text-slate-500 max-w-[180px] truncate">
                              {relRef}
                            </td>
                            <td className="py-3 px-3 text-slate-500">
                              {created ? new Date(created).toLocaleString('en-IN') : '—'}
                            </td>
                            <td className="py-3 px-3 text-slate-500">
                              {updated ? new Date(updated).toLocaleString('en-IN') : '—'}
                            </td>
                            <td className="py-3 px-3 text-right">
                              <button
                                onClick={() => inspectRecordDetail(dbEntity, row.id)}
                                className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold"
                              >
                                Inspect
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="px-4 py-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                <span>
                  Page {dbPage} of {dbTotalPages} ({dbTotal} rows)
                </span>
                <div className="flex items-center space-x-2">
                  <button
                    disabled={dbPage <= 1}
                    onClick={() => setDbPage((p) => Math.max(1, p - 1))}
                    className="p-1.5 rounded-lg border border-slate-200 disabled:opacity-40"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    disabled={dbPage >= dbTotalPages}
                    onClick={() => setDbPage((p) => p + 1)}
                    className="p-1.5 rounded-lg border border-slate-200 disabled:opacity-40"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: USER OVERSIGHT */}
        {activeTab === 'users' && (
          <div className="space-y-5">
            <div>
              <h1 className="text-2xl font-extrabold text-slate-900">User Registration &amp; Governance Oversight</h1>
              <p className="text-xs text-slate-500">
                Monitor registered accounts, wallet verification status, and suspend or reinstate compromised accounts.
              </p>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => {
                    setUserSearch(e.target.value);
                    setUserPage(1);
                  }}
                  placeholder="Search user email, name, or wallet..."
                  className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-none"
                />
              </div>
              <select
                value={userRoleFilter}
                onChange={(e) => {
                  setUserRoleFilter(e.target.value);
                  setUserPage(1);
                }}
                className="px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-none"
              >
                <option value="ALL">All Roles</option>
                <option value="SUPER_ADMIN">SUPER_ADMIN</option>
                <option value="GOVERNMENT_ADMIN">GOVERNMENT_ADMIN</option>
                <option value="DEPARTMENT_OFFICER">DEPARTMENT_OFFICER</option>
                <option value="CONTRACTOR">CONTRACTOR</option>
                <option value="ENGINEER">ENGINEER</option>
                <option value="FINANCE_OFFICER">FINANCE_OFFICER</option>
                <option value="AUDITOR">AUDITOR</option>
                <option value="PUBLIC">PUBLIC</option>
              </select>
              <select
                value={userStatusFilter}
                onChange={(e) => {
                  setUserStatusFilter(e.target.value);
                  setUserPage(1);
                }}
                className="px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-none"
              >
                <option value="ALL">All Statuses</option>
                <option value="ACTIVE">Active Accounts</option>
                <option value="SUSPENDED">Suspended Accounts</option>
              </select>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              {usersLoading ? (
                <div className="py-12 flex items-center justify-center text-xs text-slate-500 space-x-2">
                  <Loader2 className="w-5 h-5 animate-spin text-teal-600" />
                  <span>Loading user records...</span>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                      <tr>
                        <th className="py-3 px-3">User</th>
                        <th className="py-3 px-3">Role</th>
                        <th className="py-3 px-3">Wallet</th>
                        <th className="py-3 px-3">Status</th>
                        <th className="py-3 px-3">Reason</th>
                        <th className="py-3 px-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {users.map((u) => (
                        <tr key={u.id} className="hover:bg-slate-50">
                          <td className="py-3 px-3">
                            <div className="font-bold text-slate-900">{u.fullName}</div>
                            <div className="text-[11px] text-slate-500">{u.email}</div>
                          </td>
                          <td className="py-3 px-3 font-mono font-semibold text-slate-800">{u.role}</td>
                          <td className="py-3 px-3 font-mono text-[11px]">
                            {u.walletAddress ? (
                              <span className={u.walletVerified ? 'text-emerald-700' : 'text-amber-700'}>
                                {u.walletAddress.slice(0, 12)}... ({u.walletVerified ? 'Verified' : 'Unverified'})
                              </span>
                            ) : (
                              <span className="text-slate-400">None</span>
                            )}
                          </td>
                          <td className="py-3 px-3">
                            <StatusBadge status={u.isActive ? 'ACTIVE' : 'SUSPENDED'} />
                          </td>
                          <td className="py-3 px-3 text-slate-500 max-w-xs truncate">
                            {u.suspensionReason || '—'}
                          </td>
                          <td className="py-3 px-3 text-right">
                            {u.role !== 'SUPER_ADMIN' && (
                              u.isActive ? (
                                <button
                                  onClick={() =>
                                    openActionModal({
                                      kind: 'SUSPEND_USER',
                                      targetId: u.id,
                                      targetLabel: `Suspend Account ${u.email} (Re-auth Required)`,
                                      requirePassword: true,
                                      requireReason: true,
                                    })
                                  }
                                  className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold inline-flex items-center space-x-1"
                                >
                                  <UserX className="w-3 h-3" />
                                  <span>Suspend</span>
                                </button>
                              ) : (
                                <button
                                  onClick={() =>
                                    openActionModal({
                                      kind: 'REINSTATE_USER',
                                      targetId: u.id,
                                      targetLabel: `Reinstate Account ${u.email} (Re-auth Required)`,
                                      requirePassword: true,
                                      requireReason: true,
                                    })
                                  }
                                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold inline-flex items-center space-x-1"
                                >
                                  <UserCheck className="w-3 h-3" />
                                  <span>Reinstate</span>
                                </button>
                              )
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="px-4 py-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                <span>
                  Page {userPage} of {userTotalPages} ({userTotal} users)
                </span>
                <div className="flex items-center space-x-2">
                  <button
                    disabled={userPage <= 1}
                    onClick={() => setUserPage((p) => Math.max(1, p - 1))}
                    className="p-1.5 rounded-lg border border-slate-200 disabled:opacity-40"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    disabled={userPage >= userTotalPages}
                    onClick={() => setUserPage((p) => p + 1)}
                    className="p-1.5 rounded-lg border border-slate-200 disabled:opacity-40"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: IMMUTABLE AUDIT TRAIL */}
        {activeTab === 'audit' && (
          <div className="space-y-5">
            <div>
              <h1 className="text-2xl font-extrabold text-slate-900">Immutable Administrative Audit Trail</h1>
              <p className="text-xs text-slate-500">
                Append-only history of every verification decision, user suspension, CSV export, and system operation.
              </p>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="md:col-span-2 relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={auditSearch}
                  onChange={(e) => {
                    setAuditSearch(e.target.value);
                    setAuditPage(1);
                  }}
                  placeholder="Search audit action, resource ID, or reason..."
                  className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-none"
                />
              </div>
              <select
                value={auditResourceFilter}
                onChange={(e) => {
                  setAuditResourceFilter(e.target.value);
                  setAuditPage(1);
                }}
                className="px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-none"
              >
                <option value="ALL">All Resources</option>
                <option value="Tender">Tender</option>
                <option value="User">User</option>
                <option value="Payment">Payment</option>
                <option value="tenders">CSV Export (Tenders)</option>
                <option value="users">CSV Export (Users)</option>
              </select>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              {auditLoading ? (
                <div className="py-12 flex items-center justify-center text-xs text-slate-500 space-x-2">
                  <Loader2 className="w-5 h-5 animate-spin text-teal-600" />
                  <span>Loading audit logs...</span>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                      <tr>
                        <th className="py-3 px-3">Timestamp</th>
                        <th className="py-3 px-3">Admin / Actor</th>
                        <th className="py-3 px-3">Action</th>
                        <th className="py-3 px-3">Resource</th>
                        <th className="py-3 px-3">Transition</th>
                        <th className="py-3 px-3">Reason &amp; IP</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {auditLogs.map((log) => (
                        <tr key={log.id} className="hover:bg-slate-50">
                          <td className="py-3 px-3 text-slate-500 whitespace-nowrap">
                            {new Date(log.createdAt).toLocaleString('en-IN')}
                          </td>
                          <td className="py-3 px-3">
                            <div className="font-semibold text-slate-900">{log.user?.fullName || log.userId || 'System'}</div>
                            <div className="text-[10px] text-slate-400">{log.userRole || 'N/A'}</div>
                          </td>
                          <td className="py-3 px-3 font-mono font-bold text-slate-800">{log.action}</td>
                          <td className="py-3 px-3 font-mono text-[11px] text-slate-600">
                            {log.resourceType} {log.resourceId ? `• ${log.resourceId.slice(0, 12)}...` : ''}
                          </td>
                          <td className="py-3 px-3 text-slate-700">
                            {log.previousValue || log.newValue
                              ? `${log.previousValue || '—'} → ${log.newValue || '—'}`
                              : '—'}
                          </td>
                          <td className="py-3 px-3 text-slate-600 max-w-xs">
                            <div>{log.reason || '—'}</div>
                            {log.ipAddress && <div className="text-[10px] text-slate-400">IP: {log.ipAddress}</div>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="px-4 py-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                <span>
                  Page {auditPage} of {auditTotalPages} ({auditTotal} audit entries)
                </span>
                <div className="flex items-center space-x-2">
                  <button
                    disabled={auditPage <= 1}
                    onClick={() => setAuditPage((p) => Math.max(1, p - 1))}
                    className="p-1.5 rounded-lg border border-slate-200 disabled:opacity-40"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    disabled={auditPage >= auditTotalPages}
                    onClick={() => setAuditPage((p) => p + 1)}
                    className="p-1.5 rounded-lg border border-slate-200 disabled:opacity-40"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Critical Confirmation & Re-Authentication Modal */}
      <Modal
        isOpen={Boolean(actionModal?.open)}
        onClose={() => setActionModal(null)}
        title={actionModal?.targetLabel || 'Confirm Administrative Action'}
        subtitle="Every governance decision is permanently recorded in PostgreSQL AuditLog."
      >
        <form onSubmit={handleConfirmCriticalAction} className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Mandatory Justification Reason
            </label>
            <textarea
              required
              minLength={5}
              rows={3}
              value={actionReason}
              onChange={(e) => setActionReason(e.target.value)}
              placeholder="Provide explicit findings, policy violation, or verification notes (min 5 chars)..."
              className="w-full p-2.5 border border-slate-300 rounded-xl bg-slate-50 outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>

          {actionModal?.requirePassword && (
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Super Admin Password Re-Authentication
              </label>
              <input
                type="password"
                required
                value={actionPassword}
                onChange={(e) => setActionPassword(e.target.value)}
                placeholder="Re-enter your SUPER_ADMIN password to authorize"
                className="w-full p-2.5 border border-slate-300 rounded-xl bg-slate-50 outline-none focus:ring-2 focus:ring-teal-500"
              />
            </div>
          )}

          <div className="flex justify-end space-x-2 pt-2">
            <button
              type="button"
              onClick={() => setActionModal(null)}
              className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={actionSubmitting}
              className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold disabled:opacity-60"
            >
              {actionSubmitting ? 'Recording Decision...' : 'Confirm & Record'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Database Record Detail Modal */}
      <Modal
        isOpen={Boolean(dbDetailRecord)}
        onClose={() => setDbDetailRecord(null)}
        title="Read-Only PostgreSQL Record Detail"
        subtitle={`Table: ${dbEntity} (Credentials & password hashes strictly excluded)`}
      >
        <div className="max-h-96 overflow-y-auto bg-slate-950 text-emerald-300 p-4 rounded-xl font-mono text-[11px] whitespace-pre-wrap">
          {JSON.stringify(dbDetailRecord, null, 2)}
        </div>
      </Modal>
    </div>
  );
};
