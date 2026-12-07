import React, { useEffect, useState } from 'react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useWeb3 } from '../context/Web3Context';
import { StatusBadge } from '../components/StatusBadge';
import { Modal } from '../components/Modal';
import { TransactionModal, TxStepStatus } from '../components/TransactionModal';
import {
  Upload,
  Lock,
  Building2,
  DollarSign,
  CheckCircle2,
  Loader2,
} from 'lucide-react';
import { ethers } from 'ethers';
import { resolveOnChainId } from '@tendertrace/shared';

export const ContractorDashboard: React.FC = () => {
  const { user } = useAuth();
  const { account, isConnected, isSepolia, getContract, checkContractDeployed } = useWeb3();
  const [tenders, setTenders] = useState<any[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  const [myBidsByTender, setMyBidsByTender] = useState<Record<string, any>>({});
  const [existingPaymentsByMilestone, setExistingPaymentsByMilestone] = useState<Record<string, any>>({});
  const [loading, setLoading] = useState(true);

  const [revealModalOpen, setRevealModalOpen] = useState(false);

  // Transaction execution modal state
  const [txModalOpen, setTxModalOpen] = useState(false);
  const [txStatus, setTxStatus] = useState<TxStepStatus>('IDLE');
  const [txTitle, setTxTitle] = useState('Blockchain Action');
  const [txHash, setTxHash] = useState<string | null>(null);
  const [txBlock, setTxBlock] = useState<number | null>(null);
  const [txGas, setTxGas] = useState<string | null>(null);
  const [txError, setTxError] = useState<string | null>(null);

  // Modal states
  const [bidModalOpen, setBidModalOpen] = useState(false);
  const [evidenceModalOpen, setEvidenceModalOpen] = useState(false);
  const [selectedTender, setSelectedTender] = useState<any>(null);
  const [selectedMilestone, setSelectedMilestone] = useState<any>(null);

  // Form states for Sealed Bidding
  const [bidAmountRupees, setBidAmountRupees] = useState('4850000');
  const [bidNonce, setBidNonce] = useState('secret_nonce_apex_2026');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Form states for Milestone Evidence
  const [evidenceTitle, setEvidenceTitle] = useState('');
  const [evidenceDescription, setEvidenceDescription] = useState('');
  const [fileHash, setFileHash] = useState('');
  const [latitude, setLatitude] = useState('18.5913');
  const [longitude, setLongitude] = useState('73.7389');

  useEffect(() => {
    fetchData();
  }, []);

  const fetchData = async () => {
    setLoading(true);
    try {
      const [tendersRes, projectsRes, paymentsRes] = await Promise.all([
        api.get('/tenders'),
        api.get('/projects'),
        api.get('/payments').catch(() => ({ data: { success: false, data: [] } })),
      ]);
      if (tendersRes.data.success) {
        setTenders(tendersRes.data.data);
        const bidPairs = await Promise.all(
          tendersRes.data.data.map(async (t: any) => {
            try {
              const bRes = await api.get(`/tenders/${t.id}/bids`);
              const mine = (bRes.data?.data || []).find(
                (b: any) => !user?.contractorId || b.contractorId === user.contractorId
              );
              return [t.id, mine] as const;
            } catch {
              return [t.id, null] as const;
            }
          })
        );
        const map: Record<string, any> = {};
        for (const [tid, b] of bidPairs) {
          if (b) map[tid] = b;
        }
        setMyBidsByTender(map);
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
      if (paymentsRes.data.success && Array.isArray(paymentsRes.data.data)) {
        const pMap: Record<string, any> = {};
        for (const py of paymentsRes.data.data) {
          pMap[py.milestoneId] = py;
        }
        setExistingPaymentsByMilestone(pMap);
      }
    } catch (err) {
      console.error('Failed to load contractor data:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleOpenRevealModal = (tender: any) => {
    setSelectedTender(tender);
    setRevealModalOpen(true);
  };

  const handleRevealBid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTender) return;
    setIsSubmitting(true);
    const numericTenderId = resolveOnChainId(
      selectedTender.tenderNumber || selectedTender.id,
      selectedTender.onChainTenderId
    );
    const amountPaise = BigInt(Math.round(parseFloat(bidAmountRupees) * 100));
    const nonceBytes32 = ethers.encodeBytes32String(bidNonce.slice(0, 31));

    let deployedCheck: { deployed: boolean; address: string | null; error?: string } = { deployed: false, address: null };
    if (isConnected) {
      deployedCheck = await checkContractDeployed('BiddingSystem');
    }

    if (isConnected && deployedCheck.deployed) {
      setTxTitle('Reveal Sealed Bid On-Chain');
      setTxModalOpen(true);
      setTxStatus('AWAITING_WALLET_APPROVAL');
      setTxError(null);
      setTxHash(null);
      try {
        const contract = await getContract('BiddingSystem', true);
        if (!contract) throw new Error('Could not initialize BiddingSystem contract.');
        const tx = await contract.revealBid(numericTenderId, amountPaise, nonceBytes32);
        setTxHash(tx.hash);
        setTxStatus('SUBMITTED');
        const receipt = await tx.wait();
        if (receipt && receipt.status === 1) {
          setTxBlock(receipt.blockNumber);
          setTxGas(receipt.gasUsed?.toString());
          await api.post(`/tenders/${selectedTender.id}/bids/reveal`, {
            bidAmountRupees: parseFloat(bidAmountRupees),
            nonce: bidNonce,
            blockchainTxHash: tx.hash,
            isSimulated: false,
          });
          setTxStatus('CONFIRMED');
          setRevealModalOpen(false);
          fetchData();
        } else {
          throw new Error('Bid reveal reverted on-chain.');
        }
      } catch (err: any) {
        setTxStatus('FAILED');
        setTxError(err.response?.data?.error || err.reason || err.message || 'Failed to reveal bid on-chain.');
      } finally {
        setIsSubmitting(false);
      }
    } else {
      setIsSubmitting(false);
      const reason = deployedCheck.error
        ? `${deployedCheck.error}\n\nReveal sealed bid in local Demo Simulation mode?`
        : 'MetaMask wallet is not connected. Reveal sealed bid in local Demo Simulation mode?';
      if (window.confirm(reason)) {
        try {
          await api.post(`/tenders/${selectedTender.id}/bids/reveal`, {
            bidAmountRupees: parseFloat(bidAmountRupees),
            nonce: bidNonce,
            isSimulated: true,
          });
          alert('Bid preimage verified and revealed successfully.');
          setRevealModalOpen(false);
          fetchData();
        } catch (err: any) {
          alert(err.response?.data?.error || 'Failed to reveal bid.');
        }
      }
    }
  };

  const handleRequestPayment = async (project: any, milestone: any) => {
    if (!project.budgetAllocated) {
      alert('Project budget must be allocated on-chain by an authorized Government Admin before payment claims can be submitted.');
      return;
    }
    if (!window.confirm(`Submit payment claim for approved milestone '${milestone.title}' (${milestone.allocatedAmountFormatted})?`)) return;
    const numericProjectId = resolveOnChainId(project.projectCode || project.id, project.onChainProjectId);
    const numericMilestoneId = resolveOnChainId(milestone.id, milestone.onChainMilestoneId);
    const amountPaise = BigInt(milestone.allocatedAmountPaise || 0);
    const contractorWallet = account || user?.walletAddress || '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

    let deployedCheck: { deployed: boolean; address: string | null; error?: string } = { deployed: false, address: null };
    if (isConnected) {
      deployedCheck = await checkContractDeployed('FundManagement');
    }

    if (isConnected && deployedCheck.deployed) {
      setTxTitle('Request Milestone Payment On-Chain');
      setTxModalOpen(true);
      setTxStatus('AWAITING_WALLET_APPROVAL');
      setTxError(null);
      setTxHash(null);
      try {
        const contract = await getContract('FundManagement', true);
        if (!contract) throw new Error('Could not initialize FundManagement contract.');
        const tx = await contract.requestPayment(numericProjectId, numericMilestoneId, amountPaise, contractorWallet);
        setTxHash(tx.hash);
        setTxStatus('SUBMITTED');
        const receipt = await tx.wait();
        if (receipt && receipt.status === 1) {
          setTxBlock(receipt.blockNumber);
          setTxGas(receipt.gasUsed?.toString());
          await api.post('/payments/request', {
            projectId: project.id,
            milestoneId: milestone.id,
            amountPaise: amountPaise.toString(),
            blockchainTxHash: tx.hash,
            isSimulated: false,
          });
          setTxStatus('CONFIRMED');
          fetchData();
        } else {
          throw new Error('Payment request reverted on-chain.');
        }
      } catch (err: any) {
        setTxStatus('FAILED');
        setTxError(err.response?.data?.error || err.reason || err.message || 'Payment request failed.');
      }
    } else {
      const reason = deployedCheck.error
        ? `${deployedCheck.error}\n\nSubmit payment request in local Demo Simulation mode?`
        : 'MetaMask wallet is not connected. Submit payment request in local Demo Simulation mode?';
      if (window.confirm(reason)) {
        try {
          await api.post('/payments/request', {
            projectId: project.id,
            milestoneId: milestone.id,
            amountPaise: amountPaise.toString(),
            isSimulated: true,
          });
          alert('Payment request recorded and routed to Finance Treasury.');
          fetchData();
        } catch (err: any) {
          alert(err.response?.data?.error || 'Failed to request payment.');
        }
      }
    }
  };

  const handleOpenBidModal = (tender: any) => {
    setSelectedTender(tender);
    setBidModalOpen(true);
  };

  const handleSubmitSealedBid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTender) return;
    setIsSubmitting(true);

    const amountPaise = BigInt(Math.round(parseFloat(bidAmountRupees) * 100));
    const nonceBytes32 = ethers.encodeBytes32String(bidNonce.slice(0, 31));
    const wallet = account || user?.walletAddress || '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
    const numericTenderId = resolveOnChainId(
      selectedTender.tenderNumber || selectedTender.id,
      selectedTender.onChainTenderId
    );
    const domainTagV2 = ethers.keccak256(ethers.toUtf8Bytes('TENDERTRACE_BID_V2'));

    let deployedCheck: { deployed: boolean; address: string | null; error?: string } = { deployed: false, address: null };
    if (isConnected) {
      deployedCheck = await checkContractDeployed('BiddingSystem');
    }

    const computeV2CommitmentHash = (chainId: bigint, biddingAddress: string) =>
      ethers.keccak256(
        ethers.solidityPacked(
          ['bytes32', 'uint256', 'address', 'uint256', 'address', 'uint256', 'bytes32'],
          [domainTagV2, chainId, biddingAddress, BigInt(numericTenderId), wallet, amountPaise, nonceBytes32]
        )
      );

    if (isConnected && deployedCheck.deployed) {
      setTxTitle('Submit Domain-Bound V2 Sealed Bid');
      setTxModalOpen(true);
      setTxStatus('AWAITING_WALLET_APPROVAL');
      setTxError(null);
      setTxHash(null);

      try {
        const contract = await getContract('BiddingSystem', true);
        if (!contract) throw new Error('Could not initialize contract with signer.');

        const contractAddress = await contract.getAddress();
        const network = await contract.runner?.provider?.getNetwork();
        const chainId = network?.chainId ?? 11155111n;
        if (chainId !== 11155111n) {
          throw new Error('Wrong network: Ethereum Sepolia (Chain ID 11155111) is required.');
        }
        const commitmentHash = computeV2CommitmentHash(chainId, contractAddress);

        const tx = await contract.submitBidCommitment(numericTenderId, commitmentHash);
        setTxHash(tx.hash);
        setTxStatus('SUBMITTED');

        const receipt = await tx.wait();
        if (receipt && receipt.status === 1) {
          setTxStatus('CONFIRMED');
          setTxBlock(receipt.blockNumber);
          setTxGas(receipt.gasUsed?.toString());

          await api.post(`/tenders/${selectedTender.id}/bids/commit`, {
            commitmentHash,
            blockchainTxHash: tx.hash,
            isSimulated: false,
          });
          setBidModalOpen(false);
          fetchData();
        } else {
          throw new Error('Bid transaction was reverted on-chain.');
        }
      } catch (err: any) {
        setTxStatus('FAILED');
        setTxError(err.reason || err.message || 'Failed to submit sealed bid on-chain.');
      } finally {
        setIsSubmitting(false);
      }
    } else {
      setIsSubmitting(false);
      const demoCommitmentHash = computeV2CommitmentHash(
        11155111n,
        deployedCheck.address || ethers.ZeroAddress
      );
      const reason = deployedCheck.error
        ? `${deployedCheck.error}\n\nWould you like to record this V2 bid commitment in local Demo Simulation mode?`
        : 'MetaMask wallet is not connected. Would you like to record this V2 bid commitment in local Demo Simulation mode?';

      if (window.confirm(reason)) {
        try {
          await api.post(`/tenders/${selectedTender.id}/bids/commit`, {
            commitmentHash: demoCommitmentHash,
            isSimulated: true,
          });
          alert('V2 sealed bid commitment recorded in local demo mode.');
          setBidModalOpen(false);
          fetchData();
        } catch (err: any) {
          alert(err.response?.data?.error || 'Failed to submit sealed bid.');
        }
      }
    }
  };

  const handleOpenEvidenceModal = (milestone: any) => {
    setSelectedMilestone(milestone);
    setEvidenceTitle(`Work Completion Proof for ${milestone.title}`);
    setEvidenceDescription('Physical laboratory density test certificates and geo-tagged site photographs.');
    // Real default cryptographic SHA-256 hash computed from physical inspection certificate
    setFileHash('6c380b6630848c3fcbe5224f942086353325009d796321a69367de609bbf76ab');
    setEvidenceModalOpen(true);
  };

  const handleSubmitEvidence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMilestone) return;
    setIsSubmitting(true);

    const numericMilestoneId = resolveOnChainId(
      selectedMilestone.id,
      selectedMilestone.onChainMilestoneId
    );
    const hashBytes32 = fileHash.startsWith('0x') ? fileHash : ('0x' + fileHash);

    let deployedCheck: { deployed: boolean; address: string | null; error?: string } = { deployed: false, address: null };
    if (isConnected) {
      deployedCheck = await checkContractDeployed('MilestoneManagement');
    }

    if (isConnected && deployedCheck.deployed) {
      setTxTitle('Anchor Evidence Hash On-Chain');
      setTxModalOpen(true);
      setTxStatus('AWAITING_WALLET_APPROVAL');
      setTxError(null);
      setTxHash(null);

      try {
        const contract = await getContract('MilestoneManagement', true);
        if (!contract) throw new Error('Could not initialize contract with signer.');

        const tx = await contract.submitEvidenceHash(numericMilestoneId, hashBytes32);
        setTxHash(tx.hash);
        setTxStatus('SUBMITTED');

        const receipt = await tx.wait();
        if (receipt && receipt.status === 1) {
          setTxStatus('CONFIRMED');
          setTxBlock(receipt.blockNumber);
          setTxGas(receipt.gasUsed?.toString());

          await api.post(`/milestones/${selectedMilestone.id}/evidence`, {
            title: evidenceTitle,
            description: evidenceDescription,
            fileHash,
            latitude: parseFloat(latitude),
            longitude: parseFloat(longitude),
            blockchainTxHash: tx.hash,
            isSimulated: false,
          });
          setEvidenceModalOpen(false);
          fetchData();
        } else {
          throw new Error('Evidence anchoring was reverted on-chain.');
        }
      } catch (err: any) {
        setTxStatus('FAILED');
        setTxError(err.reason || err.message || 'Failed to submit evidence on-chain.');
      } finally {
        setIsSubmitting(false);
      }
    } else {
      setIsSubmitting(false);
      const reason = deployedCheck.error
        ? `${deployedCheck.error}\n\nWould you like to record this milestone evidence in local Demo Simulation mode?`
        : 'MetaMask wallet is not connected. Would you like to record this milestone evidence in local Demo Simulation mode?';

      if (window.confirm(reason)) {
        try {
          await api.post(`/milestones/${selectedMilestone.id}/evidence`, {
            title: evidenceTitle,
            description: evidenceDescription,
            fileHash,
            latitude: parseFloat(latitude),
            longitude: parseFloat(longitude),
            isSimulated: true,
          });
          alert('Milestone evidence recorded in local demo mode.');
          setEvidenceModalOpen(false);
          fetchData();
        } catch (err: any) {
          alert(err.response?.data?.error || 'Failed to submit milestone evidence.');
        }
      }
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 py-8">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        {/* Contractor Profile Bar */}
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div className="space-y-1">
            <div className="flex items-center space-x-2">
              <span className="text-xs font-bold text-accent-700 bg-accent-50 px-2.5 py-0.5 rounded uppercase">
                Contractor Dashboard
              </span>
              <span className="text-xs text-emerald-600 font-semibold flex items-center space-x-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Verified Class-1 State Vendor</span>
              </span>
            </div>
            <h1 className="text-2xl font-bold text-slate-900">Apex Infra Projects Pvt Ltd</h1>
            <p className="text-xs text-slate-500 font-mono">CIN-U45200MH2014PTC254890 • GSTIN: 27AABCA1234F1Z5</p>
          </div>
        </div>

        {/* Awarded Projects Section */}
        <div className="space-y-4">
          <h2 className="text-base font-bold text-slate-900 flex items-center space-x-2">
            <Building2 className="w-4 h-4 text-brand-800" />
            <span>Active Contract Execution</span>
          </h2>

          {loading ? (
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-10 flex justify-center items-center text-slate-400 text-xs space-x-2">
              <Loader2 className="w-5 h-5 animate-spin text-brand-700" />
              <span>Loading contractor portal data...</span>
            </div>
          ) : projects.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-8 text-center text-xs text-slate-400">
              No awarded contracts assigned yet. Submit a bid on an open tender below.
            </div>
          ) : projects.map((p) => (
            <div key={p.id} className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-6">
              <div className="flex justify-between items-start gap-3">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-mono font-bold text-brand-900">{p.projectCode}</span>
                    {p.budgetAllocated ? (
                      <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                        Budget Allocated
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                        Awaiting Admin Budget Allocation
                      </span>
                    )}
                  </div>
                  <h3 className="text-lg font-bold text-slate-900 mt-0.5">{p.title}</h3>
                </div>
                <div className="text-right">
                  <div className="text-xs text-slate-400">Total Sanctioned Value</div>
                  <div className="text-lg font-extrabold text-slate-900">{p.totalBudgetFormatted}</div>
                </div>
              </div>

              {/* Milestones Submission Action List */}
              <div className="space-y-3">
                <div className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                  Milestone Submission & Progress Evidence
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {(p.milestones || []).map((m: any) => (
                    <div
                      key={m.id}
                      className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-3 flex flex-col justify-between"
                    >
                      <div className="space-y-1">
                        <div className="flex justify-between items-center">
                          <span className="text-[11px] font-bold text-slate-500">Stage {m.sequenceNumber}</span>
                          <StatusBadge status={m.status} />
                        </div>
                        <h4 className="text-xs font-bold text-slate-900">{m.title}</h4>
                        <div className="text-xs font-extrabold text-brand-900">
                          {m.allocatedAmountFormatted}
                        </div>
                      </div>

                      <div className="pt-2 border-t border-slate-200/60 flex justify-between items-center">
                        <span className="text-[10px] text-slate-400">
                          {m.status === 'SETTLED' ? 'Settlement received' : m.status === 'APPROVED' ? 'Approved for payment' : 'Pending verification'}
                        </span>

                        <div className="flex items-center space-x-2">
                          {(m.status === 'PENDING' || m.status === 'INSPECTED_FAILED') && (
                            <button
                              onClick={() => handleOpenEvidenceModal(m)}
                              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-brand-800 hover:bg-brand-900 text-white flex items-center space-x-1"
                            >
                              <Upload className="w-3 h-3" />
                              <span>Upload Proof</span>
                            </button>
                          )}
                          {m.status === 'APPROVED' && (
                            existingPaymentsByMilestone[m.id] ? (
                              <span className="px-2.5 py-1 rounded-md text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                                Claim: {existingPaymentsByMilestone[m.id].status}
                              </span>
                            ) : !p.budgetAllocated ? (
                              <span className="px-2.5 py-1 rounded-md text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                                Awaiting Admin Budget Allocation
                              </span>
                            ) : (
                              <button
                                onClick={() => handleRequestPayment(p, m)}
                                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white flex items-center space-x-1"
                              >
                                <DollarSign className="w-3 h-3" />
                                <span>Request Payment</span>
                              </button>
                            )
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Tenders Open for Bidding */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
          <div className="flex justify-between items-center">
            <div>
              <h3 className="font-bold text-slate-900 text-sm">Open Procurement Tenders Available for Bidding</h3>
              <p className="text-xs text-slate-500">Submit cryptographic sealed commitments</p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 font-semibold border-b border-slate-100">
                <tr>
                  <th className="py-2.5 px-3">Tender Number</th>
                  <th className="py-2.5 px-3">Title</th>
                  <th className="py-2.5 px-3">Approved Budget</th>
                  <th className="py-2.5 px-3">Closing Date</th>
                  <th className="py-2.5 px-3">Sealed Bidding</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {tenders
                  .filter((t) => t.status === 'PUBLISHED' || t.status === 'EVALUATION')
                  .map((t) => {
                    const myBid = myBidsByTender[t.id];
                    return (
                    <tr key={t.id}>
                      <td className="py-3 px-3 font-mono font-bold text-brand-900">{t.tenderNumber}</td>
                      <td className="py-3 px-3 font-semibold text-slate-900">
                        <div>{t.title}</div>
                        <div className="mt-1"><StatusBadge status={t.status} /></div>
                      </td>
                      <td className="py-3 px-3 font-bold text-slate-900">{t.estimatedBudgetFormatted}</td>
                      <td className="py-3 px-3 text-slate-500">
                        {new Date(t.bidClosingDate).toLocaleDateString('en-IN')}
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex flex-wrap items-center gap-2">
                          {t.status === 'PUBLISHED' && !myBid && (
                            <button
                              onClick={() => handleOpenBidModal(t)}
                              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-accent-600 hover:bg-accent-700 text-white flex items-center space-x-1 shadow-sm"
                            >
                              <Lock className="w-3 h-3" />
                              <span>Submit Sealed Bid</span>
                            </button>
                          )}
                          {myBid?.status === 'SUBMITTED_COMMITMENT' && t.status === 'EVALUATION' && (
                            <button
                              onClick={() => handleOpenRevealModal(t)}
                              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white flex items-center space-x-1 shadow-sm"
                            >
                              <span>Reveal Sealed Bid</span>
                            </button>
                          )}
                          {myBid && (
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                              Bid: {myBid.status} {myBid.bidAmountFormatted !== 'Sealed' ? `(${myBid.bidAmountFormatted})` : ''}
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Sealed Bidding Modal */}
      <Modal
        isOpen={bidModalOpen}
        onClose={() => setBidModalOpen(false)}
        title={`Submit Sealed Bid: ${selectedTender?.tenderNumber}`}
        subtitle="Your bid amount and secret nonce are cryptographically hashed to ensure confidentiality."
      >
        <form onSubmit={handleSubmitSealedBid} className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Your Total Bid Amount (INR Rupees)</label>
            <input
              type="number"
              value={bidAmountRupees}
              onChange={(e) => setBidAmountRupees(e.target.value)}
              placeholder="e.g. 4850000"
              required
              className="w-full p-2.5 border border-slate-200 rounded-xl outline-none"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Secret Nonce (Keep Safe for Reveal)</label>
            <input
              type="text"
              value={bidNonce}
              onChange={(e) => setBidNonce(e.target.value)}
              placeholder="e.g. my_secret_salt_123"
              required
              className="w-full p-2.5 border border-slate-200 rounded-xl outline-none font-mono"
            />
          </div>

          <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-[11px] text-slate-600">
            <strong>Commitment Scheme:</strong> An immutable hash of <code className="text-brand-900 font-mono">keccak256(amount, nonce, wallet)</code> is committed to the Ethereum contract. The amount remains confidential until the tender closing date.
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-2.5 rounded-xl font-semibold bg-brand-800 hover:bg-brand-900 text-white shadow-sm disabled:opacity-50"
            >
              {isSubmitting ? 'Anchoring Sealed Bid...' : 'Anchor Sealed Commitment on Ledger'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Reveal Sealed Bid Modal */}
      <Modal
        isOpen={revealModalOpen}
        onClose={() => setRevealModalOpen(false)}
        title={`Reveal Sealed Bid: ${selectedTender?.tenderNumber}`}
        subtitle="Provide the exact bid amount and secret nonce matching your sealed V2 commitment."
      >
        <form onSubmit={handleRevealBid} className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Bid Amount (INR Rupees)</label>
            <input
              type="number"
              value={bidAmountRupees}
              onChange={(e) => setBidAmountRupees(e.target.value)}
              required
              className="w-full p-2.5 border border-slate-200 rounded-xl outline-none"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Secret Nonce</label>
            <input
              type="text"
              value={bidNonce}
              onChange={(e) => setBidNonce(e.target.value)}
              required
              className="w-full p-2.5 border border-slate-200 rounded-xl outline-none font-mono"
            />
          </div>
          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full py-2.5 rounded-xl font-semibold bg-amber-600 hover:bg-amber-700 text-white shadow-sm disabled:opacity-50"
          >
            {isSubmitting ? 'Verifying Preimage...' : 'Verify & Reveal Bid'}
          </button>
        </form>
      </Modal>

      {/* Milestone Evidence Modal */}
      <Modal
        isOpen={evidenceModalOpen}
        onClose={() => setEvidenceModalOpen(false)}
        title={`Submit Work Evidence: ${selectedMilestone?.title}`}
        subtitle="Attach laboratory test certificates and geo-tagged site survey hashes."
      >
        <form onSubmit={handleSubmitEvidence} className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Evidence Title</label>
            <input
              type="text"
              value={evidenceTitle}
              onChange={(e) => setEvidenceTitle(e.target.value)}
              required
              className="w-full p-2.5 border border-slate-200 rounded-xl outline-none"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Work Description & Laboratory Remarks</label>
            <textarea
              value={evidenceDescription}
              onChange={(e) => setEvidenceDescription(e.target.value)}
              rows={2}
              required
              className="w-full p-2.5 border border-slate-200 rounded-xl outline-none"
            ></textarea>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">SHA-256 Document Hash (Proof)</label>
            <input
              type="text"
              value={fileHash}
              onChange={(e) => setFileHash(e.target.value)}
              required
              className="w-full p-2.5 border border-slate-200 rounded-xl outline-none font-mono"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">GPS Latitude</label>
              <input
                type="text"
                value={latitude}
                onChange={(e) => setLatitude(e.target.value)}
                className="w-full p-2.5 border border-slate-200 rounded-xl outline-none font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">GPS Longitude</label>
              <input
                type="text"
                value={longitude}
                onChange={(e) => setLongitude(e.target.value)}
                className="w-full p-2.5 border border-slate-200 rounded-xl outline-none font-mono"
              />
            </div>
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-2.5 rounded-xl font-semibold bg-emerald-700 hover:bg-emerald-800 text-white shadow-sm disabled:opacity-50"
            >
              {isSubmitting ? 'Anchoring Evidence...' : 'Submit Evidence for Engineer Inspection'}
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
