import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useWeb3 } from '../context/Web3Context';
import { StatusBadge } from '../components/StatusBadge';
import { MilestoneTimeline } from '../components/MilestoneTimeline';
import { Modal } from '../components/Modal';
import { TransactionModal, TxStepStatus } from '../components/TransactionModal';
import { resolveOnChainId } from '@tendertrace/shared';
import {
  FileCheck2,
  CheckCircle2,
  XCircle,
  Loader2,
  ExternalLink,
  RefreshCw,
} from 'lucide-react';

export const EngineerDashboard: React.FC = () => {
  const { user } = useAuth();
  const { isConnected, isSepolia, getContract, checkContractDeployed, assertTransactionDestination } = useWeb3();
  const [projects, setProjects] = useState<any[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [txRetryHandler, setTxRetryHandler] = useState<(() => Promise<void>) | null>(null);
  const [retryingSync, setRetryingSync] = useState(false);

  // Transaction execution modal state
  const [txModalOpen, setTxModalOpen] = useState(false);
  const [txStatus, setTxStatus] = useState<TxStepStatus>('IDLE');
  const [txTitle, setTxTitle] = useState('Verify Milestone On-Chain');
  const [txHash, setTxHash] = useState<string | null>(null);
  const [txBlock, setTxBlock] = useState<number | null>(null);
  const [txGas, setTxGas] = useState<string | null>(null);
  const [txError, setTxError] = useState<string | null>(null);

  // Inspection modal
  const [inspectModalOpen, setInspectModalOpen] = useState(false);
  const [selectedMilestone, setSelectedMilestone] = useState<any>(null);
  const [passed, setPassed] = useState(true);
  const [remarks, setRemarks] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    fetchProject();
  }, []);

  const fetchProject = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const listRes = await api.get('/projects');
      if (listRes.data.success && Array.isArray(listRes.data.data)) {
        const detailed = await Promise.all(
          listRes.data.data.map(async (p: any) => {
            try {
              const det = await api.get(`/projects/${p.id}`);
              return det.data?.success ? det.data.data : p;
            } catch {
              return p;
            }
          })
        );
        setProjects(detailed);
        setSelectedProjectId((prev) => (prev && detailed.some((d) => d.id === prev) ? prev : detailed[0]?.id || ''));
      }
    } catch (err: any) {
      setLoadError(err.response?.data?.error || 'Failed to load inspection projects and milestones.');
      console.error('Failed to load projects for engineer:', err);
    } finally {
      setLoading(false);
    }
  };

  const project = projects.find((p) => p.id === selectedProjectId) || projects[0] || null;

  const openInspectModal = (milestone: any) => {
    setSelectedMilestone(milestone);
    setPassed(true);
    setRemarks('Physical on-site inspection conducted. Work conforms to MoRTH Section 305/401 specifications.');
    setInspectModalOpen(true);
  };

  const syncConfirmedInspection = async (
    milestoneId: string,
    payload: { passed: boolean; remarks: string },
    confirmedHash: string,
    receiptMeta?: { blockNumber?: number; gasUsed?: string }
  ) => {
    setTxTitle('Record Milestone Inspection On-Chain');
    setTxModalOpen(true);
    setTxHash(confirmedHash);
    setTxBlock(receiptMeta?.blockNumber ?? null);
    setTxGas(receiptMeta?.gasUsed ?? null);
    setTxStatus('CONFIRMED_ON_CHAIN_SYNC_PENDING');
    setTxError(null);
    setRetryingSync(true);

    try {
      await api.post(`/milestones/${milestoneId}/inspect`, {
        ...payload,
        blockchainTxHash: confirmedHash,
        isSimulated: false,
      });
      setTxRetryHandler(null);
      setTxError(null);
      setTxStatus('CONFIRMED');
      setInspectModalOpen(false);
      fetchProject();
    } catch (syncErr: any) {
      const msg = syncErr.response?.data?.error || syncErr.message || 'Backend inspection synchronization failed.';
      setTxStatus('CONFIRMED_ON_CHAIN_SYNC_PENDING');
      setTxError(msg);
      setTxRetryHandler(() => async () => {
        await syncConfirmedInspection(milestoneId, payload, confirmedHash, receiptMeta);
      });
    } finally {
      setRetryingSync(false);
    }
  };

  const handleRecordInspection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMilestone) return;
    setIsSubmitting(true);

    const numericMilestoneId = resolveOnChainId(
      selectedMilestone.id,
      selectedMilestone.onChainMilestoneId
    );

    let deployedCheck: { deployed: boolean; address: string | null; error?: string } = { deployed: false, address: null };
    if (isConnected) {
      deployedCheck = await checkContractDeployed('MilestoneManagement');
    }

    if (isConnected && deployedCheck.deployed) {
      setTxTitle('Record Milestone Inspection On-Chain');
      setTxModalOpen(true);
      setTxRetryHandler(null);
      setTxStatus('AWAITING_WALLET_APPROVAL');
      setTxError(null);
      setTxHash(null);

      let confirmedHash: string | null = null;
      let blockNumber: number | undefined;
      let gasUsed: string | undefined;

      try {
        if (!isSepolia) {
          throw new Error('Switch MetaMask to Ethereum Sepolia (11155111) before verifying milestone.');
        }
        const contract = await getContract('MilestoneManagement', true);
        if (!contract) throw new Error('Could not initialize contract with signer.');

        await assertTransactionDestination(contract, 'MilestoneManagement', 'verifyMilestone', [
          numericMilestoneId,
          passed,
          remarks,
        ]);

        const tx = await contract.verifyMilestone(numericMilestoneId, passed, remarks);
        confirmedHash = tx.hash;
        setTxHash(tx.hash);
        setTxStatus('SUBMITTED');

        const receipt = await tx.wait();
        if (!receipt || receipt.status !== 1) {
          throw new Error('Inspection transaction was reverted on-chain.');
        }
        blockNumber = receipt.blockNumber;
        gasUsed = receipt.gasUsed?.toString();
        setTxBlock(blockNumber ?? null);
        setTxGas(gasUsed ?? null);
      } catch (err: any) {
        setTxStatus('FAILED');
        setTxError(err.reason || err.shortMessage || err.message || 'Inspection transaction failed.');
        setIsSubmitting(false);
        return;
      }

      setIsSubmitting(false);
      if (confirmedHash) {
        await syncConfirmedInspection(
          selectedMilestone.id,
          { passed, remarks },
          confirmedHash,
          { blockNumber, gasUsed }
        );
      }
    } else {
      setIsSubmitting(false);
      const reason = deployedCheck.error
        ? `${deployedCheck.error}\n\nWould you like to record this inspection in local Demo Simulation mode?`
        : 'MetaMask wallet is not connected. Would you like to record this inspection in local Demo Simulation mode?';

      if (window.confirm(reason)) {
        try {
          await api.post(`/milestones/${selectedMilestone.id}/inspect`, {
            passed,
            remarks,
            isSimulated: true,
          });
          alert(`Inspection recorded: ${passed ? 'PASSED' : 'FAILED'} (Demo mode).`);
          setInspectModalOpen(false);
          fetchProject();
        } catch (err: any) {
          alert(err.response?.data?.error || 'Failed to record inspection.');
        }
      }
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 py-8">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        {/* Profile Card */}
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div className="space-y-1">
            <div className="flex items-center space-x-2">
              <span className="text-xs font-bold text-amber-700 bg-amber-50 px-2.5 py-0.5 rounded uppercase">
                Authorized Quality Engineer
              </span>
              <span className="text-xs text-slate-400">•</span>
              <span className="text-xs text-slate-500">{user?.fullName}</span>
            </div>
            <h1 className="text-2xl font-bold text-slate-900">Physical Inspection & Verification Queue</h1>
            <p className="text-xs text-slate-500">
              Assigned Project: {project ? `${project.title} (${project.projectCode})` : 'Loading assigned works...'}
            </p>
          </div>
          {projects.length > 0 && (
            <div className="min-w-[260px]">
              <label className="block text-[10px] font-semibold text-slate-400 uppercase mb-1">Active Project</label>
              <select
                value={selectedProjectId}
                onChange={(e) => setSelectedProjectId(e.target.value)}
                className="w-full p-2 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-none"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.projectCode} — {p.title}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Milestones Inspection Queue */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-100">
            <div>
              <h3 className="font-bold text-slate-900 text-sm">Milestones Physical Verification Queue</h3>
              <p className="text-xs text-slate-500">
                Inspect laboratory test reports, cross-sectional core samples, and geo-tagged site proofs
              </p>
            </div>
            {project && (
              <Link
                to={`/contracts/${project.id}`}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 inline-flex items-center space-x-1 self-start"
              >
                <span>Open Contract Details</span>
                <ExternalLink className="w-3 h-3" />
              </Link>
            )}
          </div>

          {loading ? (
            <div className="py-12 flex justify-center items-center text-slate-400 text-xs space-x-2">
              <Loader2 className="w-5 h-5 animate-spin text-brand-700" />
              <span>Loading inspection records...</span>
            </div>
          ) : loadError ? (
            <div className="p-5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center justify-between gap-4">
              <span>{loadError}</span>
              <button
                onClick={fetchProject}
                className="px-3 py-1.5 rounded-lg bg-rose-700 text-white font-semibold inline-flex items-center space-x-1"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry</span>
              </button>
            </div>
          ) : !project ? (
            <div className="text-center text-xs text-slate-400 py-8">No assigned projects found.</div>
          ) : (project.milestones || []).length === 0 ? (
            <div className="p-5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
              No milestone schedule has been configured for <strong>{project.projectCode}</strong> yet by the Department Officer.
            </div>
          ) : (
            <div className="space-y-4">
              {project.milestones.map((m: any) => (
                <div
                  key={m.id}
                  className="p-5 rounded-2xl border border-slate-200 bg-slate-50/60 space-y-4 hover:border-slate-300 transition-colors"
                >
                  <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                    <div className="space-y-1.5 max-w-2xl">
                      <div className="flex items-center space-x-2">
                        <span className="text-xs font-bold text-slate-500">Stage {m.sequenceNumber}</span>
                        <StatusBadge status={m.status} />
                      </div>
                      <h4 className="text-sm font-bold text-slate-900">{m.title}</h4>
                      <p className="text-xs text-slate-600 leading-relaxed">{m.description}</p>

                      {m.evidenceHash && (
                        <div className="text-[10px] text-slate-500 font-mono pt-1 flex items-center space-x-1">
                          <FileCheck2 className="w-3.5 h-3.5 text-accent-600" />
                          <span>SHA-256 Proof: {m.evidenceHash}</span>
                        </div>
                      )}
                    </div>

                    <div className="text-right space-y-2 self-end md:self-auto min-w-[180px]">
                      <div>
                        <div className="text-xs text-slate-400 font-medium">Stage Budget</div>
                        <div className="text-base font-extrabold text-slate-900">
                          {m.allocatedAmountFormatted}
                        </div>
                      </div>

                      <div>
                        {m.status === 'SUBMITTED' ? (
                          <button
                            onClick={() => openInspectModal(m)}
                            className="px-4 py-2 rounded-xl text-xs font-semibold bg-brand-800 hover:bg-brand-900 text-white shadow-sm flex items-center space-x-1.5"
                          >
                            <FileCheck2 className="w-3.5 h-3.5" />
                            <span>Conduct Physical Inspection</span>
                          </button>
                        ) : (
                          <div className="text-[11px] font-semibold text-slate-500">
                            {m.status === 'INSPECTED_PASSED' || m.status === 'APPROVED' || m.status === 'SETTLED' ? (
                              <span className="text-emerald-700 flex items-center justify-end space-x-1">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Inspection Passed</span>
                              </span>
                            ) : (
                              <span className="text-slate-400">Awaiting Submission</span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                  <MilestoneTimeline
                    compact
                    status={m.status}
                    paymentStatus={m.payment?.status}
                    inspectionRemarks={m.inspectionRemarks}
                    rejectionReason={m.rejectionReason}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Inspection Modal */}
      <Modal
        isOpen={inspectModalOpen}
        onClose={() => setInspectModalOpen(false)}
        title={`Inspection Report: ${selectedMilestone?.title}`}
        subtitle="Submit binding physical inspection findings conforming to MoRTH specifications."
      >
        <form onSubmit={handleRecordInspection} className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Inspection Determination</label>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setPassed(true)}
                className={`py-2.5 px-3 rounded-xl font-bold border text-xs flex items-center justify-center space-x-1.5 transition-all ${
                  passed
                    ? 'bg-emerald-50 border-emerald-500 text-emerald-800 ring-2 ring-emerald-500'
                    : 'bg-white border-slate-200 text-slate-600'
                }`}
              >
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>PASS Inspection</span>
              </button>

              <button
                type="button"
                onClick={() => setPassed(false)}
                className={`py-2.5 px-3 rounded-xl font-bold border text-xs flex items-center justify-center space-x-1.5 transition-all ${
                  !passed
                    ? 'bg-rose-50 border-rose-500 text-rose-800 ring-2 ring-rose-500'
                    : 'bg-white border-slate-200 text-slate-600'
                }`}
              >
                <XCircle className="w-4 h-4 text-rose-600" />
                <span>REJECT / Rectification</span>
              </button>
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Inspection Findings & Compaction Core Measurements
            </label>
            <textarea
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              rows={3}
              required
              className="w-full p-2.5 border border-slate-200 rounded-xl outline-none"
            ></textarea>
          </div>

          <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-[11px] text-slate-600">
            <strong>Immutable Record:</strong> Submitting this report records your digital signature on the Ethereum ledger. If passed, the milestone becomes eligible for Department Officer sign-off.
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-2.5 rounded-xl font-semibold bg-brand-800 hover:bg-brand-900 text-white shadow-sm disabled:opacity-50"
            >
              {isSubmitting ? 'Recording on Ledger...' : 'Confirm Binding Inspection Report'}
            </button>
          </div>
        </form>
      </Modal>
      {/* On-Chain Transaction Feedback Modal */}
      <TransactionModal
        isOpen={txModalOpen}
        onClose={() => {
          setTxModalOpen(false);
          setTxRetryHandler(null);
        }}
        status={txStatus}
        title={txTitle}
        txHash={txHash}
        blockNumber={txBlock}
        gasUsed={txGas}
        errorMessage={txError}
        isSepolia={isSepolia}
        onRetrySync={txRetryHandler || undefined}
        retryingSync={retryingSync}
      />
    </div>
  );
};
