import { ethers } from 'ethers';
import { getBlockchainProvider, getContractInstance, getDeployedContractAddress } from '../config/blockchain';
import { dbStore } from '../db/prisma';
import { SEPOLIA_CHAIN_ID_BIGINT } from '@tendertrace/shared';

// Canonical MetaMask EIP-7702 DelegationManager on Ethereum Sepolia (redeemDelegations 0xcef6d209)
const METAMASK_DELEGATION_MANAGER_SEPOLIA = '0xdb9b1e94b5b69df7e401ddbede43491141047db3';
const DELEGATION_REDEEM_INTERFACE = new ethers.Interface([
  'function redeemDelegations(bytes[] _permissionContexts, bytes32[] _modes, bytes[] _executionCallDatas)',
]);
const ERC7579_BATCH_CODER = ethers.AbiCoder.defaultAbiCoder();

export interface VerificationOverrides {
  provider?: ethers.Provider;
  fundAddress?: string;
  fundContract?: ethers.Contract;
  milestoneAddress?: string;
  milestoneContract?: ethers.Contract;
  expectedChainId?: bigint;
  skipReplayCheck?: boolean;
}

export class BlockchainSyncService {
  private provider: ethers.Provider;

  constructor(customProvider?: ethers.Provider) {
    this.provider = customProvider || getBlockchainProvider();
  }

  private getExpectedChainId(overrideChainId?: bigint): bigint {
    if (overrideChainId !== undefined) return overrideChainId;
    return SEPOLIA_CHAIN_ID_BIGINT;
  }

  /**
   * Validates that a MetaMask EIP-7702 Smart Account wrapper transaction routed through
   * MetaMask DelegationManager (redeemDelegations) actually executes exclusively against
   * the expected deployed TenderTrace contract address and emitted logs from it.
   */
  private async verifyEip7702DelegationDestination(params: {
    provider: ethers.Provider;
    actualSender: string;
    targetTo: string;
    txData?: string | null;
    receiptLogs: readonly any[];
    expectedContractAddress: string;
  }): Promise<boolean> {
    if (params.targetTo.toLowerCase() !== METAMASK_DELEGATION_MANAGER_SEPOLIA) {
      return false;
    }
    if (!params.txData || !params.txData.toLowerCase().startsWith('0xcef6d209')) {
      return false;
    }

    // Verify tx.from carries the EIP-7702 delegation designator prefix (0xef0100...)
    const senderCode =
      typeof params.provider.getCode === 'function'
        ? await params.provider.getCode(params.actualSender).catch(() => '0x')
        : '0x';
    if (!senderCode || !senderCode.toLowerCase().startsWith('0xef0100')) {
      return false;
    }

    let decoded: ethers.TransactionDescription | null = null;
    try {
      decoded = DELEGATION_REDEEM_INTERFACE.parseTransaction({ data: params.txData });
    } catch {
      return false;
    }
    if (!decoded || decoded.name !== 'redeemDelegations') {
      return false;
    }

    const modes = decoded.args?.[1];
    const execDatas = decoded.args?.[2];
    if (!modes || !execDatas || modes.length === 0 || modes.length !== execDatas.length) {
      return false;
    }

    const expectedLower = params.expectedContractAddress.toLowerCase();
    for (let i = 0; i < modes.length; i++) {
      const modeHex = String(modes[i]).toLowerCase();
      const execHex = String(execDatas[i]).toLowerCase();
      // ERC-7579 mode byte 0: 0x00 = single call (packed target 20B + value 32B + calldata), 0x01 = batch
      const callTypeByte = modeHex.slice(2, 4);
      if (callTypeByte === '00') {
        if (execHex.length < 2 + 40 + 64) return false;
        const innerTarget = '0x' + execHex.slice(2, 42);
        if (innerTarget !== expectedLower) {
          return false;
        }
      } else if (callTypeByte === '01') {
        try {
          const [calls] = ERC7579_BATCH_CODER.decode(['tuple(address target,uint256 value,bytes callData)[]'], execHex);
          if (!calls || calls.length === 0) return false;
          for (const entry of calls) {
            if (String(entry.target || '').toLowerCase() !== expectedLower) {
              return false;
            }
          }
        } catch {
          return false;
        }
      } else {
        return false;
      }
    }

    // Require at least one emitted log directly from the expected contract address
    const hasExpectedContractLog = params.receiptLogs.some(
      (l: any) => l?.address && String(l.address).toLowerCase() === expectedLower
    );
    return hasExpectedContractLog;
  }

  /**
   * Verifies an on-chain transaction receipt against the configured Ethereum RPC provider.
   * Does NOT treat local database records as proof of on-chain existence.
   */
  async verifyTransaction(txHash: string, providerOverride?: ethers.Provider): Promise<{
    isValid: boolean;
    status: 'CONFIRMED' | 'FAILED' | 'PENDING' | 'NOT_FOUND' | 'SIMULATED';
    blockNumber?: number;
    gasUsed?: string;
    isSimulated?: boolean;
    error?: string;
  }> {
    if (!txHash || !txHash.startsWith('0x') || txHash.length !== 66) {
      return { isValid: false, status: 'NOT_FOUND', error: 'Invalid transaction hash format. Must be a 32-byte 0x-prefixed hex string.' };
    }

    const existingTx = await dbStore.findBlockchainTx(txHash);
    if (existingTx && (existingTx as any).isSimulated) {
      return {
        isValid: false,
        isSimulated: true,
        status: 'SIMULATED',
        error: 'This transaction was executed in local demonstration mode and was not broadcast to public Ethereum.',
      };
    }

    const provider = providerOverride || this.provider;
    try {
      const receipt = await provider.getTransactionReceipt(txHash);
      if (!receipt) {
        return {
          isValid: false,
          status: 'NOT_FOUND',
          error: 'Transaction receipt not found on Ethereum RPC node.',
        };
      }

      const isSuccess = receipt.status === 1;
      return {
        isValid: isSuccess,
        status: isSuccess ? 'CONFIRMED' : 'FAILED',
        blockNumber: receipt.blockNumber,
        gasUsed: receipt.gasUsed.toString(),
      };
    } catch (err: any) {
      return {
        isValid: false,
        status: 'NOT_FOUND',
        error: `Ethereum RPC verification failed: ${err.message}`,
      };
    }
  }

  /**
   * Shared strict baseline verification for receipt status, replay prevention,
   * chain ID, destination contract address, and transaction sender vs authenticated wallet.
   */
  private async verifyConfirmedContractReceipt(params: {
    txHash: string;
    contractName: string;
    signerWallet: string | null | undefined;
    overrides?: VerificationOverrides;
  }): Promise<{
    isValid: boolean;
    error?: string;
    receipt?: ethers.TransactionReceipt;
    contractAddress?: string;
    contract?: ethers.Contract;
  }> {
    if (!params.txHash || !/^0x[0-9a-fA-F]{64}$/.test(params.txHash)) {
      return { isValid: false, error: 'Invalid 32-byte Ethereum transaction hash.' };
    }

    if (!params.signerWallet || !ethers.isAddress(params.signerWallet)) {
      return {
        isValid: false,
        error: 'Verified Ethereum wallet address is required on the authenticated user account.',
      };
    }

    if (!params.overrides?.skipReplayCheck) {
      const priorTx = await dbStore.findBlockchainTx(params.txHash);
      if (priorTx) {
        return {
          isValid: false,
          error: `Transaction replay rejected: ${params.txHash} has already been consumed.`,
        };
      }
    }

    const provider = params.overrides?.provider || this.provider;
    const expectedChainId = this.getExpectedChainId(params.overrides?.expectedChainId);

    const contractAddress =
      params.overrides?.fundAddress && params.contractName === 'FundManagement'
        ? params.overrides.fundAddress
        : params.overrides?.milestoneAddress && params.contractName === 'MilestoneManagement'
        ? params.overrides.milestoneAddress
        : getDeployedContractAddress(params.contractName);

    const contract =
      params.overrides?.fundContract && params.contractName === 'FundManagement'
        ? params.overrides.fundContract
        : params.overrides?.milestoneContract && params.contractName === 'MilestoneManagement'
        ? params.overrides.milestoneContract
        : getContractInstance(params.contractName, provider);

    if (!contractAddress || !contract) {
      return {
        isValid: false,
        error: `${params.contractName} deployment metadata unavailable for on-chain verification.`,
      };
    }

    try {
      const [network, tx, receipt] = await Promise.all([
        provider.getNetwork(),
        provider.getTransaction(params.txHash),
        provider.getTransactionReceipt(params.txHash),
      ]);

      if (network.chainId !== expectedChainId) {
        return {
          isValid: false,
          error: `Chain ID mismatch: RPC reports ${network.chainId.toString()}, expected ${expectedChainId.toString()}.`,
        };
      }

      if (tx && tx.chainId !== undefined && tx.chainId !== 0n && tx.chainId !== expectedChainId) {
        return {
          isValid: false,
          error: `Transaction chainId (${tx.chainId.toString()}) does not match expected network (${expectedChainId.toString()}).`,
        };
      }

      if (!receipt) {
        return { isValid: false, error: 'Transaction receipt not found on Ethereum RPC node.' };
      }

      if (receipt.status !== 1) {
        return { isValid: false, error: `Transaction ${params.txHash} failed/reverted on-chain (status=${receipt.status}).` };
      }

      const actualSender = (receipt.from || tx?.from || '').toLowerCase();
      if (!actualSender || actualSender !== params.signerWallet.toLowerCase()) {
        return {
          isValid: false,
          error: `Transaction sender (${receipt.from || tx?.from || 'unknown'}) does not match authenticated user wallet (${params.signerWallet}).`,
        };
      }

      const targetTo = (receipt.to || tx?.to || '').toLowerCase();
      if (!targetTo) {
        return {
          isValid: false,
          error: `Transaction destination (${receipt.to || tx?.to || 'none'}) does not match ${params.contractName} (${contractAddress}).`,
        };
      }

      if (targetTo !== contractAddress.toLowerCase()) {
        const delegatedOk = await this.verifyEip7702DelegationDestination({
          provider,
          actualSender,
          targetTo,
          txData: tx?.data,
          receiptLogs: receipt.logs || [],
          expectedContractAddress: contractAddress,
        });
        if (!delegatedOk) {
          return {
            isValid: false,
            error: `Transaction destination (${receipt.to || tx?.to || 'none'}) does not match ${params.contractName} (${contractAddress}).`,
          };
        }
      }

      return {
        isValid: true,
        receipt,
        contractAddress,
        contract,
      };
    } catch (err: any) {
      return {
        isValid: false,
        error: `Ethereum receipt verification failed: ${err.message}`,
      };
    }
  }

