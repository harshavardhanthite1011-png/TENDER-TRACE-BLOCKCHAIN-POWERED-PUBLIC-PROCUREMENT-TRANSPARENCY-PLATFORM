import { Request, Response, NextFunction } from 'express';
import { ethers } from 'ethers';
import { dbStore } from '../db/prisma';
import { formatPaiseToINR, inrToPaise, resolveOnChainId } from '@tendertrace/shared';
import { blockchainSyncService } from '../services/blockchainSyncService';
import { getDeployedContractAddress } from '../config/blockchain';
import { config } from '../config/env';

const DOMAIN_TAG_V2 = ethers.keccak256(ethers.toUtf8Bytes('TENDERTRACE_BID_V2'));

function computeBidCommitmentHash(params: {
  version: number;
  chainId: bigint;
  biddingContractAddress: string;
  onChainTenderId: bigint;
  bidderWallet: string;
  amountPaise: bigint;
  nonceBytes32: string;
}): string {
  if (params.version === 1) {
    return ethers.keccak256(
      ethers.solidityPacked(
        ['uint256', 'bytes32', 'address'],
        [params.amountPaise, params.nonceBytes32, params.bidderWallet]
      )
    );
  }
  return ethers.keccak256(
    ethers.solidityPacked(
      ['bytes32', 'uint256', 'address', 'uint256', 'address', 'uint256', 'bytes32'],
      [
        DOMAIN_TAG_V2,
        params.chainId,
        params.biddingContractAddress,
        params.onChainTenderId,
        params.bidderWallet,
        params.amountPaise,
        params.nonceBytes32,
      ]
    )
  );
}

export class BidController {
  static async submitCommitment(req: Request, res: Response, next: NextFunction) {
    try {
      const { id: tenderId } = req.params;
      const { commitmentHash, blockchainTxHash, commitmentVersion } = req.body;
      const isSimulated = Boolean(req.body.isSimulated);
      const contractorId = req.user!.contractorId || (await dbStore.getContractors())[0]?.id;
      if (!contractorId) {
        return res.status(400).json({ success: false, error: 'Contractor profile is required to submit a bid.' });
      }

      if (isSimulated && config.env === 'production') {
        return res.status(403).json({
          success: false,
          error: 'Simulated bid commitment submissions are strictly prohibited in production.',
        });
      }

      if (!commitmentHash || !/^0x[0-9a-fA-F]{64}$/.test(commitmentHash)) {
        return res.status(400).json({ success: false, error: 'Valid 32-byte cryptographic commitmentHash is required.' });
      }

      const version = commitmentVersion !== undefined ? Number(commitmentVersion) : 2;
      if (version !== 2 && version !== 1) {
        return res.status(400).json({ success: false, error: 'Unsupported commitmentVersion.' });
      }
      if (version === 1 && config.env === 'production') {
        return res.status(400).json({
          success: false,
          error: 'Legacy V1 bid commitments are disabled in production. Use V2 domain-bound commitments.',
        });
      }

      const tender = await dbStore.getTenderById(tenderId);
      if (!tender) {
        return res.status(404).json({ success: false, error: 'Tender not found.' });
      }
      if (tender.isArchived || ['REJECTED', 'SUSPENDED', 'CANCELLED', 'ARCHIVED'].includes(tender.verificationStatus)) {
        return res.status(403).json({
          success: false,
          error: `Bidding disabled: tender is administratively marked '${tender.isArchived ? 'ARCHIVED' : tender.verificationStatus}'.`,
        });
      }

      if (blockchainTxHash && !isSimulated) {
        const txCheck = await blockchainSyncService.verifyTransaction(blockchainTxHash);
        if (!txCheck.isValid) {
          return res.status(400).json({
            success: false,
            error: txCheck.error || 'On-chain bid commitment receipt verification failed.',
          });
        }
      }

      const newBid = await dbStore.createBid({
        tenderId: tender.id,
        contractorId,
        commitmentHash,
        commitmentVersion: version,
        status: 'SUBMITTED_COMMITMENT',
        blockchainTxHash,
      });

      if (blockchainTxHash) {
        await blockchainSyncService.recordConfirmedTransaction({
          txHash: blockchainTxHash,
          contractName: 'BiddingSystem',
          contractAddress: getDeployedContractAddress('BiddingSystem') || ethers.ZeroAddress,
          methodName: 'submitBidCommitment',
          isSimulated,
          entityType: 'Bid',
          entityId: newBid.id,
        });
      }

      await dbStore.createAuditLog({
        userId: req.user!.id,
        userRole: req.user!.role,
        action: 'BID_COMMITMENT_SUBMITTED',
        resourceType: 'Bid',
        resourceId: newBid.id,
        details: { tenderNumber: tender.tenderNumber, commitmentHash, commitmentVersion: version },
        ipAddress: req.ip,
      });

      return res.status(201).json({
        success: true,
        message: 'Sealed bid commitment submitted securely on-chain.',
        data: newBid,
      });
    } catch (err) {
      next(err);
    }
  }

