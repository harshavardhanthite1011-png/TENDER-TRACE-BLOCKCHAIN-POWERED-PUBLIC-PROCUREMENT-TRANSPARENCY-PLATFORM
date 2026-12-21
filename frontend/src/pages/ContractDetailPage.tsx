import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { StatusBadge } from '../components/StatusBadge';
import { BlockchainTxBadge } from '../components/BlockchainTxBadge';
import { MilestoneTimeline } from '../components/MilestoneTimeline';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  FileCheck2,
  Loader2,
  RefreshCw,
} from 'lucide-react';

export const ContractDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [project, setProject] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadContract = async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.get(`/projects/${id}`);
      if (res.data?.success) {
        setProject(res.data.data);
      } else {
        setError('Unable to load contract details.');
      }
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to fetch contract details and milestone schedule.');
      setProject(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadContract();
  }, [id]);

  const dashboardBackPath =
    user?.role === 'CONTRACTOR'
      ? '/dashboard/contractor'
      : user?.role === 'ENGINEER'
      ? '/dashboard/engineer'
      : user?.role === 'FINANCE_OFFICER'
      ? '/dashboard/finance'
      : user?.role === 'AUDITOR'
      ? '/dashboard/auditor'
      : '/dashboard/government';

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center space-x-2 text-slate-500 text-xs">
        <Loader2 className="w-5 h-5 animate-spin text-brand-700" />
        <span>Loading contract details and milestone schedule...</span>
      </div>
    );
  }

  if (error || !project) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6 space-y-4">
        <AlertCircle className="w-10 h-10 text-rose-500" />
        <h2 className="text-lg font-bold text-slate-900">Contract Unavailable</h2>
        <p className="text-xs text-rose-700 max-w-md text-center">{error || 'Contract record not found.'}</p>
        <div className="flex items-center space-x-3">
          <button
            onClick={() => void loadContract()}
            className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-900 text-white inline-flex items-center space-x-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry</span>
          </button>
          <button
            onClick={() => navigate(dashboardBackPath)}
            className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-200 text-slate-800"
          >
            Return to Dashboard
          </button>
        </div>
      </div>
    );
  }

  const milestones = Array.isArray(project.milestones) ? project.milestones : [];

  return (
    <div className="min-h-screen bg-slate-50 py-8">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        <div className="flex items-center justify-between">
          <Link
            to={dashboardBackPath}
            className="inline-flex items-center space-x-1.5 text-xs font-semibold text-slate-600 hover:text-brand-800"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Dashboard</span>
          </Link>
          <button
            onClick={() => void loadContract()}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 inline-flex items-center space-x-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        </div>

        {/* Contract Overview Card */}
        <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm space-y-5">
          <div className="flex flex-col md:flex-row justify-between md:items-start gap-4 pb-4 border-b border-slate-100">
            <div className="space-y-2">
              <div className="flex items-center flex-wrap gap-2">
                <span className="font-mono text-xs font-bold text-brand-900 bg-brand-50 px-2.5 py-1 rounded border border-brand-200">
                  {project.projectCode}
                </span>
                {project.onChainProjectId && (
                  <span className="font-mono text-[11px] bg-slate-100 text-slate-700 px-2 py-0.5 rounded border border-slate-200">
                    On-Chain Project #{project.onChainProjectId}
                  </span>
                )}
                <StatusBadge status={project.status} />
                {project.budgetAllocated ? (
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                    Budget Allocated On-Chain
                  </span>
                ) : (
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                    Awaiting Admin Budget Allocation
                  </span>
                )}
              </div>
              <h1 className="text-2xl font-bold text-slate-900">{project.title}</h1>
              <p className="text-xs text-slate-600">{project.description}</p>
              {project.budgetAllocationTxHash && (
                <div className="flex items-center space-x-2 text-[11px] text-slate-500">
                  <span>Budget Allocation Ledger Tx:</span>
                  <BlockchainTxBadge txHash={project.budgetAllocationTxHash} />
                </div>
              )}
            </div>

            <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 text-right min-w-[210px]">
              <div className="text-xs text-slate-500">Contract Sanctioned Value</div>
              <div className="text-xl font-extrabold text-slate-900 mt-0.5">{project.totalBudgetFormatted}</div>
              <div className="text-[11px] text-emerald-700 font-semibold mt-1">
                Settled: {project.disbursedAmountFormatted}
              </div>
              <div className="text-[11px] text-slate-500">
                Milestones Allocated: {project.allocatedMilestonesTotalFormatted || '₹0'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
              <div className="text-slate-400">Originating Tender</div>
              <div className="font-bold text-slate-900 mt-0.5">
                {project.tender?.tenderNumber || '—'}
              </div>
              {project.tender?.onChainTenderId && (
                <div className="text-[10px] font-mono text-slate-500">
                  Sepolia Tender #{project.tender.onChainTenderId}
                </div>
              )}
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
              <div className="text-slate-400">Assigned Contractor</div>
              <div className="font-bold text-slate-900 mt-0.5">
                {project.contractor?.companyName || '—'}
              </div>
              {project.contractor?.walletAddress && (
                <div className="text-[10px] font-mono text-slate-500 truncate">
                  {project.contractor.walletAddress}
                </div>
              )}
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
              <div className="text-slate-400">Department</div>
              <div className="font-bold text-slate-900 mt-0.5">{project.department?.name || '—'}</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
              <div className="text-slate-400">Milestones Configured</div>
              <div className="font-bold text-slate-900 mt-0.5">{milestones.length} Stage(s)</div>
            </div>
          </div>
        </div>

        {/* Milestone Schedule & Timeline */}
        <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div>
              <h2 className="text-base font-bold text-slate-900">Milestone Schedule & Verification Timeline</h2>
              <p className="text-xs text-slate-500">
                Real-time contract deliverables, evidence proofs, inspections, officer certifications, and disbursement status.
              </p>
            </div>
            <span className="text-xs font-semibold px-3 py-1 rounded-full bg-brand-50 text-brand-800 border border-brand-200">
              {milestones.length} Configured Milestone(s)
            </span>
          </div>

          {milestones.length === 0 ? (
            <div className="p-6 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
              <div className="font-bold">No Milestone Schedule Configured Yet</div>
              <p>
                This contract was awarded and initialized, but no milestone deliverables have been defined in PostgreSQL or Sepolia MilestoneManagement yet. The Department Officer must configure the contract milestone schedule before work submission and inspection can begin.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {milestones.map((m: any) => (
                <div key={m.id} className="p-5 rounded-2xl border border-slate-200 bg-slate-50/50 space-y-4">
                  <div className="flex flex-col md:flex-row justify-between md:items-start gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center flex-wrap gap-2">
                        <span className="text-xs font-bold text-slate-500 uppercase">Stage {m.sequenceNumber}</span>
                        <StatusBadge status={m.status} />
                        {m.onChainMilestoneId && (
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-200 text-slate-700">
                            On-Chain #{m.onChainMilestoneId}
                          </span>
                        )}
                      </div>
                      <h3 className="text-sm font-bold text-slate-900">{m.title}</h3>
                      <p className="text-xs text-slate-600">{m.description || 'No additional scope notes recorded.'}</p>
                      <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-500 pt-1">
                        {m.plannedDeadline && (
                          <span className="inline-flex items-center space-x-1">
                            <Calendar className="w-3.5 h-3.5 text-slate-400" />
                            <span>
                              Target Deadline: {new Date(m.plannedDeadline).toLocaleDateString('en-IN')} ({m.estimatedDurationDays}d)
                            </span>
                          </span>
                        )}
                        {m.evidenceHash && (
                          <span className="inline-flex items-center space-x-1 font-mono">
                            <FileCheck2 className="w-3.5 h-3.5 text-emerald-600" />
                            <span>Proof: {m.evidenceHash}</span>
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="text-right space-y-1.5 min-w-[170px]">
                      <div className="text-[11px] text-slate-400">Milestone Amount</div>
                      <div className="text-base font-extrabold text-slate-900">{m.allocatedAmountFormatted}</div>
                      {m.blockchainTxHash && <BlockchainTxBadge txHash={m.blockchainTxHash} />}
                    </div>
                  </div>

                  <MilestoneTimeline
                    status={m.status}
                    paymentStatus={m.payment?.status}
                    inspectionRemarks={m.inspectionRemarks}
                    rejectionReason={m.rejectionReason}
                  />

                  {m.payment && (
                    <div className="p-3 rounded-xl bg-white border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div>
                        <span className="font-mono font-bold text-brand-900">{m.payment.paymentReference}</span>
                        <span className="text-slate-500 ml-2">({m.payment.amountFormatted})</span>
                      </div>
                      <div className="flex items-center space-x-2">
                        <StatusBadge status={m.payment.status} />
                        {m.payment.blockchainTxHash && <BlockchainTxBadge txHash={m.payment.blockchainTxHash} />}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Contract Payment History */}
        <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm space-y-4">
          <h2 className="text-base font-bold text-slate-900">Payment Claims & Disbursement History</h2>
          {(project.payments || []).length === 0 ? (
            <div className="text-xs text-slate-400 py-4 text-center">No payment claims recorded for this contract yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-100">
                  <tr>
                    <th className="py-2.5 px-3">Payment Reference</th>
                    <th className="py-2.5 px-3">Amount</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Ledger Tx</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {project.payments.map((py: any) => (
                    <tr key={py.id}>
                      <td className="py-2.5 px-3 font-mono font-bold text-slate-800">{py.paymentReference}</td>
                      <td className="py-2.5 px-3 font-semibold text-slate-900">{py.amountFormatted}</td>
                      <td className="py-2.5 px-3"><StatusBadge status={py.status} /></td>
                      <td className="py-2.5 px-3">
                        {py.blockchainTxHash ? <BlockchainTxBadge txHash={py.blockchainTxHash} /> : '—'}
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