  /**
   * Verifies an on-chain payment approval transaction receipt AND FundManagement.payments(id) state.
   * Uses the exact Solidity struct field `approvalCount` and rejects any mismatched sender/payment/state.
   */
  async verifyPaymentApprovalTransaction(params: {
    txHash: string;
    expectedOnChainPaymentId: bigint | number | string | null | undefined;
    signerAddress: string | null | undefined;
    overrides?: VerificationOverrides;
  }): Promise<{
    isValid: boolean;
    error?: string;
    blockNumber?: number;
    gasUsed?: string;
    onChainApprovalCount?: number;
    onChainState?: 'PARTIALLY_APPROVED' | 'APPROVED' | 'SETTLED' | 'REQUESTED' | 'REJECTED';
    firstApprover?: string;
    secondApprover?: string;
  }> {
    if (params.expectedOnChainPaymentId === undefined || params.expectedOnChainPaymentId === null || params.expectedOnChainPaymentId === '') {
      return {
        isValid: false,
        error: 'Payment is missing persisted onChainPaymentId required for contract verification.',
      };
    }

    const expectedPaymentId = BigInt(params.expectedOnChainPaymentId);
    const baseline = await this.verifyConfirmedContractReceipt({
      txHash: params.txHash,
      contractName: 'FundManagement',
      signerWallet: params.signerAddress,
      overrides: params.overrides,
    });

    if (!baseline.isValid || !baseline.receipt || !baseline.contract || !baseline.contractAddress) {
      return { isValid: false, error: baseline.error };
    }

    let matchedEventName: 'PaymentFirstApproval' | 'PaymentApproved' | null = null;
    let matchedPaymentId: bigint | null = null;
    let emittedOfficer: string | null = null;

    for (const log of baseline.receipt.logs) {
      if (log.address.toLowerCase() !== baseline.contractAddress.toLowerCase()) continue;
      try {
        const parsed = baseline.contract.interface.parseLog({
          topics: [...log.topics],
          data: log.data,
        });
        if (parsed && (parsed.name === 'PaymentFirstApproval' || parsed.name === 'PaymentApproved')) {
          const evPaymentId = BigInt(parsed.args.paymentId ?? parsed.args[0]);
          const evOfficer = String(parsed.args.financeOfficer ?? parsed.args[1]);
          if (evPaymentId === expectedPaymentId) {
            matchedEventName = parsed.name;
            matchedPaymentId = evPaymentId;
            emittedOfficer = evOfficer;
            break;
          }
        }
      } catch {
        // Ignore unrelated log signatures
      }
    }

    if (!matchedEventName || matchedPaymentId === null || !emittedOfficer) {
      return {
        isValid: false,
        error: `Transaction receipt did not emit PaymentFirstApproval or PaymentApproved for paymentId ${expectedPaymentId.toString()}.`,
      };
    }

    if (emittedOfficer.toLowerCase() !== params.signerAddress!.toLowerCase()) {
      return {
        isValid: false,
        error: `Event financeOfficer (${emittedOfficer}) does not match authenticated wallet (${params.signerAddress}).`,
      };
    }

    try {
      const record = await baseline.contract.payments(matchedPaymentId);
      const recordId = BigInt(record.id ?? 0);
      if (recordId === 0n || recordId !== matchedPaymentId) {
        return {
          isValid: false,
          error: `On-chain PaymentRecord ${matchedPaymentId.toString()} does not exist.`,
        };
      }

      const stateEnumMap: Record<number, 'REQUESTED' | 'APPROVED' | 'SETTLED' | 'REJECTED' | 'PARTIALLY_APPROVED'> = {
        0: 'REQUESTED',
        1: 'APPROVED',
        2: 'SETTLED',
        3: 'REJECTED',
        4: 'PARTIALLY_APPROVED',
      };
      const onChainState = stateEnumMap[Number(record.state)] || 'REQUESTED';
      const approvalCount = Number(record.approvalCount ?? 0);

      if (approvalCount < 1) {
        return {
          isValid: false,
          error: 'On-chain PaymentRecord reports zero approvals after transaction confirmation.',
        };
      }

      if (
        record.requestedBy.toLowerCase() === params.signerAddress!.toLowerCase() ||
        record.contractor.toLowerCase() === params.signerAddress!.toLowerCase()
      ) {
        return {
          isValid: false,
          error: 'On-chain conflict of interest: requester or contractor cannot approve payment.',
        };
      }

      if (matchedEventName === 'PaymentFirstApproval') {
        if (record.firstApprover.toLowerCase() !== params.signerAddress!.toLowerCase()) {
          return {
            isValid: false,
            error: 'Authenticated Finance Officer wallet does not match on-chain firstApprover.',
          };
        }
        if (approvalCount !== 1 || onChainState !== 'PARTIALLY_APPROVED') {
          return {
            isValid: false,
            error: `Unexpected on-chain state after first approval: state=${onChainState}, approvalCount=${approvalCount}.`,
          };
        }
      }

      if (matchedEventName === 'PaymentApproved') {
        if (approvalCount < 2 || (onChainState !== 'APPROVED' && onChainState !== 'SETTLED')) {
          return {
            isValid: false,
            error: `On-chain approvalCount (${approvalCount}) / state (${onChainState}) invalid for final approval.`,
          };
        }
        if (
          record.firstApprover === ethers.ZeroAddress ||
          record.approvedBy.toLowerCase() !== params.signerAddress!.toLowerCase() ||
          record.firstApprover.toLowerCase() === record.approvedBy.toLowerCase()
        ) {
          return {
            isValid: false,
            error: 'On-chain PaymentRecord failed distinct dual-approver validation.',
          };
        }
      }

      return {
        isValid: true,
        blockNumber: baseline.receipt.blockNumber,
        gasUsed: baseline.receipt.gasUsed.toString(),
        onChainApprovalCount: approvalCount,
        onChainState,
        firstApprover: record.firstApprover,
        secondApprover: record.approvedBy,
      };
    } catch (err: any) {
      return {
        isValid: false,
        error: `Failed to read authoritative FundManagement state: ${err.message}`,
      };
    }
  }

  /**
   * Verifies an on-chain settlement confirmation receipt AND authoritative FundManagement state.
   */
  async verifyPaymentSettlementTransaction(params: {
    txHash: string;
    expectedOnChainPaymentId: bigint | number | string | null | undefined;
    signerAddress: string | null | undefined;
    expectedExternalBankReference: string;
    expectedAmountPaise: bigint;
    overrides?: VerificationOverrides;
  }): Promise<{
    isValid: boolean;
    error?: string;
    blockNumber?: number;
    gasUsed?: string;
  }> {
    if (params.expectedOnChainPaymentId === undefined || params.expectedOnChainPaymentId === null || params.expectedOnChainPaymentId === '') {
      return { isValid: false, error: 'Payment is missing persisted onChainPaymentId for settlement verification.' };
    }
    const expectedPaymentId = BigInt(params.expectedOnChainPaymentId);

    const baseline = await this.verifyConfirmedContractReceipt({
      txHash: params.txHash,
      contractName: 'FundManagement',
      signerWallet: params.signerAddress,
      overrides: params.overrides,
    });

    if (!baseline.isValid || !baseline.receipt || !baseline.contract || !baseline.contractAddress) {
      return { isValid: false, error: baseline.error };
    }

    let matchedSettlement = false;
    for (const log of baseline.receipt.logs) {
      if (log.address.toLowerCase() !== baseline.contractAddress.toLowerCase()) continue;
      try {
        const parsed = baseline.contract.interface.parseLog({
          topics: [...log.topics],
          data: log.data,
        });
        if (parsed && parsed.name === 'PaymentSettlementConfirmed') {
          const evPaymentId = BigInt(parsed.args.paymentId ?? parsed.args[0]);
          const evRef = String(parsed.args.externalBankReference ?? parsed.args[1]);
          const evSim = Boolean(parsed.args.isSimulated ?? parsed.args[2]);
          if (evPaymentId !== expectedPaymentId) {
            return { isValid: false, error: `Settlement event paymentId (${evPaymentId}) does not match expected (${expectedPaymentId}).` };
          }
          if (evRef !== params.expectedExternalBankReference) {
            return { isValid: false, error: `Settlement UTR mismatch: on-chain emitted '${evRef}', expected '${params.expectedExternalBankReference}'.` };
          }
          if (evSim) {
            return { isValid: false, error: 'On-chain settlement transaction flagged isSimulated=true, disallowed for live settlement.' };
          }
          matchedSettlement = true;
          break;
        }
      } catch {
        // Ignore unrelated log entries
      }
    }

    if (!matchedSettlement) {
      return {
        isValid: false,
        error: `Transaction receipt did not emit PaymentSettlementConfirmed for paymentId ${expectedPaymentId.toString()}.`,
      };
    }

    try {
      const record = await baseline.contract.payments(expectedPaymentId);
      const stateNum = Number(record.state);
      const approvalCount = Number(record.approvalCount ?? 0);

      if (stateNum !== 2 || approvalCount < 2) {
        return {
          isValid: false,
          error: `On-chain payment must be SETTLED (state=2) with approvalCount=2; observed state=${stateNum}, approvalCount=${approvalCount}.`,
        };
      }
      if (
        record.firstApprover === ethers.ZeroAddress ||
        record.approvedBy === ethers.ZeroAddress ||
        record.firstApprover.toLowerCase() === record.approvedBy.toLowerCase()
      ) {
        return { isValid: false, error: 'On-chain payment lacks two distinct finance approvers.' };
      }
      if (BigInt(record.amountPaise) !== BigInt(params.expectedAmountPaise)) {
        return {
          isValid: false,
          error: `On-chain payment amount (${record.amountPaise.toString()}) mismatches DB amount (${params.expectedAmountPaise.toString()}).`,
        };
      }
      if (record.externalBankReference !== params.expectedExternalBankReference || Boolean(record.isSimulated)) {
        return {
          isValid: false,
          error: 'On-chain PaymentRecord settlement reference or simulation flag mismatch.',
        };
      }
      if (
        record.requestedBy.toLowerCase() === params.signerAddress!.toLowerCase() ||
        record.contractor.toLowerCase() === params.signerAddress!.toLowerCase()
      ) {
        return {
          isValid: false,
          error: 'On-chain conflict of interest: requester or contractor cannot settle payment.',
        };
      }

      return {
        isValid: true,
        blockNumber: baseline.receipt.blockNumber,
        gasUsed: baseline.receipt.gasUsed.toString(),
      };
    } catch (err: any) {
      return {
        isValid: false,
        error: `Failed to verify on-chain settlement record: ${err.message}`,
      };
    }
  }

