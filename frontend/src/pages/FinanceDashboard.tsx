import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useWeb3 } from '../context/Web3Context';
import {
  aggregateProjectPayments,
  deriveFinanceMilestoneRows,
  filterPaymentsByProject,
} from '../context/financeHelpers';
import { StatusBadge } from '../components/StatusBadge';
import { BlockchainTxBadge } from '../components/BlockchainTxBadge';
import { Modal } from '../components/Modal';
import { TransactionModal, TxStepStatus } from '../components/TransactionModal';
import { resolveOnChainId } from '@tendertrace/shared';
import {
  CreditCard,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Layers,
} from 'lucide-react';

export const FinanceDashboard: React.FC = () => {
  const { user } = useAuth();
  const { account, isConnected, isSepolia, getContract, checkContractDeployed, assertTransactionDestination } = useWeb3();
  const [payments, setPayments] = useState<any[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [selectedProjectDetail, setSelectedProjectDetail] = useState<any>(null);
  const [summary, setSummary] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [projectLoading, setProjectLoading] = useState(false);
  const activeRequestIdRef = useRef(0);

  // Transaction execution modal state
  const [txModalOpen, setTxModalOpen] = useState(false);
  const [txStatus, setTxStatus] = useState<TxStepStatus>('IDLE');
  const [txTitle, setTxTitle] = useState('Blockchain Treasury Action');
  const [txHash, setTxHash] = useState<string | null>(null);
  const [txBlock, setTxBlock] = useState<number | null>(null);
  const [txGas, setTxGas] = useState<string | null>(null);
  const [txError, setTxError] = useState<string | null>(null);
  const [txRetryHandler, setTxRetryHandler] = useState<(() => Promise<void>) | null>(null);
  const [retryingSync, setRetryingSync] = useState(false);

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

  const loadProjectScope = async (projectId: string) => {
    if (!projectId) {
      setPayments([]);
      setSummary(null);
      setSelectedProjectDetail(null);
      return;
    }
    const reqId = ++activeRequestIdRef.current;
    setProjectLoading(true);
    try {
      const [paymentsRes, summaryRes, detailRes] = await Promise.all([
        api.get('/payments', { params: { projectId } }),
        api.get(`/payments/projects/${projectId}/summary`),
        api.get(`/projects/${projectId}`).catch(() => ({ data: { success: false, data: null } })),
      ]);

      if (activeRequestIdRef.current !== reqId) return;

      if (paymentsRes.data?.success && Array.isArray(paymentsRes.data.data)) {
        const isolated = filterPaymentsByProject(paymentsRes.data.data, projectId);
        setPayments(isolated);
        syncOnChainApprovalStates(isolated);
      } else {
        setPayments([]);
      }

      if (summaryRes.data?.success) {
        setSummary(summaryRes.data.data);
      } else {
        setSummary(null);
      }

      if (detailRes.data?.success) {
        setSelectedProjectDetail(detailRes.data.data);
      } else {
        setSelectedProjectDetail(null);
      }
    } catch (err) {
      if (activeRequestIdRef.current !== reqId) return;
      console.error('Failed to load project finance scope:', err);
      setPayments([]);
      setSummary(null);
    } finally {
      if (activeRequestIdRef.current === reqId) {
        setProjectLoading(false);
      }
    }
  };

  useEffect(() => {
    if (selectedProjectId) {
      loadProjectScope(selectedProjectId);
    }
  }, [selectedProjectId]);

  const fetchData = async () => {
    setLoading(true);
    try {
      const projectsRes = await api.get('/projects');
      if (projectsRes.data.success && Array.isArray(projectsRes.data.data)) {
        const list = projectsRes.data.data;
        setProjects(list);
        const activeId =
          selectedProjectId && list.some((p: any) => p.id === selectedProjectId)
            ? selectedProjectId
            : list.find((p: any) => p.projectCode === 'PRJ/2026/PWD/042')?.id || list[0]?.id || '';
        setSelectedProjectId(activeId);
        if (activeId) {
          await loadProjectScope(activeId);
        }
      }
    } catch (err) {
      console.error('Failed to load finance data:', err);
    } finally {
      setLoading(false);
    }
  };

  const selectedProject = useMemo(
    () => selectedProjectDetail || projects.find((p: any) => p.id === selectedProjectId) || null,
    [selectedProjectDetail, projects, selectedProjectId]
  );

  const scopedPayments = useMemo(
    () => filterPaymentsByProject(payments, selectedProjectId),
    [payments, selectedProjectId]
  );

  const effectiveSummary = useMemo(() => {
    const budgetPaise = summary?.totalBudgetPaise ?? selectedProject?.totalBudgetPaise ?? '0';
    const localAgg = aggregateProjectPayments(scopedPayments, budgetPaise, selectedProjectId);
    if (!summary || summary.projectId !== selectedProjectId) {
      return localAgg;
    }
    return {
      ...localAgg,
      ...summary,
    };
  }, [summary, scopedPayments, selectedProject, selectedProjectId]);

  const milestoneRows = useMemo(() => {
    const rawMilestones =
      (summary?.projectId === selectedProjectId && Array.isArray(summary?.milestones) && summary.milestones.length > 0
        ? summary.milestones
        : selectedProject?.milestones) || [];
    const budgetAllocated = Boolean(
      summary?.projectId === selectedProjectId && summary?.budgetAllocated !== undefined
        ? summary.budgetAllocated
        : selectedProject?.budgetAllocated
    );
    return deriveFinanceMilestoneRows(rawMilestones, scopedPayments, budgetAllocated, selectedProjectId);
  }, [summary, selectedProject, scopedPayments, selectedProjectId]);

  const handleApprovePayment = async (id: string) => {
    const payment = scopedPayments.find((p: any) => p.id === id) || payments.find((p: any) => p.id === id);
    const onChainRecBefore = onChainApprovals[id];
    const isSecondStep = (onChainRecBefore?.state || payment?.status) === 'PARTIALLY_APPROVED';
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
      setTxRetryHandler(null);

      try {
        if (!isSepolia) {
          throw new Error('Wrong network: switch MetaMask to Ethereum Sepolia (Chain ID 11155111).');
        }
        if (user?.walletAddress && account && account.toLowerCase() !== user.walletAddress.toLowerCase()) {
          throw new Error(
            `Wrong MetaMask account connected (${account}). Switch MetaMask to your Finance Officer wallet (${user.walletAddress}).`
          );
        }

        const contract = await getContract('FundManagement', true);
        if (!contract) throw new Error('Could not initialize contract with signer.');

        if (account) {
          const alreadyApprovedOnChain = await contract.hasApprovedPayment(numericPaymentId, account).catch(() => false);
          if (alreadyApprovedOnChain) {
            throw new Error(
              'Duplicate approval blocked before MetaMask: this Finance Officer wallet already signed this payment on Sepolia.'
            );
          }
        }

        await assertTransactionDestination(contract, 'FundManagement', 'approvePayment', [numericPaymentId]);

        const tx = await contract.approvePayment(numericPaymentId);
        const submittedHash = tx.hash;
        setTxHash(submittedHash);
        setTxStatus('SUBMITTED');

        const receipt = await tx.wait();
        if (receipt && receipt.status === 1) {
          setTxBlock(receipt.blockNumber);
          setTxGas(receipt.gasUsed?.toString());

          const onChainRec = await contract.payments(numericPaymentId);
          const onChainCount = Number(onChainRec?.approvalCount ?? 1);

          const runApproveSync = async () => {
            setTxStatus('CONFIRMED_ON_CHAIN_SYNC_PENDING');
            setTxError(null);
            setRetryingSync(true);
            try {
              const apiRes = await api.post(`/payments/${id}/approve`, {
                comments: isSecondStep
                  ? 'Second distinct finance co-signature confirmed on-chain (2/2).'
                  : 'First finance officer authorization recorded on-chain (1/2).',
                blockchainTxHash: submittedHash,
                isSimulated: false,
              });
              setTxRetryHandler(null);
              setTxTitle(
                onChainCount >= 2 || apiRes.data?.data?.status === 'APPROVED'
                  ? 'Dual Approval Confirmed On-Chain (2/2)'
                  : 'First Signature Confirmed On-Chain (1/2 — Partial)'
              );
              setTxStatus('CONFIRMED');
              await fetchData();
            } catch (syncErr: any) {
              setTxStatus('CONFIRMED_ON_CHAIN_SYNC_PENDING');
              setTxError(
                syncErr.response?.data?.error ||
                  syncErr.message ||
                  'Transaction confirmed on Sepolia, but backend approval sync failed. Click Retry Sync without re-signing.'
              );
              setTxRetryHandler(() => runApproveSync);
            } finally {
              setRetryingSync(false);
            }
          };
          await runApproveSync();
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
    setIsSimulated(!isConnected);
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
      setTxRetryHandler(null);

      try {
        if (!isSepolia) {
          throw new Error('Wrong network: switch MetaMask to Ethereum Sepolia (Chain ID 11155111).');
        }
        if (user?.walletAddress && account && account.toLowerCase() !== user.walletAddress.toLowerCase()) {
          throw new Error(
            `Wrong MetaMask account connected (${account}). Switch MetaMask to your Finance Officer wallet (${user.walletAddress}).`
          );
        }

        const contract = await getContract('FundManagement', true);
        if (!contract) throw new Error('Could not initialize contract with signer.');

        const onChainRec = await contract.payments(numericPaymentId).catch(() => null);
        if (onChainRec && Number(onChainRec.approvalCount ?? 0) < 2) {
          throw new Error(
            'Dual approval threshold not met on Sepolia: FundManagement requires approvalCount = 2 before settlement.'
          );
        }

        await assertTransactionDestination(contract, 'FundManagement', 'confirmPaymentSettlement', [
          numericPaymentId,
          bankReference,
          false,
        ]);

        const tx = await contract.confirmPaymentSettlement(numericPaymentId, bankReference, false);
        const submittedHash = tx.hash;
        setTxHash(submittedHash);
        setTxStatus('SUBMITTED');

        const receipt = await tx.wait();
        if (receipt && receipt.status === 1) {
          setTxBlock(receipt.blockNumber);
          setTxGas(receipt.gasUsed?.toString());

          const runSettleSync = async () => {
            setTxStatus('CONFIRMED_ON_CHAIN_SYNC_PENDING');
            setTxError(null);
            setRetryingSync(true);
            try {
              await api.post(`/payments/${selectedPayment.id}/settle`, {
                externalBankReference: bankReference,
                isSimulated: false,
                blockchainTxHash: submittedHash,
              });
              setTxRetryHandler(null);
              setTxStatus('CONFIRMED');
              setSettleModalOpen(false);
              await fetchData();
            } catch (syncErr: any) {
              setTxStatus('CONFIRMED_ON_CHAIN_SYNC_PENDING');
              setTxError(
                syncErr.response?.data?.error ||
                  syncErr.message ||
                  'Settlement confirmed on Sepolia, but backend sync failed. Click Retry Sync without resubmitting.'
              );
              setTxRetryHandler(() => runSettleSync);
            } finally {
              setRetryingSync(false);
            }
          };
          await runSettleSync();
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

        {/* Contractor & Project Context Bar */}
        {selectedProject && (
          <div className="bg-white px-5 py-3.5 rounded-2xl border border-slate-200 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono font-bold text-brand-900">{selectedProject.projectCode}</span>
              <span className="text-slate-400">•</span>
              <span className="font-semibold text-slate-800">{selectedProject.title}</span>
              {(selectedProject.contractor || summary?.contractor) && (
                <>
                  <span className="text-slate-400">•</span>
                  <span className="text-slate-700">
                    Contractor:{' '}
                    <strong className="text-slate-900">
                      {selectedProject.contractor?.companyName || summary?.contractor?.companyName}
                    </strong>
                    {(selectedProject.contractor?.registrationNumber || summary?.contractor?.registrationNumber) && (
                      <span className="text-slate-500">
                        {' '}({selectedProject.contractor?.registrationNumber || summary?.contractor?.registrationNumber})
                      </span>
                    )}
                  </span>
                </>
              )}
            </div>
            {(selectedProject.contractor?.walletAddress || summary?.contractor?.walletAddress) && (
              <span className="font-mono text-[11px] bg-slate-100 text-slate-700 px-2.5 py-1 rounded-lg border border-slate-200">
                Payee Wallet: {selectedProject.contractor?.walletAddress || summary?.contractor?.walletAddress}
              </span>
            )}
          </div>
        )}

        {/* Treasury Metrics Cards */}
        {selectedProject && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
              <div className="text-xs text-slate-500 font-medium">Sanctioned Project Budget</div>
              <div className="text-2xl font-extrabold text-slate-900 mt-1">
                {effectiveSummary.totalBudgetFormatted}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                {selectedProject.projectCode} • {selectedProject.budgetAllocated ? 'Budget Allocated On-Chain' : 'Awaiting Admin Budget Allocation'}
              </div>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
              <div className="text-xs text-slate-500 font-medium">Approved for Disbursement</div>
              <div className="text-2xl font-extrabold text-blue-700 mt-1">
                {effectiveSummary.approvedFormatted}
              </div>
              <div className="text-[11px] text-blue-600 mt-0.5">
                {effectiveSummary.approvedCount} approved payment(s) awaiting UTR
              </div>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
              <div className="text-xs text-slate-500 font-medium">Settled Bank Payments</div>
              <div className="text-2xl font-extrabold text-emerald-700 mt-1">
                {effectiveSummary.settledFormatted}
              </div>
              <div className="text-[11px] text-emerald-600 mt-0.5">
                {effectiveSummary.settledCount} settled transfer(s)
              </div>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
              <div className="text-xs text-slate-500 font-medium">Remaining Budget Balance</div>
              <div className="text-2xl font-extrabold text-brand-900 mt-1">
                {effectiveSummary.remainingBudgetFormatted}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                Uncommitted after approved: {effectiveSummary.uncommittedBudgetFormatted}
              </div>
            </div>
          </div>
        )}

        {/* Selected Project Milestones & Financial Eligibility Section */}
        {selectedProject && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="font-bold text-slate-900 text-sm flex items-center space-x-2">
                  <Layers className="w-4 h-4 text-brand-700" />
                  <span>Project Milestones &amp; Financial Approval Lifecycle ({selectedProject.projectCode})</span>
                </h3>
                <p className="text-xs text-slate-500">
                  Tracks engineer inspection, department officer approval, finance disbursement eligibility, and settled totals per milestone
                </p>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <span className="font-semibold text-slate-500">{milestoneRows.length} Milestone(s)</span>
                {!selectedProject.budgetAllocated && (
                  <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 inline-flex items-center space-x-1">
                    <AlertCircle className="w-3.5 h-3.5" />
                    <span>Admin On-Chain Budget Allocation Required Before Payment Requests</span>
                  </span>
                )}
              </div>
            </div>

            {loading || projectLoading ? (
              <div className="py-10 flex justify-center items-center text-slate-400 text-xs space-x-2">
                <Loader2 className="w-4 h-4 animate-spin text-brand-700" />
                <span>Loading project milestones...</span>
              </div>
            ) : milestoneRows.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                No milestones configured for {selectedProject.projectCode}.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 font-semibold border-b border-slate-100">
                    <tr>
                      <th className="py-3 px-4">Milestone</th>
                      <th className="py-3 px-4">Allocated</th>
                      <th className="py-3 px-4">Engineer Verification</th>
                      <th className="py-3 px-4">Department Approval</th>
                      <th className="py-3 px-4">Finance Eligibility</th>
                      <th className="py-3 px-4">Payment Ref / Status</th>
                      <th className="py-3 px-4">Approved</th>
                      <th className="py-3 px-4">Settled</th>
                      <th className="py-3 px-4">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {milestoneRows.map((ms) => {
                      const linkedPayment = ms.paymentId
                        ? scopedPayments.find((p) => p.id === ms.paymentId)
                        : null;
                      const alreadySignedByMe = Boolean(
                        linkedPayment &&
                          ((linkedPayment.firstApproverId && linkedPayment.firstApproverId === user?.id) ||
                            (onChainApprovals[linkedPayment.id]?.firstApprover &&
                              account &&
                              onChainApprovals[linkedPayment.id].firstApprover.toLowerCase() === account.toLowerCase()))
                      );
                      return (
                        <tr key={ms.id} className="hover:bg-slate-50/60">
                          <td className="py-3.5 px-4">
                            <div className="font-bold text-slate-900">
                              #{ms.sequenceNumber} — {ms.title}
                            </div>
                            <div className="mt-1">
                              <StatusBadge status={ms.status} />
                            </div>
                          </td>
                          <td className="py-3.5 px-4 font-bold text-slate-900">
                            {ms.allocatedAmountFormatted}
                          </td>
                          <td className="py-3.5 px-4">
                            <span
                              className={`inline-flex items-center space-x-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                                ms.engineerVerified
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : ms.engineerVerificationStatus === 'FAILED'
                                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                                    : 'bg-slate-100 text-slate-600 border-slate-200'
                              }`}
                            >
                              {ms.engineerVerified && <CheckCircle2 className="w-3 h-3" />}
                              <span>{ms.engineerVerificationStatus}</span>
                            </span>
                          </td>
                          <td className="py-3.5 px-4">
                            <span
                              className={`inline-flex items-center space-x-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                                ms.departmentApproved
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : ms.departmentApprovalStatus === 'REJECTED'
                                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                                    : 'bg-slate-100 text-slate-600 border-slate-200'
                              }`}
                            >
                              {ms.departmentApproved && <CheckCircle2 className="w-3 h-3" />}
                              <span>{ms.departmentApprovalStatus}</span>
                            </span>
                          </td>
                          <td className="py-3.5 px-4">
                            <span
                              className={`inline-block px-2 py-0.5 rounded text-[11px] font-semibold border ${
                                ms.paymentStatus === 'SETTLED'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : ms.financeEligible
                                    ? 'bg-blue-50 text-blue-700 border-blue-200'
                                    : 'bg-amber-50 text-amber-800 border-amber-200'
                              }`}
                            >
                              {ms.financeEligibilityLabel}
                            </span>
                          </td>
                          <td className="py-3.5 px-4">
                            {ms.paymentReference ? (
                              <div className="space-y-1">
                                <div className="font-mono font-bold text-brand-900">{ms.paymentReference}</div>
                                <StatusBadge status={ms.paymentStatus || 'REQUESTED'} />
                                {ms.blockchainTxHash && (
                                  <div>
                                    <BlockchainTxBadge txHash={ms.blockchainTxHash} />
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-400 italic">No Payment Request</span>
                            )}
                          </td>
                          <td className="py-3.5 px-4 font-bold text-blue-700">
                            {ms.approvedAmountFormatted}
                          </td>
                          <td className="py-3.5 px-4 font-bold text-emerald-700">
                            {ms.settledAmountFormatted}
                          </td>
                          <td className="py-3.5 px-4">
                            {ms.precedingApprovalsComplete &&
                            selectedProject.budgetAllocated &&
                            linkedPayment &&
                            (linkedPayment.status === 'REQUESTED' || linkedPayment.status === 'PARTIALLY_APPROVED') ? (
                              alreadySignedByMe ? (
                                <span className="px-2 py-1 bg-indigo-50 text-indigo-700 border border-indigo-200 rounded text-[11px] font-semibold">
                                  Signed (1/2)
                                </span>
                              ) : (
                                <button
                                  onClick={() => handleApprovePayment(linkedPayment.id)}
                                  className="px-2.5 py-1 bg-brand-800 hover:bg-brand-900 text-white rounded-md text-[11px] font-semibold"
                                >
                                  {linkedPayment.status === 'PARTIALLY_APPROVED' ? 'Co-Sign (2/2)' : 'Sign (1/2)'}
                                </button>
                              )
                            ) : ms.precedingApprovalsComplete &&
                              linkedPayment?.status === 'APPROVED' ? (
                              <button
                                onClick={() => openSettleModal(linkedPayment)}
                                className="px-2.5 py-1 bg-emerald-700 hover:bg-emerald-800 text-white rounded-md text-[11px] font-semibold"
                              >
                                Record Settlement
                              </button>
                            ) : (
                              <span className="text-[11px] text-slate-400">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Payments Queue Table (Strictly Scoped to Selected Project) */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-5 border-b border-slate-100 flex justify-between items-center">
            <div>
              <h3 className="font-bold text-slate-900 text-sm">
                Disbursement Requests &amp; Settlements {selectedProject ? `(${selectedProject.projectCode})` : ''}
              </h3>
              <p className="text-xs text-slate-500">
                Review milestone claims belonging strictly to the selected project, authorize dual-control funds, and record bank UTRs
              </p>
            </div>
            <span className="text-xs font-semibold text-slate-500">{scopedPayments.length} Payment Record(s)</span>
          </div>

          {loading || projectLoading ? (
            <div className="py-12 flex justify-center items-center text-slate-400 text-xs space-x-2">
              <Loader2 className="w-5 h-5 animate-spin text-brand-700" />
              <span>Loading treasury payments...</span>
            </div>
          ) : scopedPayments.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 space-y-1">
              <div className="font-semibold text-slate-700">
                No disbursement requests or settled payments exist yet for {selectedProject?.projectCode || 'this project'}.
              </div>
              <div>
                {selectedProject && !selectedProject.budgetAllocated
                  ? 'Admin on-chain budget allocation is pending before contractor or department payment requests can be submitted.'
                  : 'Once an approved milestone has a submitted payment request, it will appear here and reconcile with the summary cards above.'}
              </div>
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
                  {scopedPayments.map((py) => {
                    const onChain = onChainApprovals[py.id];
                    const effectiveCount = onChain ? onChain.approvalCount : (py.approvalCount ?? (py.status === 'APPROVED' || py.status === 'SETTLED' ? 2 : py.status === 'PARTIALLY_APPROVED' ? 1 : 0));
                    const alreadySignedByMe = Boolean(
                      (py.firstApproverId && py.firstApproverId === user?.id) ||
                        (onChain?.firstApprover &&
                          account &&
                          onChain.firstApprover.toLowerCase() === account.toLowerCase())
                    );
                    return (
                    <tr key={py.id} className="hover:bg-slate-50/60">
                      <td className="py-3.5 px-4 font-mono font-bold text-brand-900 space-y-1">
                        <div>{py.paymentReference}</div>
                        {py.blockchainTxHash && (
                          <div>
                            <BlockchainTxBadge txHash={py.blockchainTxHash} />
                          </div>
                        )}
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
        onRetrySync={txRetryHandler || undefined}
        retryingSync={retryingSync}
      />
    </div>
  );
};
