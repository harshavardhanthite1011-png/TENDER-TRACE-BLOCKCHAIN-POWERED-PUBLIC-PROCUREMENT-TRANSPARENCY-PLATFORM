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
  Plus,
  CheckCircle2,
  Loader2,
  Coins,
  ShieldCheck,
} from 'lucide-react';

export const GovernmentDashboard: React.FC = () => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'GOVERNMENT_ADMIN';
  const isOfficer = user?.role === 'DEPARTMENT_OFFICER';
  const { isConnected, isSepolia, getContract, checkContractDeployed } = useWeb3();
  const [tenders, setTenders] = useState<any[]>([]);
  const [contractors, setContractors] = useState<any[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // Bids viewer & milestone configuration modal states
  const [bidsModalOpen, setBidsModalOpen] = useState(false);
  const [tenderBids, setTenderBids] = useState<any[]>([]);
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
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Form states for Award Tender
  const [selectedContractorId, setSelectedContractorId] = useState('');
  const [awardedRupees, setAwardedRupees] = useState('');
  const [awardReason, setAwardReason] = useState('Lowest qualified responsive bidder (L1).');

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
      }
      if (contractorsRes.data.success && Array.isArray(contractorsRes.data.data)) {
        setContractors(contractorsRes.data.data);
        if (!selectedContractorId && contractorsRes.data.data[0]?.id) {
          setSelectedContractorId(contractorsRes.data.data[0].id);
        }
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

  const handleCloseTender = async (id: string) => {
    if (!window.confirm('Close bidding window and move tender into EVALUATION phase for bid reveals?')) return;
    try {
      await api.post(`/tenders/${id}/close`, {});
      fetchTenders();
    } catch (err: any) {
      alert(err.response?.data?.error || 'Failed to close tender.');
    }
  };

  const handleOpenBidsModal = async (tender: any) => {
    setSelectedTender(tender);
    setBidsModalOpen(true);
    try {
      const res = await api.get(`/tenders/${tender.id}/bids`);
      setTenderBids(res.data?.success ? res.data.data : []);
    } catch {
      setTenderBids([]);
    }
  };

  const handleOpenMilestoneModal = (project: any) => {
    setSelectedProject(project);
    const nextSeq = (project.milestones?.length || 0) + 1;
    setMsSequence(String(nextSeq));
    setMsTitle(`Stage ${nextSeq}: Construction Deliverable`);
    setMsDescription('Physical construction deliverable subject to laboratory & engineer inspection.');
    setMsAmountRupees(String(Math.round(Number(project.totalBudgetPaise || 0) / 100)));
    setMilestoneModalOpen(true);
  };

  const handleCreateMilestone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProject) return;
    setIsSubmitting(true);

    const numericProjectId = resolveOnChainId(
      selectedProject.projectCode || selectedProject.id,
      selectedProject.onChainProjectId
    );
    const amountPaise = BigInt(Math.round(parseFloat(msAmountRupees) * 100));

    let deployedCheck: { deployed: boolean; address: string | null; error?: string } = { deployed: false, address: null };
    if (isConnected) {
      deployedCheck = await checkContractDeployed('MilestoneManagement');
    }

    if (isConnected && deployedCheck.deployed) {
      setTxTitle('Configure Milestone On-Chain');
      setTxModalOpen(true);
      setTxStatus('AWAITING_WALLET_APPROVAL');
      setTxError(null);
      setTxHash(null);

      try {
        const contract = await getContract('MilestoneManagement', true);
        if (!contract) throw new Error('Could not initialize MilestoneManagement contract.');

        const seqNum = parseInt(msSequence, 10) || 1;
        const matchedContractor =
          selectedProject.contractor ||
          contractors.find((c: any) => c.id === selectedProject.contractorId) ||
          contractors[0];
        const contractorWallet =
          matchedContractor?.walletAddress || '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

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
        if (receipt && receipt.status === 1) {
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

          await api.post(`/projects/${selectedProject.id}/milestones`, {
            milestones: [
              {
                sequenceNumber: parseInt(msSequence, 10) || 1,
                title: msTitle,
                description: msDescription,
                allocatedAmountRupees: parseFloat(msAmountRupees),
                onChainMilestoneId: emittedMilestoneId,
              },
            ],
            blockchainTxHash: tx.hash,
            isSimulated: false,
          });
          setTxStatus('CONFIRMED');
          setMilestoneModalOpen(false);
          fetchTenders();
        } else {
          throw new Error('Milestone creation transaction reverted on-chain.');
        }
      } catch (err: any) {
        setTxStatus('FAILED');
        setTxError(err.response?.data?.error || err.reason || err.message || 'Failed to add milestone.');
      } finally {
        setIsSubmitting(false);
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
                sequenceNumber: parseInt(msSequence, 10) || 1,
                title: msTitle,
                description: msDescription,
                allocatedAmountRupees: parseFloat(msAmountRupees),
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

  const handleAllocateBudget = async (project: any) => {
    const numericProjectId = resolveOnChainId(
      project.projectCode || project.id,
      project.onChainProjectId
    );
    const totalBudgetPaise = BigInt(project.totalBudgetPaise || 0);
    if (!window.confirm(`Allocate ${project.totalBudgetFormatted} budget on-chain for project ${project.projectCode} (On-Chain ID #${numericProjectId.toString()})?`)) {
      return;
    }

    let deployedCheck: { deployed: boolean; address: string | null; error?: string } = { deployed: false, address: null };
    if (isConnected) {
      deployedCheck = await checkContractDeployed('FundManagement');
    }

    if (isConnected && deployedCheck.deployed) {
      setTxTitle('Allocate Approved Budget On-Chain');
      setTxModalOpen(true);
      setTxStatus('AWAITING_WALLET_APPROVAL');
      setTxError(null);
      setTxHash(null);

      try {
        const contract = await getContract('FundManagement', true);
        if (!contract) throw new Error('Could not initialize FundManagement contract.');

        const tx = await contract.allocateBudget(numericProjectId, totalBudgetPaise);
        setTxHash(tx.hash);
        setTxStatus('SUBMITTED');

        const receipt = await tx.wait();
        if (receipt && receipt.status === 1) {
          setTxBlock(receipt.blockNumber);
          setTxGas(receipt.gasUsed?.toString());

          await api.post(`/projects/${project.id}/allocate-budget`, {
            onChainProjectId: numericProjectId.toString(),
            blockchainTxHash: tx.hash,
            isSimulated: false,
          });
          setTxStatus('CONFIRMED');
          fetchTenders();
        } else {
          throw new Error('FundManagement.allocateBudget transaction reverted on-chain.');
        }
      } catch (err: any) {
        setTxStatus('FAILED');
        setTxError(err.response?.data?.error || err.reason || err.message || 'On-chain budget allocation failed.');
      }
    } else {
      const reason = deployedCheck.error
        ? `${deployedCheck.error}\n\nRecord budget allocation in local Demo Simulation mode?`
        : 'MetaMask wallet is not connected. Record budget allocation in local Demo Simulation mode?';

      if (window.confirm(reason)) {
        try {
          await api.post(`/projects/${project.id}/allocate-budget`, {
            onChainProjectId: numericProjectId.toString(),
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
      setTxStatus('AWAITING_WALLET_APPROVAL');
      setTxError(null);
      setTxHash(null);
      try {
        const contract = await getContract('MilestoneManagement', true);
        if (!contract) throw new Error('Could not initialize MilestoneManagement contract.');
        const tx = await contract.approveMilestone(numericId);
        setTxHash(tx.hash);
        setTxStatus('SUBMITTED');
        const receipt = await tx.wait();
        if (receipt && receipt.status === 1) {
          setTxBlock(receipt.blockNumber);
          setTxGas(receipt.gasUsed?.toString());
          await api.post(`/milestones/${milestone.id}/approve`, {
            comments: 'Department officer approval confirmed on-chain.',
            blockchainTxHash: tx.hash,
            isSimulated: false,
          });
          setTxStatus('CONFIRMED');
          fetchTenders();
        } else {
          throw new Error('Milestone approval transaction reverted.');
        }
      } catch (err: any) {
        setTxStatus('FAILED');
        setTxError(err.response?.data?.error || err.reason || err.message || 'Milestone approval failed.');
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
    const closingDate = new Date(Date.now() + parseInt(closingDays) * 24 * 3600 * 1000);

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

          await api.post('/tenders', {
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
          setTxStatus('CONFIRMED');
          setCreateModalOpen(false);
          setTitle('');
          setDescription('');
          setBudgetRupees('');
          fetchTenders();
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
    setIsSubmitting(true);

    const numericId = resolveOnChainId(
      selectedTender.tenderNumber || selectedTender.id,
      selectedTender.onChainTenderId
    );
    const awardedAmountPaise = BigInt(Math.round(parseFloat(awardedRupees) * 100));
    const matchedContractor = contractors.find((c) => c.id === selectedContractorId) || contractors[0];
    const resolvedContractorId = matchedContractor?.id || selectedContractorId;
    const contractorWallet = matchedContractor?.walletAddress || '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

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
        setTxError(err.reason || err.message || 'Award transaction failed.');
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

  const openAwardModal = (tender: any) => {
    setSelectedTender(tender);
    if (!selectedContractorId && contractors[0]?.id) {
      setSelectedContractorId(contractors[0].id);
    }
    setAwardedRupees(
      tender.estimatedBudgetRupees ||
        (tender.estimatedBudgetPaise ? String(Math.round(Number(tender.estimatedBudgetPaise) / 100)) : '4850000')
    );
    setAwardModalOpen(true);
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
                        {p.budgetAllocationTxHash && (
                          <div className="pt-1">
                            <BlockchainTxBadge txHash={p.budgetAllocationTxHash} />
                          </div>
                        )}
                      </div>

                      {!p.budgetAllocated ? (
                        <button
                          onClick={() => handleAllocateBudget(p)}
                          className="px-4 py-2.5 rounded-xl font-semibold bg-brand-800 hover:bg-brand-900 text-white text-xs shadow-sm flex items-center space-x-1.5 whitespace-nowrap"
                        >
                          <ShieldCheck className="w-4 h-4" />
                          <span>Allocate Approved Budget On-Chain</span>
                        </button>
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

        {/* Tenders Table */}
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
                  {tenders.map((t) => (
                    <tr key={t.id} className="hover:bg-slate-50/60">
                      <td className="py-3.5 px-4 font-mono font-bold text-brand-800">
                        {t.tenderNumber}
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
                          {isOfficer && t.status === 'PUBLISHED' && (
                            <button
                              onClick={() => handleCloseTender(t.id)}
                              className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-md text-[11px] font-semibold"
                            >
                              Close Bidding
                            </button>
                          )}
                          {(t.status === 'PUBLISHED' || t.status === 'EVALUATION' || t.status === 'AWARDED') && (
                            <button
                              onClick={() => handleOpenBidsModal(t)}
                              className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md text-[11px] font-semibold border border-slate-200"
                            >
                              View Bids
                            </button>
                          )}
                          {isOfficer && (t.status === 'PUBLISHED' || t.status === 'EVALUATION') && (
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
                      </td>
                    </tr>
                  ))}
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
            {projects.map((p) => (
              <div key={p.id} className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-3">
                <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-2">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-[11px] font-bold text-brand-800">{p.projectCode}</span>
                      {p.budgetAllocated ? (
                        <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          Budget Allocated
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                          Budget Pending Admin Allocation
                        </span>
                      )}
                    </div>
                    <h4 className="text-sm font-bold text-slate-900">{p.title}</h4>
                    <div className="text-[11px] text-slate-500">Budget: {p.totalBudgetFormatted}</div>
                  </div>
                  {isOfficer && (
                    <button
                      onClick={() => handleOpenMilestoneModal(p)}
                      className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-brand-800 hover:bg-brand-900 text-white self-start sm:self-auto flex items-center space-x-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Milestone</span>
                    </button>
                  )}
                </div>
                {(p.milestones || []).length > 0 && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                    {p.milestones.map((m: any) => (
                      <div key={m.id} className="p-3 bg-white rounded-xl border border-slate-200 flex justify-between items-center gap-3 text-xs">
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
                    ))}
                  </div>
                )}
              </div>
            ))}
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
              <label className="block font-semibold text-slate-700 mb-1">Bidding Period (Days)</label>
              <input
                type="number"
                value={closingDays}
                onChange={(e) => setClosingDays(e.target.value)}
                min="1"
                max="90"
                className="w-full p-2.5 border border-slate-200 rounded-xl outline-none"
              />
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
            <select
              value={selectedContractorId}
              onChange={(e) => setSelectedContractorId(e.target.value)}
              className="w-full p-2.5 border border-slate-200 rounded-xl bg-slate-50 outline-none"
            >
              {contractors.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.companyName} ({c.registrationNumber})
                </option>
              ))}
            </select>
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
              disabled={isSubmitting}
              className="w-full py-2.5 rounded-xl font-semibold bg-emerald-700 hover:bg-emerald-800 text-white shadow-sm disabled:opacity-50"
            >
              {isSubmitting ? 'Recording Award...' : 'Confirm Contractor Award & Initialize Project'}
            </button>
          </div>
        </form>
      </Modal>
      {/* View Bids Modal */}
      <Modal
        isOpen={bidsModalOpen}
        onClose={() => setBidsModalOpen(false)}
        title={`Bids Submitted: ${selectedTender?.tenderNumber}`}
        subtitle="Sealed commitments and revealed contractor quotes."
      >
        <div className="space-y-3 text-xs">
          {tenderBids.length === 0 ? (
            <div className="py-6 text-center text-slate-400">No bids submitted for this tender yet.</div>
          ) : (
            tenderBids.map((b) => (
              <div key={b.id} className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-1.5">
                <div className="flex justify-between items-center">
                  <span className="font-bold text-slate-900">{b.contractor?.companyName || b.contractorId}</span>
                  <StatusBadge status={b.status} />
                </div>
                <div className="text-[11px] font-mono text-slate-500 break-all">Commitment: {b.commitmentHash}</div>
                <div className="flex justify-between items-center pt-1">
                  <span className="font-bold text-brand-900">Quote: {b.bidAmountFormatted || 'Sealed'}</span>
                  {(selectedTender?.status === 'PUBLISHED' || selectedTender?.status === 'EVALUATION') && b.status === 'REVEALED' && (
                    <button
                      onClick={() => {
                        setBidsModalOpen(false);
                        setSelectedContractorId(b.contractorId);
                        if (b.bidAmountPaise) {
                          setAwardedRupees(String(Math.round(Number(b.bidAmountPaise) / 100)));
                        }
                        setSelectedTender(selectedTender);
                        setAwardModalOpen(true);
                      }}
                      className="px-2.5 py-1 bg-emerald-600 text-white rounded-lg text-[11px] font-semibold"
                    >
                      Award to Bidder
                    </button>
                  )}
                </div>
              </div>
            ))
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