  /**
   * Verifies an on-chain FundManagement.allocateBudget transaction receipt AND on-chain projectBudgets state.
   */
  async verifyBudgetAllocationTransaction(params: {
    txHash: string;
    expectedOnChainProjectId: bigint | number | string | null | undefined;
    expectedBudgetPaise: bigint;
    signerAddress: string | null | undefined;
    overrides?: VerificationOverrides;
  }): Promise<{
    isValid: boolean;
    error?: string;
    blockNumber?: number;
    gasUsed?: string;
    onChainProjectId?: bigint;
  }> {
    if (params.expectedOnChainProjectId === undefined || params.expectedOnChainProjectId === null || params.expectedOnChainProjectId === '') {
      return {
        isValid: false,
        error: 'Project is missing numeric onChainProjectId required for on-chain budget allocation verification.',
      };
    }

    const expectedProjectId = BigInt(params.expectedOnChainProjectId);
    const baseline = await this.verifyConfirmedContractReceipt({
      txHash: params.txHash,
      contractName: 'FundManagement',
      signerWallet: params.signerAddress,
      overrides: params.overrides,
    });

    if (!baseline.isValid || !baseline.receipt || !baseline.contract || !baseline.contractAddress) {
      return { isValid: false, error: baseline.error };
    }

    let emittedAllocated = false;
    for (const log of baseline.receipt.logs) {
      if (log.address.toLowerCase() !== baseline.contractAddress.toLowerCase()) continue;
      try {
        const parsed = baseline.contract.interface.parseLog({
          topics: [...log.topics],
          data: log.data,
        });
        if (parsed && parsed.name === 'BudgetAllocated') {
          const evProjId = BigInt(parsed.args.projectId ?? parsed.args[0]);
          const evBudget = BigInt(parsed.args.totalBudgetPaise ?? parsed.args[1]);
          if (evProjId === expectedProjectId && evBudget === params.expectedBudgetPaise) {
            emittedAllocated = true;
            break;
          }
        }
      } catch {
        // Ignore unrelated logs
      }
    }

    if (!emittedAllocated) {
      return {
        isValid: false,
        error: `Receipt ${params.txHash} did not emit BudgetAllocated for projectId=${expectedProjectId.toString()} with budget=${params.expectedBudgetPaise.toString()}.`,
      };
    }

    try {
      if (
        typeof baseline.contract.ADMIN_ROLE === 'function' &&
        typeof baseline.contract.hasRole === 'function'
      ) {
        const adminRole = await baseline.contract.ADMIN_ROLE();
        const senderHasAdminRole = await baseline.contract.hasRole(adminRole, params.signerAddress!);
        if (!senderHasAdminRole) {
          return {
            isValid: false,
            error: `Transaction signer (${params.signerAddress}) lacks ADMIN_ROLE on FundManagement (${baseline.contractAddress}).`,
          };
        }
      }

      const budgetRec = await baseline.contract.projectBudgets(expectedProjectId);
      if (!budgetRec || !budgetRec.isAllocated || BigInt(budgetRec.totalBudgetPaise) !== params.expectedBudgetPaise) {
        return {
          isValid: false,
          error: `On-chain FundManagement.projectBudgets(${expectedProjectId.toString()}) state mismatch or not allocated.`,
        };
      }
    } catch (err: any) {
      return {
        isValid: false,
        error: `Failed to inspect FundManagement.projectBudgets state: ${err.message}`,
      };
    }

    return {
      isValid: true,
      blockNumber: baseline.receipt.blockNumber,
      gasUsed: baseline.receipt.gasUsed.toString(),
      onChainProjectId: expectedProjectId,
    };
  }

  /**
   * Verifies a confirmed MilestoneManagement.createMilestone transaction receipt and
   * extracts matching MilestoneCreated event parameters scoped to chainId + contractAddress.
   */
  async verifyMilestoneCreatedTransaction(params: {
    txHash: string;
    expectedOnChainProjectId?: bigint | number | string | null;
    expectedSequenceNumber?: number;
    expectedAllocatedAmountPaise?: bigint;
    signerAddress: string | null | undefined;
    overrides?: VerificationOverrides;
  }): Promise<{
    isValid: boolean;
    error?: string;
    blockNumber?: number;
    gasUsed?: string;
    chainId?: number;
    contractAddress?: string;
    onChainMilestoneId?: bigint;
    emittedProjectId?: bigint;
    emittedSequenceNumber?: number;
    emittedTitle?: string;
    emittedAllocatedAmountPaise?: bigint;
  }> {
    const baseline = await this.verifyConfirmedContractReceipt({
      txHash: params.txHash,
      contractName: 'MilestoneManagement',
      signerWallet: params.signerAddress,
      overrides: params.overrides,
    });

    if (!baseline.isValid || !baseline.receipt || !baseline.contract || !baseline.contractAddress) {
      return { isValid: false, error: baseline.error };
    }

    const expectedChainId = Number(this.getExpectedChainId(params.overrides?.expectedChainId));
    const expectedProjId =
      params.expectedOnChainProjectId !== undefined &&
      params.expectedOnChainProjectId !== null &&
      params.expectedOnChainProjectId !== ''
        ? BigInt(params.expectedOnChainProjectId)
        : null;

    let matchedEvent: {
      milestoneId: bigint;
      projectId: bigint;
      sequenceNumber: number;
      title: string;
      allocatedAmountPaise: bigint;
    } | null = null;

    for (const log of baseline.receipt.logs) {
      if (log.address.toLowerCase() !== baseline.contractAddress.toLowerCase()) continue;
      try {
        const parsed = baseline.contract.interface.parseLog({
          topics: [...log.topics],
          data: log.data,
        });
        if (parsed && parsed.name === 'MilestoneCreated') {
          const milestoneId = BigInt(parsed.args.milestoneId ?? parsed.args[0]);
          const projectId = BigInt(parsed.args.projectId ?? parsed.args[1]);
          const sequenceNumber = Number(parsed.args.sequenceNumber ?? parsed.args[2]);
          const title = String(parsed.args.title ?? parsed.args[3] ?? '');
          const allocatedAmountPaise = BigInt(parsed.args.allocatedAmountPaise ?? parsed.args[4]);

          if (expectedProjId !== null && projectId !== expectedProjId) continue;
          if (params.expectedSequenceNumber !== undefined && sequenceNumber !== params.expectedSequenceNumber) continue;
          if (
            params.expectedAllocatedAmountPaise !== undefined &&
            allocatedAmountPaise !== params.expectedAllocatedAmountPaise
          ) {
            continue;
          }

          matchedEvent = {
            milestoneId,
            projectId,
            sequenceNumber,
            title,
            allocatedAmountPaise,
          };
          break;
        }
      } catch {
        // Ignore unrelated logs
      }
    }

    if (!matchedEvent) {
      return {
        isValid: false,
        error: `Receipt ${params.txHash} did not emit a matching MilestoneCreated event on MilestoneManagement (${baseline.contractAddress}).`,
      };
    }

    return {
      isValid: true,
      blockNumber: baseline.receipt.blockNumber,
      gasUsed: baseline.receipt.gasUsed.toString(),
      chainId: expectedChainId,
      contractAddress: baseline.contractAddress.toLowerCase(),
      onChainMilestoneId: matchedEvent.milestoneId,
      emittedProjectId: matchedEvent.projectId,
      emittedSequenceNumber: matchedEvent.sequenceNumber,
      emittedTitle: matchedEvent.title,
      emittedAllocatedAmountPaise: matchedEvent.allocatedAmountPaise,
    };
  }

  /**
   * Verifies a confirmed MilestoneManagement lifecycle transaction receipt
   * (EvidenceSubmitted, MilestoneInspected, MilestoneApproved, or MilestoneRejected).
   */
  async verifyMilestoneActionTransaction(params: {
    txHash: string;
    expectedEvent: 'EvidenceSubmitted' | 'MilestoneInspected' | 'MilestoneApproved' | 'MilestoneRejected';
    expectedOnChainMilestoneId?: bigint | number | string | null;
    signerAddress: string | null | undefined;
    overrides?: VerificationOverrides;
  }): Promise<{
    isValid: boolean;
    error?: string;
    blockNumber?: number;
    gasUsed?: string;
  }> {
    const baseline = await this.verifyConfirmedContractReceipt({
      txHash: params.txHash,
      contractName: 'MilestoneManagement',
      signerWallet: params.signerAddress,
      overrides: params.overrides,
    });

    if (!baseline.isValid || !baseline.receipt || !baseline.contract || !baseline.contractAddress) {
      return { isValid: false, error: baseline.error };
    }

    const expectedMsId =
      params.expectedOnChainMilestoneId !== undefined &&
      params.expectedOnChainMilestoneId !== null &&
      params.expectedOnChainMilestoneId !== ''
        ? BigInt(params.expectedOnChainMilestoneId)
        : null;

    let matched = false;
    for (const log of baseline.receipt.logs) {
      if (log.address.toLowerCase() !== baseline.contractAddress.toLowerCase()) continue;
      try {
        const parsed = baseline.contract.interface.parseLog({
          topics: [...log.topics],
          data: log.data,
        });
        if (parsed && parsed.name === params.expectedEvent) {
          const evMilestoneId = BigInt(parsed.args.milestoneId ?? parsed.args[0]);
          if (expectedMsId === null || evMilestoneId === expectedMsId) {
            matched = true;
            break;
          }
        }
      } catch {
        // Ignore unrelated logs
      }
    }

    if (!matched) {
      return {
        isValid: false,
        error: `Receipt ${params.txHash} did not emit ${params.expectedEvent}${expectedMsId !== null ? ` for milestoneId=${expectedMsId.toString()}` : ''} on MilestoneManagement.`,
      };
    }

    return {
      isValid: true,
      blockNumber: baseline.receipt.blockNumber,
      gasUsed: baseline.receipt.gasUsed.toString(),
    };
  }

