import { ethers } from 'ethers';
import { SEPOLIA_CHAIN_ID, SEPOLIA_CHAIN_ID_BIGINT } from '@tendertrace/shared';
import { getBlockchainProvider, getContractInstance, getDeployedContractAddress } from '../config/blockchain';
import { dbStore } from '../db/prisma';
import { blockchainSyncService } from './blockchainSyncService';

export interface TenderIndexerOptions {
  provider?: ethers.Provider;
  contract?: ethers.Contract;
  contractAddress?: string;
  chainId?: number;
  network?: string;
  maxBlockRange?: number;
  confirmations?: number;
  pollIntervalMs?: number;
}

export interface IndexerSyncSummary {
  reconciledCount: number;
  eventsProcessed: number;
  alreadySyncedCount: number;
  lastProcessedBlock: string | null;
  errors: string[];
}

export class TenderBlockchainIndexer {
  private providerOverride?: ethers.Provider;
  private contractOverride?: ethers.Contract;
  private contractAddressOverride?: string;
  private chainId: number;
  private network: string;
  private maxBlockRange: number;
  private confirmations: number;
  private pollIntervalMs: number;
  private timer: NodeJS.Timeout | null = null;
  private isRunning = false;
  private lastSyncSummary: IndexerSyncSummary | null = null;

  constructor(options: TenderIndexerOptions = {}) {
    this.providerOverride = options.provider;
    this.contractOverride = options.contract;
    this.contractAddressOverride = options.contractAddress;
    this.chainId = options.chainId ?? SEPOLIA_CHAIN_ID;
    this.network = options.network ?? (this.chainId === SEPOLIA_CHAIN_ID ? 'sepolia' : `chain-${this.chainId}`);
    // Default <= 10 blocks so Alchemy Free Tier eth_getLogs limits succeed without error
    this.maxBlockRange = Math.max(1, options.maxBlockRange ?? 10);
    this.confirmations = Math.max(0, options.confirmations ?? 1);
    this.pollIntervalMs = options.pollIntervalMs ?? 20000;
  }

  private resolveContract(): {
    provider: ethers.Provider;
    contract: ethers.Contract;
    contractAddress: string;
  } | null {
    const provider = this.providerOverride || getBlockchainProvider();
    const contractAddress =
      this.contractAddressOverride || getDeployedContractAddress('TenderManagement');
    const contract =
      this.contractOverride || getContractInstance('TenderManagement', provider);

    if (!contractAddress || !contract) {
      return null;
    }

    return {
      provider,
      contract,
      contractAddress: contractAddress.toLowerCase(),
    };
  }

  /**
   * Finds the TenderCreated event log for an on-chain tender ID created around `createdTimestampSec`,
   * searching within strict `maxBlockRange` slices to stay compatible with RPC free-tier block caps.
   */
  private async findTenderCreationEventInWindows(params: {
    provider: ethers.Provider;
    contract: ethers.Contract;
    tenderId: bigint;
    createdTimestampSec: number;
    latestConfirmedBlock: number;
  }): Promise<ethers.EventLog | null> {
    const { provider, contract, tenderId, createdTimestampSec, latestConfirmedBlock } = params;
    const filter = contract.filters.TenderCreated(tenderId);

    // Binary search block height closest to createdTimestampSec for rapid bounded lookup
    let low = 0;
    let high = latestConfirmedBlock;
    try {
      const latestBlk = await provider.getBlock(latestConfirmedBlock);
      if (latestBlk && latestBlk.timestamp >= createdTimestampSec) {
        const approxDeltaBlocks = Math.ceil((Number(latestBlk.timestamp) - createdTimestampSec) / 11);
        low = Math.max(0, latestConfirmedBlock - Math.max(approxDeltaBlocks + 250, 200));
      }
      while (high - low > this.maxBlockRange * 2) {
        const mid = Math.floor((low + high) / 2);
        const midBlk = await provider.getBlock(mid);
        if (!midBlk) break;
        if (Number(midBlk.timestamp) < createdTimestampSec) {
          low = mid;
        } else {
          high = mid;
        }
      }
    } catch {
      low = Math.max(0, latestConfirmedBlock - this.maxBlockRange * 4);
      high = latestConfirmedBlock;
    }

    const searchFrom = Math.max(0, low - this.maxBlockRange);
    const searchTo = Math.min(latestConfirmedBlock, high + this.maxBlockRange);

    for (let cursor = searchFrom; cursor <= searchTo; cursor += this.maxBlockRange) {
      const windowEnd = Math.min(searchTo, cursor + this.maxBlockRange - 1);
      const logs = await contract.queryFilter(filter, cursor, windowEnd);
      if (logs.length > 0) {
        return logs[0] as ethers.EventLog;
      }
    }
    return null;
  }

