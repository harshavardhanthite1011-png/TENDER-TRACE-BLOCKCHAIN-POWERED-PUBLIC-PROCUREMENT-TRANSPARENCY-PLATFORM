import { ethers } from 'ethers';

export const SEPOLIA_CHAIN_ID_DEC = '11155111';
export const SEPOLIA_CHAIN_ID_HEX = '0xaa36a7';

export const HARDHAT_LOCAL_ADDRESSES = new Set([
  '0x5fbdb2315678afecb367f032d93f642f64180aa3',
  '0xe7f1725e7734ce288f8367e1bb143e90bb3f0512',
  '0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0',
  '0xcf7ed3acca5a467e9e704c703e8d87f634fb0fc9',
]);

export const REQUIRED_CONTRACT_SIGNATURES: Record<string, string[]> = {
  TenderManagement: [
    'createTender(string,string,uint256,uint256)',
    'publishTender(uint256)',
    'closeTender(uint256)',
    'recordAward(uint256,address,uint256)',
    'getTender(uint256)',
  ],
  BiddingSystem: [
    'submitBidCommitment(uint256,bytes32)',
    'computeCommitmentV2(uint256,address,uint256,bytes32)',
    'revealBid(uint256,uint256,bytes32)',
    'registerContractor(address,string)',
    'contractors(address)',
  ],
  MilestoneManagement: [
    'createMilestone(uint256,uint256,string,uint256,address)',
    'submitEvidenceHash(uint256,bytes32)',
    'verifyMilestone(uint256,bool,string)',
    'approveMilestone(uint256)',
    'getMilestone(uint256)',
  ],
  FundManagement: [
    'allocateBudget(uint256,uint256)',
    'requestPayment(uint256,uint256,uint256,address)',
    'approvePayment(uint256)',
    'confirmPaymentSettlement(uint256,string,bool)',
    'projectBudgets(uint256)',
  ],
};

export function normalizeChainId(cid: string | null): string | null {
  if (!cid) return null;
  if (cid.startsWith('0x')) {
    return parseInt(cid, 16).toString();
  }
  return cid;
}

export function resolveNetworkDeployment(artifacts: any, currentChainId: string): any {
  if (!artifacts || currentChainId !== SEPOLIA_CHAIN_ID_DEC) {
    return null;
  }
  if (artifacts.networks && artifacts.networks[SEPOLIA_CHAIN_ID_DEC]) {
    const net = artifacts.networks[SEPOLIA_CHAIN_ID_DEC];
    if (String(net?.chainId) === SEPOLIA_CHAIN_ID_DEC && net?.contracts && Object.keys(net.contracts).length > 0) {
      return net;
    }
  }
  if (
    String(artifacts.chainId) === SEPOLIA_CHAIN_ID_DEC &&
    artifacts.deployed !== false &&
    artifacts.contracts &&
    Object.keys(artifacts.contracts).length > 0
  ) {
    return artifacts;
  }
  return null;
}