  /**
   * Extracts a uint256 entity ID emitted by a confirmed contract event (e.g., TenderCreated, PaymentRequested).
   */
  async extractEmittedEntityId(params: {
    txHash: string;
    contractName: string;
    eventName: string;
    argName: string;
    providerOverride?: ethers.Provider;
    contractAddressOverride?: string;
    contractOverride?: ethers.Contract;
  }): Promise<bigint | null> {
    const provider = params.providerOverride || this.provider;
    const contractAddress = params.contractAddressOverride || getDeployedContractAddress(params.contractName);
    const contract = params.contractOverride || getContractInstance(params.contractName, provider);
    if (!contractAddress || !contract) return null;

    try {
      const receipt = await provider.getTransactionReceipt(params.txHash);
      if (!receipt || receipt.status !== 1) return null;

      for (const log of receipt.logs) {
        if (log.address.toLowerCase() !== contractAddress.toLowerCase()) continue;
        try {
          const parsed = contract.interface.parseLog({
            topics: [...log.topics],
            data: log.data,
          });
          if (parsed && parsed.name === params.eventName) {
            const val = parsed.args[params.argName] ?? parsed.args[0];
            if (val !== undefined && val !== null) return BigInt(val);
          }
        } catch {
          // ignore
        }
      }
    } catch {
      return null;
    }
    return null;
  }

  /**
   * Records a confirmed blockchain transaction in the database (rejects replayed hashes).
   */
  async recordConfirmedTransaction(params: {
    txHash: string;
    contractName: string;
    contractAddress: string;
    methodName: string;
    blockNumber?: bigint;
    gasUsed?: bigint;
    isSimulated?: boolean;
    entityType?: string;
    entityId?: string;
  }) {
    let confirmedBlock = params.blockNumber || 0n;
    let confirmedGas = params.gasUsed || 0n;
    let isRealReceipt = false;

    try {
      const receipt = await this.provider.getTransactionReceipt(params.txHash);
      if (receipt) {
        if (receipt.status === 0) {
          throw new Error(`On-chain transaction ${params.txHash} reverted (status=0).`);
        }
        isRealReceipt = true;
        confirmedBlock = BigInt(receipt.blockNumber);
        confirmedGas = receipt.gasUsed;
      }
    } catch (err: any) {
      if (err?.message?.includes('reverted')) {
        throw err;
      }
    }

    return dbStore.createBlockchainTx({
      txHash: params.txHash,
      contractName: params.contractName,
      contractAddress: params.contractAddress,
      methodName: params.methodName,
      blockNumber: confirmedBlock,
      gasUsed: confirmedGas,
      status: isRealReceipt ? 'CONFIRMED' : (params.isSimulated ? 'SIMULATED' : 'UNCONFIRMED'),
      isSimulated: !!params.isSimulated,
      entityType: params.entityType,
      entityId: params.entityId,
    });
  }

  /**
   * Strictly verifies a TenderManagement.createTender transaction receipt against chain ID,
   * destination contract address, receipt status, and ABI-decoded TenderCreated event logs.
   */
  async verifyTenderCreationTransaction(params: {
    txHash: string;
    expectedContractAddress?: string;
    contractOverride?: ethers.Contract;
    providerOverride?: ethers.Provider;
    expectedChainId?: bigint;
    networkName?: string;
    expectedCreatorWallet?: string | null;
  }): Promise<{
    isValid: boolean;
    error?: string;
    status?: 'CONFIRMED' | 'PENDING' | 'FAILED' | 'WRONG_NETWORK' | 'WRONG_CONTRACT' | 'INVALID';
    data?: {
      txHash: string;
      chainId: number;
      network: string;
      contractAddress: string;
      onChainTenderId: bigint;
      tenderNumber: string;
      title: string;
      estimatedBudgetPaise: bigint;
      bidOpeningDate: Date;
      bidClosingDate: Date;
      creator: string;
      blockNumber: bigint;
      eventLogIndex: number;
      gasUsed: bigint;
    };
  }> {
    if (!params.txHash || !/^0x[0-9a-fA-F]{64}$/.test(params.txHash)) {
      return {
        isValid: false,
        status: 'INVALID',
        error: 'Invalid 32-byte Ethereum transaction hash.',
      };
    }

    const provider = params.providerOverride || this.provider;
    const expectedChainId = this.getExpectedChainId(params.expectedChainId);
    const networkName =
      params.networkName ||
      (expectedChainId === SEPOLIA_CHAIN_ID_BIGINT ? 'sepolia' : `chain-${expectedChainId.toString()}`);

    const contractAddress =
      params.expectedContractAddress || getDeployedContractAddress('TenderManagement');
    const contract =
      params.contractOverride || getContractInstance('TenderManagement', provider);

    if (!contractAddress || !contract) {
      return {
        isValid: false,
        status: 'INVALID',
        error: 'TenderManagement deployment configuration unavailable for on-chain verification.',
      };
    }

    try {
      const [network, tx, receipt] = await Promise.all([
        provider.getNetwork(),
        provider.getTransaction(params.txHash),
        provider.getTransactionReceipt(params.txHash),
      ]);

      if (network.chainId !== expectedChainId) {
        return {
          isValid: false,
          status: 'WRONG_NETWORK',
          error: `Wrong blockchain network: RPC reports chain ID ${network.chainId.toString()}, expected ${expectedChainId.toString()}.`,
        };
      }

      if (tx && tx.chainId !== undefined && tx.chainId !== 0n && tx.chainId !== expectedChainId) {
        return {
          isValid: false,
          status: 'WRONG_NETWORK',
          error: `Transaction chain ID (${tx.chainId.toString()}) does not match expected network (${expectedChainId.toString()}).`,
        };
      }

      if (!receipt) {
        return {
          isValid: false,
          status: 'PENDING',
          error: 'Transaction receipt not yet confirmed on-chain. Wait for block confirmation and retry synchronization.',
        };
      }

      if (receipt.status !== 1) {
        return {
          isValid: false,
          status: 'FAILED',
          error: `On-chain transaction ${params.txHash} failed/reverted (status=${receipt.status}).`,
        };
      }

      const targetTo = (receipt.to || tx?.to || '').toLowerCase();

      let matchedEvent: {
        tenderId: bigint;
        tenderNumber: string;
        title: string;
        estimatedBudgetPaise: bigint;
        bidClosingTime: bigint;
        creator: string;
        logIndex: number;
      } | null = null;

      for (const log of receipt.logs) {
        if (log.address.toLowerCase() !== contractAddress.toLowerCase()) continue;
        try {
          const parsed = contract.interface.parseLog({
            topics: [...log.topics],
            data: log.data,
          });
          if (parsed && parsed.name === 'TenderCreated') {
            matchedEvent = {
              tenderId: BigInt(parsed.args.tenderId ?? parsed.args[0]),
              tenderNumber: String(parsed.args.tenderNumber ?? parsed.args[1]),
              title: String(parsed.args.title ?? parsed.args[2]),
              estimatedBudgetPaise: BigInt(parsed.args.estimatedBudgetPaise ?? parsed.args[3]),
              bidClosingTime: BigInt(parsed.args.bidClosingTime ?? parsed.args[4]),
              creator: String(parsed.args.creator ?? parsed.args[5]),
              logIndex: typeof (log as any).index === 'number' ? (log as any).index : 0,
            };
            break;
          }
        } catch {
          // Ignore non-TenderCreated logs
        }
      }

      if (!matchedEvent) {
        if (!targetTo || targetTo !== contractAddress.toLowerCase()) {
          return {
            isValid: false,
            status: 'WRONG_CONTRACT',
            error: `Transaction target (${receipt.to || tx?.to || 'none'}) does not match deployed TenderManagement contract (${contractAddress}).`,
          };
        }
        return {
          isValid: false,
          status: 'INVALID',
          error: 'Confirmed transaction did not emit a valid TenderCreated event on TenderManagement.',
        };
      }

      if (
        params.expectedCreatorWallet &&
        matchedEvent.creator.toLowerCase() !== params.expectedCreatorWallet.toLowerCase()
      ) {
        return {
          isValid: false,
          status: 'INVALID',
          error: `On-chain creator (${matchedEvent.creator}) does not match expected wallet (${params.expectedCreatorWallet}).`,
        };
      }

      let openingDate = new Date();
      try {
        const block = await provider.getBlock(receipt.blockNumber);
        if (block && block.timestamp) {
          openingDate = new Date(Number(block.timestamp) * 1000);
        }
      } catch {
        // Fallback if block timestamp lookup fails
      }

      return {
        isValid: true,
        status: 'CONFIRMED',
        data: {
          txHash: params.txHash,
          chainId: Number(expectedChainId),
          network: networkName,
          contractAddress: contractAddress.toLowerCase(),
          onChainTenderId: matchedEvent.tenderId,
          tenderNumber: matchedEvent.tenderNumber,
          title: matchedEvent.title,
          estimatedBudgetPaise: matchedEvent.estimatedBudgetPaise,
          bidOpeningDate: openingDate,
          bidClosingDate: new Date(Number(matchedEvent.bidClosingTime) * 1000),
          creator: matchedEvent.creator,
          blockNumber: BigInt(receipt.blockNumber),
          eventLogIndex: matchedEvent.logIndex,
          gasUsed: BigInt(receipt.gasUsed ?? 0),
        },
      };
    } catch (err: any) {
      return {
        isValid: false,
        status: 'INVALID',
        error: `Ethereum receipt verification failed: ${err?.message || 'RPC error'}`,
      };
    }
  }

