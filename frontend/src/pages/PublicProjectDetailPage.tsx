import React, { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { api } from '../api/client';
import { StatusBadge } from '../components/StatusBadge';
import { BlockchainTxBadge } from '../components/BlockchainTxBadge';
import { MilestoneTimeline } from '../components/MilestoneTimeline';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  Loader2,
  RefreshCw,
} from 'lucide-react';

export const PublicProjectDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const [project, setProject] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const loadProject = () => {
    if (!id) return;
    setLoading(true);
    setFetchError(null);
    api
      .get(`/public/projects/${id}`)
      .then((res) => {
        if (res.data.success) {
          setProject(res.data.data);
        } else {
          setFetchError('Unable to load public project dossier.');
        }
      })
      .catch((err) => {
        setFetchError(err.response?.data?.error || 'Failed to fetch project details from public API.');
        console.error('Failed to load project details:', err);
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadProject();
  }, [id]);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center space-x-2 text-slate-500 text-xs">
        <Loader2 className="w-5 h-5 animate-spin text-brand-700" />
        <span>Loading public project ledger...</span>
      </div>
    );
  }

  if (!project) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4 space-y-4">
        <AlertCircle className="w-10 h-10 text-rose-500" />
        <h2 className="text-lg font-bold text-slate-800">
          {fetchError ? 'Unable to Load Project Dossier' : 'Project Not Found'}
        </h2>
        {fetchError && <p className="text-xs text-rose-700 max-w-md text-center">{fetchError}</p>}
        <div className="flex items-center space-x-3">
          {fetchError && (
            <button
              onClick={loadProject}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-900 text-white inline-flex items-center space-x-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry</span>
            </button>
          )}
          <Link to="/transparency" className="text-xs text-brand-700 font-semibold hover:underline">
            Return to Public Transparency Portal
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 py-10">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
        {/* Back Link */}
        <Link
          to="/transparency"
          className="inline-flex items-center space-x-1.5 text-xs font-semibold text-slate-500 hover:text-brand-800 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to All Public Projects</span>
        </Link>

        {/* Administrative Warning Banner if Linked Tender Was Invalidated */}
        {project.tenderVerification?.publicWarning && (
          <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 text-xs flex items-start space-x-3">
            <AlertCircle className="w-5 h-5 text-rose-600 flex-shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-bold">Official Administrative Verification Notice</div>
              <div>{project.tenderVerification.publicWarning}</div>
            </div>
          </div>
        )}

        {/* Project Header Card */}
        <div className="bg-white rounded-3xl p-8 border border-slate-200 shadow-sm space-y-6">
          <div className="flex flex-col md:flex-row justify-between md:items-start gap-4 pb-6 border-b border-slate-100">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs font-bold text-brand-900 bg-brand-50 px-2.5 py-1 rounded-md border border-brand-200">
                  {project.projectCode}
                </span>
                <StatusBadge status={project.status} />
                {project.tenderVerification?.verificationStatus && (
                  <StatusBadge status={project.tenderVerification.verificationStatus} />
                )}
              </div>
              {project.tenderBlockchainTxHash && (
                <div className="flex items-center space-x-2 text-[11px] text-slate-500 pt-1">
                  <span>Original Tender Ledger Record ({project.tenderStatus}):</span>
                  <BlockchainTxBadge txHash={project.tenderBlockchainTxHash} />
                </div>
              )}
              <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900">
                {project.title}
              </h1>
              <p className="text-xs text-slate-600 max-w-3xl leading-relaxed">
                {project.description}
              </p>
            </div>

            <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 min-w-[200px] text-right">
              <div className="text-xs text-slate-500 font-medium">Sanctioned Contract Value</div>
              <div className="text-2xl font-extrabold text-slate-900 mt-0.5">
                {project.totalBudgetFormatted}
              </div>
              <div className="text-[11px] text-emerald-700 font-semibold mt-1">
                Settled to date: {project.disbursedAmountFormatted}
              </div>
            </div>
          </div>

          {/* Project Metadata Stats */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-4 text-xs">
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
              <div className="text-slate-400 font-medium">Tender Reference</div>
              <div className="font-mono font-bold text-slate-800 mt-1">{project.tenderNumber || '—'}</div>
            </div>
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
              <div className="text-slate-400 font-medium">Department</div>
              <div className="font-bold text-slate-800 mt-1">{project.department}</div>
            </div>
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
              <div className="text-slate-400 font-medium">Selected Contractor</div>
              <div className="font-bold text-slate-800 mt-1">{project.contractor}</div>
            </div>
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
              <div className="text-slate-400 font-medium">Commencement Date</div>
              <div className="font-bold text-slate-800 mt-1">
                {new Date(project.startDate).toLocaleDateString('en-IN')}
              </div>
            </div>
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
              <div className="text-slate-400 font-medium">Remaining Recorded Budget</div>
              <div className="font-bold text-brand-800 mt-1">{project.remainingBudgetFormatted}</div>
            </div>
          </div>
        </div>

        {/* Milestones Progression Timeline */}
        <div className="bg-white rounded-3xl p-8 border border-slate-200 shadow-sm space-y-6">
          <div className="flex justify-between items-center pb-4 border-b border-slate-100">
            <div>
              <h2 className="text-lg font-bold text-slate-900">Physical Work Milestone Progression</h2>
              <p className="text-xs text-slate-500">
                Each milestone requires physical engineer quality tests before funds can be released.
              </p>
            </div>
            <span className="text-xs font-semibold text-brand-800 bg-brand-50 px-2.5 py-1 rounded-md">
              {(project.milestones || []).length} Configured Milestone(s)
            </span>
          </div>

          <div className="space-y-4">
            {(project.milestones || []).length === 0 ? (
              <div className="p-5 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                No milestone schedule has been configured yet for this contract.
              </div>
            ) : (
              project.milestones.map((m: any) => (
                <div
                  key={m.id}
                  className="p-5 rounded-2xl border border-slate-200 bg-slate-50/50 space-y-4 hover:border-slate-300 transition-colors"
                >
                  <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                    <div className="space-y-1 max-w-xl">
                      <div className="flex items-center space-x-2">
                        <span className="text-xs font-bold text-slate-500 uppercase">
                          Stage {m.sequenceNumber}
                        </span>
                        <StatusBadge status={m.status} />
                      </div>
                      <h3 className="text-sm font-bold text-slate-900">{m.title}</h3>
                      <p className="text-xs text-slate-600 leading-relaxed">{m.description}</p>
                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 pt-1">
                        {m.plannedDeadline && (
                          <span className="inline-flex items-center space-x-1">
                            <Calendar className="w-3.5 h-3.5 text-slate-400" />
                            <span>Target Deadline: {new Date(m.plannedDeadline).toLocaleDateString('en-IN')}</span>
                          </span>
                        )}
                        {m.evidenceHash && (
                          <span className="text-[10px] font-mono">
                            SHA-256 Proof: <span className="text-slate-700">{m.evidenceHash}</span>
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="text-right space-y-2 self-end md:self-auto">
                      <div>
                        <div className="text-[11px] text-slate-400 font-medium">Stage Allocation</div>
                        <div className="text-base font-extrabold text-slate-900">
                          {m.allocatedAmountFormatted}
                        </div>
                      </div>
                      <div className="space-y-1">
                        <BlockchainTxBadge txHash={m.blockchainTxHash} />
                        {m.payment && (
                          <div className="flex items-center justify-end space-x-1.5 text-[10px]">
                            <StatusBadge status={m.payment.status} />
                            {m.payment.blockchainTxHash && <BlockchainTxBadge txHash={m.payment.blockchainTxHash} />}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  <MilestoneTimeline compact status={m.status} paymentStatus={m.payment?.status} />
                </div>
              ))
            )}
          </div>
        </div>

        {/* Confirmed Settlement Payments Table */}
        <div className="bg-white rounded-3xl p-8 border border-slate-200 shadow-sm space-y-6">
          <div className="flex justify-between items-center pb-4 border-b border-slate-100">
            <div>
              <h2 className="text-lg font-bold text-slate-900">Confirmed External INR Bank Settlements</h2>
              <p className="text-xs text-slate-500">
                Authorized government banking disbursements recorded on the public ledger.
              </p>
            </div>
            <span className="text-xs font-semibold text-emerald-800 bg-emerald-50 px-2.5 py-1 rounded-md">
              NEFT / RTGS Confirmed
            </span>
          </div>

          {project.settledPayments.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">
              No settlements recorded to date for this project.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 font-semibold border-b border-slate-100">
                  <tr>
                    <th className="py-2.5 px-4">Payment Reference</th>
                    <th className="py-2.5 px-4">Disbursed Amount</th>
                    <th className="py-2.5 px-4">Settlement Date</th>
                    <th className="py-2.5 px-4">Banking Mode</th>
                    <th className="py-2.5 px-4">Ledger Receipt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {project.settledPayments.map((py: any) => (
                    <tr key={py.id} className="hover:bg-slate-50/50">
                      <td className="py-3 px-4 font-mono font-bold text-brand-900">
                        {py.paymentReference}
                      </td>
                      <td className="py-3 px-4 font-extrabold text-emerald-700">
                        {py.amountFormatted}
                      </td>
                      <td className="py-3 px-4 text-slate-500">
                        {new Date(py.settledAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}
                      </td>
                      <td className="py-3 px-4">
                        <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                          {py.isSimulated ? 'Simulated NEFT (Demo)' : 'Authorized NEFT'}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <BlockchainTxBadge txHash={py.blockchainTxHash} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
