import { ethers } from 'ethers';
import { getBlockchainProvider, getContractInstance, getDeployedContractAddress } from '../config/blockchain';
import { dbStore } from '../db/prisma';
import { SEPOLIA_CHAIN_ID_BIGINT } from '@tendertrace/shared';

export interface VerificationOverrides {
  provider?: ethers.Provider;
  fundAddress?: string;
  fundContract?: ethers.Contract;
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

    const contractAddress = params.overrides?.fundAddress && params.contractName === 'FundManagement'
      ? params.overrides.fundAddress
      : getDeployedContractAddress(params.contractName);

    const contract = params.overrides?.fundContract && params.contractName === 'FundManagement'
      ? params.overrides.fundContract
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

      const targetTo = (receipt.to || tx?.to || '').toLowerCase();
      if (!targetTo || targetTo !== contractAddress.toLowerCase()) {
        return {
          isValid: false,
          error: `Transaction destination (${receipt.to || tx?.to || 'none'}) does not match ${params.contractName} (${contractAddress}).`,
        };
      }

      const actualSender = (receipt.from || tx?.from || '').toLowerCase();
      if (!actualSender || actualSender !== params.signerWallet.toLowerCase()) {
        return {
          isValid: false,
          error: `Transaction sender (${receipt.from || tx?.from || 'unknown'}) does not match authenticated user wallet (${params.signerWallet}).`,
        };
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
}

export const blockchainSyncService = new BlockchainSyncService();