  /**
   * Verifies a TenderCreated transaction receipt on-chain and idempotently synchronizes
   * the authoritative on-chain tender data into PostgreSQL / storage.
   */
  async synchronizeTenderFromReceipt(params: {
    txHash: string;
    description?: string;
    category?: string;
    location?: string;
    departmentId?: string;
    createdById?: string | null;
    actorId?: string | null;
    actorRole?: string | null;
    auditIp?: string | null;
    expectedContractAddress?: string;
    contractOverride?: ethers.Contract;
    providerOverride?: ethers.Provider;
    expectedChainId?: bigint;
    networkName?: string;
  }): Promise<{
    isValid: boolean;
    error?: string;
    status?: string;
    alreadySynced?: boolean;
    tender?: any;
  }> {
    const verification = await this.verifyTenderCreationTransaction({
      txHash: params.txHash,
      expectedContractAddress: params.expectedContractAddress,
      contractOverride: params.contractOverride,
      providerOverride: params.providerOverride,
      expectedChainId: params.expectedChainId,
      networkName: params.networkName,
    });

    if (!verification.isValid || !verification.data) {
      return {
        isValid: false,
        status: verification.status,
        error: verification.error || 'Tender creation verification failed.',
      };
    }

    const ev = verification.data;
    const synced = await dbStore.upsertSyncedTender({
      onChainTenderId: ev.onChainTenderId,
      tenderNumber: ev.tenderNumber,
      title: ev.title,
      description: params.description,
      category: params.category,
      location: params.location,
      estimatedBudgetPaise: ev.estimatedBudgetPaise,
      bidOpeningDate: ev.bidOpeningDate,
      bidClosingDate: ev.bidClosingDate,
      blockchainTxHash: ev.txHash,
      chainId: ev.chainId,
      contractAddress: ev.contractAddress,
      blockchainNetwork: ev.network,
      blockNumber: ev.blockNumber,
      eventLogIndex: ev.eventLogIndex,
      gasUsed: ev.gasUsed,
      departmentId: params.departmentId,
      createdById: params.createdById,
      creatorWalletAddress: ev.creator,
      actorId: params.actorId,
      actorRole: params.actorRole,
      auditIp: params.auditIp,
    });

    return {
      isValid: true,
      status: 'SYNCED',
      alreadySynced: synced.alreadySynced,
      tender: synced.tender,
    };
  }

  /**
   * Read-only inspection of a wallet's live registration, blacklist, and role status
   * on the deployed BiddingSystem contract (does not sign or broadcast transactions).
   */
  async checkContractorEligibilityOnChain(
    walletAddress: string,
    overrides?: { provider?: ethers.Provider; biddingAddress?: string; biddingContract?: ethers.Contract }
  ): Promise<{
    biddingSystemAddress: string | null;
    isRegistered: boolean;
    isBlacklisted: boolean;
    registrationNumber: string;
    hasConflictingOfficialRole: boolean;
    rpcError?: string;
  }> {
    const provider = overrides?.provider || this.provider;
    const biddingAddress =
      overrides?.biddingAddress || getDeployedContractAddress('BiddingSystem');
    const contract =
      overrides?.biddingContract || getContractInstance('BiddingSystem', provider);

    if (!biddingAddress || !contract) {
      return {
        biddingSystemAddress: biddingAddress,
        isRegistered: false,
        isBlacklisted: false,
        registrationNumber: '',
        hasConflictingOfficialRole: false,
        rpcError: 'BiddingSystem deployment metadata unavailable.',
      };
    }

    try {
      const [record, adminRole, officerRole] = await Promise.all([
        contract.contractors(walletAddress),
        contract.ADMIN_ROLE(),
        contract.DEPARTMENT_OFFICER_ROLE(),
      ]);
      const [hasAdmin, hasOfficer] = await Promise.all([
        contract.hasRole(adminRole, walletAddress),
        contract.hasRole(officerRole, walletAddress),
      ]);
      return {
        biddingSystemAddress: biddingAddress,
        isRegistered: Boolean(record.isRegistered),
        isBlacklisted: Boolean(record.isBlacklisted),
        registrationNumber: String(record.registrationNumber || ''),
        hasConflictingOfficialRole: Boolean(hasAdmin || hasOfficer),
      };
    } catch (err: any) {
      return {
        biddingSystemAddress: biddingAddress,
        isRegistered: false,
        isBlacklisted: false,
        registrationNumber: '',
        hasConflictingOfficialRole: false,
        rpcError: err?.message || 'Unable to query BiddingSystem state.',
      };
    }
  }

  /**
   * Verifies a confirmed BiddingSystem.registerContractor transaction receipt,
   * ContractorRegistered event log, and authoritative contractors(wallet) on-chain state.
   */
  async verifyContractorRegistrationTransaction(params: {
    txHash: string;
    expectedWallet?: string;
    expectedChainId?: bigint;
    providerOverride?: ethers.Provider;
    contractOverride?: ethers.Contract;
    expectedContractAddress?: string;
  }): Promise<{
    isValid: boolean;
    error?: string;
    data?: {
      txHash: string;
      walletAddress: string;
      registrationNumber: string;
      contractAddress: string;
      blockNumber: bigint;
      gasUsed: bigint;
      chainId: number;
    };
  }> {
    if (!params.txHash || !/^0x[0-9a-fA-F]{64}$/.test(params.txHash)) {
      return { isValid: false, error: 'Invalid 32-byte Ethereum transaction hash.' };
    }

    const provider = params.providerOverride || this.provider;
    const expectedChainId = this.getExpectedChainId(params.expectedChainId);
    const contractAddress =
      params.expectedContractAddress || getDeployedContractAddress('BiddingSystem');
    const contract =
      params.contractOverride || getContractInstance('BiddingSystem', provider);

    if (!contractAddress || !contract) {
      return {
        isValid: false,
        error: 'BiddingSystem deployment metadata unavailable for on-chain verification.',
      };
    }

    try {
      const [network, tx, receipt] = await Promise.all([
        provider.getNetwork(),
        provider.getTransaction(params.txHash),
        provider.getTransactionReceipt(params.txHash),
      ]);

      if (network.chainId !== expectedChainId) {
        return {
          isValid: false,
          error: `Wrong network: RPC reports chainId ${network.chainId.toString()}, expected ${expectedChainId.toString()}.`,
        };
      }
      if (tx && tx.chainId !== undefined && tx.chainId !== 0n && tx.chainId !== expectedChainId) {
        return {
          isValid: false,
          error: `Transaction chainId (${tx.chainId.toString()}) does not match expected (${expectedChainId.toString()}).`,
        };
      }
      if (!receipt) {
        return { isValid: false, error: 'Transaction receipt not yet confirmed on-chain.' };
      }
      if (receipt.status !== 1) {
        return { isValid: false, error: `Transaction ${params.txHash} failed/reverted (status=${receipt.status}).` };
      }

      let matchedWallet: string | null = null;
      let matchedRegNumber: string | null = null;

      for (const log of receipt.logs) {
        if (log.address.toLowerCase() !== contractAddress.toLowerCase()) continue;
        try {
          const parsed = contract.interface.parseLog({
            topics: [...log.topics],
            data: log.data,
          });
          if (parsed && parsed.name === 'ContractorRegistered') {
            matchedWallet = ethers.getAddress(String(parsed.args.contractor ?? parsed.args[0]));
            matchedRegNumber = String(parsed.args.registrationNumber ?? parsed.args[1]);
            break;
          }
        } catch {
          // ignore
        }
      }

      if (!matchedWallet || !matchedRegNumber) {
        const targetTo = (receipt.to || tx?.to || '').toLowerCase();
        if (!targetTo || targetTo !== contractAddress.toLowerCase()) {
          return {
            isValid: false,
            error: `Transaction target (${receipt.to || tx?.to || 'none'}) does not match BiddingSystem (${contractAddress}).`,
          };
        }
        return {
          isValid: false,
          error: 'Transaction receipt did not emit ContractorRegistered event on BiddingSystem.',
        };
      }

      if (
        params.expectedWallet &&
        matchedWallet.toLowerCase() !== params.expectedWallet.toLowerCase()
      ) {
        return {
          isValid: false,
          error: `Event contractor (${matchedWallet}) does not match expected wallet (${params.expectedWallet}).`,
        };
      }

      const onChainState = await contract.contractors(matchedWallet);
      if (!onChainState.isRegistered || onChainState.isBlacklisted) {
        return {
          isValid: false,
          error: 'On-chain BiddingSystem state confirms contractor is not registered or is blacklisted.',
        };
      }

      return {
        isValid: true,
        data: {
          txHash: params.txHash,
          walletAddress: matchedWallet,
          registrationNumber: matchedRegNumber,
          contractAddress: contractAddress.toLowerCase(),
          blockNumber: BigInt(receipt.blockNumber),
          gasUsed: BigInt(receipt.gasUsed ?? 0),
          chainId: Number(expectedChainId),
        },
      };
    } catch (err: any) {
      return {
        isValid: false,
        error: `BiddingSystem contractor verification failed: ${err?.message || 'RPC error'}`,
      };
    }
  }

