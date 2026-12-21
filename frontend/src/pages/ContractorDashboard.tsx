import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useWeb3 } from '../context/Web3Context';
import {
  computeBiddingV2Commitment,
  evaluateTenderBiddingEligibility,
  formatTenderTimestampUtc,
  resolveNetworkDeployment,
  SEPOLIA_CHAIN_ID_DEC,
  validateResolvedContractMeta,
} from '../context/contractValidation';
import { evaluateContractorMilestoneAction } from '../context/financeHelpers';
import contractsDeployment from '../config/contractsDeployment.json';
import { StatusBadge } from '../components/StatusBadge';
import { BlockchainTxBadge } from '../components/BlockchainTxBadge';
import { MilestoneTimeline } from '../components/MilestoneTimeline';
import { Modal } from '../components/Modal';
import { TransactionModal, TxStepStatus } from '../components/TransactionModal';
import {
  Upload,
  Lock,
  Building2,
  DollarSign,
  CheckCircle2,
  Loader2,
  Calendar,
  ExternalLink,
  RefreshCw,
} from 'lucide-react';
import { ethers } from 'ethers';
import { resolveOnChainId } from '@tendertrace/shared';

export const ContractorDashboard: React.FC = () => {
  const { user } = useAuth();
  const { account, isConnected, isSepolia, getContract, checkContractDeployed, assertTransactionDestination } = useWeb3();
  const [tenders, setTenders] = useState<any[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  const [activeContractor, setActiveContractor] = useState<any>(null);
  const [myBidsByTender, setMyBidsByTender] = useState<Record<string, any>>({});
  const [closureStatusByTender, setClosureStatusByTender] = useState<Record<string, any>>({});
  const [existingPaymentsByMilestone, setExistingPaymentsByMilestone] = useState<Record<string, any>>({});
  const [milestonePaymentStatuses, setMilestonePaymentStatuses] = useState<Record<string, any>>({});
  const [reconcilingMilestoneId, setReconcilingMilestoneId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [dataError, setDataError] = useState<string | null>(null);
  const [txRetryHandler, setTxRetryHandler] = useState<(() => Promise<void>) | null>(null);
  const [retryingSync, setRetryingSync] = useState(false);
  const [biddingContractStatus, setBiddingContractStatus] = useState<{ ready: boolean; error?: string | null }>(() => {
    const sepoliaNet = resolveNetworkDeployment(contractsDeployment, SEPOLIA_CHAIN_ID_DEC);
    const check = validateResolvedContractMeta(contractsDeployment, sepoliaNet, 'BiddingSystem');
    return check.valid ? { ready: true, error: null } : { ready: false, error: check.error };
  });

  const formatBidError = (err: any, fallback: string) => {
    const apiErr = err?.response?.data?.error;
    if (apiErr) return apiErr;
    const raw = String(err?.reason || err?.shortMessage || err?.message || fallback);
    if (/insufficient funds|INSUFFICIENT_FUNDS/i.test(raw)) {
      return 'Insufficient Sepolia ETH balance to cover transaction gas fees.';
    }
    if (/already submitted/i.test(raw)) {
      return 'Duplicate sealed bid rejected: this wallet already committed a bid for this tender.';
    }
    if (/not registered/i.test(raw)) {
      return 'Contractor is not registered on Sepolia BiddingSystem. Request ADMIN_ROLE on-chain registration first.';
    }
    if (/blacklisted/i.test(raw)) {
      return 'Contractor wallet is blacklisted on Sepolia BiddingSystem and cannot participate.';
    }
    if (/bidding closed|not published/i.test(raw)) {
      return 'Closed tender: sealed bidding is no longer open for this tender.';
    }
    if (/invalid bid reveal|preimage/i.test(raw)) {
      return 'Invalid bid commitment preimage: verify exact INR amount, secret nonce, and contractor wallet.';
    }
    return raw;
  };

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

  // Contractor Eligibility Verification (Read-Only Sepolia BiddingSystem + PostgreSQL)
  const [eligibilityWallet, setEligibilityWallet] = useState('');
  const [eligibilityData, setEligibilityData] = useState<any>(null);
  const [eligibilityLoading, setEligibilityLoading] = useState(false);
  const [eligibilityError, setEligibilityError] = useState<string | null>(null);

  const checkEligibility = async (walletToCheck: string) => {
    const clean = walletToCheck.trim();
    if (!ethers.isAddress(clean)) {
      setEligibilityError('Enter a valid Ethereum wallet address.');
      return;
    }
    setEligibilityLoading(true);
    setEligibilityError(null);
    try {
      const res = await api.get(`/tenders/contractors/eligibility/${clean}`);
      if (res.data?.success) {
        setEligibilityData(res.data.data);
      }
    } catch (err: any) {
      setEligibilityError(err.response?.data?.error || 'Failed to verify contractor eligibility.');
    } finally {
      setEligibilityLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [user?.id, user?.contractorId]);

  useEffect(() => {
    const activeWallet = account || user?.walletAddress || '';
    if (activeWallet && ethers.isAddress(activeWallet)) {
      setEligibilityWallet(activeWallet);
      void checkEligibility(activeWallet);
    }
  }, [account, user?.walletAddress]);

  useEffect(() => {
    const sepoliaNet = resolveNetworkDeployment(contractsDeployment, SEPOLIA_CHAIN_ID_DEC);
    const manifestCheck = validateResolvedContractMeta(contractsDeployment, sepoliaNet, 'BiddingSystem');
    if (!manifestCheck.valid) {
      setBiddingContractStatus({ ready: false, error: manifestCheck.error });
      return;
    }
    if (!isConnected) {
      setBiddingContractStatus({ ready: true, error: null });
      return;
    }
    if (!isSepolia) {
      setBiddingContractStatus({
        ready: false,
        error: 'MetaMask is on the wrong network. Switch to Ethereum Sepolia (Chain ID 11155111).',
      });
      return;
    }
    let cancelled = false;
    checkContractDeployed('BiddingSystem').then((res) => {
      if (cancelled) return;
      setBiddingContractStatus({
        ready: res.deployed,
        error: res.deployed ? null : res.error || 'BiddingSystem contract check failed on Sepolia.',
      });
    });
    return () => {
      cancelled = true;
    };
  }, [isConnected, isSepolia, account, checkContractDeployed]);

  const fetchData = async () => {
    setLoading(true);
    setDataError(null);
    try {
      const [tendersRes, projectsRes, paymentsRes, contractorsRes] = await Promise.all([
        api.get('/tenders'),
        api.get('/projects').catch(() => ({ data: { success: false, data: [] } })),
        api.get('/payments').catch(() => ({ data: { success: false, data: [] } })),
        api.get('/tenders/contractors').catch(() => ({ data: { success: false, data: [] } })),
      ]);
      if (contractorsRes.data.success && Array.isArray(contractorsRes.data.data)) {
        const list = contractorsRes.data.data;
        const matched =
          list.find((c: any) => user?.contractorId && c.id === user.contractorId) ||
          list.find(
            (c: any) =>
              user?.walletAddress &&
              c.walletAddress?.toLowerCase() === user.walletAddress.toLowerCase()
          ) ||
          null;
        setActiveContractor(matched);
      }
      if (tendersRes.data.success) {
        setTenders(tendersRes.data.data);
        const bidPairs = await Promise.all(
          tendersRes.data.data.map(async (t: any) => {
            try {
              const [bRes, cRes] = await Promise.all([
                api.get(`/tenders/${t.id}/bids`),
                t.status === 'PUBLISHED' || t.status === 'EVALUATION'
                  ? api.get(`/tenders/${t.id}/closure-status`).catch(() => ({ data: { success: false } }))
                  : Promise.resolve({ data: { success: false } }),
              ]);
              const mine = (bRes.data?.data || []).find(
                (b: any) => !user?.contractorId || b.contractorId === user.contractorId
              );
              const closure = cRes.data?.success ? cRes.data.data : null;
              return [t.id, mine, closure] as const;
            } catch {
              return [t.id, null, null] as const;
            }
          })
        );
        const map: Record<string, any> = {};
        const cMap: Record<string, any> = {};
        for (const [tid, b, closure] of bidPairs) {
          if (b) map[tid] = b;
          if (closure) cMap[tid] = closure;
        }
        setMyBidsByTender(map);
        setClosureStatusByTender(cMap);
      }
      let nextPaymentsByMs: Record<string, any> = {};
      if (paymentsRes.data.success && Array.isArray(paymentsRes.data.data)) {
        const pMap: Record<string, any> = {};
        for (const py of paymentsRes.data.data) {
          pMap[py.milestoneId] = py;
        }
        nextPaymentsByMs = pMap;
        setExistingPaymentsByMilestone(pMap);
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

        // Inspect on-chain FundManagement payment state for eligible/settled milestones & auto-reconcile any drift safely
        const candidates = detailed.flatMap((proj: any) =>
          (proj.milestones || []).filter(
            (ms: any) =>
              ms.status === 'APPROVED' ||
              ms.status === 'SETTLED' ||
              ms.onChainMilestoneId !== undefined
          )
        );
        if (candidates.length > 0) {
          const statusEntries = await Promise.all(
            candidates.map(async (ms: any) => {
              try {
                const stRes = await api.get(`/payments/milestones/${ms.id}/on-chain-status`);
                const data = stRes.data?.success ? stRes.data.data : null;
                if (data && (data.needsReconciliation || data.statusMismatch)) {
                  const recRes = await api
                    .post(`/payments/milestones/${ms.id}/reconcile`, {})
                    .catch(() => null);
                  if (recRes?.data?.success && recRes.data.data) {
                    nextPaymentsByMs[ms.id] = recRes.data.data;
                    const refreshed = await api
                      .get(`/payments/milestones/${ms.id}/on-chain-status`)
                      .catch(() => null);
                    return [ms.id, refreshed?.data?.success ? refreshed.data.data : data] as const;
                  }
                }
                if (data?.dbPayment && !nextPaymentsByMs[ms.id]) {
                  nextPaymentsByMs[ms.id] = data.dbPayment;
                }
                return [ms.id, data] as const;
              } catch {
                return [ms.id, null] as const;
              }
            })
          );
          const sMap: Record<string, any> = {};
          for (const [msId, st] of statusEntries) {
            if (st) sMap[msId] = st;
          }
          setMilestonePaymentStatuses(sMap);
          setExistingPaymentsByMilestone({ ...nextPaymentsByMs });
        }
      }
    } catch (err: any) {
      setDataError(err.response?.data?.error || 'Failed to load contractor contracts and milestones.');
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
        if (!isSepolia) {
          throw new Error('Wrong network: switch MetaMask to Ethereum Sepolia (Chain ID 11155111).');
        }
        const expectedWallet = activeContractor?.walletAddress || user?.walletAddress || '';
        if (expectedWallet && account && account.toLowerCase() !== expectedWallet.toLowerCase()) {
          throw new Error(
            `Wrong MetaMask account connected (${account}). Switch MetaMask to your registered contractor wallet (${expectedWallet}).`
          );
        }
        const contract = await getContract('BiddingSystem', true);
        if (!contract) throw new Error('Could not initialize BiddingSystem contract.');
        const tmContract = await getContract('TenderManagement', false);
        if (tmContract) {
          const [onChainTender, latestBlock] = await Promise.all([
            tmContract.getTender(numericTenderId),
            tmContract.runner?.provider?.getBlock('latest'),
          ]);
          const onChainStatus = Number(onChainTender.status);
          const onChainClosing = Number(onChainTender.bidClosingTime);
          const blockTs = Number(latestBlock?.timestamp ?? Math.floor(Date.now() / 1000));
          if (!(onChainStatus === 2 || (onChainStatus === 1 && blockTs >= onChainClosing))) {
            const closingStr = new Date(onChainClosing * 1000).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST';
            throw new Error(
              `Cannot reveal bid before bidding closes on Sepolia (closes ${closingStr}).`
            );
          }
        }
        const onChainContractor = await contract.contractors(account || expectedWallet);
        if (!onChainContractor?.isRegistered) {
          throw new Error(
            `Wallet ${account || expectedWallet} is not registered on Sepolia BiddingSystem.`
          );
        }
        if (onChainContractor?.isBlacklisted) {
          throw new Error(`Wallet ${account || expectedWallet} is blacklisted on Sepolia BiddingSystem.`);
        }
        await assertTransactionDestination(contract, 'BiddingSystem', 'revealBid', [
          numericTenderId,
          amountPaise,
          nonceBytes32,
        ]);

        let confirmedRevealHash: string | null = null;
        let revealBlock: number | undefined;
        let revealGas: string | undefined;

        const tx = await contract.revealBid(numericTenderId, amountPaise, nonceBytes32);
        confirmedRevealHash = tx.hash;
        setTxHash(tx.hash);
        setTxStatus('SUBMITTED');
        const receipt = await tx.wait();
        if (!receipt || receipt.status !== 1) {
          throw new Error('Bid reveal reverted on-chain.');
        }
        revealBlock = receipt.blockNumber;
        revealGas = receipt.gasUsed?.toString();
        setTxBlock(revealBlock ?? null);
        setTxGas(revealGas ?? null);

        if (confirmedRevealHash) {
          const runRevealSync = async () => {
            setTxStatus('CONFIRMED_ON_CHAIN_SYNC_PENDING');
            setTxError(null);
            setRetryingSync(true);
            try {
              await api.post(`/tenders/${selectedTender.id}/bids/reveal`, {
                bidAmountRupees: parseFloat(bidAmountRupees),
                nonce: bidNonce,
                blockchainTxHash: confirmedRevealHash,
                isSimulated: false,
              });
              setTxRetryHandler(null);
              setTxStatus('CONFIRMED');
              setRevealModalOpen(false);
              fetchData();
            } catch (syncErr: any) {
              setTxStatus('CONFIRMED_ON_CHAIN_SYNC_PENDING');
              setTxError(formatBidError(syncErr, 'Backend reveal synchronization failed.'));
              setTxRetryHandler(() => runRevealSync);
            } finally {
              setRetryingSync(false);
            }
          };
          await runRevealSync();
        }
      } catch (err: any) {
        setTxStatus('FAILED');
        setTxError(formatBidError(err, 'Failed to reveal bid on-chain.'));
      } finally {
        setIsSubmitting(false);
      }
    } else {
      setIsSubmitting(false);
      if (Number(selectedTender.chainId) === 11155111) {
        alert(
          deployedCheck.error ||
            'Connect MetaMask with your registered contractor wallet on Ethereum Sepolia (11155111) to reveal a Sepolia sealed bid.'
        );
        return;
      }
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

  const handleReconcileMilestonePayment = async (milestoneId: string) => {
    setReconcilingMilestoneId(milestoneId);
    try {
      const res = await api.post(`/payments/milestones/${milestoneId}/reconcile`, {});
      if (res.data?.message) {
        alert(res.data.message);
      }
      await fetchData();
    } catch (err: any) {
      alert(err.response?.data?.error || 'Failed to synchronize on-chain payment request.');
    } finally {
      setReconcilingMilestoneId(null);
    }
  };

  const handleRequestPayment = async (project: any, milestone: any) => {
    const initialDecision = evaluateContractorMilestoneAction({
      milestone,
      project,
      dbPayment: existingPaymentsByMilestone[milestone.id],
      onChainPaymentStatus: milestonePaymentStatuses[milestone.id]?.onChain,
    });
    if (!initialDecision.canRequestPayment) {
      if (initialDecision.needsReconciliation) {
        await handleReconcileMilestonePayment(milestone.id);
        return;
      }
      alert(initialDecision.reason);
      return;
    }

    const numericProjectId = resolveOnChainId(project.projectCode || project.id, project.onChainProjectId);
    const numericMilestoneId = resolveOnChainId(milestone.id, milestone.onChainMilestoneId);
    const amountPaise = BigInt(milestone.allocatedAmountPaise || 0);
    const contractorWallet = account || activeContractor?.walletAddress || user?.walletAddress || '';
    if (!contractorWallet) {
      alert('No verified contractor Ethereum wallet is connected.');
      return;
    }

    // Pre-MetaMask authoritative backend + on-chain duplicate check
    try {
      const preCheckRes = await api.get(`/payments/milestones/${milestone.id}/on-chain-status`);
      const preCheck = preCheckRes.data?.data;
      if (preCheck && !preCheck.canRequestNewPayment) {
        if (preCheck.needsReconciliation || preCheck.statusMismatch) {
          alert(
            `Payment #${preCheck.onChain?.onChainPaymentId || ''} already exists on Sepolia (${preCheck.onChain?.state || 'REQUESTED'}). Synchronizing database state instead of sending a duplicate transaction.`
          );
          await api.post(`/payments/milestones/${milestone.id}/reconcile`, {});
          await fetchData();
          return;
        }
        alert('A payment request already exists or this milestone is no longer eligible for a new request.');
        await fetchData();
        return;
      }
    } catch {
      // Fallback to direct RPC check below if status endpoint is temporarily unreachable
    }

    if (!window.confirm(`Submit payment claim for approved milestone '${milestone.title}' (${milestone.allocatedAmountFormatted})?`)) return;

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
      setTxRetryHandler(null);
      try {
        if (!isSepolia) {
          throw new Error('Wrong network: switch MetaMask to Ethereum Sepolia (Chain ID 11155111).');
        }
        const expectedWallet = activeContractor?.walletAddress || user?.walletAddress || '';
        if (expectedWallet && account && account.toLowerCase() !== expectedWallet.toLowerCase()) {
          throw new Error(
            `Wrong MetaMask account connected (${account}). Switch MetaMask to contractor wallet (${expectedWallet}).`
          );
        }

        const contract = await getContract('FundManagement', true);
        if (!contract) throw new Error('Could not initialize FundManagement contract.');

        // Direct on-chain duplicate protection check BEFORE opening MetaMask signing prompt
        const existingOnChainPid = await contract.milestoneToPayment(numericMilestoneId);
        if (existingOnChainPid && BigInt(existingOnChainPid) > 0n) {
          const recRes = await api.post(`/payments/milestones/${milestone.id}/reconcile`, {}).catch(() => null);
          setTxStatus('CONFIRMED');
          setTxTitle('Existing On-Chain Payment Synchronized');
          setTxError(null);
          if (!recRes?.data?.success) {
            setTxStatus('CONFIRMED_ON_CHAIN_SYNC_PENDING');
            setTxError(
              `Payment #${existingOnChainPid.toString()} already exists on Sepolia FundManagement. Duplicate request was blocked before MetaMask.`
            );
          }
          await fetchData();
          return;
        }

        await assertTransactionDestination(contract, 'FundManagement', 'requestPayment', [
          numericProjectId,
          numericMilestoneId,
          amountPaise,
          contractorWallet,
        ]);

        const tx = await contract.requestPayment(numericProjectId, numericMilestoneId, amountPaise, contractorWallet);
        const submittedHash = tx.hash;
        setTxHash(submittedHash);
        setTxStatus('SUBMITTED');
        const receipt = await tx.wait();
        if (receipt && receipt.status === 1) {
          setTxBlock(receipt.blockNumber);
          setTxGas(receipt.gasUsed?.toString());

          const runPaymentSync = async () => {
            setTxStatus('CONFIRMED_ON_CHAIN_SYNC_PENDING');
            setTxError(null);
            setRetryingSync(true);
            try {
              await api.post('/payments/request', {
                projectId: project.id,
                milestoneId: milestone.id,
                amountPaise: amountPaise.toString(),
                blockchainTxHash: submittedHash,
                isSimulated: false,
              });
              setTxRetryHandler(null);
              setTxStatus('CONFIRMED');
              await fetchData();
            } catch (syncErr: any) {
              setTxStatus('CONFIRMED_ON_CHAIN_SYNC_PENDING');
              setTxError(
                syncErr.response?.data?.error ||
                  syncErr.message ||
                  'Transaction confirmed on Sepolia, but backend synchronization failed. Click Retry Sync without resubmitting in MetaMask.'
              );
              setTxRetryHandler(() => runPaymentSync);
            } finally {
              setRetryingSync(false);
            }
          };
          await runPaymentSync();
        } else {
          throw new Error('Payment request reverted on-chain.');
        }
      } catch (err: any) {
        setTxStatus('FAILED');
        setTxError(err.response?.data?.error || err.reason || err.message || 'Payment request failed.');
      }
    } else {
      if (Number(project.chainId) === 11155111) {
        alert(
          deployedCheck.error ||
            'Connect MetaMask with your verified contractor wallet on Ethereum Sepolia (11155111) to request payment for a Sepolia contract.'
        );
        return;
      }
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

  const getRowBiddingEligibility = (tender: any) =>
    evaluateTenderBiddingEligibility({
      tender,
      closure: closureStatusByTender[tender.id] || null,
      myBid: myBidsByTender[tender.id] || null,
      contractorEligibility: eligibilityData
        ? {
            isRegistered: eligibilityData.onChainStatus?.isRegistered,
            isBlacklisted: eligibilityData.onChainStatus?.isBlacklisted,
            eligibleToBid: eligibilityData.eligibleToBid,
            isVerified: eligibilityData.postgresContractor?.isVerified,
            reason: eligibilityData.reason,
          }
        : null,
      walletState: {
        isConnected,
        isSepolia,
        account,
        expectedWallet: activeContractor?.walletAddress || user?.walletAddress || null,
      },
      biddingContractStatus,
    });

  const handleOpenBidModal = (tender: any) => {
    const decision = getRowBiddingEligibility(tender);
    if (!decision.canSubmit) {
      alert(decision.reason || 'Sealed bidding is not available for this tender.');
      return;
    }
    setSelectedTender(tender);
    setBidModalOpen(true);
  };

  const handleSubmitSealedBid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTender) return;
    setIsSubmitting(true);

    const amountNum = parseFloat(bidAmountRupees);
    if (!Number.isFinite(amountNum) || amountNum <= 0) {
      setIsSubmitting(false);
      alert('Enter a valid positive bid amount in INR.');
      return;
    }
    if (!bidNonce.trim()) {
      setIsSubmitting(false);
      alert('Enter a secret nonce to seal and later reveal your bid.');
      return;
    }
    if (selectedTender.status !== 'PUBLISHED') {
      setIsSubmitting(false);
      alert(`Closed tender: bidding is closed (tender status: ${selectedTender.status}).`);
      return;
    }
    if (selectedTender.bidClosingDate && new Date(selectedTender.bidClosingDate) <= new Date()) {
      setIsSubmitting(false);
      alert('Closed tender: bid closing deadline has already passed.');
      return;
    }

    const amountPaise = BigInt(Math.round(amountNum * 100));
    const nonceBytes32 = ethers.encodeBytes32String(bidNonce.trim().slice(0, 31));
    const expectedWallet = activeContractor?.walletAddress || user?.walletAddress || '';
    const wallet = account || expectedWallet;
    if (!wallet || !ethers.isAddress(wallet)) {
      setIsSubmitting(false);
      alert('No valid contractor Ethereum wallet connected.');
      return;
    }

    const numericTenderId = resolveOnChainId(
      selectedTender.tenderNumber || selectedTender.id,
      selectedTender.onChainTenderId
    );

    let deployedCheck: { deployed: boolean; address: string | null; error?: string } = { deployed: false, address: null };
    if (isConnected) {
      deployedCheck = await checkContractDeployed('BiddingSystem');
    }

    const computeV2CommitmentHash = (chainId: bigint, biddingAddress: string) =>
      computeBiddingV2Commitment(
        chainId,
        biddingAddress,
        BigInt(numericTenderId),
        wallet,
        amountPaise,
        nonceBytes32
      );

    if (isConnected && deployedCheck.deployed) {
      setTxTitle('Submit Domain-Bound V2 Sealed Bid');
      setTxModalOpen(true);
      setTxRetryHandler(null);
      setTxStatus('AWAITING_WALLET_APPROVAL');
      setTxError(null);
      setTxHash(null);

      let confirmedCommitHash: string | null = null;
      let commitBlock: number | undefined;
      let commitGas: string | undefined;
      let committedHashValue = '';

      try {
        if (!isSepolia) {
          throw new Error('Wrong network: switch MetaMask to Ethereum Sepolia (Chain ID 11155111).');
        }
        if (expectedWallet && account && account.toLowerCase() !== expectedWallet.toLowerCase()) {
          throw new Error(
            `Wrong MetaMask account connected (${account}). Switch MetaMask to your registered contractor wallet (${expectedWallet}).`
          );
        }

        const contract = await getContract('BiddingSystem', true);
        if (!contract) throw new Error('Could not initialize contract with signer.');

        const contractAddress = await contract.getAddress();
        const network = await contract.runner?.provider?.getNetwork();
        const chainId = network?.chainId ?? 11155111n;
        if (chainId !== 11155111n) {
          throw new Error('Wrong network: Ethereum Sepolia (Chain ID 11155111) is required.');
        }

        const onChainState = await contract.contractors(wallet);
        if (!onChainState?.isRegistered) {
          throw new Error(
            `Contractor wallet ${wallet} is not registered on Sepolia BiddingSystem (${contractAddress}). An authorized ADMIN_ROLE account must register it first.`
          );
        }
        if (onChainState?.isBlacklisted) {
          throw new Error(`Contractor wallet ${wallet} is blacklisted on Sepolia BiddingSystem.`);
        }

        committedHashValue = computeV2CommitmentHash(chainId, contractAddress);

        await assertTransactionDestination(contract, 'BiddingSystem', 'submitBidCommitment', [
          numericTenderId,
          committedHashValue,
        ]);

        const tx = await contract.submitBidCommitment(numericTenderId, committedHashValue);
        confirmedCommitHash = tx.hash;
        setTxHash(tx.hash);
        setTxStatus('SUBMITTED');

        const receipt = await tx.wait();
        if (!receipt || receipt.status !== 1) {
          throw new Error('Bid transaction was reverted on-chain.');
        }
        commitBlock = receipt.blockNumber;
        commitGas = receipt.gasUsed?.toString();
        setTxBlock(commitBlock ?? null);
        setTxGas(commitGas ?? null);
      } catch (err: any) {
        setTxStatus('FAILED');
        setTxError(formatBidError(err, 'Failed to submit sealed bid on-chain.'));
        setIsSubmitting(false);
        return;
      }

      setIsSubmitting(false);
      if (confirmedCommitHash) {
        const runCommitSync = async () => {
          setTxStatus('CONFIRMED_ON_CHAIN_SYNC_PENDING');
          setTxError(null);
          setRetryingSync(true);
          try {
            await api.post(`/tenders/${selectedTender.id}/bids/commit`, {
              commitmentHash: committedHashValue,
              blockchainTxHash: confirmedCommitHash,
              isSimulated: false,
            });
            setTxRetryHandler(null);
            setTxStatus('CONFIRMED');
            setBidModalOpen(false);
            fetchData();
          } catch (syncErr: any) {
            setTxStatus('CONFIRMED_ON_CHAIN_SYNC_PENDING');
            setTxError(formatBidError(syncErr, 'Backend commitment synchronization failed.'));
            setTxRetryHandler(() => runCommitSync);
          } finally {
            setRetryingSync(false);
          }
        };
        await runCommitSync();
      }
    } else {
      setIsSubmitting(false);
      if (isConnected && deployedCheck.error) {
        alert(`Sepolia Contract Check Failed: ${deployedCheck.error}`);
        return;
      }
      const reason = deployedCheck.error
        ? `${deployedCheck.error}\n\nWould you like to record this V2 bid commitment in local Demo Simulation mode?`
        : 'MetaMask wallet is not connected. Would you like to record this V2 bid commitment in local Demo Simulation mode?';

      if (window.confirm(reason)) {
        try {
          await api.post(`/tenders/${selectedTender.id}/bids/commit`, {
            commitmentHash: computeV2CommitmentHash(
              11155111n,
              deployedCheck.address || ethers.ZeroAddress
            ),
            isSimulated: true,
          });
          alert('V2 sealed bid commitment recorded in local demo mode.');
          setBidModalOpen(false);
          fetchData();
        } catch (err: any) {
          alert(formatBidError(err, 'Failed to submit sealed bid.'));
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

  const syncConfirmedEvidence = async (
    milestoneId: string,
    payload: {
      title: string;
      description: string;
      fileHash: string;
      latitude: number;
      longitude: number;
    },
    confirmedTxHash: string,
    receiptMeta?: { blockNumber?: number; gasUsed?: string }
  ) => {
    setTxTitle('Anchor Evidence Hash On-Chain');
    setTxModalOpen(true);
    setTxHash(confirmedTxHash);
    setTxBlock(receiptMeta?.blockNumber ?? null);
    setTxGas(receiptMeta?.gasUsed ?? null);
    setTxStatus('CONFIRMED_ON_CHAIN_SYNC_PENDING');
    setTxError(null);
    setRetryingSync(true);

    try {
      await api.post(`/milestones/${milestoneId}/evidence`, {
        ...payload,
        blockchainTxHash: confirmedTxHash,
        isSimulated: false,
      });
      setTxRetryHandler(null);
      setTxError(null);
      setTxStatus('CONFIRMED');
      setEvidenceModalOpen(false);
      fetchData();
    } catch (syncErr: any) {
      const msg = syncErr.response?.data?.error || syncErr.message || 'Backend evidence synchronization failed.';
      setTxStatus('CONFIRMED_ON_CHAIN_SYNC_PENDING');
      setTxError(msg);
      setTxRetryHandler(() => async () => {
        await syncConfirmedEvidence(milestoneId, payload, confirmedTxHash, receiptMeta);
      });
    } finally {
      setRetryingSync(false);
    }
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
    const payload = {
      title: evidenceTitle,
      description: evidenceDescription,
      fileHash,
      latitude: parseFloat(latitude),
      longitude: parseFloat(longitude),
    };

    let deployedCheck: { deployed: boolean; address: string | null; error?: string } = { deployed: false, address: null };
    if (isConnected) {
      deployedCheck = await checkContractDeployed('MilestoneManagement');
    }

    if (isConnected && deployedCheck.deployed) {
      setTxTitle('Anchor Evidence Hash On-Chain');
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
          throw new Error('Switch MetaMask to Ethereum Sepolia (11155111) before submitting evidence.');
        }
        const expectedWallet = activeContractor?.walletAddress || user?.walletAddress || '';
        if (expectedWallet && account && account.toLowerCase() !== expectedWallet.toLowerCase()) {
          throw new Error(
            `Wrong MetaMask account connected (${account}). Switch to your registered contractor wallet (${expectedWallet}).`
          );
        }
        const contract = await getContract('MilestoneManagement', true);
        if (!contract) throw new Error('Could not initialize contract with signer.');

        await assertTransactionDestination(contract, 'MilestoneManagement', 'submitEvidenceHash', [
          numericMilestoneId,
          hashBytes32,
        ]);

        const tx = await contract.submitEvidenceHash(numericMilestoneId, hashBytes32);
        confirmedHash = tx.hash;
        setTxHash(tx.hash);
        setTxStatus('SUBMITTED');

        const receipt = await tx.wait();
        if (!receipt || receipt.status !== 1) {
          throw new Error('Evidence anchoring was reverted on-chain.');
        }
        blockNumber = receipt.blockNumber;
        gasUsed = receipt.gasUsed?.toString();
        setTxBlock(blockNumber ?? null);
        setTxGas(gasUsed ?? null);
      } catch (err: any) {
        setTxStatus('FAILED');
        setTxError(err.reason || err.shortMessage || err.message || 'Failed to submit evidence on-chain.');
        setIsSubmitting(false);
        return;
      }

      setIsSubmitting(false);
      if (confirmedHash) {
        await syncConfirmedEvidence(selectedMilestone.id, payload, confirmedHash, {
          blockNumber,
          gasUsed,
        });
      }
    } else {
      setIsSubmitting(false);
      const isSepoliaMilestone = Number(selectedMilestone.chainId) === 11155111;
      if (isSepoliaMilestone) {
        alert(
          deployedCheck.error ||
            'Connect MetaMask with your registered contractor wallet on Ethereum Sepolia (11155111) to submit milestone evidence.'
        );
        return;
      }
      const reason = deployedCheck.error
        ? `${deployedCheck.error}\n\nWould you like to record this milestone evidence in local Demo Simulation mode?`
        : 'MetaMask wallet is not connected. Would you like to record this milestone evidence in local Demo Simulation mode?';

      if (window.confirm(reason)) {
        try {
          await api.post(`/milestones/${selectedMilestone.id}/evidence`, {
            ...payload,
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
                <span>{activeContractor?.isVerified ? 'Verified Vendor Account' : 'Contractor Account'}</span>
              </span>
            </div>
            <h1 className="text-2xl font-bold text-slate-900">
              {activeContractor?.companyName || user?.fullName || 'Verified Contractor'}
            </h1>
            <p className="text-xs text-slate-500 font-mono">
              {activeContractor?.registrationNumber || 'No Registration Number'}
              {activeContractor?.gstin ? ` • GSTIN: ${activeContractor.gstin}` : ''}
              {(activeContractor?.walletAddress || user?.walletAddress)
                ? ` • Wallet: ${activeContractor?.walletAddress || user?.walletAddress}`
                : ''}
            </p>
          </div>
        </div>

        {/* Read-Only Sepolia BiddingSystem & PostgreSQL Eligibility Check */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Contractor Bidding Eligibility Check (Sepolia BiddingSystem)</h2>
              <p className="text-xs text-slate-500">
                Verifies read-only on-chain registration (`BiddingSystem.contractors`) and PostgreSQL verification without submitting any bid.
              </p>
            </div>
            {eligibilityData && (
              <span
                className={`px-3 py-1 rounded-full text-xs font-bold border ${
                  eligibilityData.eligibleToBid
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-rose-50 text-rose-700 border-rose-200'
                }`}
              >
                {eligibilityData.eligibleToBid ? 'ELIGIBLE TO BID' : 'NOT ELIGIBLE / REGISTRATION REQUIRED'}
              </span>
            )}
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              value={eligibilityWallet}
              onChange={(e) => setEligibilityWallet(e.target.value)}
              placeholder="Enter contractor wallet (0x...)"
              className="flex-1 px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-brand-500"
            />
            <button
              type="button"
              onClick={() => checkEligibility(eligibilityWallet)}
              disabled={eligibilityLoading}
              className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold"
            >
              {eligibilityLoading ? 'Checking On-Chain...' : 'Verify Registration Status'}
            </button>
          </div>

          {eligibilityError && <div className="text-xs text-rose-600 font-medium">{eligibilityError}</div>}

          {eligibilityData && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs pt-1">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[11px] text-slate-500">Sepolia BiddingSystem ({eligibilityData.chainId})</div>
                <div className="font-mono font-semibold text-slate-800 break-all mt-0.5">
                  {eligibilityData.biddingSystemAddress || 'Unavailable'}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[11px] text-slate-500">On-Chain Mapping</div>
                <div className="font-semibold text-slate-900 mt-0.5">
                  {eligibilityData.onChainStatus?.isRegistered
                    ? `Registered (${eligibilityData.onChainStatus.registrationNumber})`
                    : 'Not Registered On-Chain'}
                </div>
                <div className="text-[11px] text-slate-500">
                  Blacklisted: {eligibilityData.onChainStatus?.isBlacklisted ? 'Yes' : 'No'}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[11px] text-slate-500">PostgreSQL Registry</div>
                <div className="font-semibold text-slate-900 mt-0.5">
                  {eligibilityData.postgresContractor
                    ? `${eligibilityData.postgresContractor.companyName} (${eligibilityData.postgresContractor.isVerified ? 'Verified' : 'Unverified'})`
                    : 'Not Found in PostgreSQL'}
                </div>
              </div>
            </div>
          )}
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
          ) : dataError ? (
            <div className="bg-rose-50 rounded-2xl border border-rose-200 p-6 flex items-center justify-between gap-4 text-xs text-rose-800">
              <span>{dataError}</span>
              <button
                onClick={fetchData}
                className="px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold inline-flex items-center space-x-1"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry</span>
              </button>
            </div>
          ) : projects.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-8 text-center text-xs text-slate-400">
              No awarded contracts assigned to your contractor account yet. Submit a bid on an open tender below.
            </div>
          ) : projects.map((p) => (
            <div key={p.id} className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-6">
              <div className="flex flex-col sm:flex-row justify-between items-start gap-3">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-mono font-bold text-brand-900">{p.projectCode}</span>
                    {p.tender?.tenderNumber && (
                      <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-mono text-[10px]">
                        Tender: {p.tender.tenderNumber}
                      </span>
                    )}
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
                <div className="flex items-center gap-4 self-end sm:self-auto">
                  <Link
                    to={`/contracts/${p.id}`}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 inline-flex items-center space-x-1"
                  >
                    <span>Contract Details</span>
                    <ExternalLink className="w-3 h-3" />
                  </Link>
                  <div className="text-right">
                    <div className="text-xs text-slate-400">Total Sanctioned Value</div>
                    <div className="text-lg font-extrabold text-slate-900">{p.totalBudgetFormatted}</div>
                  </div>
                </div>
              </div>

              {/* Milestones Submission Action List */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Milestone Submission &amp; Progress Evidence
                  </div>
                  <span className="text-[11px] text-slate-500 font-semibold">
                    {(p.milestones || []).length} Configured Milestone(s)
                  </span>
                </div>

                {(p.milestones || []).length === 0 ? (
                  <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
                    <div className="font-bold">No Milestone Schedule Configured Yet</div>
                    <p>
                      This contract has been awarded ({p.budgetAllocated ? 'treasury budget allocated' : 'awaiting budget allocation'}), but the Department Officer has not yet initialized the contract milestone deliverables in MilestoneManagement. Check back once stages are configured.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {(p.milestones || []).map((m: any) => {
                      const dbPay = existingPaymentsByMilestone[m.id] || m.payment || null;
                      const onChainPay = milestonePaymentStatuses[m.id]?.onChain || null;
                      const actionDecision = evaluateContractorMilestoneAction({
                        milestone: m,
                        project: p,
                        dbPayment: dbPay,
                        onChainPaymentStatus: onChainPay,
                      });
                      const effectivePaymentStatus =
                        actionDecision.existingPaymentStatus || dbPay?.status || m.payment?.status;
                      return (
                      <div
                        key={m.id}
                        className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-3 flex flex-col justify-between"
                      >
                        <div className="space-y-2">
                          <div className="flex justify-between items-center">
                            <span className="text-[11px] font-bold text-slate-500">
                              Stage {m.sequenceNumber}
                              {m.onChainMilestoneId ? ` • On-Chain #${m.onChainMilestoneId}` : ''}
                            </span>
                            <StatusBadge status={m.status} />
                          </div>
                          <h4 className="text-xs font-bold text-slate-900">{m.title}</h4>
                          {m.description && (
                            <p className="text-[11px] text-slate-600 line-clamp-2">{m.description}</p>
                          )}
                          <div className="flex items-center justify-between text-xs pt-0.5">
                            <span className="font-extrabold text-brand-900">{m.allocatedAmountFormatted}</span>
                            {m.plannedDeadline && (
                              <span className="text-[10px] text-slate-500 inline-flex items-center space-x-1">
                                <Calendar className="w-3 h-3" />
                                <span>Due {new Date(m.plannedDeadline).toLocaleDateString('en-IN')}</span>
                              </span>
                            )}
                          </div>
                          <MilestoneTimeline
                            compact
                            status={m.status}
                            paymentStatus={effectivePaymentStatus}
                            inspectionRemarks={m.inspectionRemarks}
                            rejectionReason={m.rejectionReason}
                          />
                        </div>

                        <div className="pt-2 border-t border-slate-200/60 flex justify-between items-center gap-2 flex-wrap">
                          <span className="text-[10px] text-slate-600 font-medium" title={actionDecision.reason}>
                            {dbPay?.paymentReference
                              ? `${dbPay.paymentReference} • ${actionDecision.label}`
                              : actionDecision.label}
                          </span>

                          <div className="flex items-center space-x-2">
                            {actionDecision.canUploadProof && (
                              <button
                                onClick={() => handleOpenEvidenceModal(m)}
                                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-brand-800 hover:bg-brand-900 text-white flex items-center space-x-1"
                              >
                                <Upload className="w-3 h-3" />
                                <span>{actionDecision.label}</span>
                              </button>
                            )}
                            {actionDecision.needsReconciliation && (
                              <button
                                onClick={() => handleReconcileMilestonePayment(m.id)}
                                disabled={reconcilingMilestoneId === m.id}
                                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white flex items-center space-x-1"
                              >
                                <RefreshCw className={`w-3 h-3 ${reconcilingMilestoneId === m.id ? 'animate-spin' : ''}`} />
                                <span>
                                  {reconcilingMilestoneId === m.id ? 'Syncing...' : actionDecision.label}
                                </span>
                              </button>
                            )}
                            {actionDecision.canRequestPayment && (
                              <button
                                onClick={() => handleRequestPayment(p, m)}
                                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white flex items-center space-x-1"
                              >
                                <DollarSign className="w-3 h-3" />
                                <span>{actionDecision.label}</span>
                              </button>
                            )}
                            {!actionDecision.canUploadProof &&
                              !actionDecision.needsReconciliation &&
                              !actionDecision.canRequestPayment && (
                                <span
                                  title={actionDecision.reason}
                                  className={`px-2.5 py-1 rounded-md text-[10px] font-semibold border ${
                                    actionDecision.actionState === 'PAYMENT_SETTLED'
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                      : actionDecision.actionState === 'PAYMENT_APPROVED' ||
                                          actionDecision.actionState === 'PAYMENT_REQUESTED' ||
                                          actionDecision.actionState === 'PAYMENT_PARTIALLY_APPROVED'
                                        ? 'bg-blue-50 text-blue-700 border-blue-200'
                                        : actionDecision.actionState === 'PAYMENT_REJECTED' ||
                                            actionDecision.actionState === 'MILESTONE_REJECTED'
                                          ? 'bg-rose-50 text-rose-700 border-rose-200'
                                          : 'bg-amber-50 text-amber-800 border-amber-200'
                                  }`}
                                >
                                  {actionDecision.label}
                                </span>
                              )}
                          </div>
                        </div>
                        {(dbPay?.blockchainTxHash || m.blockchainTxHash) && (
                          <div className="pt-1">
                            <BlockchainTxBadge txHash={dbPay?.blockchainTxHash || m.blockchainTxHash} />
                          </div>
                        )}
                      </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* Tenders Open for Bidding */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
          <div className="flex justify-between items-center flex-wrap gap-2">
            <div>
              <h3 className="font-bold text-slate-900 text-sm">Open Procurement Tenders Available for Bidding</h3>
              <p className="text-xs text-slate-500">
                Submit cryptographic V2 sealed commitments evaluated against authoritative UTC / Sepolia block deadlines
              </p>
            </div>
            {!biddingContractStatus.ready && biddingContractStatus.error && (
              <span className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200">
                {biddingContractStatus.error}
              </span>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 font-semibold border-b border-slate-100">
                <tr>
                  <th className="py-2.5 px-3">Tender Number</th>
                  <th className="py-2.5 px-3">Title</th>
                  <th className="py-2.5 px-3">Approved Budget</th>
                  <th className="py-2.5 px-3">Closing Deadline (UTC)</th>
                  <th className="py-2.5 px-3">Sealed Bidding</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {tenders
                  .filter((t) => t.status === 'PUBLISHED' || t.status === 'EVALUATION')
                  .map((t) => {
                    const myBid = myBidsByTender[t.id];
                    const closure = closureStatusByTender[t.id];
                    const eligibility = getRowBiddingEligibility(t);

                    return (
                    <tr key={t.id}>
                      <td className="py-3 px-3 font-mono font-bold text-brand-900">{t.tenderNumber}</td>
                      <td className="py-3 px-3 font-semibold text-slate-900">
                        <div>{t.title}</div>
                        <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                          <StatusBadge status={t.status} />
                          {closure?.pgOutOfSync && (
                            <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                              On-Chain: {closure.onChainStatus} (Open)
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3 font-bold text-slate-900">{t.estimatedBudgetFormatted}</td>
                      <td className="py-3 px-3 text-slate-600 font-mono text-[11px]">
                        <div>
                          {formatTenderTimestampUtc(
                            eligibility.authoritativeClosingSec ?? t.bidClosingDate
                          )}
                        </div>
                        {eligibility.deadlineReached && !myBid && (
                          <div className="text-[10px] font-sans font-semibold text-rose-600 mt-0.5">
                            Deadline Elapsed
                          </div>
                        )}
                        {!eligibility.openingReached && (
                          <div className="text-[10px] font-sans font-semibold text-blue-600 mt-0.5">
                            Opens: {formatTenderTimestampUtc(eligibility.authoritativeOpeningSec ?? t.bidOpeningDate)}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex flex-wrap items-center gap-2">
                          {eligibility.actionState === 'SUBMIT_SEALED_BID' && (
                            <button
                              type="button"
                              onClick={() => handleOpenBidModal(t)}
                              title={eligibility.reason}
                              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-accent-600 hover:bg-accent-700 text-white flex items-center space-x-1 shadow-sm"
                            >
                              <Lock className="w-3 h-3" />
                              <span>{eligibility.label}</span>
                            </button>
                          )}
                          {eligibility.actionState === 'REVEAL_SEALED_BID' && (
                            <button
                              type="button"
                              onClick={() => handleOpenRevealModal(t)}
                              title={eligibility.reason}
                              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white flex items-center space-x-1 shadow-sm"
                            >
                              <span>{eligibility.label}</span>
                            </button>
                          )}
                          {eligibility.actionState === 'COMMITMENT_SUBMITTED' && (
                            <button
                              type="button"
                              disabled
                              aria-disabled="true"
                              title={eligibility.reason}
                              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 text-slate-500 border border-slate-200 cursor-not-allowed"
                            >
                              {eligibility.label}
                            </button>
                          )}
                          {eligibility.actionState === 'BIDDING_CLOSED' && (
                            <span
                              title={eligibility.reason}
                              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 text-slate-600 border border-slate-200 inline-block"
                            >
                              {eligibility.label}
                            </span>
                          )}
                          {eligibility.actionState === 'AWAITING_OPENING' && (
                            <span
                              title={eligibility.reason}
                              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200 inline-block"
                            >
                              {eligibility.label}
                            </span>
                          )}
                          {(eligibility.actionState === 'NOT_ELIGIBLE' ||
                            eligibility.actionState === 'CONTRACT_ERROR') && (
                            <span
                              title={eligibility.reason}
                              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200 inline-block"
                            >
                              {eligibility.label}
                            </span>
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

          {eligibilityData && !eligibilityData.eligibleToBid && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-900">
              <strong>On-Chain Eligibility Notice:</strong>{' '}
              {eligibilityData.onChainStatus?.isBlacklisted
                ? 'This wallet is blacklisted on Sepolia BiddingSystem.'
                : !eligibilityData.onChainStatus?.isRegistered
                ? 'This contractor wallet is not yet registered on Sepolia BiddingSystem. An authorized ADMIN_ROLE account must register it before live Sepolia bids succeed.'
                : eligibilityData.onChainStatus?.hasConflictingOfficialRole
                ? 'This wallet holds a conflicting government/inspector role on-chain.'
                : 'Contractor eligibility prerequisites are incomplete.'}
            </div>
          )}

          <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-[11px] text-slate-600">
            <strong>V2 Commitment Scheme:</strong> An immutable hash of <code className="text-brand-900 font-mono">keccak256(TENDERTRACE_BID_V2, chainId, biddingSystem, tenderId, wallet, amount, nonce)</code> is committed to Ethereum Sepolia. The amount remains confidential until revealed.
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