  /**
   * Synchronizes confirmed TenderCreated events and reconciles any missing on-chain tender IDs.
   * Uses persistent BlockchainIndexerCheckpoint so server restarts never miss confirmed events.
   */
  async syncOnce(): Promise<IndexerSyncSummary> {
    if (this.isRunning && this.lastSyncSummary) {
      return this.lastSyncSummary;
    }

    const resolved = this.resolveContract();
    if (!resolved) {
      return {
        reconciledCount: 0,
        eventsProcessed: 0,
        alreadySyncedCount: 0,
        lastProcessedBlock: null,
        errors: ['TenderManagement deployment configuration unavailable.'],
      };
    }

    this.isRunning = true;
    const { provider, contract, contractAddress } = resolved;
    const summary: IndexerSyncSummary = {
      reconciledCount: 0,
      eventsProcessed: 0,
      alreadySyncedCount: 0,
      lastProcessedBlock: null,
      errors: [],
    };

    try {
      const [network, latestBlock] = await Promise.all([
        provider.getNetwork(),
        provider.getBlockNumber(),
      ]);

      const expectedChainBig = BigInt(this.chainId);
      if (network.chainId !== expectedChainBig) {
        throw new Error(
          `Indexer network mismatch: expected chainId ${this.chainId}, RPC returned ${network.chainId.toString()}.`
        );
      }

      const safeLatestBlock = Math.max(0, latestBlock - this.confirmations);

      // Step 1: Authoritative contract state reconciliation (1..getTenderCount)
      const onChainCount = BigInt(await contract.getTenderCount());
      for (let tid = 1n; tid <= onChainCount; tid++) {
        const existing = await dbStore.findTenderByChainIdentity({
          chainId: this.chainId,
          contractAddress,
          onChainTenderId: tid,
        });
        if (existing && (existing as any).syncStatus === 'SYNCED') {
          summary.alreadySyncedCount++;
          continue;
        }

        try {
          const onChainTender = await contract.getTender(tid);
          const createdTs = Number(onChainTender.createdAt ?? 0);
          const evLog = await this.findTenderCreationEventInWindows({
            provider,
            contract,
            tenderId: tid,
            createdTimestampSec: createdTs,
            latestConfirmedBlock: safeLatestBlock,
          });

          if (!evLog) {
            summary.errors.push(
              `Unable to locate confirmed TenderCreated event log for on-chain tender #${tid.toString()}.`
            );
            continue;
          }

          const syncRes = await blockchainSyncService.synchronizeTenderFromReceipt({
            txHash: evLog.transactionHash,
            expectedContractAddress: contractAddress,
            contractOverride: contract,
            providerOverride: provider,
            expectedChainId: expectedChainBig,
            networkName: this.network,
          });

          if (syncRes.isValid) {
            if (syncRes.alreadySynced) {
              summary.alreadySyncedCount++;
            } else {
              summary.reconciledCount++;
            }
          } else if (syncRes.error) {
            summary.errors.push(`Tender #${tid.toString()}: ${syncRes.error}`);
          }
        } catch (err: any) {
          summary.errors.push(`Tender #${tid.toString()} reconciliation failed: ${err?.message || err}`);
        }
      }

      // Step 2: Incremental eth_getLogs checkpoint polling (strictly <= maxBlockRange blocks/chunk)
      const checkpoint = await dbStore.getIndexerCheckpoint(
        this.chainId,
        contractAddress,
        'TenderManagement'
      );

      if (!checkpoint) {
        await dbStore.saveIndexerCheckpoint({
          chainId: this.chainId,
          network: this.network,
          contractName: 'TenderManagement',
          contractAddress,
          lastProcessedBlock: BigInt(safeLatestBlock),
          lastError: summary.errors.length > 0 ? summary.errors[0] : null,
        });
        summary.lastProcessedBlock = safeLatestBlock.toString();
      } else {
        let nextBlock = Number(checkpoint.lastProcessedBlock) + 1;
        // Cap sequential backfill at 100 chunks per invocation to guard against rate spikes
        const maxBlocksThisCycle = this.maxBlockRange * 100;
        const targetEnd = Math.min(safeLatestBlock, nextBlock + maxBlocksThisCycle - 1);

        while (nextBlock <= targetEnd) {
          const chunkEnd = Math.min(targetEnd, nextBlock + this.maxBlockRange - 1);
          const logs = await contract.queryFilter(
            contract.filters.TenderCreated(),
            nextBlock,
            chunkEnd
          );

          for (const log of logs) {
            const syncRes = await blockchainSyncService.synchronizeTenderFromReceipt({
              txHash: log.transactionHash,
              expectedContractAddress: contractAddress,
              contractOverride: contract,
              providerOverride: provider,
              expectedChainId: expectedChainBig,
              networkName: this.network,
            });
            if (syncRes.isValid) {
              if (syncRes.alreadySynced) {
                summary.alreadySyncedCount++;
              } else {
                summary.eventsProcessed++;
              }
            } else if (syncRes.error) {
              summary.errors.push(syncRes.error);
            }
          }

          await dbStore.saveIndexerCheckpoint({
            chainId: this.chainId,
            network: this.network,
            contractName: 'TenderManagement',
            contractAddress,
            lastProcessedBlock: BigInt(chunkEnd),
            lastError: summary.errors.length > 0 ? summary.errors[0] : null,
          });
          summary.lastProcessedBlock = chunkEnd.toString();
          nextBlock = chunkEnd + 1;
        }

        if (!summary.lastProcessedBlock) {
          summary.lastProcessedBlock = checkpoint.lastProcessedBlock.toString();
        }
      }
    } catch (err: any) {
      const errMsg = err?.message || 'Unknown indexer synchronization failure';
      summary.errors.push(errMsg);
      try {
        const existingCp = await dbStore.getIndexerCheckpoint(
          this.chainId,
          contractAddress,
          'TenderManagement'
        );
        await dbStore.saveIndexerCheckpoint({
          chainId: this.chainId,
          network: this.network,
          contractName: 'TenderManagement',
          contractAddress,
          lastProcessedBlock: existingCp ? BigInt(existingCp.lastProcessedBlock) : 0n,
          lastError: errMsg,
        });
      } catch {
        // Never allow error persistence failure to crash server
      }
    } finally {
      this.isRunning = false;
      this.lastSyncSummary = summary;
    }

    return summary;
  }