  /**
   * Verifies a confirmed BiddingSystem commit or reveal transaction receipt,
   * emitted event (BidCommitmentSubmitted / BidRevealed), sender & bidder match,
   * and authoritative on-chain contractor eligibility.
   */
  async verifyBidTransaction(params: {
    txHash: string;
    expectedEvent: 'BidCommitmentSubmitted' | 'BidRevealed';
    expectedWallet: string;
    expectedOnChainTenderId?: bigint;
    expectedCommitmentHash?: string;
    expectedBidAmountPaise?: bigint;
    expectedChainId?: bigint;
    providerOverride?: ethers.Provider;
    contractOverride?: ethers.Contract;
    expectedContractAddress?: string;
  }): Promise<{
    isValid: boolean;
    error?: string;
    data?: {
      txHash: string;
      walletAddress: string;
      tenderId: bigint;
      contractAddress: string;
      blockNumber: bigint;
      gasUsed: bigint;
      chainId: number;
    };
  }> {
    if (!params.txHash || !/^0x[0-9a-fA-F]{64}$/.test(params.txHash)) {
      return { isValid: false, error: 'Invalid 32-byte Ethereum transaction hash.' };
    }
    if (!ethers.isAddress(params.expectedWallet)) {
      return { isValid: false, error: 'Valid expected contractor wallet address is required.' };
    }

    const priorTx = await dbStore.findBlockchainTx(params.txHash);
    if (priorTx) {
      return {
        isValid: false,
        error: `Transaction replay rejected: ${params.txHash} has already been consumed.`,
      };
    }

    const provider = params.providerOverride || this.provider;
    const expectedChainId = this.getExpectedChainId(params.expectedChainId);
    const contractAddress =
      params.expectedContractAddress || getDeployedContractAddress('BiddingSystem');
    const contract =
      params.contractOverride || getContractInstance('BiddingSystem', provider);

    if (!contractAddress || !contract) {
      return {
        isValid: false,
        error: 'BiddingSystem deployment metadata unavailable for on-chain verification.',
      };
    }

    try {
      const [network, tx, receipt] = await Promise.all([
        provider.getNetwork(),
        provider.getTransaction(params.txHash),
        provider.getTransactionReceipt(params.txHash),
      ]);

      if (network.chainId !== expectedChainId) {
        return {
          isValid: false,
          error: `Wrong network: RPC reports chainId ${network.chainId.toString()}, expected Sepolia (${expectedChainId.toString()}).`,
        };
      }
      if (tx && tx.chainId !== undefined && tx.chainId !== 0n && tx.chainId !== expectedChainId) {
        return {
          isValid: false,
          error: `Transaction chainId (${tx.chainId.toString()}) does not match expected Sepolia (${expectedChainId.toString()}).`,
        };
      }
      if (!receipt) {
        return { isValid: false, error: 'Transaction receipt not yet confirmed on Sepolia.' };
      }
      if (receipt.status !== 1) {
        return { isValid: false, error: `Transaction ${params.txHash} reverted on-chain (status=${receipt.status}).` };
      }

      const targetTo = (receipt.to || tx?.to || '').toLowerCase();
      if (!targetTo || targetTo !== contractAddress.toLowerCase()) {
        return {
          isValid: false,
          error: `Transaction destination (${receipt.to || tx?.to || 'none'}) does not match deployed BiddingSystem (${contractAddress}).`,
        };
      }

      const sender = (tx?.from || receipt.from || '').toLowerCase();
      if (sender && sender !== params.expectedWallet.toLowerCase()) {
        return {
          isValid: false,
          error: `Wrong MetaMask signer (${tx?.from || receipt.from}): expected registered contractor wallet ${params.expectedWallet}.`,
        };
      }

      let matchedTenderId: bigint | null = null;
      let matchedContractor: string | null = null;

      for (const log of receipt.logs) {
        if (log.address.toLowerCase() !== contractAddress.toLowerCase()) continue;
        try {
          const parsed = contract.interface.parseLog({
            topics: [...log.topics],
            data: log.data,
          });
          if (parsed && parsed.name === params.expectedEvent) {
            const evTenderId = BigInt(parsed.args.tenderId ?? parsed.args[0]);
            const evContractor = ethers.getAddress(String(parsed.args.contractor ?? parsed.args[1]));
            if (evContractor.toLowerCase() !== params.expectedWallet.toLowerCase()) {
              return {
                isValid: false,
                error: `On-chain ${params.expectedEvent} contractor (${evContractor}) does not match expected wallet (${params.expectedWallet}).`,
              };
            }
            if (
              params.expectedOnChainTenderId !== undefined &&
              evTenderId !== params.expectedOnChainTenderId
            ) {
              return {
                isValid: false,
                error: `On-chain ${params.expectedEvent} tenderId (${evTenderId.toString()}) does not match expected tender (${params.expectedOnChainTenderId.toString()}).`,
              };
            }
            if (params.expectedEvent === 'BidCommitmentSubmitted' && params.expectedCommitmentHash) {
              const evHash = String(parsed.args.commitmentHash ?? parsed.args[2]);
              if (evHash.toLowerCase() !== params.expectedCommitmentHash.toLowerCase()) {
                return {
                  isValid: false,
                  error: 'On-chain commitmentHash does not match submitted sealed bid commitment.',
                };
              }
            }
            if (params.expectedEvent === 'BidRevealed' && params.expectedBidAmountPaise !== undefined) {
              const evAmount = BigInt(parsed.args.amountPaise ?? parsed.args[2]);
              if (evAmount !== params.expectedBidAmountPaise) {
                return {
                  isValid: false,
                  error: `On-chain revealed amount (${evAmount.toString()}) does not match submitted amount (${params.expectedBidAmountPaise.toString()}).`,
                };
              }
            }
            matchedTenderId = evTenderId;
            matchedContractor = evContractor;
            break;
          }
        } catch {
          // Ignore unrelated log entries
        }
      }

      if (matchedTenderId === null || !matchedContractor) {
        return {
          isValid: false,
          error: `Transaction receipt did not emit ${params.expectedEvent} on BiddingSystem (${contractAddress}).`,
        };
      }

      const onChainContractor = await contract.contractors(matchedContractor);
      if (!onChainContractor.isRegistered) {
        return {
          isValid: false,
          error: `Contractor wallet ${matchedContractor} is not registered on Sepolia BiddingSystem (${contractAddress}).`,
        };
      }
      if (onChainContractor.isBlacklisted) {
        return {
          isValid: false,
          error: `Contractor wallet ${matchedContractor} is blacklisted on Sepolia BiddingSystem.`,
        };
      }

      return {
        isValid: true,
        data: {
          txHash: params.txHash,
          walletAddress: matchedContractor,
          tenderId: matchedTenderId,
          contractAddress: contractAddress.toLowerCase(),
          blockNumber: BigInt(receipt.blockNumber),
          gasUsed: BigInt(receipt.gasUsed ?? 0),
          chainId: Number(expectedChainId),
        },
      };
    } catch (err: any) {
      return {
        isValid: false,
        error: `Sepolia BiddingSystem verification failed: ${err?.message || 'RPC error'}`,
      };
    }
  }

  /**
   * Queries authoritative read-only TenderManagement closure state on Sepolia
   * (status + bidClosingTime + latest block.timestamp). Never uses DB status alone.
   */
  async getTenderOnChainClosureState(
    onChainTenderId: bigint | number | string,
    overrides?: {
      provider?: ethers.Provider;
      tenderAddress?: string;
      tenderContract?: ethers.Contract;
      expectedChainId?: bigint;
    }
  ): Promise<{
    available: boolean;
    onChainStatus: 'DRAFT' | 'PUBLISHED' | 'EVALUATION' | 'AWARDED' | 'CLOSED' | 'CANCELLED' | 'UNKNOWN';
    bidClosingTime: number | null;
    currentBlockTimestamp: number | null;
    secondsRemaining: number | null;
    deadlineReached: boolean;
    canCloseOnChain: boolean;
    canRevealOnChain: boolean;
    closureConfirmedOnChain: boolean;
    tenderAddress: string | null;
    rpcError?: string | null;
  }> {
    const provider = overrides?.provider || this.provider;
    const tenderAddress = overrides?.tenderAddress || getDeployedContractAddress('TenderManagement');
    const contract = overrides?.tenderContract || getContractInstance('TenderManagement', provider);
    const expectedChainId = this.getExpectedChainId(overrides?.expectedChainId);

    if (!tenderAddress || !contract) {
      return {
        available: false,
        onChainStatus: 'UNKNOWN',
        bidClosingTime: null,
        currentBlockTimestamp: null,
        secondsRemaining: null,
        deadlineReached: false,
        canCloseOnChain: false,
        canRevealOnChain: false,
        closureConfirmedOnChain: false,
        tenderAddress: tenderAddress || null,
        rpcError: 'TenderManagement deployment configuration missing.',
      };
    }

    try {
      const [network, latestBlock, t] = await Promise.all([
        provider.getNetwork(),
        provider.getBlock('latest'),
        contract.getTender(BigInt(onChainTenderId)),
      ]);

      if (network.chainId !== expectedChainId) {
        return {
          available: false,
          onChainStatus: 'UNKNOWN',
          bidClosingTime: null,
          currentBlockTimestamp: null,
          secondsRemaining: null,
          deadlineReached: false,
          canCloseOnChain: false,
          canRevealOnChain: false,
          closureConfirmedOnChain: false,
          tenderAddress,
          rpcError: `Wrong RPC chainId ${network.chainId.toString()}; expected Sepolia ${expectedChainId.toString()}.`,
        };
      }

      const statusNames = ['DRAFT', 'PUBLISHED', 'EVALUATION', 'AWARDED', 'CLOSED', 'CANCELLED'] as const;
      const statusIdx = Number(t.status);
      const onChainStatus = statusNames[statusIdx] || 'UNKNOWN';
      const bidClosingTime = Number(t.bidClosingTime);
      const currentBlockTimestamp = latestBlock?.timestamp !== undefined ? Number(latestBlock.timestamp) : Math.floor(Date.now() / 1000);
      const secondsRemaining = Math.max(0, bidClosingTime - currentBlockTimestamp);
      const deadlineReached = currentBlockTimestamp >= bidClosingTime;
      const closureConfirmedOnChain =
        onChainStatus === 'EVALUATION' ||
        onChainStatus === 'AWARDED' ||
        onChainStatus === 'CLOSED';
      const canCloseOnChain = onChainStatus === 'PUBLISHED' && deadlineReached;
      const canRevealOnChain =
        onChainStatus === 'EVALUATION' ||
        (onChainStatus === 'PUBLISHED' && deadlineReached);

      return {
        available: true,
        onChainStatus,
        bidClosingTime,
        currentBlockTimestamp,
        secondsRemaining,
        deadlineReached,
        canCloseOnChain,
        canRevealOnChain,
        closureConfirmedOnChain,
        tenderAddress,
        rpcError: null,
      };
    } catch (err: any) {
      return {
        available: false,
        onChainStatus: 'UNKNOWN',
        bidClosingTime: null,
        currentBlockTimestamp: null,
        secondsRemaining: null,
        deadlineReached: false,
        canCloseOnChain: false,
        canRevealOnChain: false,
        closureConfirmedOnChain: false,
        tenderAddress,
        rpcError: err?.message || 'Unable to query TenderManagement state on Sepolia.',
      };
    }
  }