export function validateResolvedContractMeta(
  artifacts: any,
  networkDeployment: any,
  name: string
): { valid: true; address: string; abi: any[] } | { valid: false; error: string } {
  const contractMeta = networkDeployment?.contracts?.[name];
  if (!contractMeta || !contractMeta.address || !ethers.isAddress(contractMeta.address)) {
    return { valid: false, error: `Verified Sepolia address missing or invalid for '${name}'.` };
  }

  const normalizedAddr = ethers.getAddress(contractMeta.address);
  if (HARDHAT_LOCAL_ADDRESSES.has(normalizedAddr.toLowerCase())) {
    return { valid: false, error: `Hardhat local address rejected on Ethereum Sepolia for '${name}'.` };
  }

  // Ensure top-level contracts and networks["11155111"].contracts are consistent
  const topMeta = artifacts?.contracts?.[name];
  if (topMeta?.address && ethers.isAddress(topMeta.address)) {
    if (topMeta.address.toLowerCase() !== normalizedAddr.toLowerCase()) {
      return {
        valid: false,
        error: `Deployment manifest mismatch for '${name}': top-level (${topMeta.address}) !== network 11155111 (${normalizedAddr}).`,
      };
    }
  }

  // Ensure distinct addresses across core contracts (prevents cross-contract confusion)
  const allContracts = networkDeployment?.contracts || {};
  for (const [otherName, otherMeta] of Object.entries<any>(allContracts)) {
    if (
      otherName !== name &&
      otherMeta?.address &&
      ethers.isAddress(otherMeta.address) &&
      otherMeta.address.toLowerCase() === normalizedAddr.toLowerCase()
    ) {
      return {
        valid: false,
        error: `Address collision detected: '${name}' and '${otherName}' resolve to identical address ${normalizedAddr}.`,
      };
    }
  }

  const abi = Array.isArray(contractMeta.abi) ? contractMeta.abi : [];
  if (abi.length === 0) {
    return {
      valid: false,
      error: `Contract ABI is missing or empty for '${name}' (${normalizedAddr}).`,
    };
  }

  // Use ethers.Interface fragment resolution to validate exact canonical signatures & overloads
  const requiredSigs = REQUIRED_CONTRACT_SIGNATURES[name] || [];
  if (requiredSigs.length > 0) {
    let iface: ethers.Interface;
    try {
      iface = new ethers.Interface(abi);
    } catch (err: any) {
      return {
        valid: false,
        error: `Malformed ABI for '${name}' (${normalizedAddr}): ${err?.message || 'parse error'}.`,
      };
    }

    const missing: string[] = [];
    for (const sig of requiredSigs) {
      try {
        const frag = iface.getFunction(sig);
        if (!frag) {
          missing.push(sig);
        }
      } catch {
        missing.push(sig);
      }
    }
    if (missing.length > 0) {
      return {
        valid: false,
        error: `ABI mismatch for '${name}' (${normalizedAddr}): missing expected function(s) ${missing.join(', ')}.`,
      };
    }
  }

  return { valid: true, address: normalizedAddr, abi };
}

export async function assertContractCallDestination(
  artifacts: any,
  contract: ethers.Contract,
  expectedName: string,
  methodName?: string,
  args: any[] = []
): Promise<string> {
  const networkDeployment = resolveNetworkDeployment(artifacts, SEPOLIA_CHAIN_ID_DEC);
  const validation = validateResolvedContractMeta(artifacts, networkDeployment, expectedName);
  if (!validation.valid) {
    throw new Error(validation.error);
  }

  const targetAddr = ethers.getAddress(await contract.getAddress());
  if (targetAddr.toLowerCase() !== validation.address.toLowerCase()) {
    throw new Error(
      `Destination mismatch blocked before MetaMask: contract instance points to ${targetAddr}, expected deployed ${expectedName} (${validation.address}).`
    );
  }

  if (methodName) {
    const fn = contract.getFunction(methodName);
    const populated = await fn.populateTransaction(...args);
    const populatedTo = populated?.to ? ethers.getAddress(populated.to) : '';
    if (!populatedTo || populatedTo.toLowerCase() !== validation.address.toLowerCase()) {
      throw new Error(
        `Populated transaction destination (${populatedTo || 'none'}) does not match deployed ${expectedName} (${validation.address}). Submission blocked before MetaMask.`
      );
    }
  }

  return validation.address;
}

export function computeBiddingV2Commitment(
  chainId: bigint,
  biddingSystemAddress: string,
  tenderId: bigint,
  contractorWallet: string,
  amountPaise: bigint,
  nonceBytes32: string
): string {
  const domainTagV2 = ethers.keccak256(ethers.toUtf8Bytes('TENDERTRACE_BID_V2'));
  return ethers.keccak256(
    ethers.solidityPacked(
      ['bytes32', 'uint256', 'address', 'uint256', 'address', 'uint256', 'bytes32'],
      [domainTagV2, chainId, biddingSystemAddress, tenderId, contractorWallet, amountPaise, nonceBytes32]
    )
  );
}

export type TenderBiddingActionState =
  | 'SUBMIT_SEALED_BID'
  | 'COMMITMENT_SUBMITTED'
  | 'REVEAL_SEALED_BID'
  | 'BIDDING_CLOSED'
  | 'NOT_ELIGIBLE'
  | 'AWAITING_OPENING'
  | 'CONTRACT_ERROR';

