import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useWeb3 } from '../context/Web3Context';
import { StatusBadge } from '../components/StatusBadge';
import { BlockchainTxBadge } from '../components/BlockchainTxBadge';
import { MilestoneTimeline } from '../components/MilestoneTimeline';
import { Modal } from '../components/Modal';
import { TransactionModal, TxStepStatus } from '../components/TransactionModal';
import { resolveOnChainId } from '@tendertrace/shared';
import {
  Plus,
  CheckCircle2,
  Loader2,
  Coins,
  ShieldCheck,
  RefreshCw,
  ExternalLink,
} from 'lucide-react';

const PENDING_TENDER_SYNC_KEY = 'tendertrace_pending_tender_sync';
const PENDING_BUDGET_SYNC_KEY = 'tendertrace_pending_budget_sync';
const PENDING_MILESTONE_SYNC_KEY = 'tendertrace_pending_milestone_sync';

interface PendingTenderSync {
  txHash: string;
  blockNumber?: number;
  gasUsed?: string;
  onChainTenderId?: string;
  tenderNumber?: string;
  title?: string;
  description?: string;
  category?: string;
  location?: string;
}

interface PendingBudgetSync {
  projectId: string;
  onChainProjectId: string;
  txHash: string;
  blockNumber?: number;
  gasUsed?: string;
  errorMessage?: string;
}

interface PendingMilestoneSync {
  projectId: string;
  sequenceNumber: number;
  title: string;
  description: string;
  allocatedAmountRupees: number;
  onChainMilestoneId?: string;
  txHash: string;
  blockNumber?: number;
  gasUsed?: string;
  errorMessage?: string;
}

