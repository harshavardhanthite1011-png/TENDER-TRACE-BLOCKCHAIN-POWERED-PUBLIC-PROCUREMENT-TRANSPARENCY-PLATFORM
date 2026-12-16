import React, { useEffect, useState } from 'react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import {
  ShieldAlert,
  Download,
  Loader2,
} from 'lucide-react';

export const AuditorDashboard: React.FC = () => {
  const { user } = useAuth();
  const [alerts, setAlerts] = useState<any[]>([]);
  const [overview, setOverview] = useState<any>(null);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchAuditData();
  }, []);

  const fetchAuditData = async () => {
    setLoading(true);
    try {
      const [alertsRes, logsRes] = await Promise.all([
        api.get('/audits/suspicious-activity'),
        api.get('/audits/logs'),
      ]);

      if (alertsRes.data.success) {
        setAlerts(alertsRes.data.data);
        setOverview(alertsRes.data.overview);
      }
      if (logsRes.data.success) {
        setAuditLogs(logsRes.data.data);
      }
    } catch (err) {
      console.error('Failed to load auditor data:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleExportReport = async () => {
    try {
      const res = await api.get('/audits/report/export');
      const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(res.data.report, null, 2));
      const downloadAnchor = document.createElement('a');
      downloadAnchor.setAttribute('href', dataStr);
      downloadAnchor.setAttribute('download', `TenderTrace_Audit_Report_${new Date().toISOString().slice(0, 10)}.json`);
      document.body.appendChild(downloadAnchor);
      downloadAnchor.click();
      downloadAnchor.remove();
    } catch (err) {
      alert('Failed to export audit report.');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 py-8">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        {/* Header */}
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div className="space-y-1">
            <div className="flex items-center space-x-2">
              <span className="text-xs font-bold text-rose-700 bg-rose-50 px-2.5 py-0.5 rounded uppercase">
                Independent Audit Authority (CAG)
              </span>
              <span className="text-xs text-slate-400">•</span>
              <span className="text-xs text-slate-500">{user?.fullName}</span>
            </div>
            <h1 className="text-2xl font-bold text-slate-900">Forensic Spending Audit & Anomaly Detection</h1>
          </div>

          <button
            onClick={handleExportReport}
            className="px-4 py-2.5 rounded-xl font-semibold bg-brand-800 hover:bg-brand-900 text-white text-xs shadow-sm flex items-center space-x-1.5 transition-colors"
          >
            <Download className="w-4 h-4" />
            <span>Export Forensic Audit Report (JSON)</span>
          </button>
        </div>

        {/* Forensic Overview Stats */}
        {loading ? (
          <div className="bg-white p-10 rounded-2xl border border-slate-200 shadow-sm flex justify-center items-center text-slate-400 text-xs space-x-2">
            <Loader2 className="w-5 h-5 animate-spin text-brand-700" />
            <span>Loading forensic telemetry and audit logs...</span>
          </div>
        ) : overview && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
              <div className="text-xs text-slate-500 font-medium">Total Sanctioned Commitments</div>
              <div className="text-2xl font-extrabold text-slate-900 mt-1">
                {overview.totalAllocatedFormatted}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">Across all state works</div>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
              <div className="text-xs text-slate-500 font-medium">Settled Disbursements</div>
              <div className="text-2xl font-extrabold text-emerald-700 mt-1">
                {overview.totalSettledFormatted}
              </div>
              <div className="text-[11px] text-emerald-600 mt-0.5">{overview.settlementRatioPercent}% settlement ratio</div>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
              <div className="text-xs text-slate-500 font-medium">Pending Claims</div>
              <div className="text-2xl font-extrabold text-amber-700 mt-1">
                {overview.totalPendingApprovalFormatted}
              </div>
              <div className="text-[11px] text-amber-600 mt-0.5">In inspection or approval</div>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
              <div className="text-xs text-slate-500 font-medium">Remaining Budget Pool</div>
              <div className="text-2xl font-extrabold text-brand-900 mt-1">
                {overview.remainingRecordedBudgetFormatted}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">Uncommitted funds</div>
            </div>
          </div>
        )}

        {/* Suspicious Activity Anomaly Warnings */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
          <div className="flex items-center space-x-2 text-rose-800 font-bold text-sm">
            <ShieldAlert className="w-5 h-5 text-rose-600" />
            <span>Forensic Anomaly & Suspicious Activity Alerts ({alerts.length})</span>
          </div>

          <div className="space-y-3">
            {alerts.map((alert) => (
              <div
                key={alert.id}
                className="p-4 rounded-xl border border-amber-200 bg-amber-50/50 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3"
              >
                <div className="space-y-1">
                  <div className="flex items-center space-x-2">
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-200 uppercase">
                      {alert.category.replace('_', ' ')}
                    </span>
                    <span className="text-xs font-bold text-slate-900">{alert.title}</span>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">{alert.description}</p>
                </div>

                <span className="text-[10px] text-slate-400 font-mono whitespace-nowrap">
                  Detected Today
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Immutable Audit Log Trail */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-5 border-b border-slate-100 flex justify-between items-center">
            <div>
              <h3 className="font-bold text-slate-900 text-sm">Immutable Public Audit Trail Logs</h3>
              <p className="text-xs text-slate-500">Every tender, milestone, inspection, and payment action</p>
            </div>
            <span className="text-xs font-semibold text-slate-500">{auditLogs.length} Events</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 font-semibold border-b border-slate-100">
                <tr>
                  <th className="py-2.5 px-4">Action</th>
                  <th className="py-2.5 px-4">Participant Role</th>
                  <th className="py-2.5 px-4">Target Resource</th>
                  <th className="py-2.5 px-4">Details</th>
                  <th className="py-2.5 px-4">Timestamp (IST)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {auditLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/50">
                    <td className="py-3 px-4 font-mono font-bold text-slate-900">{log.action}</td>
                    <td className="py-3 px-4">
                      <span className="inline-flex px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-700">
                        {log.userRole || 'SYSTEM'}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-800">{log.resourceType}</td>
                    <td className="py-3 px-4 text-slate-600 max-w-xs font-mono text-[11px] truncate">
                      {JSON.stringify(log.details)}
                    </td>
                    <td className="py-3 px-4 text-slate-500 whitespace-nowrap">
                      {new Date(log.createdAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
