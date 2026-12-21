import { Request, Response, NextFunction } from 'express';
import { ethers } from 'ethers';
import { dbStore } from '../db/prisma';
import { formatPaiseToINR, inrToPaise, resolveOnChainId } from '@tendertrace/shared';
import { blockchainSyncService } from '../services/blockchainSyncService';
import { getDeployedContractAddress } from '../config/blockchain';
import { config } from '../config/env';

const DOMAIN_TAG_V2 = ethers.keccak256(ethers.toUtf8Bytes('TENDERTRACE_BID_V2'));

function isIneligibleContractor(contractor: any): boolean {
  if (!contractor) return true;
  const type = String(contractor.contractorType || '').toUpperCase();
  const reg = String(contractor.registrationNumber || '').toUpperCase();
  return type === 'DEMO' || reg === 'DEMO-TT-001' || !contractor.isVerified;
}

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

      if (isSimulated && config.env === 'production') {
        return res.status(403).json({
          success: false,
          error: 'Simulated bid commitment submissions are strictly prohibited in production.',
        });
      }

      const contractorId = req.user?.contractorId;
      if (!contractorId) {
        return res.status(403).json({ success: false, error: 'Authenticated account has no linked contractor profile.' });
      }

      const contractor = await dbStore.getContractorById(contractorId);
      if (isIneligibleContractor(contractor)) {
        return res.status(403).json({
          success: false,
          error: 'Contractor profile is missing, unverified, or disabled for active bidding.',
        });
      }

      if (
        req.user?.walletAddress &&
        contractor.walletAddress &&
        req.user.walletAddress.toLowerCase() !== contractor.walletAddress.toLowerCase()
      ) {
        return res.status(403).json({
          success: false,
          error: 'Wrong wallet connected: authenticated user wallet does not match contractor wallet.',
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
      if (['CLOSED', 'AWARDED', 'CANCELLED', 'EVALUATION'].includes(tender.status)) {
        return res.status(400).json({
          success: false,
          error: `Bidding closed: tender status is '${tender.status}'.`,
        });
      }
      if (!isSimulated && tender.status !== 'PUBLISHED') {
        return res.status(400).json({
          success: false,
          error: `Live bidding requires tender status PUBLISHED (current status: '${tender.status}').`,
        });
      }
      if (tender.bidClosingDate && new Date(tender.bidClosingDate) <= new Date()) {
        return res.status(400).json({
          success: false,
          error: 'Bidding closed: tender bidClosingDate deadline has already passed.',
        });
      }

      const existingBids = await dbStore.getBidsForTender(tender.id);
      if (existingBids.some((b: any) => b.contractorId === contractorId)) {
        return res.status(409).json({
          success: false,
          error: 'Duplicate bid rejected: this contractor already submitted a sealed bid commitment for this tender.',
        });
      }

      let verifiedBlock = 0n;
      let verifiedGas = 0n;
      if (!isSimulated) {
        if (!blockchainTxHash) {
          return res.status(400).json({
            success: false,
            error: 'Confirmed Sepolia transaction hash (blockchainTxHash) is required for live sealed bidding.',
          });
        }
        const onChainTenderId = BigInt(resolveOnChainId(tender.tenderNumber || tender.id, tender.onChainTenderId));
        const txCheck = await blockchainSyncService.verifyBidTransaction({
          txHash: blockchainTxHash,
          expectedEvent: 'BidCommitmentSubmitted',
          expectedWallet: ethers.getAddress(contractor.walletAddress),
          expectedOnChainTenderId: onChainTenderId,
          expectedCommitmentHash: commitmentHash,
        });
        if (!txCheck.isValid) {
          return res.status(400).json({
            success: false,
            error: txCheck.error || 'On-chain bid commitment receipt verification failed.',
          });
        }
        verifiedBlock = txCheck.data?.blockNumber ?? 0n;
        verifiedGas = txCheck.data?.gasUsed ?? 0n;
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
          blockNumber: verifiedBlock,
          gasUsed: verifiedGas,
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

      if (isSimulated && config.env === 'production') {
        return res.status(403).json({
          success: false,
          error: 'Simulated bid reveals are strictly prohibited in production.',
        });
      }

      const contractorId = req.user?.contractorId;
      if (!contractorId) {
        return res.status(403).json({ success: false, error: 'Authenticated account has no linked contractor profile.' });
      }

      const contractor = await dbStore.getContractorById(contractorId);
      if (isIneligibleContractor(contractor)) {
        return res.status(403).json({
          success: false,
          error: 'Contractor profile is missing, unverified, or disabled for bid reveal.',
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
      if (tender.isArchived || ['REJECTED', 'SUSPENDED', 'CANCELLED', 'ARCHIVED'].includes(tender.verificationStatus)) {
        return res.status(403).json({
          success: false,
          error: `Bid reveal blocked: tender is administratively marked '${tender.isArchived ? 'ARCHIVED' : tender.verificationStatus}'.`,
        });
      }
      if (['AWARDED', 'CLOSED', 'CANCELLED'].includes(tender.status)) {
        return res.status(400).json({
          success: false,
          error: `Bid reveal closed: tender status is '${tender.status}'.`,
        });
      }
      const isSepoliaAnchored =
        Number(tender.chainId) === 11155111 &&
        tender.onChainTenderId !== null &&
        tender.onChainTenderId !== undefined;
      if (isSimulated && isSepoliaAnchored) {
        return res.status(403).json({
          success: false,
          error: 'Simulated bid reveals are strictly prohibited on Sepolia-anchored tenders.',
        });
      }
      if (!isSimulated) {
        const expectedOnChainTid = BigInt(
          resolveOnChainId(tender.tenderNumber || tender.id, tender.onChainTenderId)
        );
        const onChainClosure = await blockchainSyncService.getTenderOnChainClosureState(
          expectedOnChainTid
        );
        if (!onChainClosure.available || !onChainClosure.canRevealOnChain) {
          return res.status(400).json({
            success: false,
            error: onChainClosure.available
              ? 'Cannot reveal bid before bidding closes on Sepolia TenderManagement.'
              : onChainClosure.rpcError || 'Unable to verify Sepolia TenderManagement closure status.',
          });
        }
      }

      const bids = await dbStore.getBidsForTender(tender.id);
      const existingBid = bids.find((b: any) => b.contractorId === contractorId);

      if (!existingBid) {
        return res.status(404).json({ success: false, error: 'No sealed commitment found for this tender.' });
      }
      if (existingBid.status !== 'SUBMITTED_COMMITMENT') {
        return res.status(409).json({
          success: false,
          error: `Sealed bid has already been processed (status: '${existingBid.status}').`,
        });
      }

      const bidderWallet = contractor.walletAddress || req.user?.walletAddress;
      if (!bidderWallet || !ethers.isAddress(bidderWallet)) {
        return res.status(403).json({
          success: false,
          error: 'Verified bidder wallet address is required to validate bid commitment preimage.',
        });
      }
      if (
        req.user?.walletAddress &&
        contractor.walletAddress &&
        req.user.walletAddress.toLowerCase() !== contractor.walletAddress.toLowerCase()
      ) {
        return res.status(403).json({
          success: false,
          error: 'Wrong wallet connected: authenticated user wallet does not match contractor wallet.',
        });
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
          error: 'Invalid bid commitment preimage: revealed amount, nonce, bidder wallet, or tender domain does not match sealed commitment.',
        });
      }

      let verifiedBlock = 0n;
      let verifiedGas = 0n;
      if (!isSimulated) {
        if (!blockchainTxHash) {
          return res.status(400).json({
            success: false,
            error: 'Confirmed on-chain blockchainTxHash is required for non-simulated bid reveals.',
          });
        }
        const txVerify = await blockchainSyncService.verifyBidTransaction({
          txHash: blockchainTxHash,
          expectedEvent: 'BidRevealed',
          expectedWallet: ethers.getAddress(bidderWallet),
          expectedOnChainTenderId: onChainTenderId,
          expectedBidAmountPaise: amount,
        });
        if (!txVerify.isValid) {
          return res.status(400).json({
            success: false,
            error: txVerify.error || 'On-chain bid reveal transaction verification failed.',
          });
        }
        verifiedBlock = txVerify.data?.blockNumber ?? 0n;
        verifiedGas = txVerify.data?.gasUsed ?? 0n;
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
          blockNumber: verifiedBlock,
          gasUsed: verifiedGas,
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
      const tender = await dbStore.getTenderById(tenderId);
      const bids = await dbStore.getBidsForTender(tenderId);
      const userRole = req.user?.role;
      const callerContractorId = req.user?.contractorId;
      const isAuthorizedOfficial = userRole === 'GOVERNMENT_ADMIN' || userRole === 'DEPARTMENT_OFFICER' || userRole === 'AUDITOR';

      const isSepoliaAnchored =
        Boolean(tender) &&
        Number(tender.chainId) === 11155111 &&
        tender.onChainTenderId !== null &&
        tender.onChainTenderId !== undefined;

      let closureConfirmedOnChain = tender
        ? ['EVALUATION', 'AWARDED', 'CLOSED'].includes(tender.status)
        : false;
      let onChainStatus = tender?.status || 'UNKNOWN';
      let deadlineReached = false;

      if (isSepoliaAnchored) {
        const closure = await blockchainSyncService.getTenderOnChainClosureState(
          tender.onChainTenderId
        );
        closureConfirmedOnChain = Boolean(closure.available && closure.closureConfirmedOnChain);
        onChainStatus = closure.onChainStatus;
        deadlineReached = closure.deadlineReached;
      }

      const formatted = bids.map((b: any) => {
        const isOwnBid = !!callerContractorId && b.contractorId === callerContractorId;
        const canOfficialSeeRevealed =
          isAuthorizedOfficial &&
          closureConfirmedOnChain &&
          (b.status === 'REVEALED' || b.status === 'REJECTED');
        const canSeeAmount = b.status === 'ACCEPTED' || isOwnBid || canOfficialSeeRevealed;

        const { nonce: _redactedNonce, ...safeBid } = b;
        return {
          ...safeBid,
          bidAmountPaise: canSeeAmount && b.bidAmountPaise ? b.bidAmountPaise.toString() : undefined,
          bidAmountFormatted: canSeeAmount && b.bidAmountPaise ? formatPaiseToINR(b.bidAmountPaise) : 'Sealed',
        };
      });

      const revealedCount = bids.filter(
        (b: any) => b.status === 'REVEALED' || b.status === 'ACCEPTED'
      ).length;

      return res.json({
        success: true,
        meta: {
          closureConfirmedOnChain,
          onChainStatus,
          deadlineReached,
          canReviewRevealedBids: closureConfirmedOnChain && revealedCount > 0,
        },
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
      if (['AWARDED', 'CLOSED', 'CANCELLED'].includes(tender.status)) {
        return res.status(409).json({
          success: false,
          error: `Tender cannot be awarded in current status '${tender.status}'.`,
        });
      }

      const isSepoliaAnchored =
        Number(tender.chainId) === 11155111 &&
        tender.onChainTenderId !== null &&
        tender.onChainTenderId !== undefined;
      if (isSimulated && isSepoliaAnchored) {
        return res.status(403).json({
          success: false,
          error: 'Simulated awards are prohibited on Sepolia-anchored tenders.',
        });
      }
      if (!isSimulated) {
        const closure = await blockchainSyncService.getTenderOnChainClosureState(
          resolveOnChainId(tender.tenderNumber || tender.id, tender.onChainTenderId)
        );
        if (!closure.available || !closure.closureConfirmedOnChain) {
          return res.status(400).json({
            success: false,
            error: 'Award blocked: bidding closure is not yet confirmed in EVALUATION state on Sepolia TenderManagement.',
          });
        }
      }

      if (!contractorId) {
        return res.status(400).json({ success: false, error: 'Verified winning contractorId is required.' });
      }
      const contractor = await dbStore.getContractorById(contractorId);
      if (isIneligibleContractor(contractor)) {
        return res.status(400).json({
          success: false,
          error: 'Ineligible contractor: contractor must exist, be verified, and cannot be a demo contractor.',
        });
      }

      const existingBids = await dbStore.getBidsForTender(tender.id);
      const matchingRevealedBid = existingBids.find(
        (b: any) => b.contractorId === contractorId && (b.status === 'REVEALED' || b.status === 'ACCEPTED')
      );
      if ((!isSimulated || existingBids.length > 0) && !matchingRevealedBid) {
        return res.status(400).json({
          success: false,
          error: 'Selected contractor does not have a valid revealed bid on this tender.',
        });
      }

      let verifiedBlock = 0n;
      let verifiedGas = 0n;
      if (!isSimulated) {
        const onChainElig = await blockchainSyncService.checkContractorEligibilityOnChain(
          contractor.walletAddress
        );
        if (!onChainElig.isRegistered || onChainElig.isBlacklisted || onChainElig.hasConflictingOfficialRole) {
          return res.status(400).json({
            success: false,
            error: onChainElig.isBlacklisted
              ? 'Award blocked: selected contractor is blacklisted on Sepolia BiddingSystem.'
              : onChainElig.hasConflictingOfficialRole
              ? 'Award blocked: selected wallet holds a conflicting official role on-chain.'
              : 'Award blocked: contractor is not registered on Sepolia BiddingSystem.',
          });
        }
        if (!blockchainTxHash) {
          return res.status(400).json({
            success: false,
            error: 'Confirmed on-chain blockchainTxHash is required for live tender award.',
          });
        }
        const txCheck = await blockchainSyncService.verifyTransaction(blockchainTxHash);
        if (!txCheck.isValid) {
          return res.status(400).json({
            success: false,
            error: txCheck.error || 'On-chain tender award verification failed.',
          });
        }
        verifiedBlock = BigInt(txCheck.blockNumber ?? 0);
        verifiedGas = BigInt(txCheck.gasUsed ?? 0);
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
          blockNumber: verifiedBlock,
          gasUsed: verifiedGas,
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
      const milestoneContractAddress =
        getDeployedContractAddress('MilestoneManagement')?.toLowerCase() || null;
      const resolvedProjectChainId =
        tender.chainId !== undefined && tender.chainId !== null
          ? Number(tender.chainId)
          : isSimulated
          ? null
          : config.blockchain.chainId;

      const project = await dbStore.createProject({
        projectCode,
        tenderId: tender.id,
        contractorId,
        departmentId: tender.departmentId,
        title: tender.title,
        description: tender.description,
        totalBudgetPaise: awardedAmount,
        chainId: resolvedProjectChainId,
        contractAddress: milestoneContractAddress,
        targetCompletionDate: new Date(Date.now() + 180 * 24 * 3600 * 1000),
      });

      const suppliedMilestones = Array.isArray(req.body.milestones)
        ? req.body.milestones
        : Array.isArray((tender as any).plannedMilestones)
        ? (tender as any).plannedMilestones
        : null;

      const initializedMilestones: any[] = [];
      let pendingPlannedMilestones: any[] | null = null;

      if (suppliedMilestones && suppliedMilestones.length > 0) {
        if (isSimulated && !isSepoliaAnchored) {
          let sum = 0n;
          const seenSeq = new Set<number>();
          for (let i = 0; i < suppliedMilestones.length; i++) {
            const item = suppliedMilestones[i];
            const seq = Number(item.sequenceNumber ?? i + 1);
            const amt = item.allocatedAmountPaise
              ? BigInt(item.allocatedAmountPaise)
              : inrToPaise(item.allocatedAmountRupees);
            if (!item.title || amt <= 0n || seenSeq.has(seq)) {
              return res.status(400).json({
                success: false,
                error: 'Invalid milestone schedule supplied during tender award.',
              });
            }
            seenSeq.add(seq);
            sum += amt;
          }
          if (sum > awardedAmount) {
            return res.status(400).json({
              success: false,
              error: `Supplied milestone allocation (${formatPaiseToINR(sum)}) exceeds awarded contract budget (${formatPaiseToINR(awardedAmount)}).`,
            });
          }
          for (let i = 0; i < suppliedMilestones.length; i++) {
            const item = suppliedMilestones[i];
            const amt = item.allocatedAmountPaise
              ? BigInt(item.allocatedAmountPaise)
              : inrToPaise(item.allocatedAmountRupees);
            const createdMs = await dbStore.createMilestone({
              projectId: project.id,
              sequenceNumber: Number(item.sequenceNumber ?? i + 1),
              title: String(item.title).trim(),
              description: String(item.description || '').trim(),
              estimatedDurationDays: Math.max(1, Number(item.estimatedDurationDays || 30)),
              allocatedAmountPaise: amt,
              chainId: resolvedProjectChainId,
              contractAddress: milestoneContractAddress,
              status: 'PENDING',
            });
            initializedMilestones.push({
              ...createdMs,
              allocatedAmountPaise: BigInt(createdMs.allocatedAmountPaise).toString(),
              allocatedAmountFormatted: formatPaiseToINR(BigInt(createdMs.allocatedAmountPaise)),
              onChainMilestoneId: createdMs.onChainMilestoneId?.toString(),
            });
          }
        } else {
          // On Sepolia, milestone records require MilestoneManagement.createMilestone transactions;
          // preserve the planned definitions cleanly so the Officer can initialize them on-chain.
          pendingPlannedMilestones = suppliedMilestones;
        }
      }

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
          initializedMilestonesCount: initializedMilestones.length,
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
            milestonesCount: initializedMilestones.length,
            milestonesConfigured: initializedMilestones.length > 0,
            milestones: initializedMilestones,
            plannedMilestones: pendingPlannedMilestones,
          },
        },
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Registers & verifies a contractor wallet in PostgreSQL after confirming the on-chain
   * BiddingSystem.registerContractor (onlyRole(ADMIN_ROLE)) transaction receipt.
   */
  static async registerContractor(req: Request, res: Response, next: NextFunction) {
    try {
      const rawWallet = String(req.body?.walletAddress || '').trim();
      const companyName = String(req.body?.companyName || '').trim();
      const registrationNumber = String(req.body?.registrationNumber || '').trim();
      const rawPan = String(req.body?.panNumber || '').trim().toUpperCase();
      const rawGstin = String(req.body?.gstin || '').trim().toUpperCase();
      const panNumber = rawPan || null;
      const gstin = rawGstin || null;
      const blockchainTxHash = String(req.body?.blockchainTxHash || '').trim();
      const isSimulated = Boolean(req.body?.isSimulated);

      if (!ethers.isAddress(rawWallet)) {
        return res.status(400).json({ success: false, error: 'Valid Ethereum contractor walletAddress is required.' });
      }
      const checksumWallet = ethers.getAddress(rawWallet);

      if (isSimulated && config.env === 'production') {
        return res.status(403).json({
          success: false,
          error: 'Simulated contractor registration is strictly prohibited in production.',
        });
      }

      const existingContractor = await dbStore.findContractorByWallet(checksumWallet);
      const effectiveCompany = companyName || existingContractor?.companyName || '';
      const effectiveRegNum = registrationNumber || existingContractor?.registrationNumber || '';

      if (!effectiveCompany || !effectiveRegNum) {
        return res.status(400).json({
          success: false,
          error: 'companyName and registrationNumber are required.',
        });
      }

      let verifiedBlock = 0n;
      let verifiedGas = 0n;
      let verifiedRegNumber = effectiveRegNum;
      let verifiedContract = getDeployedContractAddress('BiddingSystem');

      if (!isSimulated) {
        if (!blockchainTxHash) {
          return res.status(400).json({
            success: false,
            error: 'Confirmed BiddingSystem.registerContractor transaction hash (blockchainTxHash) is required.',
          });
        }
        const txVerify = await blockchainSyncService.verifyContractorRegistrationTransaction({
          txHash: blockchainTxHash,
          expectedWallet: checksumWallet,
        });
        if (!txVerify.isValid || !txVerify.data) {
          return res.status(400).json({
            success: false,
            error: txVerify.error || 'On-chain ContractorRegistered receipt verification failed.',
          });
        }
        verifiedBlock = txVerify.data.blockNumber;
        verifiedGas = txVerify.data.gasUsed;
        verifiedRegNumber = txVerify.data.registrationNumber;
        verifiedContract = txVerify.data.contractAddress;
      }

      const saved = await dbStore.upsertRegisteredContractor({
        walletAddress: checksumWallet,
        companyName: effectiveCompany,
        registrationNumber: verifiedRegNumber,
        panNumber,
        gstin,
        isVerified: true,
        blockchainTxHash: blockchainTxHash || null,
        contractAddress: verifiedContract,
        blockNumber: verifiedBlock,
        gasUsed: verifiedGas,
        isSimulated,
        actorId: req.user!.id,
        actorRole: req.user!.role,
        auditIp: req.ip,
      });

      return res.status(saved.created ? 201 : 200).json({
        success: true,
        message: 'Contractor registered and verified across BiddingSystem and PostgreSQL.',
        data: saved.contractor,
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Read-only eligibility check comparing PostgreSQL Contractor record against live
   * Sepolia BiddingSystem.contractors(wallet) & role separation rules.
   */
  static async checkContractorEligibility(req: Request, res: Response, next: NextFunction) {
    try {
      const rawWallet = String(req.params.wallet || '').trim();
      if (!ethers.isAddress(rawWallet)) {
        return res.status(400).json({ success: false, error: 'Valid Ethereum wallet address required.' });
      }
      const checksumWallet = ethers.getAddress(rawWallet);

      const [postgresContractor, onChain] = await Promise.all([
        dbStore.findContractorByWallet(checksumWallet),
        blockchainSyncService.checkContractorEligibilityOnChain(checksumWallet),
      ]);

      const eligibleToBid =
        Boolean(postgresContractor?.isVerified) &&
        onChain.isRegistered &&
        !onChain.isBlacklisted &&
        !onChain.hasConflictingOfficialRole;

      return res.json({
        success: true,
        data: {
          walletAddress: checksumWallet,
          biddingSystemAddress: onChain.biddingSystemAddress,
          chainId: 11155111,
          postgresContractor: postgresContractor
            ? {
                id: postgresContractor.id,
                companyName: postgresContractor.companyName,
                registrationNumber: postgresContractor.registrationNumber,
                walletAddress: postgresContractor.walletAddress,
                isVerified: Boolean(postgresContractor.isVerified),
              }
            : null,
          onChainStatus: {
            isRegistered: onChain.isRegistered,
            isBlacklisted: onChain.isBlacklisted,
            registrationNumber: onChain.registrationNumber,
            hasConflictingOfficialRole: onChain.hasConflictingOfficialRole,
            rpcError: onChain.rpcError || null,
          },
          eligibleToBid,
        },
      });
    } catch (err) {
      next(err);
    }
  }
}