  /**
   * Verifies an on-chain TenderManagement.closeTender transaction receipt, TenderClosed event,
   * and authoritative on-chain EVALUATION state before transitioning PostgreSQL.
   */
  async verifyTenderClosedTransaction(params: {
    txHash: string;
    expectedOnChainTenderId: bigint | number | string;
    signerWallet?: string | null;
    expectedChainId?: bigint;
    providerOverride?: ethers.Provider;
    contractOverride?: ethers.Contract;
    expectedContractAddress?: string;
    skipReplayCheck?: boolean;
  }): Promise<{
    isValid: boolean;
    status: 'CONFIRMED' | 'PENDING' | 'REVERTED' | 'INVALID';
    error?: string;
    data?: {
      txHash: string;
      contractAddress: string;
      tenderId: bigint;
      closedAt: Date;
      blockNumber: bigint;
      gasUsed: bigint;
    };
  }> {
    if (!params.txHash || !/^0x[0-9a-fA-F]{64}$/.test(params.txHash)) {
      return { isValid: false, status: 'INVALID', error: 'Invalid 32-byte Ethereum transaction hash.' };
    }

    if (!params.skipReplayCheck) {
      const priorTx = await dbStore.findBlockchainTx(params.txHash);
      if (priorTx) {
        return {
          isValid: false,
          status: 'INVALID',
          error: `Transaction replay rejected: ${params.txHash} has already been recorded.`,
        };
      }
    }

    const provider = params.providerOverride || this.provider;
    const expectedChainId = this.getExpectedChainId(params.expectedChainId);
    const contractAddress =
      params.expectedContractAddress || getDeployedContractAddress('TenderManagement');
    const contract =
      params.contractOverride || getContractInstance('TenderManagement', provider);

    if (!contractAddress || !contract) {
      return {
        isValid: false,
        status: 'INVALID',
        error: 'TenderManagement deployment configuration unavailable on Sepolia.',
      };
    }

    const expectedTid = BigInt(params.expectedOnChainTenderId);

    try {
      const [network, tx, receipt] = await Promise.all([
        provider.getNetwork(),
        provider.getTransaction(params.txHash),
        provider.getTransactionReceipt(params.txHash),
      ]);

      if (network.chainId !== expectedChainId) {
        return {
          isValid: false,
          status: 'INVALID',
          error: `Wrong network: RPC reports chainId ${network.chainId.toString()}, expected Sepolia ${expectedChainId.toString()}.`,
        };
      }
      if (tx && tx.chainId !== undefined && tx.chainId !== 0n && tx.chainId !== expectedChainId) {
        return {
          isValid: false,
          status: 'INVALID',
          error: `Transaction chainId (${tx.chainId.toString()}) does not match Sepolia (${expectedChainId.toString()}).`,
        };
      }
      if (!receipt) {
        return {
          isValid: false,
          status: 'PENDING',
          error: 'Close Bidding transaction is still pending on Sepolia. Bidding remains open until confirmation.',
        };
      }
      if (receipt.status !== 1) {
        return {
          isValid: false,
          status: 'REVERTED',
          error: `Close Bidding transaction reverted on-chain (status=${receipt.status}).`,
        };
      }

      const targetTo = (receipt.to || tx?.to || '').toLowerCase();
      if (!targetTo || targetTo !== contractAddress.toLowerCase()) {
        return {
          isValid: false,
          status: 'INVALID',
          error: `Transaction destination (${receipt.to || tx?.to || 'none'}) does not match TenderManagement (${contractAddress}).`,
        };
      }

      const sender = (tx?.from || receipt.from || '').toLowerCase();
      if (params.signerWallet && sender && sender !== params.signerWallet.toLowerCase()) {
        return {
          isValid: false,
          status: 'INVALID',
          error: `Transaction sender (${tx?.from || receipt.from}) does not match authenticated Department Officer wallet (${params.signerWallet}).`,
        };
      }

      let closedTimestamp: bigint | null = null;
      for (const log of receipt.logs) {
        if (log.address.toLowerCase() !== contractAddress.toLowerCase()) continue;
        try {
          const parsed = contract.interface.parseLog({
            topics: [...log.topics],
            data: log.data,
          });
          if (parsed && parsed.name === 'TenderClosed') {
            const evTid = BigInt(parsed.args.tenderId ?? parsed.args[0]);
            if (evTid !== expectedTid) {
              return {
                isValid: false,
                status: 'INVALID',
                error: `TenderClosed event tenderId (${evTid.toString()}) does not match expected tender (${expectedTid.toString()}).`,
              };
            }
            closedTimestamp = BigInt(parsed.args.timestamp ?? parsed.args[1]);
            break;
          }
        } catch {
          // Ignore unrelated log entries
        }
      }

      if (closedTimestamp === null) {
        return {
          isValid: false,
          status: 'INVALID',
          error: `Confirmed transaction ${params.txHash} did not emit TenderClosed event for tender #${expectedTid.toString()}.`,
        };
      }

      const onChainTender = await contract.getTender(expectedTid);
      if (Number(onChainTender.status) < 2 || Number(onChainTender.status) === 5) {
        return {
          isValid: false,
          status: 'INVALID',
          error: `On-chain TenderManagement state is not EVALUATION/closed (status=${Number(onChainTender.status)}).`,
        };
      }

      return {
        isValid: true,
        status: 'CONFIRMED',
        data: {
          txHash: params.txHash,
          contractAddress: contractAddress.toLowerCase(),
          tenderId: expectedTid,
          closedAt: new Date(Number(closedTimestamp) * 1000),
          blockNumber: BigInt(receipt.blockNumber),
          gasUsed: BigInt(receipt.gasUsed ?? 0),
        },
      };
    } catch (err: any) {
      return {
        isValid: false,
        status: 'INVALID',
        error: `Sepolia TenderClosed verification failed: ${err?.message || 'RPC error'}`,
      };
    }
  }

  /**
   * Read-only Sepolia FundManagement + MilestoneManagement check for whether a milestone
   * already has an on-chain payment request (`milestoneToPayment(onChainMilestoneId) > 0`).
   */
  async getMilestoneOnChainPaymentState(
    onChainMilestoneId: bigint | number | string,
    overrides?: {
      provider?: ethers.Provider;
      fundAddress?: string;
      fundContract?: ethers.Contract;
      milestoneContract?: ethers.Contract;
      expectedChainId?: bigint;
    }
  ): Promise<{
    available: boolean;
    exists: boolean;
    chainId: number;
    fundAddress: string | null;
    onChainMilestoneId: string;
    onChainPaymentId: string | null;
    onChainProjectId: string | null;
    amountPaise: string | null;
    contractor: string | null;
    requestedBy: string | null;
    state: 'REQUESTED' | 'PARTIALLY_APPROVED' | 'APPROVED' | 'SETTLED' | 'REJECTED' | null;
    approvalCount: number;
    externalBankReference: string | null;
    requestedAt: number | null;
    milestoneState: string | null;
    budgetAllocatedOnChain: boolean | null;
    error?: string | null;
  }> {
    const provider = overrides?.provider || this.provider;
    const fundAddress = overrides?.fundAddress || getDeployedContractAddress('FundManagement');
    const fundContract = overrides?.fundContract || getContractInstance('FundManagement', provider);
    const milestoneContract = overrides?.milestoneContract || getContractInstance('MilestoneManagement', provider);
    const expectedChainId = this.getExpectedChainId(overrides?.expectedChainId);
    const numericMsId = BigInt(onChainMilestoneId);

    if (!fundAddress || !fundContract) {
      return {
        available: false,
        exists: false,
        chainId: Number(expectedChainId),
        fundAddress: fundAddress || null,
        onChainMilestoneId: numericMsId.toString(),
        onChainPaymentId: null,
        onChainProjectId: null,
        amountPaise: null,
        contractor: null,
        requestedBy: null,
        state: null,
        approvalCount: 0,
        externalBankReference: null,
        requestedAt: null,
        milestoneState: null,
        budgetAllocatedOnChain: null,
        error: 'FundManagement deployment configuration missing.',
      };
    }

    try {
      const network = await provider.getNetwork();
      if (network.chainId !== expectedChainId) {
        return {
          available: false,
          exists: false,
          chainId: Number(expectedChainId),
          fundAddress,
          onChainMilestoneId: numericMsId.toString(),
          onChainPaymentId: null,
          onChainProjectId: null,
          amountPaise: null,
          contractor: null,
          requestedBy: null,
          state: null,
          approvalCount: 0,
          externalBankReference: null,
          requestedAt: null,
          milestoneState: null,
          budgetAllocatedOnChain: null,
          error: `Wrong RPC chainId ${network.chainId.toString()}; expected Sepolia ${expectedChainId.toString()}.`,
        };
      }

      const [pidRaw, msRec] = await Promise.all([
        fundContract.milestoneToPayment(numericMsId),
        milestoneContract ? milestoneContract.getMilestone(numericMsId).catch(() => null) : Promise.resolve(null),
      ]);

      const msStateNames = ['PENDING', 'SUBMITTED', 'INSPECTED_PASSED', 'INSPECTED_FAILED', 'APPROVED', 'REJECTED', 'SETTLED'];
      const milestoneState =
        msRec && BigInt(msRec.id || 0) > 0n ? msStateNames[Number(msRec.state)] || null : null;

      let budgetAllocatedOnChain: boolean | null = null;
      if (msRec && BigInt(msRec.projectId || 0) > 0n) {
        try {
          const budgetRec = await fundContract.projectBudgets(BigInt(msRec.projectId));
          budgetAllocatedOnChain = Boolean(budgetRec?.isAllocated);
        } catch {
          budgetAllocatedOnChain = null;
        }
      }

      const pid = BigInt(pidRaw || 0n);
      if (pid === 0n) {
        return {
          available: true,
          exists: false,
          chainId: Number(expectedChainId),
          fundAddress: fundAddress.toLowerCase(),
          onChainMilestoneId: numericMsId.toString(),
          onChainPaymentId: null,
          onChainProjectId: msRec && BigInt(msRec.projectId || 0) > 0n ? BigInt(msRec.projectId).toString() : null,
          amountPaise: null,
          contractor: null,
          requestedBy: null,
          state: null,
          approvalCount: 0,
          externalBankReference: null,
          requestedAt: null,
          milestoneState,
          budgetAllocatedOnChain,
          error: null,
        };
      }

      const p = await fundContract.payments(pid);
      const stateMap: Record<number, 'REQUESTED' | 'PARTIALLY_APPROVED' | 'APPROVED' | 'SETTLED' | 'REJECTED'> = {
        0: 'REQUESTED',
        1: 'APPROVED',
        2: 'SETTLED',
        3: 'REJECTED',
        4: 'PARTIALLY_APPROVED',
      };

      const projectIdStr = BigInt(p.projectId || 0n).toString();
      if (budgetAllocatedOnChain === null && BigInt(p.projectId || 0n) > 0n) {
        try {
          const budgetRec = await fundContract.projectBudgets(BigInt(p.projectId));
          budgetAllocatedOnChain = Boolean(budgetRec?.isAllocated);
        } catch {
          budgetAllocatedOnChain = null;
        }
      }

      return {
        available: true,
        exists: true,
        chainId: Number(expectedChainId),
        fundAddress: fundAddress.toLowerCase(),
        onChainMilestoneId: BigInt(p.milestoneId ?? numericMsId).toString(),
        onChainPaymentId: pid.toString(),
        onChainProjectId: projectIdStr,
        amountPaise: BigInt(p.amountPaise || 0n).toString(),
        contractor: p.contractor ? ethers.getAddress(String(p.contractor)) : null,
        requestedBy: p.requestedBy ? ethers.getAddress(String(p.requestedBy)) : null,
        state: stateMap[Number(p.state)] || 'REQUESTED',
        approvalCount: Number(p.approvalCount ?? 0),
        externalBankReference: p.externalBankReference ? String(p.externalBankReference) : null,
        requestedAt: p.requestedAt ? Number(p.requestedAt) : null,
        milestoneState,
        budgetAllocatedOnChain,
        error: null,
      };
    } catch (err: any) {
      return {
        available: false,
        exists: false,
        chainId: Number(expectedChainId),
        fundAddress: fundAddress || null,
        onChainMilestoneId: numericMsId.toString(),
        onChainPaymentId: null,
        onChainProjectId: null,
        amountPaise: null,
        contractor: null,
        requestedBy: null,
        state: null,
        approvalCount: 0,
        externalBankReference: null,
        requestedAt: null,
        milestoneState: null,
        budgetAllocatedOnChain: null,
        error: `Sepolia FundManagement payment check failed: ${err?.message || 'RPC error'}`,
      };
    }
  }