  static async revealBid(req: Request, res: Response, next: NextFunction) {
    try {
      const { id: tenderId } = req.params;
      const { bidAmountPaise, bidAmountRupees, nonce, blockchainTxHash } = req.body;
      const isSimulated = Boolean(req.body.isSimulated);
      const contractorId = req.user!.contractorId || (await dbStore.getContractors())[0]?.id;
      if (!contractorId) {
        return res.status(400).json({ success: false, error: 'Contractor profile is required to reveal a bid.' });
      }

      if (isSimulated && config.env === 'production') {
        return res.status(403).json({
          success: false,
          error: 'Simulated bid reveals are strictly prohibited in production.',
        });
      }

      if (!nonce || !String(nonce).trim()) {
        return res.status(400).json({ success: false, error: 'Secret reveal nonce is required.' });
      }

      const amount = bidAmountPaise ? BigInt(bidAmountPaise) : inrToPaise(bidAmountRupees);
      if (amount <= 0n) {
        return res.status(400).json({ success: false, error: 'Revealed bid amount must be > 0.' });
      }

      const tender = await dbStore.getTenderById(tenderId);
      if (!tender) {
        return res.status(404).json({ success: false, error: 'Tender not found.' });
      }

      const bids = await dbStore.getBidsForTender(tender.id);
      const existingBid = bids.find((b: any) => b.contractorId === contractorId);

      if (!existingBid) {
        return res.status(404).json({ success: false, error: 'No sealed commitment found for this tender.' });
      }

      const bidderWallet = req.user?.walletAddress || existingBid.contractor?.walletAddress;
      if (!bidderWallet || !ethers.isAddress(bidderWallet)) {
        return res.status(403).json({
          success: false,
          error: 'Verified bidder wallet address is required to validate bid commitment preimage.',
        });
      }

      if (!isSimulated) {
        if (!blockchainTxHash) {
          return res.status(400).json({
            success: false,
            error: 'Confirmed on-chain blockchainTxHash is required for non-simulated bid reveals.',
          });
        }
        const txVerify = await blockchainSyncService.verifyTransaction(blockchainTxHash);
        if (!txVerify.isValid) {
          return res.status(400).json({
            success: false,
            error: txVerify.error || 'On-chain bid reveal transaction verification failed.',
          });
        }
      }

      const nonceRaw = String(nonce).trim();
      const nonceBytes32 = nonceRaw.startsWith('0x') && nonceRaw.length === 66
        ? nonceRaw
        : ethers.encodeBytes32String(nonceRaw.slice(0, 31));

      const version = Number(existingBid.commitmentVersion ?? 2);
      const chainId = 11155111n;
      const biddingAddress = getDeployedContractAddress('BiddingSystem') || ethers.ZeroAddress;
      const onChainTenderId = BigInt(
        resolveOnChainId(tender.tenderNumber || tender.id, tender.onChainTenderId)
      );

      const expectedHash = computeBidCommitmentHash({
        version,
        chainId,
        biddingContractAddress: biddingAddress,
        onChainTenderId,
        bidderWallet: ethers.getAddress(bidderWallet),
        amountPaise: amount,
        nonceBytes32,
      });

      if (expectedHash.toLowerCase() !== String(existingBid.commitmentHash).toLowerCase()) {
        return res.status(400).json({
          success: false,
          error: 'Bid preimage verification failed: revealed amount, nonce, bidder wallet, or tender domain does not match sealed commitment.',
        });
      }

      const updated = await dbStore.updateBid(existingBid.id, {
        bidAmountPaise: amount,
        nonce: nonceRaw,
        status: 'REVEALED',
        revealedAt: new Date(),
        blockchainTxHash: blockchainTxHash || existingBid.blockchainTxHash,
      });

      if (blockchainTxHash) {
        await blockchainSyncService.recordConfirmedTransaction({
          txHash: blockchainTxHash,
          contractName: 'BiddingSystem',
          contractAddress: biddingAddress,
          methodName: 'revealBid',
          isSimulated,
          entityType: 'Bid',
          entityId: existingBid.id,
        });
      }

      await dbStore.createAuditLog({
        userId: req.user!.id,
        userRole: req.user!.role,
        action: 'BID_REVEALED',
        resourceType: 'Bid',
        resourceId: existingBid.id,
        details: { tenderNumber: tender.tenderNumber, commitmentVersion: version },
        ipAddress: req.ip,
      });

      return res.json({
        success: true,
        message: 'Bid preimage cryptographically verified and revealed successfully.',
        data: {
          ...updated,
          bidAmountPaise: updated.bidAmountPaise.toString(),
          bidAmountFormatted: formatPaiseToINR(updated.bidAmountPaise),
        },
      });
    } catch (err) {
      next(err);
    }
  }

