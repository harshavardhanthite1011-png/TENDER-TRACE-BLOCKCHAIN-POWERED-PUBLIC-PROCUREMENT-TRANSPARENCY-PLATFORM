import React, { useEffect, useState } from 'react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useWeb3 } from '../context/Web3Context';
import { StatusBadge } from '../components/StatusBadge';
import { BlockchainTxBadge } from '../components/BlockchainTxBadge';
import { Modal } from '../components/Modal';
import { TransactionModal, TxStepStatus } from '../components/TransactionModal';
import { resolveOnChainId } from '@tendertrace/shared';
import {
  CreditCard,
  Loader2,
} from 'lucide-react';

export const FinanceDashboard: React.FC = () => {
  const { user } = useAuth();
  const { isConnected, isSepolia, getContract, checkContractDeployed } = useWeb3();
  const [payments, setPayments] = useState<any[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [summary, setSummary] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  // Transaction execution modal state
  const [txModalOpen, setTxModalOpen] = useState(false);
  const [txStatus, setTxStatus] = useState<TxStepStatus>('IDLE');
  const [txTitle, setTxTitle] = useState('Blockchain Treasury Action');
  const [txHash, setTxHash] = useState<string | null>(null);
  const [txBlock, setTxBlock] = useState<number | null>(null);
  const [txGas, setTxGas] = useState<string | null>(null);
  const [txError, setTxError] = useState<string | null>(null);

  // Settlement Modal
  const [settleModalOpen, setSettleModalOpen] = useState(false);
  const [selectedPayment, setSelectedPayment] = useState<any>(null);
  const [bankReference, setBankReference] = useState('');
  const [isSimulated, setIsSimulated] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [onChainApprovals, setOnChainApprovals] = useState<
    Record<string, { state: string; approvalCount: number; firstApprover: string; approvedBy: string }>
  >({});

  useEffect(() => {
    fetchData();
  }, []);

  const syncOnChainApprovalStates = async (paymentList: any[]) => {
    if (!isConnected || paymentList.length === 0) return;
    try {
      const deployed = await checkContractDeployed('FundManagement');
      if (!deployed.deployed) return;
      const contract = await getContract('FundManagement', false);
      if (!contract) return;

      const stateLabels: Record<number, string> = {
        0: 'REQUESTED',
        1: 'APPROVED',
        2: 'SETTLED',
        3: 'REJECTED',
        4: 'PARTIALLY_APPROVED',
      };

      const nextMap: Record<string, { state: string; approvalCount: number; firstApprover: string; approvedBy: string }> = {};
      await Promise.all(
        paymentList.map(async (py) => {
          const onChainId = resolveOnChainId(py.paymentReference || py.id, py.onChainPaymentId);
          try {
            const rec = await contract.payments(onChainId);
            if (rec && rec.id && BigInt(rec.id) > 0n) {
              nextMap[py.id] = {
                state: stateLabels[Number(rec.state)] || 'REQUESTED',
                approvalCount: Number(rec.approvalCount ?? 0),
                firstApprover: rec.firstApprover,
                approvedBy: rec.approvedBy,
              };
            }
          } catch {
            // Payment may be off-chain simulated record only
          }
        })
      );
      setOnChainApprovals(nextMap);
    } catch {
      // Wallet provider unavailable
    }
  };

  useEffect(() => {
    if (isConnected && payments.length > 0) {
      syncOnChainApprovalStates(payments);
    }
  }, [isConnected, payments]);

  const fetchSummaryForProject = async (projectId: string) => {
    if (!projectId) {
      setSummary(null);
      return;
    }
    try {
      const summaryRes = await api.get(`/payments/projects/${projectId}/summary`);
      if (summaryRes.data.success) setSummary(summaryRes.data.data);
    } catch {
      setSummary(null);
    }
  };

  useEffect(() => {
    if (selectedProjectId) {
      fetchSummaryForProject(selectedProjectId);
    }
  }, [selectedProjectId]);

  const fetchData = async () => {
    setLoading(true);
    try {
      const [paymentsRes, projectsRes] = await Promise.all([
        api.get('/payments'),
        api.get('/projects'),
      ]);
      if (paymentsRes.data.success) {
        setPayments(paymentsRes.data.data);
        syncOnChainApprovalStates(paymentsRes.data.data);
      }
      if (projectsRes.data.success && Array.isArray(projectsRes.data.data)) {
        const list = projectsRes.data.data;
        setProjects(list);
        const activeId =
          selectedProjectId && list.some((p: any) => p.id === selectedProjectId)
            ? selectedProjectId
            : list.find((p: any) => p.projectCode === 'PRJ/2026/PWD/042')?.id || list[0]?.id || '';
        setSelectedProjectId(activeId);
        if (activeId) {
          await fetchSummaryForProject(activeId);
        }
      }
    } catch (err) {
      console.error('Failed to load finance data:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleApprovePayment = async (id: string) => {
    const payment = payments.find((p: any) => p.id === id);
    const isSecondStep = payment?.status === 'PARTIALLY_APPROVED';
    const promptMsg = isSecondStep
      ? 'Co-sign final dual-finance approval (2/2) for this payment disbursement?'
      : 'Submit first finance authorization (1/2) for this milestone payment? A second distinct Finance Officer will still be required.';

    if (!window.confirm(promptMsg)) return;

    const numericPaymentId = resolveOnChainId(payment?.paymentReference || id, payment?.onChainPaymentId);

    let deployedCheck: { deployed: boolean; address: string | null; error?: string } = { deployed: false, address: null };
    if (isConnected) {
      deployedCheck = await checkContractDeployed('FundManagement');
    }

    if (isConnected && deployedCheck.deployed) {
      setTxTitle(isSecondStep ? 'Co-Sign Payment Approval (2/2) On-Chain' : 'Sign First Payment Approval (1/2) On-Chain');
      setTxModalOpen(true);
      setTxStatus('AWAITING_WALLET_APPROVAL');
      setTxError(null);
      setTxHash(null);

      try {
        const contract = await getContract('FundManagement', true);
        if (!contract) throw new Error('Could not initialize contract with signer.');

        const tx = await contract.approvePayment(numericPaymentId);
        setTxHash(tx.hash);
        setTxStatus('SUBMITTED');

        const receipt = await tx.wait();
        if (receipt && receipt.status === 1) {
          setTxBlock(receipt.blockNumber);
          setTxGas(receipt.gasUsed?.toString());

          const onChainRec = await contract.payments(numericPaymentId);
          const onChainCount = Number(onChainRec?.approvalCount ?? 1);

          const apiRes = await api.post(`/payments/${id}/approve`, {
            comments: isSecondStep
              ? 'Second distinct finance co-signature confirmed on-chain (2/2).'
              : 'First finance officer authorization recorded on-chain (1/2).',
            blockchainTxHash: tx.hash,
            isSimulated: false,
          });

          setTxTitle(
            onChainCount >= 2 || apiRes.data?.data?.status === 'APPROVED'
              ? 'Dual Approval Confirmed On-Chain (2/2)'
              : 'First Signature Confirmed On-Chain (1/2 — Partial)'
          );
          setTxStatus('CONFIRMED');
          fetchData();
        } else {
          throw new Error('Payment approval was reverted on-chain.');
        }
      } catch (err: any) {
        setTxStatus('FAILED');
        setTxError(err.response?.data?.error || err.reason || err.message || 'Payment approval transaction failed.');
      }
    } else {
      const reason = deployedCheck.error
        ? `${deployedCheck.error}\n\nWould you like to record this finance signature in local Demo Simulation mode?`
        : 'MetaMask wallet is not connected. Would you like to record this finance signature in local Demo Simulation mode?';

      if (window.confirm(reason)) {
        try {
          const apiRes = await api.post(`/payments/${id}/approve`, {
            comments: isSecondStep
              ? 'Second distinct finance co-signature confirmed (Demo mode).'
              : 'First finance authorization recorded (Demo mode).',
            isSimulated: true,
          });
          if (apiRes.data?.message) {
            alert(apiRes.data.message);
          }
          fetchData();
        } catch (err: any) {
          alert(err.response?.data?.error || 'Approval rejected by dual-control policy.');
        }
      }
    }
  };

  const openSettleModal = (payment: any) => {
    setSelectedPayment(payment);
    setBankReference(`RBI-NEFT-${new Date().getFullYear()}1128-${Math.floor(100000 + Math.random() * 900000)}`);
    setIsSimulated(true);
    setSettleModalOpen(true);
  };

  const handleConfirmSettlement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPayment) return;
    setIsSubmitting(true);

    const numericPaymentId = resolveOnChainId(
      selectedPayment.paymentReference || selectedPayment.id,
      selectedPayment.onChainPaymentId
    );

    let deployedCheck: { deployed: boolean; address: string | null; error?: string } = { deployed: false, address: null };
    if (isConnected) {
      deployedCheck = await checkContractDeployed('FundManagement');
    }

    if (isConnected && deployedCheck.deployed) {
      setTxTitle('Record Bank Settlement On-Chain');
      setTxModalOpen(true);
      setTxStatus('AWAITING_WALLET_APPROVAL');
      setTxError(null);
      setTxHash(null);

      try {
        const contract = await getContract('FundManagement', true);
        if (!contract) throw new Error('Could not initialize contract with signer.');

        const tx = await contract.confirmPaymentSettlement(numericPaymentId, bankReference, false);
        setTxHash(tx.hash);
        setTxStatus('SUBMITTED');

        const receipt = await tx.wait();
        if (receipt && receipt.status === 1) {
          setTxBlock(receipt.blockNumber);
          setTxGas(receipt.gasUsed?.toString());

          await api.post(`/payments/${selectedPayment.id}/settle`, {
            externalBankReference: bankReference,
            isSimulated: false,
            blockchainTxHash: tx.hash,
          });
          setTxStatus('CONFIRMED');
          setSettleModalOpen(false);
          fetchData();
        } else {
          throw new Error('Settlement transaction was reverted on-chain.');
        }
      } catch (err: any) {
        setTxStatus('FAILED');
        setTxError(err.response?.data?.error || err.reason || err.message || 'Settlement transaction failed.');
      } finally {
        setIsSubmitting(false);
      }
    } else {
      setIsSubmitting(false);
      const reason = deployedCheck.error
        ? `${deployedCheck.error}\n\nWould you like to confirm settlement in local Demo Simulation mode?`
        : 'MetaMask wallet is not connected. Would you like to confirm settlement in local Demo Simulation mode?';

      if (window.confirm(reason)) {
        try {
          await api.post(`/payments/${selectedPayment.id}/settle`, {
            externalBankReference: bankReference,
            isSimulated: true,
          });
          alert('External bank settlement recorded in local demo mode.');
          setSettleModalOpen(false);
          fetchData();
        } catch (err: any) {
          alert(err.response?.data?.error || 'Settlement rejected.');
        }
      }
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 py-8">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        {/* Header */}
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div className="space-y-1">
            <div className="flex items-center space-x-2">
              <span className="text-xs font-bold text-teal-800 bg-teal-50 px-2.5 py-0.5 rounded uppercase">
                Finance & Treasury Officer
              </span>
              <span className="text-xs text-slate-400">•</span>
              <span className="text-xs text-slate-500">{user?.fullName}</span>
            </div>
            <h1 className="text-2xl font-bold text-slate-900">Treasury Disbursement & Settlement Dashboard</h1>
          </div>
          {projects.length > 0 && (
            <div className="min-w-[260px]">
              <label className="block text-[10px] font-semibold text-slate-400 uppercase mb-1">Summary Project</label>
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

        {/* Treasury Metrics Cards */}
        {summary && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
              <div className="text-xs text-slate-500 font-medium">Sanctioned Project Budget</div>
              <div className="text-2xl font-extrabold text-slate-900 mt-1">
                {summary.totalBudgetFormatted}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">Paise-precision limit</div>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
              <div className="text-xs text-slate-500 font-medium">Approved for Disbursement</div>
              <div className="text-2xl font-extrabold text-blue-700 mt-1">
                {summary.approvedFormatted}
              </div>
              <div className="text-[11px] text-blue-600 mt-0.5">Awaiting bank UTR reference</div>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
              <div className="text-xs text-slate-500 font-medium">Settled Bank Payments</div>
              <div className="text-2xl font-extrabold text-emerald-700 mt-1">
                {summary.settledFormatted}
              </div>
              <div className="text-[11px] text-emerald-600 mt-0.5">Confirmed NEFT/RTGS</div>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
              <div className="text-xs text-slate-500 font-medium">Remaining Budget Balance</div>
              <div className="text-2xl font-extrabold text-brand-900 mt-1">
                {summary.remainingBudgetFormatted}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">Safe ceiling invariant</div>
            </div>
          </div>
        )}

        {/* Payments Queue Table */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-5 border-b border-slate-100 flex justify-between items-center">
            <div>
              <h3 className="font-bold text-slate-900 text-sm">Disbursement Requests & Settlements</h3>
              <p className="text-xs text-slate-500">
                Review milestone claims, authorize treasury funds, and record confirmed external bank UTRs
              </p>
            </div>
            <span className="text-xs font-semibold text-slate-500">{payments.length} Payment Record(s)</span>
          </div>

          {loading ? (
            <div className="py-12 flex justify-center items-center text-slate-400 text-xs space-x-2">
              <Loader2 className="w-5 h-5 animate-spin text-brand-700" />
              <span>Loading treasury payments...</span>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 font-semibold border-b border-slate-100">
                  <tr>
                    <th className="py-3 px-4">Payment Reference</th>
                    <th className="py-3 px-4">Milestone</th>
                    <th className="py-3 px-4">Amount</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">External Bank Reference</th>
                    <th className="py-3 px-4">Treasury Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {payments.map((py) => {
                    const onChain = onChainApprovals[py.id];
                    const effectiveCount = onChain ? onChain.approvalCount : (py.approvalCount ?? (py.status === 'APPROVED' || py.status === 'SETTLED' ? 2 : py.status === 'PARTIALLY_APPROVED' ? 1 : 0));
                    const alreadySignedByMe = py.firstApproverId && py.firstApproverId === user?.id;
                    return (
                    <tr key={py.id} className="hover:bg-slate-50/60">
                      <td className="py-3.5 px-4 font-mono font-bold text-brand-900">
                        {py.paymentReference}
                      </td>
                      <td className="py-3.5 px-4 font-medium text-slate-800">
                        {py.milestone?.title || 'Milestone Settlement'}
                      </td>
                      <td className="py-3.5 px-4 font-extrabold text-slate-900">
                        {py.amountFormatted}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="space-y-1">
                          <StatusBadge status={onChain?.state || py.status} />
                          <div className="text-[10px] text-slate-500 font-medium">
                            {onChain ? (
                              <span className="text-brand-700 font-semibold">
                                On-Chain: {onChain.approvalCount}/2 signatures
                              </span>
                            ) : (
                              <span>Dual Approval: {effectiveCount}/2 signatures</span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        {py.externalBankReference ? (
                          <div className="font-mono text-[11px] text-slate-700">
                            <div>{py.externalBankReference}</div>
                            {py.isSimulated && (
                              <span className="text-[9px] text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">
                                Simulated Transfer
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-400 italic">Pending Bank Transfer</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center space-x-2">
                          {(py.status === 'REQUESTED' || py.status === 'PARTIALLY_APPROVED') && (
                            alreadySignedByMe ? (
                              <span className="px-2.5 py-1 bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-md text-[11px] font-semibold">
                                Signed (1/2) — Awaiting Co-Signer
                              </span>
                            ) : (
                              <button
                                onClick={() => handleApprovePayment(py.id)}
                                className="px-2.5 py-1 bg-brand-800 hover:bg-brand-900 text-white rounded-md text-[11px] font-semibold"
                              >
                                {py.status === 'PARTIALLY_APPROVED' ? 'Co-Sign Approval (2/2)' : 'Sign Approval (1/2)'}
                              </button>
                            )
                          )}
                          {py.status === 'APPROVED' && (
                            <button
                              onClick={() => openSettleModal(py)}
                              className="px-2.5 py-1 bg-emerald-700 hover:bg-emerald-800 text-white rounded-md text-[11px] font-semibold flex items-center space-x-1"
                            >
                              <CreditCard className="w-3 h-3" />
                              <span>Record Settlement</span>
                            </button>
                          )}
                          {py.status === 'SETTLED' && (
                            <BlockchainTxBadge txHash={py.blockchainTxHash} />
                          )}
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Record Bank Settlement Modal */}
      <Modal
        isOpen={settleModalOpen}
        onClose={() => setSettleModalOpen(false)}
        title={`Record Confirmed INR Settlement: ${selectedPayment?.paymentReference}`}
        subtitle="Confirm that funds were transferred through the authorized banking system (NEFT/RTGS)."
      >
        <form onSubmit={handleConfirmSettlement} className="space-y-4 text-xs">
          <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-900">
            <div className="font-bold">Amount to Settle: {selectedPayment?.amountFormatted}</div>
            <div className="text-[11px] text-emerald-700 mt-0.5">
              Strict Rule: Actual payments remain in INR through the banking system.
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              External Banking Reference (UTR / NEFT Confirmation)
            </label>
            <input
              type="text"
              value={bankReference}
              onChange={(e) => setBankReference(e.target.value)}
              required
              placeholder="e.g. RBI-NEFT-20261128-0098231"
              className="w-full p-2.5 border border-slate-200 rounded-xl outline-none font-mono"
            />
          </div>

          <div className="flex items-center space-x-2 pt-1">
            <input
              type="checkbox"
              id="isSimulated"
              checked={isSimulated}
              onChange={(e) => setIsSimulated(e.target.checked)}
              className="rounded text-brand-600 focus:ring-brand-500"
            />
            <label htmlFor="isSimulated" className="text-slate-700 font-medium cursor-pointer">
              Mark as Simulated Bank Settlement (Mandatory for test environment)
            </label>
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-2.5 rounded-xl font-semibold bg-emerald-700 hover:bg-emerald-800 text-white shadow-sm disabled:opacity-50"
            >
              {isSubmitting ? 'Recording on Ledger...' : 'Mark Payment SETTLED & Anchor on-chain'}
            </button>
          </div>
        </form>
      </Modal>
      {/* On-Chain Transaction Feedback Modal */}
      <TransactionModal
        isOpen={txModalOpen}
        onClose={() => setTxModalOpen(false)}
        status={txStatus}
        title={txTitle}
        txHash={txHash}
        blockNumber={txBlock}
        gasUsed={txGas}
        errorMessage={txError}
        isSepolia={isSepolia}
      />
    </div>
  );
};