  /**
   * Verifies a confirmed FundManagement.requestPayment receipt (direct or EIP-7702 delegated)
   * and decodes the exact PaymentRequested event parameters scoped to chainId + contractAddress.
   */
  async verifyPaymentRequestedTransaction(params: {
    txHash: string;
    expectedOnChainProjectId?: bigint | number | string | null;
    expectedOnChainMilestoneId?: bigint | number | string | null;
    expectedContractorWallet?: string | null;
    expectedAmountPaise?: bigint;
    signerAddress: string | null | undefined;
    overrides?: VerificationOverrides;
  }): Promise<{
    isValid: boolean;
    error?: string;
    blockNumber?: number;
    gasUsed?: string;
    chainId?: number;
    contractAddress?: string;
    onChainPaymentId?: bigint;
    emittedProjectId?: bigint;
    emittedMilestoneId?: bigint;
    emittedAmountPaise?: bigint;
    emittedContractor?: string;
  }> {
    const baseline = await this.verifyConfirmedContractReceipt({
      txHash: params.txHash,
      contractName: 'FundManagement',
      signerWallet: params.signerAddress,
      overrides: params.overrides,
    });

    if (!baseline.isValid || !baseline.receipt || !baseline.contract || !baseline.contractAddress) {
      return { isValid: false, error: baseline.error };
    }

    const expectedChainId = Number(this.getExpectedChainId(params.overrides?.expectedChainId));
    const expectedProjId =
      params.expectedOnChainProjectId !== undefined &&
      params.expectedOnChainProjectId !== null &&
      params.expectedOnChainProjectId !== ''
        ? BigInt(params.expectedOnChainProjectId)
        : null;
    const expectedMsId =
      params.expectedOnChainMilestoneId !== undefined &&
      params.expectedOnChainMilestoneId !== null &&
      params.expectedOnChainMilestoneId !== ''
        ? BigInt(params.expectedOnChainMilestoneId)
        : null;

    let mismatchReason: string | null = null;
    let matched: {
      paymentId: bigint;
      projectId: bigint;
      milestoneId: bigint;
      amountPaise: bigint;
      contractor: string;
    } | null = null;

    for (const log of baseline.receipt.logs) {
      if (log.address.toLowerCase() !== baseline.contractAddress.toLowerCase()) continue;
      try {
        const parsed = baseline.contract.interface.parseLog({
          topics: [...log.topics],
          data: log.data,
        });
        if (parsed && parsed.name === 'PaymentRequested') {
          const paymentId = BigInt(parsed.args.paymentId ?? parsed.args[0]);
          const projectId = BigInt(parsed.args.projectId ?? parsed.args[1]);
          const milestoneId = BigInt(parsed.args.milestoneId ?? parsed.args[2]);
          const amountPaise = BigInt(parsed.args.amountPaise ?? parsed.args[3]);
          const contractor = ethers.getAddress(String(parsed.args.contractor ?? parsed.args[4]));

          if (expectedMsId !== null && milestoneId !== expectedMsId) {
            mismatchReason = `PaymentRequested milestoneId (${milestoneId.toString()}) does not match expected milestone (${expectedMsId.toString()}).`;
            continue;
          }
          if (expectedProjId !== null && projectId !== expectedProjId) {
            mismatchReason = `PaymentRequested projectId (${projectId.toString()}) does not match expected project (${expectedProjId.toString()}).`;
            continue;
          }
          if (
            params.expectedContractorWallet &&
            contractor.toLowerCase() !== params.expectedContractorWallet.toLowerCase()
          ) {
            mismatchReason = `PaymentRequested contractor (${contractor}) does not match expected contractor wallet (${params.expectedContractorWallet}).`;
            continue;
          }
          if (params.expectedAmountPaise !== undefined && amountPaise !== params.expectedAmountPaise) {
            mismatchReason = `PaymentRequested amountPaise (${amountPaise.toString()}) does not match milestone allocation (${params.expectedAmountPaise.toString()}).`;
            continue;
          }

          matched = { paymentId, projectId, milestoneId, amountPaise, contractor };
          break;
        }
      } catch {
        // Ignore unrelated log entries
      }
    }

    if (!matched) {
      return {
        isValid: false,
        error:
          mismatchReason ||
          `Confirmed receipt did not emit a matching PaymentRequested event on FundManagement (${baseline.contractAddress}).`,
      };
    }

    return {
      isValid: true,
      blockNumber: baseline.receipt.blockNumber,
      gasUsed: baseline.receipt.gasUsed.toString(),
      chainId: expectedChainId,
      contractAddress: baseline.contractAddress.toLowerCase(),
      onChainPaymentId: matched.paymentId,
      emittedProjectId: matched.projectId,
      emittedMilestoneId: matched.milestoneId,
      emittedAmountPaise: matched.amountPaise,
      emittedContractor: matched.contractor,
    };
  }

  /**
   * Locates the original PaymentRequested transaction hash for an existing on-chain paymentId
   * using binary timestamp search + <= 10-block getLogs window (Alchemy free-tier safe).
   */
  async findPaymentRequestedTxForOnChainPayment(params: {
    onChainPaymentId: bigint | number | string;
    requestedAtTimestamp: number;
    overrides?: {
      provider?: ethers.Provider;
      fundAddress?: string;
      fundContract?: ethers.Contract;
    };
  }): Promise<{ txHash: string; blockNumber: number } | null> {
    const provider = params.overrides?.provider || this.provider;
    const fundAddress = params.overrides?.fundAddress || getDeployedContractAddress('FundManagement');
    const fundContract = params.overrides?.fundContract || getContractInstance('FundManagement', provider);
    if (!fundAddress || !fundContract) return null;

    const paymentIdBig = BigInt(params.onChainPaymentId);
    const targetTs = Number(params.requestedAtTimestamp);
    if (!Number.isFinite(targetTs) || targetTs <= 0) return null;

    const latestBlockNum = await provider.getBlockNumber();
    const latestBlock = await provider.getBlock(latestBlockNum);
    if (!latestBlock) return null;

    // Estimate search lower bound (~12s Sepolia block time + generous margin)
    const approxSecondsAgo = Math.max(0, Number(latestBlock.timestamp) - targetTs);
    const approxBlocksAgo = Math.ceil(approxSecondsAgo / 10) + 500;
    let low = Math.max(0, latestBlockNum - Math.max(2000, approxBlocksAgo));
    let high = latestBlockNum;

    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      const blk = await provider.getBlock(mid);
      if (!blk) break;
      if (Number(blk.timestamp) < targetTs) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }

    const fromBlock = Math.max(0, low - 4);
    const toBlock = Math.min(latestBlockNum, fromBlock + 9); // <= 10 blocks total
    const filter = fundContract.filters.PaymentRequested(paymentIdBig);
    const logs = await fundContract.queryFilter(filter, fromBlock, toBlock);
    if (!logs || logs.length === 0) return null;

    return {
      txHash: logs[0].transactionHash,
      blockNumber: logs[0].blockNumber,
    };
  }
}

export const blockchainSyncService = new BlockchainSyncService();