  static async listBids(req: Request, res: Response, next: NextFunction) {
    try {
      const { id: tenderId } = req.params;
      const bids = await dbStore.getBidsForTender(tenderId);
      const userRole = req.user?.role;
      const callerContractorId = req.user?.contractorId;
      const isAuthorizedOfficial = userRole === 'GOVERNMENT_ADMIN' || userRole === 'DEPARTMENT_OFFICER' || userRole === 'AUDITOR';

      const formatted = bids.map((b: any) => {
        const isOwnBid = !!callerContractorId && b.contractorId === callerContractorId;
        const canSeeAmount =
          b.status === 'ACCEPTED' ||
          isOwnBid ||
          (isAuthorizedOfficial && (b.status === 'REVEALED' || b.status === 'REJECTED'));

        const { nonce: _redactedNonce, ...safeBid } = b;
        return {
          ...safeBid,
          bidAmountPaise: canSeeAmount && b.bidAmountPaise ? b.bidAmountPaise.toString() : undefined,
          bidAmountFormatted: canSeeAmount && b.bidAmountPaise ? formatPaiseToINR(b.bidAmountPaise) : 'Sealed',
        };
      });

      return res.json({
        success: true,
        data: formatted,
      });
    } catch (err) {
      next(err);
    }
  }

  static async listContractors(_req: Request, res: Response, next: NextFunction) {
    try {
      const contractors = await dbStore.getContractors();
      return res.json({
        success: true,
        count: contractors.length,
        data: contractors,
      });
    } catch (err) {
      next(err);
    }
  }

  static async awardTender(req: Request, res: Response, next: NextFunction) {
    try {
      const { id: tenderId } = req.params;
      const { contractorId, awardedAmountPaise, awardedAmountRupees, awardReason, blockchainTxHash } = req.body;
      const isSimulated = Boolean(req.body.isSimulated);

      if (isSimulated && config.env === 'production') {
        return res.status(403).json({
          success: false,
          error: 'Simulated tender award recording is strictly prohibited in production.',
        });
      }

      const tender = await dbStore.getTenderById(tenderId);
      if (!tender) {
        return res.status(404).json({ success: false, error: 'Tender not found.' });
      }
      if (tender.isArchived || ['REJECTED', 'SUSPENDED', 'CANCELLED', 'ARCHIVED'].includes(tender.verificationStatus)) {
        return res.status(403).json({
          success: false,
          error: `Award blocked: tender is administratively marked '${tender.isArchived ? 'ARCHIVED' : tender.verificationStatus}'.`,
        });
      }

      const awardedAmount = awardedAmountPaise ? BigInt(awardedAmountPaise) : inrToPaise(awardedAmountRupees);

      const award = await dbStore.createAward({
        tenderId: tender.id,
        contractorId,
        awardedAmountPaise: awardedAmount,
        awardReason: awardReason || 'Lowest qualified bidder (L1) meeting all technical specifications.',
        blockchainTxHash,
      });

      if (blockchainTxHash) {
        await blockchainSyncService.recordConfirmedTransaction({
          txHash: blockchainTxHash,
          contractName: 'TenderManagement',
          contractAddress: getDeployedContractAddress('TenderManagement') || ethers.ZeroAddress,
          methodName: 'recordAward',
          isSimulated,
          entityType: 'Tender',
          entityId: tender.id,
        });
      }

      await dbStore.updateTender(tender.id, { status: 'AWARDED' });

      const bids = await dbStore.getBidsForTender(tender.id);
      for (const b of bids) {
        if (b.contractorId === contractorId) {
          await dbStore.updateBid(b.id, { status: 'ACCEPTED' });
        } else {
          await dbStore.updateBid(b.id, { status: 'REJECTED' });
        }
      }

      const projectCode = `PRJ/2026/PWD/${Math.floor(100 + Math.random() * 900)}`;
      const project = await dbStore.createProject({
        projectCode,
        tenderId: tender.id,
        contractorId,
        departmentId: tender.departmentId,
        title: tender.title,
        description: tender.description,
        totalBudgetPaise: awardedAmount,
        targetCompletionDate: new Date(Date.now() + 180 * 24 * 3600 * 1000),
      });

      await dbStore.createAuditLog({
        userId: req.user!.id,
        userRole: req.user!.role,
        action: 'TENDER_AWARDED',
        resourceType: 'Tender',
        resourceId: tender.id,
        details: {
          tenderNumber: tender.tenderNumber,
          contractorId,
          awardedAmount: formatPaiseToINR(awardedAmount),
          projectCode,
        },
        ipAddress: req.ip,
      });

      return res.status(201).json({
        success: true,
        message: 'Tender successfully awarded and public project initialized.',
        data: {
          award: {
            ...award,
            awardedAmountPaise: award.awardedAmountPaise.toString(),
            awardedAmountFormatted: formatPaiseToINR(award.awardedAmountPaise),
          },
          project: {
            ...project,
            onChainProjectId: project.onChainProjectId !== undefined && project.onChainProjectId !== null
              ? project.onChainProjectId.toString()
              : undefined,
            budgetAllocated: Boolean(project.budgetAllocated),
            totalBudgetPaise: BigInt(project.totalBudgetPaise).toString(),
            totalBudgetFormatted: formatPaiseToINR(BigInt(project.totalBudgetPaise)),
            disbursedAmountPaise: BigInt(project.disbursedAmountPaise || 0n).toString(),
            disbursedAmountFormatted: formatPaiseToINR(BigInt(project.disbursedAmountPaise || 0n)),
          },
        },
      });
    } catch (err) {
      next(err);
    }
  }
}