export interface TenderBiddingEligibilityInput {
  tender: {
    id: string;
    tenderNumber?: string;
    status: string;
    chainId?: number | null;
    onChainTenderId?: string | number | null;
    bidOpeningDate?: string | number | null;
    bidClosingDate?: string | number | null;
  };
  closure?: {
    isSepoliaAnchored?: boolean;
    rpcAvailable?: boolean;
    onChainStatus?: string | null;
    bidOpeningTime?: number | null;
    bidClosingTime?: number | null;
    currentBlockTimestamp?: number | null;
    deadlineReached?: boolean;
    openingReached?: boolean;
    canRevealBids?: boolean;
    canSubmitCommitment?: boolean;
  } | null;
  myBid?: {
    status: string;
    bidAmountFormatted?: string;
  } | null;
  contractorEligibility?: {
    isRegistered?: boolean;
    isBlacklisted?: boolean;
    eligibleToBid?: boolean;
    isVerified?: boolean;
    reason?: string | null;
  } | null;
  walletState?: {
    isConnected: boolean;
    isSepolia: boolean;
    account?: string | null;
    expectedWallet?: string | null;
  } | null;
  biddingContractStatus?: {
    ready: boolean;
    error?: string | null;
  } | null;
  fallbackNowSec?: number;
}

export interface TenderBiddingEligibilityResult {
  actionState: TenderBiddingActionState;
  label: string;
  canSubmit: boolean;
  canReveal: boolean;
  deadlineReached: boolean;
  openingReached: boolean;
  authoritativeNowSec: number;
  authoritativeClosingSec: number | null;
  authoritativeOpeningSec: number | null;
  reason: string;
}

export function parseUnixSeconds(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return value > 1e12 ? Math.floor(value / 1000) : Math.floor(value);
  }
  const numeric = Number(value);
  if (Number.isFinite(numeric) && String(value).trim() !== '') {
    return numeric > 1e12 ? Math.floor(numeric / 1000) : Math.floor(numeric);
  }
  const parsedMs = Date.parse(String(value));
  return Number.isFinite(parsedMs) ? Math.floor(parsedMs / 1000) : null;
}