export const GovernmentDashboard: React.FC = () => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'GOVERNMENT_ADMIN';
  const isOfficer = user?.role === 'DEPARTMENT_OFFICER';
  const { account, isConnected, isSepolia, getContract, checkContractDeployed, assertTransactionDestination } = useWeb3();
  const [tenders, setTenders] = useState<any[]>([]);
  const [contractors, setContractors] = useState<any[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // Bids viewer & milestone configuration modal states
  const [bidsModalOpen, setBidsModalOpen] = useState(false);
  const [tenderBids, setTenderBids] = useState<any[]>([]);
  const [tenderBidsMeta, setTenderBidsMeta] = useState<any>(null);
  const [closureStatusByTender, setClosureStatusByTender] = useState<Record<string, any>>({});
  const [closingTxPendingByTender, setClosingTxPendingByTender] = useState<Record<string, string>>({});
  const [closingTxErrorByTender, setClosingTxErrorByTender] = useState<Record<string, string>>({});
  const [awardEligibleBids, setAwardEligibleBids] = useState<any[]>([]);
  const [awardBidsLoading, setAwardBidsLoading] = useState(false);
  const [onChainEligibilityByWallet, setOnChainEligibilityByWallet] = useState<
    Record<string, { isRegistered: boolean; isBlacklisted: boolean; eligibleToBid: boolean; rpcError?: string | null }>
  >({});
  const [milestoneModalOpen, setMilestoneModalOpen] = useState(false);
  const [selectedProject, setSelectedProject] = useState<any>(null);
  const [msTitle, setMsTitle] = useState('');
  const [msDescription, setMsDescription] = useState('');
  const [msAmountRupees, setMsAmountRupees] = useState('');
  const [msSequence, setMsSequence] = useState('1');

  // Transaction execution modal state
  const [txModalOpen, setTxModalOpen] = useState(false);
  const [txStatus, setTxStatus] = useState<TxStepStatus>('IDLE');
  const [txTitle, setTxTitle] = useState('Blockchain Action');
  const [txHash, setTxHash] = useState<string | null>(null);
  const [txBlock, setTxBlock] = useState<number | null>(null);
  const [txGas, setTxGas] = useState<string | null>(null);
  const [txError, setTxError] = useState<string | null>(null);
  const [txRetryHandler, setTxRetryHandler] = useState<(() => Promise<void>) | null>(null);
  const [retryingBudgetSync, setRetryingBudgetSync] = useState(false);
  const [pendingBudgetSyncByProject, setPendingBudgetSyncByProject] = useState<Record<string, PendingBudgetSync>>(() => {
    try {
      const saved = localStorage.getItem(PENDING_BUDGET_SYNC_KEY);
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });
  const [pendingMilestoneSyncByProject, setPendingMilestoneSyncByProject] = useState<
    Record<string, PendingMilestoneSync>
  >(() => {
    try {
      const saved = localStorage.getItem(PENDING_MILESTONE_SYNC_KEY);
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  // Modal states
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [awardModalOpen, setAwardModalOpen] = useState(false);
  const [selectedTender, setSelectedTender] = useState<any>(null);

  // Form states for Create Tender
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [budgetRupees, setBudgetRupees] = useState('');
  const [category, setCategory] = useState('Roads & Highways');
  const [location, setLocation] = useState('Pune District, Maharashtra');
  const [closingDays, setClosingDays] = useState('14');
  const [closingUnit, setClosingUnit] = useState<'days' | 'minutes'>('days');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [pendingSync, setPendingSync] = useState<PendingTenderSync | null>(() => {
    try {
      const saved = localStorage.getItem(PENDING_TENDER_SYNC_KEY);
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [syncNotice, setSyncNotice] = useState<{ type: 'success' | 'warning' | 'error'; message: string } | null>(null);
  const [retryingSync, setRetryingSync] = useState(false);

  // Form states for Award Tender
  const [selectedContractorId, setSelectedContractorId] = useState('');
  const [awardedRupees, setAwardedRupees] = useState('');
  const [awardReason, setAwardReason] = useState('Lowest qualified responsive bidder (L1).');

  // Form states for Admin Contractor Registration (BiddingSystem onlyRole(ADMIN_ROLE))
  const [registerModalOpen, setRegisterModalOpen] = useState(false);
  const [contractorWalletInput, setContractorWalletInput] = useState('');
  const [contractorCompanyInput, setContractorCompanyInput] = useState('');
  const [contractorRegNoInput, setContractorRegNoInput] = useState('');
  const [contractorPanInput, setContractorPanInput] = useState('');
  const [contractorGstinInput, setContractorGstinInput] = useState('');

  useEffect(() => {
    fetchTenders();
  }, []);

  const fetchTenders = async () => {
    setLoading(true);
    try {
      const [tendersRes, contractorsRes, projectsRes] = await Promise.all([
        api.get('/tenders'),
        api.get('/tenders/contractors').catch(() => ({ data: { success: false, data: [] } })),
        api.get('/projects'),
      ]);
      if (tendersRes.data.success) {
        setTenders(tendersRes.data.data);
        const activeTenders = tendersRes.data.data.filter(
          (t: any) => t.status === 'PUBLISHED' || t.status === 'EVALUATION' || t.status === 'AWARDED'
        );
        const closurePairs = await Promise.all(
          activeTenders.map(async (t: any) => {
            try {
              const cRes = await api.get(`/tenders/${t.id}/closure-status`);
              return [t.id, cRes.data?.success ? cRes.data.data : null] as const;
            } catch {
              return [t.id, null] as const;
            }
          })
        );
        const closureMap: Record<string, any> = {};
        for (const [tid, st] of closurePairs) {
          if (st) closureMap[tid] = st;
        }
        setClosureStatusByTender(closureMap);
      }
      if (contractorsRes.data.success && Array.isArray(contractorsRes.data.data)) {
        const cleanList = contractorsRes.data.data.filter(
          (c: any) =>
            String(c.contractorType || '').toUpperCase() !== 'DEMO' &&
            String(c.registrationNumber || '').toUpperCase() !== 'DEMO-TT-001'
        );
        setContractors(cleanList);
        const eligResults = await Promise.all(
          cleanList.map(async (c: any) => {
            try {
              const eRes = await api.get(`/tenders/contractors/eligibility/${c.walletAddress}`);
              return [
                String(c.walletAddress).toLowerCase(),
                {
                  isRegistered: Boolean(eRes.data?.data?.onChainStatus?.isRegistered),
                  isBlacklisted: Boolean(eRes.data?.data?.onChainStatus?.isBlacklisted),
                  eligibleToBid: Boolean(eRes.data?.data?.eligibleToBid),
                  rpcError: eRes.data?.data?.onChainStatus?.rpcError || null,
                },
              ] as const;
            } catch {
              return [
                String(c.walletAddress).toLowerCase(),
                { isRegistered: false, isBlacklisted: false, eligibleToBid: false, rpcError: 'Lookup failed' },
              ] as const;
            }
          })
        );
        const eligMap: Record<
          string,
          { isRegistered: boolean; isBlacklisted: boolean; eligibleToBid: boolean; rpcError?: string | null }
        > = {};
        for (const [w, status] of eligResults) eligMap[w] = status;
        setOnChainEligibilityByWallet(eligMap);
      }
      if (projectsRes.data.success && Array.isArray(projectsRes.data.data)) {
        const detailed = await Promise.all(
          projectsRes.data.data.map(async (p: any) => {
            try {
              const d = await api.get(`/projects/${p.id}`);
              return d.data?.success ? d.data.data : p;
            } catch {
              return p;
            }
          })
        );
        setProjects(detailed);
      }
    } catch (err) {
      console.error('Failed to load tenders:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleCloseTender = async (tender: any) => {
    const id = tender.id;
    const closure = closureStatusByTender[id];
    const isSepoliaAnchored =
      Number(tender.chainId) === 11155111 || Boolean(closure?.isSepoliaAnchored);

    if (isSepoliaAnchored && closure?.rpcAvailable && !closure.deadlineReached && !closure.closureConfirmedOnChain) {
      const closingStr = closure.bidClosingTime
        ? new Date(closure.bidClosingTime * 1000).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST'
        : new Date(tender.bidClosingDate).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST';
      const msg = `Cannot close bidding on Sepolia before the on-chain deadline (${closingStr}). TenderManagement.closeTender() enforces block.timestamp >= bidClosingTime.`;
      setClosingTxErrorByTender((prev) => ({ ...prev, [id]: msg }));
      setSyncNotice({ type: 'warning', message: msg });
      return;
    }

    if (!window.confirm(`Execute TenderManagement.closeTender() for ${tender.tenderNumber} and confirm closure on Sepolia?`)) {
      return;
    }

    const numericId = resolveOnChainId(tender.tenderNumber || id, tender.onChainTenderId);
    let deployedCheck: { deployed: boolean; address: string | null; error?: string } = { deployed: false, address: null };
    if (isConnected) {
      deployedCheck = await checkContractDeployed('TenderManagement');
    }

    if (isConnected && deployedCheck.deployed) {
      setClosingTxErrorByTender((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setClosingTxPendingByTender((prev) => ({ ...prev, [id]: 'AWAITING_SIGNATURE' }));
      setTxTitle('Close Bidding Window On-Chain (TenderManagement)');
      setTxModalOpen(true);
      setTxStatus('AWAITING_WALLET_APPROVAL');
      setTxError(null);
      setTxHash(null);

      try {
        if (!isSepolia) {
          throw new Error('Wrong network: switch MetaMask to Ethereum Sepolia (Chain ID 11155111).');
        }
        const contract = await getContract('TenderManagement', true);
        if (!contract) throw new Error('Could not initialize TenderManagement contract.');

        const [onChainTender, latestBlock] = await Promise.all([
          contract.getTender(numericId),
          contract.runner?.provider?.getBlock('latest'),
        ]);
        const onChainStatus = Number(onChainTender.status);
        const onChainClosing = Number(onChainTender.bidClosingTime);
        const blockTs = Number(latestBlock?.timestamp ?? Math.floor(Date.now() / 1000));

        if (onChainStatus === 2) {
          await api.post(`/tenders/${id}/close`, { isSimulated: false });
          setTxStatus('CONFIRMED');
          setClosingTxPendingByTender((prev) => {
            const next = { ...prev };
            delete next[id];
            return next;
          });
          fetchTenders();
          return;
        }
        if (onChainStatus !== 1) {
          throw new Error(`Tender #${numericId} is not in PUBLISHED state on Sepolia (status=${onChainStatus}).`);
        }
        if (blockTs < onChainClosing) {
          const closingStr = new Date(onChainClosing * 1000).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST';
          throw new Error(
            `Bidding period still open on Sepolia until ${closingStr}. TenderManagement.closeTender() cannot execute before bidClosingTime.`
          );
        }

        const tx = await contract.closeTender(numericId);
        setTxHash(tx.hash);
        setTxStatus('SUBMITTED');
        setClosingTxPendingByTender((prev) => ({ ...prev, [id]: tx.hash }));

        const receipt = await tx.wait();
        if (!receipt || receipt.status !== 1) {
          throw new Error('Close Bidding transaction reverted on Sepolia. Bidding remains open.');
        }

        setTxBlock(receipt.blockNumber);
        setTxGas(receipt.gasUsed?.toString());

        await api.post(`/tenders/${id}/close`, {
          blockchainTxHash: tx.hash,
          isSimulated: false,
        });
        setTxStatus('CONFIRMED');
        setClosingTxPendingByTender((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        });
        setSyncNotice({
          type: 'success',
          message: `Bidding closed and confirmed on Sepolia for ${tender.tenderNumber}. Contractors can now reveal sealed bids.`,
        });
        fetchTenders();
      } catch (err: any) {
        const msg =
          err?.response?.data?.error ||
          err?.reason ||
          err?.shortMessage ||
          err?.message ||
          'Close Bidding transaction failed on Sepolia. Bidding remains open.';
        setTxStatus('FAILED');
        setTxError(msg);
        setClosingTxPendingByTender((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        });
        setClosingTxErrorByTender((prev) => ({ ...prev, [id]: msg }));
      }
    } else {
      if (isSepoliaAnchored) {
        const msg =
          deployedCheck.error ||
          'Connect your authorized Department Officer MetaMask wallet on Ethereum Sepolia (11155111) to close bidding on-chain.';
        setClosingTxErrorByTender((prev) => ({ ...prev, [id]: msg }));
        alert(msg);
        return;
      }
      if (window.confirm('Close bidding in local simulated mode?')) {
        try {
          await api.post(`/tenders/${id}/close`, { isSimulated: true });
          fetchTenders();
        } catch (err: any) {
          alert(err.response?.data?.error || 'Failed to close tender.');
        }
      }
    }
  };

  const handleOpenBidsModal = async (tender: any) => {
    setSelectedTender(tender);
    setTenderBidsMeta(closureStatusByTender[tender.id] || null);
    setBidsModalOpen(true);
    try {
      const res = await api.get(`/tenders/${tender.id}/bids`);
      setTenderBids(res.data?.success ? res.data.data : []);
      if (res.data?.meta) {
        setTenderBidsMeta((prev: any) => ({ ...prev, ...res.data.meta }));
      }
    } catch {
      setTenderBids([]);
    }
  };

  const persistPendingMilestoneSync = (
    updater: (prev: Record<string, PendingMilestoneSync>) => Record<string, PendingMilestoneSync>
  ) => {
    setPendingMilestoneSyncByProject((prev) => {
      const next = updater(prev);
      try {
        if (Object.keys(next).length === 0) {
          localStorage.removeItem(PENDING_MILESTONE_SYNC_KEY);
        } else {
          localStorage.setItem(PENDING_MILESTONE_SYNC_KEY, JSON.stringify(next));
        }
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const syncConfirmedMilestoneCreation = async (pending: PendingMilestoneSync) => {
    setTxTitle('Configure Milestone On-Chain');
    setTxModalOpen(true);
    setTxHash(pending.txHash);
    setTxBlock(pending.blockNumber ?? null);
    setTxGas(pending.gasUsed ?? null);
    setTxStatus('CONFIRMED_ON_CHAIN_SYNC_PENDING');
    setTxError(null);
    setRetryingBudgetSync(true);

    try {
      await api.post(`/projects/${pending.projectId}/milestones`, {
        milestones: [
          {
            sequenceNumber: pending.sequenceNumber,
            title: pending.title,
            description: pending.description,
            allocatedAmountRupees: pending.allocatedAmountRupees,
            onChainMilestoneId: pending.onChainMilestoneId,
          },
        ],
        blockchainTxHash: pending.txHash,
        isSimulated: false,
      });

      persistPendingMilestoneSync((prev) => {
        const next = { ...prev };
        delete next[pending.projectId];
        return next;
      });
      setTxRetryHandler(null);
      setTxError(null);
      setTxStatus('CONFIRMED');
      setMilestoneModalOpen(false);
      fetchTenders();
    } catch (syncErr: any) {
      const msg = syncErr.response?.data?.error || syncErr.message || 'Backend milestone synchronization failed.';
      const updatedPending = { ...pending, errorMessage: msg };
      persistPendingMilestoneSync((prev) => ({ ...prev, [pending.projectId]: updatedPending }));
      setTxStatus('CONFIRMED_ON_CHAIN_SYNC_PENDING');
      setTxError(msg);
      setTxRetryHandler(() => async () => {
        await syncConfirmedMilestoneCreation(updatedPending);
      });
    } finally {
      setRetryingBudgetSync(false);
    }
  };

  const handleOpenMilestoneModal = (project: any, prefill?: any) => {
    setSelectedProject(project);
    const existingList = Array.isArray(project.milestones) ? project.milestones : [];
    const maxSeq = existingList.reduce(
      (max: number, m: any) => Math.max(max, Number(m.sequenceNumber || 0)),
      0
    );
    const nextSeq = Number(prefill?.sequenceNumber || maxSeq + 1);
    const existingSumPaise = existingList.reduce(
      (sum: bigint, m: any) => sum + BigInt(m.allocatedAmountPaise || 0),
      0n
    );
    const totalBudgetPaise = BigInt(project.totalBudgetPaise || 0);
    const remainingPaise = totalBudgetPaise > existingSumPaise ? totalBudgetPaise - existingSumPaise : 0n;
    const prefillRupees = prefill?.allocatedAmountPaise
      ? Math.round(Number(BigInt(prefill.allocatedAmountPaise)) / 100)
      : Math.round(Number(remainingPaise) / 100);

    setMsSequence(String(nextSeq));
    setMsTitle(prefill?.title || `Stage ${nextSeq}: Construction Deliverable`);
    setMsDescription(
      prefill?.description || 'Physical construction deliverable subject to laboratory & engineer inspection.'
    );
    setMsAmountRupees(String(prefillRupees));
    setMilestoneModalOpen(true);
  };

  const handleCreateMilestone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProject) return;

    const existingPending = pendingMilestoneSyncByProject[selectedProject.id];
    if (existingPending?.txHash) {
      await syncConfirmedMilestoneCreation(existingPending);
      return;
    }

    setIsSubmitting(true);

    const numericProjectId = resolveOnChainId(
      selectedProject.projectCode || selectedProject.id,
      selectedProject.onChainProjectId
    );
    const amountRupeesNum = parseFloat(msAmountRupees);
    const amountPaise = BigInt(Math.round(amountRupeesNum * 100));
    const seqNum = parseInt(msSequence, 10) || 1;

    let deployedCheck: { deployed: boolean; address: string | null; error?: string } = { deployed: false, address: null };
    if (isConnected) {
      deployedCheck = await checkContractDeployed('MilestoneManagement');
    }

    if (isConnected && deployedCheck.deployed) {
      setTxTitle('Configure Milestone On-Chain');
      setTxModalOpen(true);
      setTxRetryHandler(null);
      setTxStatus('AWAITING_WALLET_APPROVAL');
      setTxError(null);
      setTxHash(null);

      let pendingPayload: PendingMilestoneSync | null = null;

      try {
        if (!isSepolia) {
          throw new Error('Switch MetaMask to Ethereum Sepolia (11155111) before configuring milestones.');
        }
        const contract = await getContract('MilestoneManagement', true);
        if (!contract) throw new Error('Could not initialize MilestoneManagement contract.');

        const matchedContractor =
          selectedProject.contractor ||
          contractors.find((c: any) => c.id === selectedProject.contractorId);
        const contractorWallet = matchedContractor?.walletAddress;
        if (!contractorWallet) {
          throw new Error('Selected project is missing a verified contractor wallet address.');
        }

        await assertTransactionDestination(contract, 'MilestoneManagement', 'createMilestone', [
          numericProjectId,
          seqNum,
          msTitle,
          amountPaise,
          contractorWallet,
        ]);

        const tx = await contract.createMilestone(
          numericProjectId,
          seqNum,
          msTitle,
          amountPaise,
          contractorWallet
        );
        setTxHash(tx.hash);
        setTxStatus('SUBMITTED');

        const receipt = await tx.wait();
        if (!receipt || receipt.status !== 1) {
          throw new Error('Milestone creation transaction reverted on-chain.');
        }
        setTxBlock(receipt.blockNumber);
        setTxGas(receipt.gasUsed?.toString());

        let emittedMilestoneId: string | undefined;
        const targetAddr = (await contract.getAddress()).toLowerCase();
        for (const log of receipt.logs) {
          if (log.address.toLowerCase() !== targetAddr) continue;
          try {
            const parsed = contract.interface.parseLog({ topics: [...log.topics], data: log.data });
            if (parsed?.name === 'MilestoneCreated') {
              emittedMilestoneId = BigInt(parsed.args.milestoneId ?? parsed.args[0]).toString();
              break;
            }
          } catch {
            // ignore unrelated logs
          }
        }

        pendingPayload = {
          projectId: selectedProject.id,
          sequenceNumber: seqNum,
          title: msTitle,
          description: msDescription,
          allocatedAmountRupees: amountRupeesNum,
          onChainMilestoneId: emittedMilestoneId,
          txHash: tx.hash,
          blockNumber: receipt.blockNumber,
          gasUsed: receipt.gasUsed?.toString(),
        };
        persistPendingMilestoneSync((prev) => ({ ...prev, [selectedProject.id]: pendingPayload! }));
      } catch (err: any) {
        setTxStatus('FAILED');
        setTxError(err.reason || err.shortMessage || err.message || 'Failed to add milestone.');
        setIsSubmitting(false);
        return;
      }

      setIsSubmitting(false);
      if (pendingPayload) {
        await syncConfirmedMilestoneCreation(pendingPayload);
      }
    } else {
      setIsSubmitting(false);
      const reason = deployedCheck.error
        ? `${deployedCheck.error}\n\nCreate milestone in local Demo Simulation mode?`
        : 'MetaMask wallet is not connected. Create milestone in local Demo Simulation mode?';

      if (window.confirm(reason)) {
        try {
          await api.post(`/projects/${selectedProject.id}/milestones`, {
            milestones: [
              {
                sequenceNumber: seqNum,
                title: msTitle,
                description: msDescription,
                allocatedAmountRupees: amountRupeesNum,
              },
            ],
            isSimulated: true,
          });
          setMilestoneModalOpen(false);
          fetchTenders();
        } catch (err: any) {
          alert(err.response?.data?.error || 'Failed to add milestone.');
        }
      }
    }
  };

  const persistPendingBudgetSync = (updater: (prev: Record<string, PendingBudgetSync>) => Record<string, PendingBudgetSync>) => {
    setPendingBudgetSyncByProject((prev) => {
      const next = updater(prev);
      try {
        if (Object.keys(next).length === 0) {
          localStorage.removeItem(PENDING_BUDGET_SYNC_KEY);
        } else {
          localStorage.setItem(PENDING_BUDGET_SYNC_KEY, JSON.stringify(next));
        }
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const syncConfirmedBudgetAllocation = async (
    projectId: string,
    onChainProjectId: string,
    confirmedTxHash: string,
    receiptMeta?: { blockNumber?: number; gasUsed?: string }
  ) => {
    setTxTitle('Allocate Approved Budget On-Chain');
    setTxModalOpen(true);
    setTxHash(confirmedTxHash);
    setTxBlock(receiptMeta?.blockNumber ?? null);
    setTxGas(receiptMeta?.gasUsed ?? null);
    setTxStatus('CONFIRMED_ON_CHAIN_SYNC_PENDING');
    setTxError(null);
    setRetryingBudgetSync(true);

    try {
      await api.post(`/projects/${projectId}/allocate-budget`, {
        onChainProjectId,
        blockchainTxHash: confirmedTxHash,
        isSimulated: false,
      });

      persistPendingBudgetSync((prev) => {
        const next = { ...prev };
        delete next[projectId];
        return next;
      });
      setTxRetryHandler(null);
      setTxError(null);
      setTxStatus('CONFIRMED');
      fetchTenders();
    } catch (syncErr: any) {
      const syncErrMsg =
        syncErr.response?.data?.error ||
        syncErr.message ||
        'Backend database synchronization failed after Sepolia confirmation.';
      persistPendingBudgetSync((prev) => ({
        ...prev,
        [projectId]: {
          projectId,
          onChainProjectId,
          txHash: confirmedTxHash,
          blockNumber: receiptMeta?.blockNumber,
          gasUsed: receiptMeta?.gasUsed,
          errorMessage: syncErrMsg,
        },
      }));
      setTxStatus('CONFIRMED_ON_CHAIN_SYNC_PENDING');
      setTxError(syncErrMsg);
      setTxRetryHandler(() => async () => {
        await syncConfirmedBudgetAllocation(projectId, onChainProjectId, confirmedTxHash, receiptMeta);
      });
    } finally {
      setRetryingBudgetSync(false);
    }
  };

  const handleAllocateBudget = async (project: any) => {
    const numericProjectId = resolveOnChainId(
      project.projectCode || project.id,
      project.onChainProjectId
    );
    const onChainProjectIdStr = numericProjectId.toString();
    const totalBudgetPaise = BigInt(project.totalBudgetPaise || 0);

    // If a confirmed Sepolia transaction already exists locally awaiting backend sync, retry sync instead of re-sending
    const existingPending = pendingBudgetSyncByProject[project.id];
    if (existingPending?.txHash) {
      await syncConfirmedBudgetAllocation(
        project.id,
        existingPending.onChainProjectId || onChainProjectIdStr,
        existingPending.txHash,
        { blockNumber: existingPending.blockNumber, gasUsed: existingPending.gasUsed }
      );
      return;
    }

    if (isConnected && !isSepolia) {
      setTxTitle('Allocate Approved Budget On-Chain');
      setTxModalOpen(true);
      setTxRetryHandler(null);
      setTxHash(null);
      setTxBlock(null);
      setTxGas(null);
      setTxStatus('FAILED');
      setTxError('Wrong network detected in MetaMask. Switch MetaMask to Ethereum Sepolia (Chain ID 11155111) before allocating project budget.');
      return;
    }

    if (!window.confirm(`Allocate ${project.totalBudgetFormatted} budget on-chain for project ${project.projectCode} (On-Chain ID #${onChainProjectIdStr})?`)) {
      return;
    }

    let deployedCheck: { deployed: boolean; address: string | null; error?: string } = { deployed: false, address: null };
    if (isConnected) {
      deployedCheck = await checkContractDeployed('FundManagement');
    }

    if (isConnected && deployedCheck.deployed) {
      setTxTitle('Allocate Approved Budget On-Chain');
      setTxModalOpen(true);
      setTxRetryHandler(null);
      setTxStatus('AWAITING_WALLET_APPROVAL');
      setTxError(null);
      setTxHash(null);
      setTxBlock(null);
      setTxGas(null);

      let confirmedTxHash: string | null = null;
      let confirmedBlockNumber: number | undefined;
      let confirmedGasUsed: string | undefined;

      // Step A & B: Strictly isolate blockchain verification/confirmation from backend DB sync
      try {
        if (!isSepolia) {
          throw new Error('MetaMask must be connected to Ethereum Sepolia (Chain ID 11155111).');
        }
        if (!account) {
          throw new Error('No connected MetaMask account detected.');
        }
        if (!user?.walletAddress) {
          throw new Error('Your Government Admin user record has no assigned wallet address in PostgreSQL.');
        }
        if (account.toLowerCase() !== user.walletAddress.toLowerCase()) {
          throw new Error(
            `Connected MetaMask wallet (${account}) does not match your authenticated Admin wallet (${user.walletAddress}). Switch accounts in MetaMask before submitting.`
          );
        }

        const contract = await getContract('FundManagement', true);
        if (!contract) throw new Error('Could not initialize FundManagement contract.');

        // Verify on-chain ADMIN_ROLE and confirm budget is not already allocated on Sepolia before prompting MetaMask
        const adminRole = await contract.ADMIN_ROLE();
        const hasAdminRole = await contract.hasRole(adminRole, account);
        if (!hasAdminRole) {
          throw new Error(
            `Wallet ${account} does not hold ADMIN_ROLE on Sepolia FundManagement (${deployedCheck.address}).`
          );
        }

        const existingBudget = await contract.projectBudgets(numericProjectId);
        if (existingBudget?.isAllocated) {
          throw new Error(
            `Budget for On-Chain Project #${onChainProjectIdStr} is already allocated on Sepolia (${existingBudget.totalBudgetPaise?.toString() || '0'} paise). Do not submit a duplicate transaction.`
          );
        }

        const tx = await contract.allocateBudget(numericProjectId, totalBudgetPaise);
        confirmedTxHash = tx.hash;
        setTxHash(tx.hash);
        setTxStatus('SUBMITTED');

        const receipt = await tx.wait();
        if (!receipt || receipt.status !== 1) {
          throw new Error('FundManagement.allocateBudget transaction reverted on-chain.');
        }
        if (
          receipt.to &&
          deployedCheck.address &&
          receipt.to.toLowerCase() !== deployedCheck.address.toLowerCase()
        ) {
          throw new Error('Transaction receipt destination does not match Sepolia FundManagement contract.');
        }

        const hasBudgetEvent = (receipt.logs || []).some((log: any) => {
          if (
            deployedCheck.address &&
            log.address &&
            log.address.toLowerCase() !== deployedCheck.address.toLowerCase()
          ) {
            return false;
          }
          try {
            const parsed = contract.interface.parseLog(log);
            return parsed?.name === 'BudgetAllocated' && parsed.args?.[0]?.toString() === onChainProjectIdStr;
          } catch {
            return false;
          }
        });
        if (!hasBudgetEvent) {
          throw new Error('Confirmed transaction receipt does not contain the expected BudgetAllocated event.');
        }

        confirmedBlockNumber = receipt.blockNumber;
        confirmedGasUsed = receipt.gasUsed?.toString();
        setTxBlock(confirmedBlockNumber ?? null);
        setTxGas(confirmedGasUsed ?? null);

        // Save pending sync immediately so a backend sync failure never loses the confirmed txHash
        persistPendingBudgetSync((prev) => ({
          ...prev,
          [project.id]: {
            projectId: project.id,
            onChainProjectId: onChainProjectIdStr,
            txHash: tx.hash,
            blockNumber: confirmedBlockNumber,
            gasUsed: confirmedGasUsed,
          },
        }));
      } catch (chainErr: any) {
        setTxStatus('FAILED');
        setTxError(chainErr.reason || chainErr.shortMessage || chainErr.message || 'On-chain budget allocation failed.');
        return;
      }

      // Step C & D: Backend DB synchronization runs outside blockchain try/catch so sync failures never show FAILED
      if (confirmedTxHash) {
        await syncConfirmedBudgetAllocation(project.id, onChainProjectIdStr, confirmedTxHash, {
          blockNumber: confirmedBlockNumber,
          gasUsed: confirmedGasUsed,
        });
      }
    } else {
      const reason = deployedCheck.error
        ? `${deployedCheck.error}\n\nRecord budget allocation in local Demo Simulation mode?`
        : 'MetaMask wallet is not connected. Record budget allocation in local Demo Simulation mode?';

      if (window.confirm(reason)) {
        try {
          await api.post(`/projects/${project.id}/allocate-budget`, {
            onChainProjectId: onChainProjectIdStr,
            isSimulated: true,
          });
          fetchTenders();
        } catch (err: any) {
          alert(err.response?.data?.error || 'Failed to record budget allocation.');
        }
      }
    }
  };

  const handleApproveMilestone = async (milestone: any) => {
    if (!window.confirm(`Officially approve inspected milestone '${milestone.title}' for payment request?`)) return;
    const numericId = resolveOnChainId(milestone.id, milestone.onChainMilestoneId);
    let deployedCheck: { deployed: boolean; address: string | null; error?: string } = { deployed: false, address: null };
    if (isConnected) {
      deployedCheck = await checkContractDeployed('MilestoneManagement');
    }

    if (isConnected && deployedCheck.deployed) {
      setTxTitle('Approve Milestone On-Chain');
      setTxModalOpen(true);
      setTxRetryHandler(null);
      setTxStatus('AWAITING_WALLET_APPROVAL');
      setTxError(null);
      setTxHash(null);

      let confirmedApproveHash: string | null = null;
      let blockNumber: number | undefined;
      let gasUsed: string | undefined;

      try {
        if (!isSepolia) {
          throw new Error('Switch MetaMask to Ethereum Sepolia (11155111) before approving milestones.');
        }
        const contract = await getContract('MilestoneManagement', true);
        if (!contract) throw new Error('Could not initialize MilestoneManagement contract.');
        await assertTransactionDestination(contract, 'MilestoneManagement', 'approveMilestone', [numericId]);
        const tx = await contract.approveMilestone(numericId);
        confirmedApproveHash = tx.hash;
        setTxHash(tx.hash);
        setTxStatus('SUBMITTED');
        const receipt = await tx.wait();
        if (!receipt || receipt.status !== 1) {
          throw new Error('Milestone approval transaction reverted.');
        }
        blockNumber = receipt.blockNumber;
        gasUsed = receipt.gasUsed?.toString();
        setTxBlock(blockNumber ?? null);
        setTxGas(gasUsed ?? null);
      } catch (err: any) {
        setTxStatus('FAILED');
        setTxError(err.reason || err.shortMessage || err.message || 'Milestone approval failed.');
        return;
      }

      if (confirmedApproveHash) {
        const runApproveSync = async () => {
          setTxStatus('CONFIRMED_ON_CHAIN_SYNC_PENDING');
          setTxError(null);
          setRetryingBudgetSync(true);
          try {
            await api.post(`/milestones/${milestone.id}/approve`, {
              comments: 'Department officer approval confirmed on-chain.',
              blockchainTxHash: confirmedApproveHash,
              isSimulated: false,
            });
            setTxRetryHandler(null);
            setTxStatus('CONFIRMED');
            fetchTenders();
          } catch (syncErr: any) {
            setTxStatus('CONFIRMED_ON_CHAIN_SYNC_PENDING');
            setTxError(syncErr.response?.data?.error || syncErr.message || 'Backend milestone approval sync failed.');
            setTxRetryHandler(() => runApproveSync);
          } finally {
            setRetryingBudgetSync(false);
          }
        };
        await runApproveSync();
      }
    } else {
      const reason = deployedCheck.error
        ? `${deployedCheck.error}\n\nApprove milestone in local Demo Simulation mode?`
        : 'MetaMask wallet is not connected. Approve milestone in local Demo Simulation mode?';
      if (window.confirm(reason)) {
        try {
          await api.post(`/milestones/${milestone.id}/approve`, {
            comments: 'Department officer sign-off recorded.',
            isSimulated: true,
          });
          fetchTenders();
        } catch (err: any) {
          alert(err.response?.data?.error || 'Failed to approve milestone.');
        }
      }
    }
  };

  const handleCreateTender = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    const periodVal = Math.max(1, parseInt(closingDays, 10) || 1);
    const durationMs =
      closingUnit === 'minutes'
        ? Math.max(2, periodVal) * 60 * 1000
        : periodVal * 24 * 3600 * 1000;
    const closingDate = new Date(Date.now() + durationMs);

    let deployedCheck: { deployed: boolean; address: string | null; error?: string } = { deployed: false, address: null };
    if (isConnected) {
      deployedCheck = await checkContractDeployed('TenderManagement');
    }

    if (isConnected && deployedCheck.deployed) {
      setTxTitle('Create Public Tender On-Chain');
      setTxModalOpen(true);
      setTxStatus('AWAITING_WALLET_APPROVAL');
      setTxError(null);
      setTxHash(null);

      try {
        const contract = await getContract('TenderManagement', true);
        if (!contract) throw new Error('Could not initialize TenderManagement contract.');

        const tenderNum = `TN/PWD/2026/${Math.floor(100 + Math.random() * 900)}`;
        const budgetPaise = BigInt(Math.round(parseFloat(budgetRupees) * 100));
        const closingUnix = BigInt(Math.floor(closingDate.getTime() / 1000));
        const tx = await contract.createTender(tenderNum, title, budgetPaise, closingUnix);
        setTxHash(tx.hash);
        setTxStatus('SUBMITTED');

        const receipt = await tx.wait();
        if (receipt && receipt.status === 1) {
          setTxBlock(receipt.blockNumber);
          setTxGas(receipt.gasUsed?.toString());

          let emittedOnChainTenderId: string | undefined;
          const targetAddr = (await contract.getAddress()).toLowerCase();
          for (const log of receipt.logs) {
            if (log.address.toLowerCase() !== targetAddr) continue;
            try {
              const parsed = contract.interface.parseLog({ topics: [...log.topics], data: log.data });
              if (parsed?.name === 'TenderCreated') {
                emittedOnChainTenderId = BigInt(parsed.args.tenderId ?? parsed.args[0]).toString();
                break;
              }
            } catch {
              // ignore
            }
          }

          const pendingPayload: PendingTenderSync = {
            txHash: tx.hash,
            blockNumber: receipt.blockNumber,
            gasUsed: receipt.gasUsed?.toString(),
            onChainTenderId: emittedOnChainTenderId,
            tenderNumber: tenderNum,
            title,
            description,
            category,
            location,
          };
          setPendingSync(pendingPayload);
          localStorage.setItem(PENDING_TENDER_SYNC_KEY, JSON.stringify(pendingPayload));

          try {
            const apiRes = await api.post('/tenders', {
              tenderNumber: tenderNum,
              title,
              description,
              estimatedBudgetRupees: parseFloat(budgetRupees),
              category,
              location,
              bidClosingDate: closingDate,
              blockchainTxHash: tx.hash,
              onChainTenderId: emittedOnChainTenderId,
              isSimulated: false,
            });
            setPendingSync(null);
            localStorage.removeItem(PENDING_TENDER_SYNC_KEY);
            setTxStatus('CONFIRMED');
            setCreateModalOpen(false);
            setTitle('');
            setDescription('');
            setBudgetRupees('');
            setSyncNotice({
              type: 'success',
              message: `Tender verified on-chain (ID #${apiRes.data?.data?.onChainTenderId || emittedOnChainTenderId || '?'}) & synchronized to PostgreSQL (${tx.hash.slice(0, 10)}...).`,
            });
            fetchTenders();
          } catch (syncErr: any) {
            const syncMsg =
              syncErr?.response?.data?.error ||
              'Backend synchronization did not complete after on-chain confirmation.';
            setTxStatus('FAILED');
            setTxError(
              `Blockchain transaction successful, but backend synchronization is pending or failed. (${syncMsg})`
            );
            setSyncNotice({
              type: 'warning',
              message: `Blockchain transaction successful, but backend synchronization is pending or failed. Tx: ${tx.hash}`,
            });
            setCreateModalOpen(false);
          }
        } else {
          throw new Error('Tender creation transaction reverted on-chain.');
        }
      } catch (err: any) {
        setTxStatus('FAILED');
        setTxError(err.response?.data?.error || err.reason || err.message || 'Failed to create tender.');
      } finally {
        setIsSubmitting(false);
      }
    } else {
      setIsSubmitting(false);
      const reason = deployedCheck.error
        ? `${deployedCheck.error}\n\nCreate tender in local Demo Simulation mode?`
        : 'MetaMask wallet is not connected. Create tender in local Demo Simulation mode?';

      if (window.confirm(reason)) {
        try {
          await api.post('/tenders', {
            title,
            description,
            estimatedBudgetRupees: parseFloat(budgetRupees),
            category,
            location,
            bidClosingDate: closingDate,
            isSimulated: true,
          });
          setCreateModalOpen(false);
          setTitle('');
          setDescription('');
          setBudgetRupees('');
          fetchTenders();
        } catch (err: any) {
          alert(err.response?.data?.error || 'Failed to create tender.');
        }
      }
    }
  };

  const handleRetrySync = async () => {
    if (!pendingSync?.txHash) return;
    setRetryingSync(true);
    try {
      const res = await api.post('/tenders/sync', {
        txHash: pendingSync.txHash,
        description: pendingSync.description,
        category: pendingSync.category,
        location: pendingSync.location,
      });
      setPendingSync(null);
      localStorage.removeItem(PENDING_TENDER_SYNC_KEY);
      setSyncNotice({
        type: 'success',
        message: `Backend synchronization complete! On-chain Tender #${res.data?.data?.onChainTenderId || pendingSync.onChainTenderId || '?'} saved to PostgreSQL.`,
      });
      fetchTenders();
    } catch (err: any) {
      setSyncNotice({
        type: 'error',
        message:
          err?.response?.data?.error ||
          'Blockchain transaction successful, but backend synchronization is still failing. Check backend/RPC and retry.',
      });
    } finally {
      setRetryingSync(false);
    }
  };

  const handleRegisterContractor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setIsSubmitting(true);

    let deployedCheck: { deployed: boolean; address: string | null; error?: string } = { deployed: false, address: null };
    if (isConnected) {
      deployedCheck = await checkContractDeployed('BiddingSystem');
    }

    if (isConnected && deployedCheck.deployed) {
      setTxTitle('Register Verified Contractor On-Chain (BiddingSystem)');
      setTxModalOpen(true);
      setTxStatus('AWAITING_WALLET_APPROVAL');
      setTxError(null);
      setTxHash(null);

      try {
        const contract = await getContract('BiddingSystem', true);
        if (!contract) throw new Error('Could not initialize BiddingSystem contract.');

        const tx = await contract.registerContractor(
          contractorWalletInput.trim(),
          contractorRegNoInput.trim()
        );
        setTxHash(tx.hash);
        setTxStatus('SUBMITTED');

        const receipt = await tx.wait();
        if (!receipt || receipt.status !== 1) {
          throw new Error('Contractor registration transaction reverted on-chain.');
        }

        setTxBlock(receipt.blockNumber);
        setTxGas(receipt.gasUsed?.toString());

        await api.post('/tenders/contractors', {
          walletAddress: contractorWalletInput.trim(),
          companyName: contractorCompanyInput.trim(),
          registrationNumber: contractorRegNoInput.trim(),
          panNumber: contractorPanInput.trim(),
          gstin: contractorGstinInput.trim(),
          blockchainTxHash: tx.hash,
          isSimulated: false,
        });

        setTxStatus('CONFIRMED');
        setRegisterModalOpen(false);
        setSyncNotice({
          type: 'success',
          message: `Contractor ${contractorWalletInput.trim()} registered on Sepolia BiddingSystem & PostgreSQL (${tx.hash.slice(0, 10)}...).`,
        });
        fetchTenders();
      } catch (err: any) {
        setTxStatus('FAILED');
        setTxError(
          err?.response?.data?.error ||
            err?.reason ||
            err?.message ||
            'Failed to register contractor on BiddingSystem.'
        );
      } finally {
        setIsSubmitting(false);
      }
    } else {
      setIsSubmitting(false);
      alert(
        deployedCheck.error ||
          'Connect MetaMask with your authorized ADMIN_ROLE account on Ethereum Sepolia (11155111) to register a contractor on BiddingSystem.'
      );
    }
  };

  const handlePublishTender = async (id: string) => {
    if (!window.confirm('Are you sure you want to publish this tender to the public portal and anchor it on the blockchain?')) return;

    const tender = tenders.find((t: any) => t.id === id);
    const numericId = resolveOnChainId(tender?.tenderNumber || id, tender?.onChainTenderId);

    let deployedCheck: { deployed: boolean; address: string | null; error?: string } = { deployed: false, address: null };
    if (isConnected) {
      deployedCheck = await checkContractDeployed('TenderManagement');
    }

    if (isConnected && deployedCheck.deployed) {
      setTxTitle('Publish Tender On-Chain');
      setTxModalOpen(true);
      setTxStatus('AWAITING_WALLET_APPROVAL');
      setTxError(null);
      setTxHash(null);

      try {
        const contract = await getContract('TenderManagement', true);
        if (!contract) throw new Error('Could not initialize contract with signer.');

        const tx = await contract.publishTender(numericId);
        setTxHash(tx.hash);
        setTxStatus('SUBMITTED');

        const receipt = await tx.wait();
        if (receipt && receipt.status === 1) {
          setTxStatus('CONFIRMED');
          setTxBlock(receipt.blockNumber);
          setTxGas(receipt.gasUsed?.toString());

          await api.post(`/tenders/${id}/publish`, {
            blockchainTxHash: tx.hash,
            isSimulated: false,
          });
          fetchTenders();
        } else {
          throw new Error('Transaction was reverted on-chain.');
        }
      } catch (err: any) {
        setTxStatus('FAILED');
        setTxError(err.reason || err.message || 'Transaction submission failed.');
      }
    } else {
      const reason = deployedCheck.error
        ? `${deployedCheck.error}\n\nWould you like to record this publication in local Demo Simulation mode?`
        : 'MetaMask wallet is not connected. Would you like to record this publication in local Demo Simulation mode?';

      if (window.confirm(reason)) {
        try {
          await api.post(`/tenders/${id}/publish`, {
            isSimulated: true,
          });
          fetchTenders();
        } catch (err: any) {
          alert(err.response?.data?.error || 'Failed to publish tender.');
        }
      }
    }
  };

  const handleAwardTender = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTender) return;

    const matchedContractor = contractors.find((c) => c.id === selectedContractorId && c.isVerified);
    const matchingBid = awardEligibleBids.find((b) => b.contractorId === selectedContractorId);
    if (!matchedContractor || !matchingBid) {
      alert('Select an eligible verified contractor with a revealed sealed bid before awarding.');
      return;
    }

    setIsSubmitting(true);

    const numericId = resolveOnChainId(
      selectedTender.tenderNumber || selectedTender.id,
      selectedTender.onChainTenderId
    );
    const awardedAmountPaise = BigInt(Math.round(parseFloat(awardedRupees) * 100));
    const resolvedContractorId = matchedContractor.id;
    const contractorWallet = matchedContractor.walletAddress;

    let deployedCheck: { deployed: boolean; address: string | null; error?: string } = { deployed: false, address: null };
    if (isConnected) {
      deployedCheck = await checkContractDeployed('TenderManagement');
    }

    if (isConnected && deployedCheck.deployed) {
      setTxTitle('Record Contract Award On-Chain');
      setTxModalOpen(true);
      setTxStatus('AWAITING_WALLET_APPROVAL');
      setTxError(null);
      setTxHash(null);

      try {
        const contract = await getContract('TenderManagement', true);
        if (!contract) throw new Error('Could not initialize contract with signer.');

        const tx = await contract.recordAward(numericId, contractorWallet, awardedAmountPaise);
        setTxHash(tx.hash);
        setTxStatus('SUBMITTED');

        const receipt = await tx.wait();
        if (receipt && receipt.status === 1) {
          setTxStatus('CONFIRMED');
          setTxBlock(receipt.blockNumber);
          setTxGas(receipt.gasUsed?.toString());

          await api.post(`/tenders/${selectedTender.id}/award`, {
            contractorId: resolvedContractorId,
            awardedAmountRupees: parseFloat(awardedRupees),
            awardReason,
            blockchainTxHash: tx.hash,
            isSimulated: false,
          });
          setAwardModalOpen(false);
          fetchTenders();
        } else {
          throw new Error('Award transaction was reverted on-chain.');
        }
      } catch (err: any) {
        setTxStatus('FAILED');
        setTxError(err.response?.data?.error || err.reason || err.message || 'Award transaction failed.');
      } finally {
        setIsSubmitting(false);
      }
    } else {
      setIsSubmitting(false);
      const reason = deployedCheck.error
        ? `${deployedCheck.error}\n\nWould you like to record this award in local Demo Simulation mode?`
        : 'MetaMask wallet is not connected. Would you like to record this award in local Demo Simulation mode?';

      if (window.confirm(reason)) {
        try {
          await api.post(`/tenders/${selectedTender.id}/award`, {
            contractorId: resolvedContractorId,
            awardedAmountRupees: parseFloat(awardedRupees),
            awardReason,
            isSimulated: true,
          });
          setAwardModalOpen(false);
          fetchTenders();
        } catch (err: any) {
          alert(err.response?.data?.error || 'Failed to record tender award.');
        }
      }
    }
  };

  const openAwardModal = async (tender: any, preselectedBid?: any) => {
    setSelectedTender(tender);
    setSelectedContractorId(preselectedBid?.contractorId || '');
    setAwardEligibleBids([]);
    setAwardBidsLoading(true);
    setAwardedRupees(
      preselectedBid?.bidAmountPaise
        ? String(Math.round(Number(preselectedBid.bidAmountPaise) / 100))
        : tender.estimatedBudgetRupees ||
            (tender.estimatedBudgetPaise ? String(Math.round(Number(tender.estimatedBudgetPaise) / 100)) : '4850000')
    );
    setAwardModalOpen(true);
    try {
      const res = await api.get(`/tenders/${tender.id}/bids`);
      const allBids = res.data?.success && Array.isArray(res.data.data) ? res.data.data : [];
      const eligible = allBids
        .filter((b: any) => {
          const contractor = contractors.find((c) => c.id === b.contractorId);
          if (!contractor || !contractor.isVerified) return false;
          if (
            String(contractor.contractorType || '').toUpperCase() === 'DEMO' ||
            String(contractor.registrationNumber || '').toUpperCase() === 'DEMO-TT-001'
          ) {
            return false;
          }
          const elig = onChainEligibilityByWallet[String(contractor.walletAddress || '').toLowerCase()];
          if (elig?.isBlacklisted) return false;
          if (elig && !elig.rpcError && !elig.isRegistered) return false;
          return b.status === 'REVEALED' || b.status === 'ACCEPTED';
        })
        .map((b: any) => ({
          ...b,
          contractor: b.contractor || contractors.find((c) => c.id === b.contractorId),
        }))
        .sort((a: any, b: any) => {
          const av = BigInt(a.bidAmountPaise || '0');
          const bv = BigInt(b.bidAmountPaise || '0');
          return av < bv ? -1 : av > bv ? 1 : 0;
        });
      setAwardEligibleBids(eligible);
    } catch {
      setAwardEligibleBids([]);
    } finally {
      setAwardBidsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 py-8">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        {/* Header */}
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div className="space-y-1">
            <div className="flex items-center space-x-2">
              <span className="text-xs font-bold text-brand-800 bg-brand-50 px-2.5 py-0.5 rounded uppercase">
                {user?.role.replace('_', ' ')}
              </span>
              <span className="text-xs text-slate-400">•</span>
              <span className="text-xs text-slate-500">{user?.fullName}</span>
            </div>
            <h1 className="text-2xl font-bold text-slate-900">
              {isAdmin
                ? 'Root Admin Governance & Budget Allocation Console'
                : 'Department Officer Procurement & Tender Dashboard'}
            </h1>
            <p className="text-xs text-slate-500">
              {isAdmin
                ? 'On-chain FundManagement budget authorization and strict read-only procurement oversight.'
                : 'Create and publish public tenders, award qualified contractors, configure milestones, and certify physical deliverables.'}
            </p>
          </div>

          {isOfficer && (
            <button
              onClick={() => setCreateModalOpen(true)}
              className="px-4 py-2.5 rounded-xl font-semibold bg-brand-800 hover:bg-brand-900 text-white text-xs shadow-sm flex items-center space-x-1.5 transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Create New Public Tender</span>
            </button>
          )}
        </div>

        {(syncNotice || pendingSync) && (
          <div
            className={`p-4 rounded-2xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
              syncNotice?.type === 'success' && !pendingSync
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-amber-50 border-amber-300 text-amber-950'
            }`}
          >
            <div className="space-y-1">
              <div className="font-bold">
                {pendingSync
                  ? 'Blockchain transaction successful, but backend synchronization is pending or failed.'
                  : syncNotice?.message}
              </div>
              {pendingSync && (
                <div className="font-mono text-[11px] text-amber-800 break-all">
                  Tx: {pendingSync.txHash}
                  {pendingSync.onChainTenderId ? ` • On-Chain Tender #${pendingSync.onChainTenderId}` : ''}
                  {pendingSync.blockNumber ? ` • Block #${pendingSync.blockNumber}` : ''}
                </div>
              )}
              {pendingSync && syncNotice?.message && syncNotice.type !== 'success' && (
                <div className="text-[11px] text-rose-700 font-medium">{syncNotice.message}</div>
              )}
            </div>
            <div className="flex items-center space-x-2">
              {pendingSync && (
                <button
                  onClick={handleRetrySync}
                  disabled={retryingSync}
                  className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-semibold whitespace-nowrap"
                >
                  {retryingSync ? 'Re-verifying On-Chain...' : 'Retry Synchronization'}
                </button>
              )}
              {!pendingSync && syncNotice && (
                <button
                  onClick={() => setSyncNotice(null)}
                  className="px-2.5 py-1 rounded-lg bg-white/80 text-emerald-800 font-semibold border border-emerald-200"
                >
                  Dismiss
                </button>
              )}
            </div>
          </div>
        )}

        {isAdmin && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-5 border-b border-slate-100 flex justify-between items-center">
              <div className="flex items-center space-x-2">
                <Coins className="w-5 h-5 text-brand-800" />
                <div>
                  <h3 className="font-bold text-slate-900 text-sm">Admin Budget Allocation Console (FundManagement)</h3>
                  <p className="text-xs text-slate-500">Authorize awarded project budgets on-chain before contractors can submit payment claims</p>
                </div>
              </div>
              <span className="text-xs font-semibold text-slate-500">{projects.length} Project(s)</span>
            </div>

            <div className="p-5 space-y-4">
              {projects.length === 0 ? (
                <div className="text-xs text-slate-400 py-6 text-center">No awarded projects awaiting budget allocation.</div>
              ) : (
                projects.map((p) => {
                  const numericProjId = resolveOnChainId(p.projectCode || p.id, p.onChainProjectId);
                  return (
                    <div
                      key={p.id}
                      className="p-4 rounded-xl border border-slate-200 bg-slate-50/60 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center flex-wrap gap-2">
                          <span className="font-mono text-xs font-bold text-brand-900">{p.projectCode}</span>
                          <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-700 font-mono text-[10px]">
                            On-Chain Project #{numericProjId.toString()}
                          </span>
                          {p.budgetAllocated ? (
                            <span className="px-2.5 py-0.5 rounded text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              Budget Allocated
                            </span>
                          ) : pendingBudgetSyncByProject[p.id] ? (
                            <span className="px-2.5 py-0.5 rounded text-[11px] font-semibold bg-amber-100 text-amber-900 border border-amber-300">
                              Confirmed On-Chain — DB Sync Pending
                            </span>
                          ) : (
                            <span className="px-2.5 py-0.5 rounded text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                              Budget Pending Allocation
                            </span>
                          )}
                        </div>
                        <div className="text-sm font-bold text-slate-900">{p.title}</div>
                        <div className="text-xs text-slate-600 flex flex-wrap items-center gap-3">
                          <span>Sanctioned Budget: <strong className="text-slate-900">{p.totalBudgetFormatted}</strong></span>
                          {p.contractor?.companyName && <span>Contractor: <strong>{p.contractor.companyName}</strong></span>}
                        </div>
                        {(p.budgetAllocationTxHash || pendingBudgetSyncByProject[p.id]?.txHash) && (
                          <div className="pt-1">
                            <BlockchainTxBadge txHash={p.budgetAllocationTxHash || pendingBudgetSyncByProject[p.id].txHash} />
                          </div>
                        )}
                      </div>

                      {!p.budgetAllocated ? (
                        pendingBudgetSyncByProject[p.id] ? (
                          <button
                            onClick={() => handleAllocateBudget(p)}
                            disabled={retryingBudgetSync}
                            className="px-4 py-2.5 rounded-xl font-semibold bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-xs shadow-sm flex items-center space-x-1.5 whitespace-nowrap"
                          >
                            <RefreshCw className={`w-4 h-4 ${retryingBudgetSync ? 'animate-spin' : ''}`} />
                            <span>Retry Database Sync (Tx Confirmed)</span>
                          </button>
                        ) : (
                          <button
                            onClick={() => handleAllocateBudget(p)}
                            className="px-4 py-2.5 rounded-xl font-semibold bg-brand-800 hover:bg-brand-900 text-white text-xs shadow-sm flex items-center space-x-1.5 whitespace-nowrap"
                          >
                            <ShieldCheck className="w-4 h-4" />
                            <span>Allocate Approved Budget On-Chain</span>
                          </button>
                        )
                      ) : (
                        <span className="text-xs font-semibold text-emerald-700 flex items-center space-x-1">
                          <CheckCircle2 className="w-4 h-4" />
                          <span>On-Chain Treasury Active</span>
                        </span>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {isAdmin && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-slate-900 text-sm">
                  Contractor Registry & On-Chain Whitelisting (BiddingSystem)
                </h3>
                <p className="text-xs text-slate-500">
                  Only ADMIN_ROLE may register verified contractors on BiddingSystem before they can submit sealed bids.
                </p>
              </div>
              <button
                onClick={() => setRegisterModalOpen(true)}
                className="px-4 py-2 rounded-xl font-semibold bg-teal-600 hover:bg-teal-700 text-white text-xs shadow-sm flex items-center space-x-1.5 whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>Register Contractor On-Chain</span>
              </button>
            </div>
            <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-3">
              {contractors.map((c: any) => {
                const elig = onChainEligibilityByWallet[String(c.walletAddress || '').toLowerCase()];
                const isOnChain = Boolean(elig?.isRegistered);
                const isBlacklisted = Boolean(elig?.isBlacklisted);
                return (
                <div key={c.id} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="font-bold text-xs text-slate-900">{c.companyName}</span>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {isBlacklisted && (
                        <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-rose-100 text-rose-800 border border-rose-300">
                          Blacklisted
                        </span>
                      )}
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                          isOnChain
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-rose-50 text-rose-700 border border-rose-200'
                        }`}
                      >
                        {isOnChain ? 'On-Chain: Registered' : 'On-Chain: Missing'}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                          c.isVerified
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-amber-50 text-amber-800 border border-amber-200'
                        }`}
                      >
                        {c.isVerified ? 'PostgreSQL Verified' : 'Pending Approval'}
                      </span>
                    </div>
                  </div>
                  <div className="text-[11px] font-mono text-slate-600">{c.registrationNumber}</div>
                  <div className="text-[11px] font-mono text-slate-500 break-all">Wallet: {c.walletAddress}</div>
                  {(!c.isVerified || !isOnChain) && (
                    <button
                      type="button"
                      onClick={() => {
                        setContractorWalletInput(c.walletAddress || '');
                        setContractorCompanyInput(c.companyName || '');
                        setContractorRegNoInput(c.registrationNumber || '');
                        setContractorPanInput(c.panNumber || '');
                        setContractorGstinInput(c.gstin || '');
                        setRegisterModalOpen(true);
                      }}
                      className="mt-1 px-2.5 py-1 rounded-lg bg-brand-800 hover:bg-brand-900 text-white text-[11px] font-semibold"
                    >
                      Complete On-Chain Registration
                    </button>
                  )}
                </div>
                );
              })}
            </div>

            <Modal
              isOpen={registerModalOpen}
              onClose={() => setRegisterModalOpen(false)}
              title="Register Contractor on BiddingSystem (ADMIN_ROLE)"
              subtitle="Executes BiddingSystem.registerContractor via MetaMask and persists verified record in PostgreSQL."
            >
              <form onSubmit={handleRegisterContractor} className="space-y-3">
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">Contractor Wallet Address</label>
                  <input
                    required
                    value={contractorWalletInput}
                    onChange={(e) => setContractorWalletInput(e.target.value)}
                    placeholder="0x..."
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">Company Legal Name</label>
                  <input
                    required
                    value={contractorCompanyInput}
                    onChange={(e) => setContractorCompanyInput(e.target.value)}
                    placeholder="e.g., Sahyadri Infra Builders Pvt Ltd"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1">Registration No (CIN)</label>
                    <input
                      required
                      value={contractorRegNoInput}
                      onChange={(e) => setContractorRegNoInput(e.target.value)}
                      placeholder="CIN-..."
                      className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-teal-500"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1">PAN Number (Optional)</label>
                    <input
                      value={contractorPanInput}
                      onChange={(e) => setContractorPanInput(e.target.value)}
                      placeholder="Genuine PAN if available"
                      className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-teal-500"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1">GSTIN (Optional)</label>
                    <input
                      value={contractorGstinInput}
                      onChange={(e) => setContractorGstinInput(e.target.value)}
                      placeholder="Genuine GSTIN if available"
                      className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-teal-500"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white text-xs font-bold"
                >
                  {isSubmitting ? 'Submitting to MetaMask & Backend...' : 'Register & Verify Contractor On-Chain'}
                </button>
              </form>
            </Modal>
          </div>
        )}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-5 border-b border-slate-100 flex justify-between items-center">
            <div>
              <h3 className="font-bold text-slate-900 text-sm">Department Tenders Management</h3>
              <p className="text-xs text-slate-500">Create, publish, evaluate sealed bids, and record contractor awards</p>
            </div>
            <span className="text-xs font-semibold text-slate-500">{tenders.length} Tender(s)</span>
          </div>

          {loading ? (
            <div className="py-12 flex justify-center items-center text-slate-400 text-xs space-x-2">
              <Loader2 className="w-5 h-5 animate-spin text-brand-700" />
              <span>Loading department tenders...</span>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 font-semibold border-b border-slate-100">
                  <tr>
                    <th className="py-3 px-4">Tender Number</th>
                    <th className="py-3 px-4">Title</th>
                    <th className="py-3 px-4">Approved Budget</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Closing Date</th>
                    <th className="py-3 px-4">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {tenders.map((t) => {
                    const closure = closureStatusByTender[t.id];
                    const isSepoliaAnchored = Number(t.chainId) === 11155111 || Boolean(closure?.isSepoliaAnchored);
                    const isConfirmedClosedOnChain = closure
                      ? Boolean(closure.closureConfirmedOnChain)
                      : !isSepoliaAnchored && ['EVALUATION', 'AWARDED', 'CLOSED'].includes(t.status);
                    const isClosePending = Boolean(closingTxPendingByTender[t.id]);
                    const closeError = closingTxErrorByTender[t.id];
                    const committedCount = closure?.committedCount ?? 0;
                    const revealedCount = closure?.revealedCount ?? 0;
                    const totalBids = closure?.totalBids ?? 0;
                    const canReviewBids = isConfirmedClosedOnChain && !isClosePending;
                    const canAwardTender = isOfficer && isConfirmedClosedOnChain && revealedCount > 0 && t.status !== 'AWARDED';

                    return (
                    <tr key={t.id} className="hover:bg-slate-50/60">
                      <td className="py-3.5 px-4 font-mono font-bold text-brand-800">
                        <div>{t.tenderNumber}</div>
                        {t.verificationStatus && t.verificationStatus !== 'VERIFIED' && (
                          <div className="text-[10px] font-sans font-semibold text-amber-700 mt-0.5">
                            Governance: {t.verificationStatus}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 font-semibold text-slate-900 max-w-xs">
                        <div className="line-clamp-1">{t.title}</div>
                        <div className="text-[10px] text-slate-400 font-normal">{t.category}</div>
                      </td>
                      <td className="py-3.5 px-4 font-bold text-slate-900">
                        {t.estimatedBudgetFormatted}
                      </td>
                      <td className="py-3.5 px-4">
                        <StatusBadge status={t.status} />
                        {closure?.pgOutOfSync && (
                          <div className="mt-1 text-[10px] font-semibold text-amber-700">
                            On-Chain: {closure.onChainStatus} (Open until deadline)
                          </div>
                        )}
                        {isClosePending && (
                          <div className="mt-1 text-[10px] font-semibold text-blue-700">
                            Closure Tx Pending on Sepolia
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-slate-500">
                        {new Date(t.bidClosingDate).toLocaleDateString('en-IN')}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {isOfficer && t.status === 'DRAFT' && (
                            <button
                              onClick={() => handlePublishTender(t.id)}
                              className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md text-[11px] font-semibold"
                            >
                              Publish to Portal
                            </button>
                          )}
                          {isOfficer && (t.status === 'PUBLISHED' || closure?.pgOutOfSync) && !isConfirmedClosedOnChain && (
                            <button
                              onClick={() => handleCloseTender(t)}
                              disabled={isClosePending}
                              className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white rounded-md text-[11px] font-semibold"
                            >
                              {isClosePending ? 'Closing On-Chain...' : 'Close Bidding'}
                            </button>
                          )}
                          {(t.status === 'PUBLISHED' || t.status === 'EVALUATION' || t.status === 'AWARDED') && (
                            canReviewBids ? (
                              <button
                                onClick={() => handleOpenBidsModal(t)}
                                className="px-2.5 py-1 bg-slate-900 hover:bg-slate-800 text-white rounded-md text-[11px] font-semibold"
                              >
                                Review Bids ({revealedCount}/{totalBids})
                              </button>
                            ) : (
                              <>
                                <button
                                  onClick={() => handleOpenBidsModal(t)}
                                  className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md text-[11px] font-semibold border border-slate-200"
                                >
                                  Monitor Commitments ({committedCount || totalBids})
                                </button>
                                <button
                                  type="button"
                                  disabled
                                  aria-disabled="true"
                                  title="Review Bids unlocks only after TenderManagement confirms EVALUATION closure on Sepolia"
                                  className="px-2.5 py-1 bg-slate-100 text-slate-400 border border-slate-200 rounded-md text-[11px] font-semibold cursor-not-allowed"
                                >
                                  Review Bids (Available After Bidding Closes)
                                </button>
                              </>
                            )
                          )}
                          {canAwardTender && (
                            <button
                              onClick={() => openAwardModal(t)}
                              className="px-2.5 py-1 bg-brand-800 hover:bg-brand-900 text-white rounded-md text-[11px] font-semibold"
                            >
                              Record Award (L1)
                            </button>
                          )}
                          {t.status === 'AWARDED' && (
                            <span className="text-[11px] text-emerald-700 font-semibold flex items-center space-x-1">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Awarded</span>
                            </span>
                          )}
                        </div>
                        {closeError && (
                          <div className="mt-1 text-[10px] text-rose-700 font-medium max-w-sm">
                            {closeError}
                          </div>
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

        {/* Awarded Projects & Milestone Approvals */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-5 border-b border-slate-100 flex justify-between items-center">
            <div>
              <h3 className="font-bold text-slate-900 text-sm">Projects & Milestone Governance</h3>
              <p className="text-xs text-slate-500">Configure project milestones and approve engineer-verified work</p>
            </div>
            <span className="text-xs font-semibold text-slate-500">{projects.length} Project(s)</span>
          </div>
          <div className="p-5 space-y-5">
            {projects.length === 0 ? (
              <div className="text-xs text-slate-400 py-6 text-center">No awarded contracts found yet.</div>
            ) : (
              projects.map((p) => (
                <div key={p.id} className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-3">
                  <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-[11px] font-bold text-brand-800">{p.projectCode}</span>
                        {p.tender?.tenderNumber && (
                          <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-700 font-mono text-[10px]">
                            {p.tender.tenderNumber}
                          </span>
                        )}
                        {p.budgetAllocated ? (
                          <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Budget Allocated
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                            Budget Pending Admin Allocation
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                          {(p.milestones || []).length} Milestone(s)
                        </span>
                      </div>
                      <h4 className="text-sm font-bold text-slate-900">{p.title}</h4>
                      <div className="text-[11px] text-slate-500">
                        Budget: {p.totalBudgetFormatted}
                        {p.contractor?.companyName ? ` • Contractor: ${p.contractor.companyName}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap self-start sm:self-auto">
                      <Link
                        to={`/contracts/${p.id}`}
                        className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 inline-flex items-center space-x-1"
                      >
                        <span>Contract Details</span>
                        <ExternalLink className="w-3 h-3" />
                      </Link>
                      {isOfficer && pendingMilestoneSyncByProject[p.id] && (
                        <button
                          onClick={() => syncConfirmedMilestoneCreation(pendingMilestoneSyncByProject[p.id])}
                          disabled={retryingBudgetSync}
                          className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white flex items-center space-x-1"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${retryingBudgetSync ? 'animate-spin' : ''}`} />
                          <span>Retry Milestone Sync</span>
                        </button>
                      )}
                      {isOfficer && !pendingMilestoneSyncByProject[p.id] && (
                        <button
                          onClick={() => handleOpenMilestoneModal(p)}
                          className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-brand-800 hover:bg-brand-900 text-white flex items-center space-x-1"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Add Milestone</span>
                        </button>
                      )}
                    </div>
                  </div>
                  {(p.milestones || []).length === 0 ? (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-2">
                      <div>
                        No milestone schedule has been configured for this contract yet.{' '}
                        {isOfficer
                          ? 'Use "Add Milestone" above to create verifiable deliverables on Sepolia MilestoneManagement.'
                          : 'Awaiting Department Officer milestone schedule initialization.'}
                      </div>
                      {isOfficer && Array.isArray(p.tender?.plannedMilestones) && p.tender.plannedMilestones.length > 0 && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          {p.tender.plannedMilestones.map((pm: any) => (
                            <button
                              key={pm.sequenceNumber}
                              type="button"
                              onClick={() => handleOpenMilestoneModal(p, pm)}
                              className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                            >
                              Initialize Planned Stage #{pm.sequenceNumber}: {pm.title}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                      {p.milestones.map((m: any) => (
                        <div key={m.id} className="p-3 bg-white rounded-xl border border-slate-200 space-y-2 text-xs">
                          <div className="flex justify-between items-start gap-3">
                            <div>
                              <div className="flex items-center space-x-2">
                                <span className="font-bold text-slate-500">Stage {m.sequenceNumber}</span>
                                <StatusBadge status={m.status} />
                              </div>
                              <div className="font-semibold text-slate-900 mt-0.5">{m.title}</div>
                              <div className="text-slate-600 font-bold">{m.allocatedAmountFormatted}</div>
                            </div>
                            {isOfficer && m.status === 'INSPECTED_PASSED' && (
                              <button
                                onClick={() => handleApproveMilestone(m)}
                                className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-semibold whitespace-nowrap"
                              >
                                Approve Milestone
                              </button>
                            )}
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
              ))
            )}
          </div>
        </div>
      </div>

      {/* Create Tender Modal */}
      <Modal
        isOpen={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        title="Draft New Public Tender"
        subtitle="Specify tender scope, sanctioned budget, and bidding window."
      >
        <form onSubmit={handleCreateTender} className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Tender Title</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. 4.5km Highway Link Road Construction"
              required
              className="w-full p-2.5 border border-slate-200 rounded-xl outline-none"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Estimated Budget (INR Rupees)</label>
            <input
              type="number"
              value={budgetRupees}
              onChange={(e) => setBudgetRupees(e.target.value)}
              placeholder="e.g. 5000000 (₹50,00,000)"
              required
              className="w-full p-2.5 border border-slate-200 rounded-xl outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full p-2.5 border border-slate-200 rounded-xl bg-slate-50 outline-none"
              >
                <option value="Roads & Highways">Roads & Highways</option>
                <option value="Water Resources">Water Resources & Irrigation</option>
                <option value="Civic Infrastructure">Civic Infrastructure</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Bidding Window Duration</label>
              <div className="flex gap-2">
                <input
                  type="number"
                  value={closingDays}
                  onChange={(e) => setClosingDays(e.target.value)}
                  min={closingUnit === 'minutes' ? '2' : '1'}
                  max={closingUnit === 'minutes' ? '1440' : '90'}
                  className="w-24 p-2.5 border border-slate-200 rounded-xl outline-none"
                />
                <select
                  value={closingUnit}
                  onChange={(e) => {
                    const nextUnit = e.target.value as 'days' | 'minutes';
                    setClosingUnit(nextUnit);
                    setClosingDays(nextUnit === 'minutes' ? '3' : '14');
                  }}
                  className="flex-1 p-2.5 border border-slate-200 rounded-xl bg-slate-50 outline-none"
                >
                  <option value="days">Days</option>
                  <option value="minutes">Minutes (min 2m)</option>
                </select>
              </div>
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Project Location</label>
            <input
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="e.g. Pune District, Maharashtra"
              required
              className="w-full p-2.5 border border-slate-200 rounded-xl outline-none"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Detailed Technical Scope</label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              placeholder="Specify grading, drainage culverts, bituminous wearing coat, and MoRTH quality requirements..."
              required
              className="w-full p-2.5 border border-slate-200 rounded-xl outline-none"
            ></textarea>
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-2.5 rounded-xl font-semibold bg-brand-800 hover:bg-brand-900 text-white shadow-sm disabled:opacity-50"
            >
              {isSubmitting ? 'Drafting Tender...' : 'Save Tender Draft'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Award Modal */}
      <Modal
        isOpen={awardModalOpen}
        onClose={() => setAwardModalOpen(false)}
        title={`Award Tender: ${selectedTender?.tenderNumber}`}
        subtitle="Select the verified L1 contractor and record the contract on-chain."
      >
        <form onSubmit={handleAwardTender} className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Winning Contractor</label>
            {awardBidsLoading ? (
              <div className="p-2.5 text-slate-500 bg-slate-50 border border-slate-200 rounded-xl">
                Loading eligible verified bidders...
              </div>
            ) : awardEligibleBids.length === 0 ? (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 text-[11px]">
                No eligible verified contractors with revealed sealed bids found for this tender yet. Bidders must submit &amp; reveal sealed bids after closing before awarding.
              </div>
            ) : (
              <select
                required
                value={selectedContractorId}
                onChange={(e) => {
                  const cid = e.target.value;
                  setSelectedContractorId(cid);
                  const chosen = awardEligibleBids.find((b) => b.contractorId === cid);
                  if (chosen?.bidAmountPaise) {
                    setAwardedRupees(String(Math.round(Number(chosen.bidAmountPaise) / 100)));
                  }
                }}
                className="w-full p-2.5 border border-slate-200 rounded-xl bg-slate-50 outline-none"
              >
                <option value="">-- Select verified contractor with revealed bid --</option>
                {awardEligibleBids.map((b, idx) => (
                  <option key={b.id} value={b.contractorId}>
                    {b.contractor?.companyName} ({b.contractor?.registrationNumber}) — {b.bidAmountFormatted}
                    {idx === 0 ? ' [L1 Lowest Qualified]' : ''}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Awarded Contract Value (INR Rupees)</label>
            <input
              type="number"
              value={awardedRupees}
              onChange={(e) => setAwardedRupees(e.target.value)}
              placeholder="4850000"
              required
              className="w-full p-2.5 border border-slate-200 rounded-xl outline-none"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Official Award Justification</label>
            <textarea
              value={awardReason}
              onChange={(e) => setAwardReason(e.target.value)}
              rows={2}
              required
              className="w-full p-2.5 border border-slate-200 rounded-xl outline-none"
            ></textarea>
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={isSubmitting || awardBidsLoading || !selectedContractorId || awardEligibleBids.length === 0}
              className="w-full py-2.5 rounded-xl font-semibold bg-emerald-700 hover:bg-emerald-800 text-white shadow-sm disabled:opacity-50"
            >
              {isSubmitting ? 'Recording Award...' : 'Confirm Contractor Award & Initialize Project'}
            </button>
          </div>
        </form>
      </Modal>
      {/* Monitor Commitments / Review Bids Modal */}
      <Modal
        isOpen={bidsModalOpen}
        onClose={() => setBidsModalOpen(false)}
        title={`${tenderBidsMeta?.closureConfirmedOnChain ? 'Review Bids' : 'Monitor Commitments'}: ${selectedTender?.tenderNumber}`}
        subtitle={
          tenderBidsMeta?.closureConfirmedOnChain
            ? 'Confirmed on-chain closure: review revealed contractor quotes and proceed to L1 evaluation.'
            : 'Bidding is still open on Sepolia. Only sealed commitment hashes are visible until TenderManagement confirms closure.'
        }
      >
        <div className="space-y-3 text-xs">
          {!tenderBidsMeta?.closureConfirmedOnChain && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-900">
              On-chain closure not yet confirmed on Sepolia ({tenderBidsMeta?.onChainStatus || 'PUBLISHED'}). Bid review, reveal, and award evaluation remain disabled until bidding closes on-chain.
            </div>
          )}
          {tenderBids.length === 0 ? (
            <div className="py-6 text-center text-slate-400">No bids submitted for this tender yet.</div>
          ) : (
            (() => {
              const revealedAmounts = tenderBids
                .filter((x) => x.status === 'REVEALED' && x.bidAmountPaise)
                .map((x) => BigInt(x.bidAmountPaise));
              const lowestRevealed = revealedAmounts.length > 0
                ? revealedAmounts.reduce((min, cur) => (cur < min ? cur : min))
                : null;
              const isConfirmedClosed = Boolean(tenderBidsMeta?.closureConfirmedOnChain);

              return tenderBids.map((b) => {
                const isL1 =
                  isConfirmedClosed &&
                  b.status === 'REVEALED' &&
                  b.bidAmountPaise &&
                  lowestRevealed !== null &&
                  BigInt(b.bidAmountPaise) === lowestRevealed;

                return (
                  <div key={b.id} className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-1.5">
                    <div className="flex justify-between items-center gap-2">
                      <span className="font-bold text-slate-900">
                        {b.contractor?.companyName || b.contractorId}
                        {isL1 && (
                          <span className="ml-2 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                            L1 Lowest
                          </span>
                        )}
                      </span>
                      <StatusBadge status={b.status} />
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 break-all">Commitment: {b.commitmentHash}</div>
                    <div className="flex justify-between items-center pt-1">
                      <span className="font-bold text-brand-900">
                        Quote: {isConfirmedClosed ? (b.bidAmountFormatted || 'Sealed') : 'Sealed'}
                      </span>
                      {isOfficer && isConfirmedClosed && b.status === 'REVEALED' && selectedTender?.status !== 'AWARDED' && (
                        <button
                          onClick={() => {
                            setBidsModalOpen(false);
                            void openAwardModal(selectedTender, b);
                          }}
                          className="px-2.5 py-1 bg-emerald-600 text-white rounded-lg text-[11px] font-semibold"
                        >
                          Award to Bidder
                        </button>
                      )}
                      {isConfirmedClosed && b.status === 'SUBMITTED_COMMITMENT' && (
                        <span className="text-[10px] text-amber-700 font-semibold">
                          Awaiting Contractor Reveal
                        </span>
                      )}
                    </div>
                  </div>
                );
              });
            })()
          )}
        </div>
      </Modal>

      {/* Configure Milestone Modal */}
      <Modal
        isOpen={milestoneModalOpen}
        onClose={() => setMilestoneModalOpen(false)}
        title={`Add Milestone: ${selectedProject?.projectCode}`}
        subtitle="Define verifiable project stage and paise-accurate budget allocation."
      >
        <form onSubmit={handleCreateMilestone} className="space-y-4 text-xs">
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Stage #</label>
              <input
                type="number"
                value={msSequence}
                onChange={(e) => setMsSequence(e.target.value)}
                min="1"
                required
                className="w-full p-2.5 border border-slate-200 rounded-xl outline-none"
              />
            </div>
            <div className="col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">Allocation (INR Rupees)</label>
              <input
                type="number"
                value={msAmountRupees}
                onChange={(e) => setMsAmountRupees(e.target.value)}
                required
                className="w-full p-2.5 border border-slate-200 rounded-xl outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Milestone Title</label>
            <input
              type="text"
              value={msTitle}
              onChange={(e) => setMsTitle(e.target.value)}
              required
              className="w-full p-2.5 border border-slate-200 rounded-xl outline-none"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Verification Scope</label>
            <textarea
              value={msDescription}
              onChange={(e) => setMsDescription(e.target.value)}
              rows={2}
              required
              className="w-full p-2.5 border border-slate-200 rounded-xl outline-none"
            ></textarea>
          </div>
          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full py-2.5 rounded-xl font-semibold bg-brand-800 hover:bg-brand-900 text-white shadow-sm disabled:opacity-50"
          >
            {isSubmitting ? 'Saving Milestone...' : 'Save Project Milestone'}
          </button>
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
        retryingSync={retryingBudgetSync}
      />
    </div>
  );
};