  async getStatus() {
    const resolved = this.resolveContract();
    if (!resolved) {
      return {
        chainId: this.chainId,
        network: this.network,
        contractAddress: null,
        lastProcessedBlock: null,
        lastSyncedAt: null,
        lastError: 'Deployment configuration unavailable',
      };
    }

    const cp = await dbStore.getIndexerCheckpoint(
      this.chainId,
      resolved.contractAddress,
      'TenderManagement'
    );
    return {
      chainId: this.chainId,
      network: this.network,
      contractAddress: resolved.contractAddress,
      lastProcessedBlock: cp ? BigInt(cp.lastProcessedBlock).toString() : null,
      lastSyncedAt: cp?.lastSyncedAt || null,
      lastError: cp?.lastError || null,
      lastSyncSummary: this.lastSyncSummary,
    };
  }

  start() {
    if (this.timer) return;
    // Trigger initial non-blocking sync on server boot
    void this.syncOnce().then((res) => {
      if (res.reconciledCount > 0 || res.eventsProcessed > 0) {
        console.log(
          `⛓️  Sepolia Tender Indexer caught up: reconciled=${res.reconciledCount}, indexed=${res.eventsProcessed}, block=${res.lastProcessedBlock}`
        );
      } else if (res.errors.length > 0) {
        console.warn(`⚠️  Sepolia Tender Indexer warning: ${res.errors[0]}`);
      }
    });

    this.timer = setInterval(() => {
      void this.syncOnce();
    }, this.pollIntervalMs);
    this.timer.unref();
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

export const tenderBlockchainIndexer = new TenderBlockchainIndexer();