export function formatTenderTimestampUtc(value: string | number | null | undefined): string {
  const sec = parseUnixSeconds(value);
  if (sec === null) return '—';
  const d = new Date(sec * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} UTC`;
}

/**
 * Centralized, contract-truth-preserving eligibility evaluator for Contractor sealed bidding.
 * Depends solely on tender/closure state, contractor BiddingSystem eligibility, wallet/network,
 * and BiddingSystem ABI readiness — never gated on unrelated milestones, projects, or payments.
 */
export function evaluateTenderBiddingEligibility(
  input: TenderBiddingEligibilityInput
): TenderBiddingEligibilityResult {
  const {
    tender,
    closure,
    myBid,
    contractorEligibility,
    walletState,
    biddingContractStatus,
    fallbackNowSec,
  } = input;

  const authoritativeClosingSec =
    parseUnixSeconds(closure?.bidClosingTime) ?? parseUnixSeconds(tender.bidClosingDate);
  const authoritativeOpeningSec =
    parseUnixSeconds(closure?.bidOpeningTime) ?? parseUnixSeconds(tender.bidOpeningDate);
  const authoritativeNowSec =
    parseUnixSeconds(closure?.currentBlockTimestamp) ??
    fallbackNowSec ??
    Math.floor(Date.now() / 1000);

  const isSepoliaAnchored = Number(tender.chainId) === 11155111 || Boolean(closure?.isSepoliaAnchored);
  const deadlineReached = Boolean(
    closure?.deadlineReached ||
      (authoritativeClosingSec !== null && authoritativeNowSec >= authoritativeClosingSec)
  );
  const openingReached =
    typeof closure?.openingReached === 'boolean'
      ? closure.openingReached
      : authoritativeOpeningSec !== null
        ? authoritativeNowSec >= authoritativeOpeningSec
        : true;

  const base = {
    deadlineReached,
    openingReached,
    authoritativeNowSec,
    authoritativeClosingSec,
    authoritativeOpeningSec,
  };

  // 1. Existing bid commitment / reveal state (never allow duplicate commitment)
  if (myBid) {
    const canReveal = closure
      ? Boolean(closure.canRevealBids)
      : !isSepoliaAnchored && tender.status === 'EVALUATION';

    if (myBid.status === 'SUBMITTED_COMMITMENT') {
      if (canReveal) {
        return {
          ...base,
          actionState: 'REVEAL_SEALED_BID',
          label: 'Reveal Sealed Bid',
          canSubmit: false,
          canReveal: true,
          reason: 'Bidding closed on-chain. Submit your secret amount and nonce to reveal your sealed bid.',
        };
      }
      return {
        ...base,
        actionState: 'COMMITMENT_SUBMITTED',
        label: 'Available After Bidding Closes',
        canSubmit: false,
        canReveal: false,
        reason: 'Sealed commitment recorded. Reveal unlocks only after on-chain bidding closes or bidClosingTime passes.',
      };
    }

    return {
      ...base,
      actionState: 'COMMITMENT_SUBMITTED',
      label: 'Commitment Submitted',
      canSubmit: false,
      canReveal: false,
      reason: `Bid already submitted (${myBid.status}). Duplicate commitments are blocked.`,
    };
  }

  // 2. Authoritative tender lifecycle & UTC deadline checks
  const effectiveStatus =
    isSepoliaAnchored && closure?.rpcAvailable && closure?.onChainStatus && closure.onChainStatus !== 'UNKNOWN'
      ? closure.onChainStatus
      : tender.status;

  if (effectiveStatus !== 'PUBLISHED' && effectiveStatus !== 'DRAFT') {
    return {
      ...base,
      actionState: 'BIDDING_CLOSED',
      label: 'Bidding Closed',
      canSubmit: false,
      canReveal: false,
      reason: `Tender status is ${effectiveStatus}; sealed bidding is closed.`,
    };
  }

  if (deadlineReached) {
    return {
      ...base,
      actionState: 'BIDDING_CLOSED',
      label: 'Bidding Closed',
      canSubmit: false,
      canReveal: false,
      reason:
        authoritativeClosingSec !== null
          ? `Bidding deadline (${formatTenderTimestampUtc(authoritativeClosingSec)}) has elapsed.`
          : 'Bidding deadline has elapsed.',
    };
  }

  if (effectiveStatus === 'DRAFT' || !openingReached) {
    return {
      ...base,
      actionState: 'AWAITING_OPENING',
      label: 'Awaiting Tender Opening',
      canSubmit: false,
      canReveal: false,
      reason:
        authoritativeOpeningSec !== null
          ? `Bidding opens at ${formatTenderTimestampUtc(authoritativeOpeningSec)}.`
          : 'Tender is awaiting official opening.',
    };
  }

  // 3. BiddingSystem ABI & deployment readiness on Sepolia (isolated from other contracts)
  if (biddingContractStatus && !biddingContractStatus.ready) {
    return {
      ...base,
      actionState: 'CONTRACT_ERROR',
      label: 'Contract Check Failed',
      canSubmit: false,
      canReveal: false,
      reason: biddingContractStatus.error || 'BiddingSystem ABI or Sepolia deployment metadata is invalid.',
    };
  }

  // 4. Connected MetaMask network & registered wallet check
  if (walletState?.isConnected && !walletState.isSepolia) {
    return {
      ...base,
      actionState: 'NOT_ELIGIBLE',
      label: 'Switch to Sepolia',
      canSubmit: false,
      canReveal: false,
      reason: 'MetaMask is connected to the wrong network. Switch to Ethereum Sepolia (Chain ID 11155111).',
    };
  }

  if (
    walletState?.isConnected &&
    walletState.account &&
    walletState.expectedWallet &&
    walletState.account.toLowerCase() !== walletState.expectedWallet.toLowerCase()
  ) {
    return {
      ...base,
      actionState: 'NOT_ELIGIBLE',
      label: 'Not Eligible',
      canSubmit: false,
      canReveal: false,
      reason: `Connected wallet (${walletState.account}) does not match contractor wallet (${walletState.expectedWallet}).`,
    };
  }

  // 5. On-chain & registry contractor eligibility
  if (contractorEligibility) {
    if (contractorEligibility.isBlacklisted) {
      return {
        ...base,
        actionState: 'NOT_ELIGIBLE',
        label: 'Not Eligible',
        canSubmit: false,
        canReveal: false,
        reason: 'Contractor wallet is blacklisted on Sepolia BiddingSystem.',
      };
    }
    if (contractorEligibility.isRegistered === false) {
      return {
        ...base,
        actionState: 'NOT_ELIGIBLE',
        label: 'Not Eligible',
        canSubmit: false,
        canReveal: false,
        reason: 'Contractor wallet is not registered on Sepolia BiddingSystem.',
      };
    }
    if (contractorEligibility.eligibleToBid === false) {
      return {
        ...base,
        actionState: 'NOT_ELIGIBLE',
        label: 'Not Eligible',
        canSubmit: false,
        canReveal: false,
        reason: contractorEligibility.reason || 'Contractor is not eligible to bid.',
      };
    }
  }

  return {
    ...base,
    actionState: 'SUBMIT_SEALED_BID',
    label: 'Submit Sealed Bid',
    canSubmit: true,
    canReveal: false,
    reason: 'Eligible to submit a sealed V2 bid commitment on Sepolia.',
  };
}
