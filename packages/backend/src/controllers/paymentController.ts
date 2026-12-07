import { Request, Response, NextFunction } from 'express';
import { dbStore } from '../db/prisma';
import { formatPaiseToINR, inrToPaise, resolveOnChainId } from '@tendertrace/shared';
import { blockchainSyncService } from '../services/blockchainSyncService';
import { getDeployedContractAddress } from '../config/blockchain';
import { config } from '../config/env';

function serializePayment(p: any) {
  return {
    ...p,
    amountPaise: p.amountPaise.toString(),
    amountFormatted: formatPaiseToINR(p.amountPaise),
    onChainPaymentId: p.onChainPaymentId !== undefined && p.onChainPaymentId !== null
      ? p.onChainPaymentId.toString()
      : undefined,
  };
}

export class PaymentController {
  static async listPayments(req: Request, res: Response, next: NextFunction) {
    try {
      const { projectId, status } = req.query as any;
      const payments = await dbStore.getPayments({ projectId, status });

      const formatted = payments.map(serializePayment);

      return res.json({
        success: true,
        count: formatted.length,
        data: formatted,
      });
    } catch (err) {
      next(err);
    }
  }

  static async requestPayment(req: Request, res: Response, next: NextFunction) {
    try {
      const { projectId, milestoneId, amountPaise, amountRupees, blockchainTxHash, onChainPaymentId } = req.body;
      const isSimulated = Boolean(req.body.isSimulated);

      if (isSimulated && config.env === 'production') {
        return res.status(403).json({
          success: false,
          error: 'Simulated payment requests are strictly prohibited in production.',
        });
      }

      if (!isSimulated && (!req.user?.walletAddress || !req.user?.walletVerified)) {
        return res.status(403).json({
          success: false,
          error: 'Verified Ethereum wallet required before requesting an on-chain payment.',
        });
      }

      return await dbStore.withResourceLock(`milestone-pay:${milestoneId}`, async () => {
        const project = await dbStore.getProjectById(projectId);
        if (!project) {
          return res.status(404).json({ success: false, error: 'Project not found.' });
        }

        if (!project.budgetAllocated) {
          return res.status(400).json({
            success: false,
            error: 'Project budget must be allocated by an authorized Administrator before requesting payments.',
          });
        }

        const milestone = (project.milestones || []).find((m: any) => m.id === milestoneId);
        if (!milestone) {
          return res.status(404).json({ success: false, error: 'Milestone not found for this project.' });
        }

        if (milestone.status !== 'APPROVED') {
          return res.status(400).json({
            success: false,
            error: 'Payment can only be requested against an APPROVED milestone.',
          });
        }

        const existingPayments = await dbStore.getPayments();
        const existingPayment = existingPayments.find((p: any) => p.milestoneId === milestoneId);
        if (existingPayment) {
          return res.status(409).json({
            success: false,
            error: 'A payment request has already been logged for this milestone.',
          });
        }

        const amount = amountPaise
          ? BigInt(amountPaise)
          : amountRupees
          ? inrToPaise(amountRupees)
          : BigInt(milestone.allocatedAmountPaise);

        const currentDisbursed = BigInt(project.disbursedAmountPaise || 0n);
        const totalBudget = BigInt(project.totalBudgetPaise);
        if (currentDisbursed + amount > totalBudget) {
          return res.status(400).json({
            success: false,
            error: `Payment amount (${formatPaiseToINR(amount)}) exceeds total remaining project budget (${formatPaiseToINR(totalBudget - currentDisbursed)}).`,
          });
        }

        let resolvedOnChainId: bigint | undefined = onChainPaymentId ? BigInt(onChainPaymentId) : undefined;
        if (blockchainTxHash && !isSimulated) {
          const txVerify = await blockchainSyncService.verifyTransaction(blockchainTxHash);
          if (!txVerify.isValid) {
            return res.status(400).json({
              success: false,
              error: txVerify.error || 'On-chain payment request receipt verification failed.',
            });
          }
          const emittedId = await blockchainSyncService.extractEmittedEntityId({
            txHash: blockchainTxHash,
            contractName: 'FundManagement',
            eventName: 'PaymentRequested',
            argName: 'paymentId',
          });
          if (emittedId !== null) {
            resolvedOnChainId = emittedId;
          }
        }

        const paymentReference = `PAY/2026/PWD/${Math.floor(10000 + Math.random() * 90000)}`;

        const newPayment = await dbStore.createPayment({
          paymentReference,
          projectId,
          milestoneId,
          amountPaise: amount,
          requestedById: req.user!.id,
          onChainPaymentId: resolvedOnChainId,
          blockchainTxHash,
          isSimulated,
        });

        if (blockchainTxHash) {
          await blockchainSyncService.recordConfirmedTransaction({
            txHash: blockchainTxHash,
            contractName: 'FundManagement',
            contractAddress: getDeployedContractAddress('FundManagement') || '0x0000000000000000000000000000000000000000',
            methodName: 'requestPayment',
            isSimulated,
            entityType: 'Payment',
            entityId: newPayment.id,
          });
        }

        await dbStore.createAuditLog({
          userId: req.user!.id,
          userRole: req.user!.role,
          action: 'PAYMENT_REQUESTED',
          resourceType: 'Payment',
          resourceId: newPayment.id,
          details: {
            paymentReference,
            amount: formatPaiseToINR(amount),
            milestoneId,
            onChainPaymentId: newPayment.onChainPaymentId?.toString(),
          },
          ipAddress: req.ip,
        });

        return res.status(201).json({
          success: true,
          message: 'Payment request recorded and routed to Finance Treasury.',
          data: serializePayment(newPayment),
        });
      });
    } catch (err) {
      next(err);
    }
  }

  static async approvePayment(req: Request, res: Response, next: NextFunction) {
    try {
      const { id: paymentId } = req.params;
      const { comments, blockchainTxHash, isSimulated } = req.body;
      const actorId = req.user!.id;

      if (isSimulated && config.env === 'production') {
        return res.status(403).json({
          success: false,
          error: 'Simulated payment approvals are strictly prohibited in production.',
        });
      }

      const initialLookup = await dbStore.getPaymentById(paymentId);
      if (!initialLookup) {
        return res.status(404).json({ success: false, error: 'Payment record not found.' });
      }

      return await dbStore.withResourceLock(`payment:${initialLookup.id}`, async () => {
        const payment = await dbStore.getPaymentById(initialLookup.id);
        if (!payment) {
          return res.status(404).json({ success: false, error: 'Payment record not found.' });
        }

        if (payment.status !== 'REQUESTED' && payment.status !== 'PARTIALLY_APPROVED') {
          return res.status(400).json({
            success: false,
            error: `Cannot approve payment in '${payment.status}' status. Must be 'REQUESTED' or 'PARTIALLY_APPROVED'.`,
          });
        }

        if (payment.requestedById === actorId) {
          return res.status(403).json({
            success: false,
            error: 'Role separation violation: payment requester cannot approve their own payment.',
          });
        }

        const existingApprovers: string[] = Array.isArray((payment as any).approvers)
          ? (payment as any).approvers
          : [payment.firstApproverId, payment.approvedById].filter(Boolean);

        if (payment.firstApproverId === actorId || existingApprovers.includes(actorId)) {
          return res.status(409).json({
            success: false,
            error: 'Duplicate approval rejected: this Finance Officer has already signed this payment. A second distinct Finance Officer must co-sign.',
          });
        }

        const expectedNextStage = payment.status === 'REQUESTED' ? 'PARTIALLY_APPROVED' : 'APPROVED';
        let verifiedOnChainState: 'PARTIALLY_APPROVED' | 'APPROVED' | undefined;
        let onChainApprovalCount: number | undefined;
        let verifiedBlockNumber: bigint | undefined;
        let verifiedGasUsed: bigint | undefined;

        if (!isSimulated) {
          if (!blockchainTxHash) {
            return res.status(400).json({
              success: false,
              error: 'Confirmed on-chain blockchainTxHash is required for non-simulated finance approvals.',
            });
          }

          const actorUser = await dbStore.findUserById(actorId);
          if (!actorUser?.walletAddress || !actorUser?.walletVerified) {
            return res.status(403).json({
              success: false,
              error: 'Verified Ethereum wallet required: Finance Officer must link and verify their wallet before approving payments on-chain.',
            });
          }

          const expectedOnChainId = payment.onChainPaymentId !== undefined && payment.onChainPaymentId !== null
            ? payment.onChainPaymentId
            : resolveOnChainId(payment.paymentReference || payment.id, payment.onChainPaymentId);

          const verification = await blockchainSyncService.verifyPaymentApprovalTransaction({
            txHash: blockchainTxHash,
            expectedOnChainPaymentId: expectedOnChainId,
            signerAddress: actorUser.walletAddress,
          });

          if (!verification.isValid) {
            return res.status(400).json({
              success: false,
              error: verification.error || 'On-chain payment approval verification failed.',
            });
          }

          if (verification.onChainState === 'PARTIALLY_APPROVED' && expectedNextStage !== 'PARTIALLY_APPROVED') {
            return res.status(409).json({
              success: false,
              error: 'On-chain contract still reports PARTIALLY_APPROVED (1/2). A second distinct on-chain signature is required before final approval.',
            });
          }

          verifiedOnChainState = verification.onChainState === 'APPROVED' || verification.onChainState === 'SETTLED'
            ? 'APPROVED'
            : 'PARTIALLY_APPROVED';
          onChainApprovalCount = verification.onChainApprovalCount;
          if (verification.blockNumber !== undefined) verifiedBlockNumber = BigInt(verification.blockNumber);
          if (verification.gasUsed !== undefined) verifiedGasUsed = BigInt(verification.gasUsed);
        }

        const updated = await dbStore.approvePaymentAtomic({
          paymentId: payment.id,
          actorId,
          actorRole: req.user!.role,
          comments,
          blockchainTxHash,
          contractAddress: getDeployedContractAddress('FundManagement') || '0x0000000000000000000000000000000000000000',
          isSimulated: !!isSimulated,
          verifiedOnChainState,
          onChainApprovalCount,
          auditIp: req.ip,
          blockNumber: verifiedBlockNumber,
          gasUsed: verifiedGasUsed,
        });

        const msg = updated.status === 'PARTIALLY_APPROVED'
          ? 'First finance authorization recorded (1/2). Payment is PARTIALLY_APPROVED awaiting a second distinct Finance Officer.'
          : 'Dual finance approval complete (2/2). Payment APPROVED and awaiting external INR bank settlement.';

        return res.json({
          success: true,
          message: msg,
          data: serializePayment(updated),
        });
      });
    } catch (err) {
      next(err);
    }
  }

  static async settlePayment(req: Request, res: Response, next: NextFunction) {
    try {
      const { id: paymentId } = req.params;
      const { externalBankReference, isSimulated, blockchainTxHash } = req.body;
      const actorId = req.user!.id;

      if (isSimulated && config.env === 'production') {
        return res.status(403).json({
          success: false,
          error: 'Simulated payment settlements are strictly prohibited in production.',
        });
      }

      if (!externalBankReference || !String(externalBankReference).trim()) {
        return res.status(400).json({
          success: false,
          error: 'External banking UTR/NEFT settlement confirmation reference is required.',
        });
      }

      const initialLookup = await dbStore.getPaymentById(paymentId);
      if (!initialLookup) {
        return res.status(404).json({ success: false, error: 'Payment not found.' });
      }

      return await dbStore.withResourceLock(`payment:${initialLookup.id}`, async () => {
        const payment = await dbStore.getPaymentById(initialLookup.id);
        if (!payment) {
          return res.status(404).json({ success: false, error: 'Payment not found.' });
        }

        if (payment.status !== 'APPROVED' || (payment.approvalCount ?? 0) < 2) {
          return res.status(400).json({
            success: false,
            error: 'Only payments with dual finance approval (APPROVED, 2/2) can be settled.',
          });
        }

        if (!payment.firstApproverId || !payment.approvedById || payment.firstApproverId === payment.approvedById) {
          return res.status(409).json({
            success: false,
            error: 'Dual approval integrity failure: two distinct Finance Officers must approve before settlement.',
          });
        }

        if (payment.requestedById === actorId) {
          return res.status(403).json({
            success: false,
            error: 'Conflict of interest: payment requester cannot confirm settlement.',
          });
        }

        let verifiedBlockNumber: bigint | undefined;
        let verifiedGasUsed: bigint | undefined;

        if (!isSimulated) {
          if (!blockchainTxHash) {
            return res.status(400).json({
              success: false,
              error: 'Confirmed on-chain blockchainTxHash is required for non-simulated settlement confirmation.',
            });
          }

          const actorUser = await dbStore.findUserById(actorId);
          if (!actorUser?.walletAddress || !actorUser?.walletVerified) {
            return res.status(403).json({
              success: false,
              error: 'Verified Ethereum wallet required before confirming on-chain settlement.',
            });
          }

          const verification = await blockchainSyncService.verifyPaymentSettlementTransaction({
            txHash: blockchainTxHash,
            expectedOnChainPaymentId: payment.onChainPaymentId,
            signerAddress: actorUser.walletAddress,
            expectedExternalBankReference: String(externalBankReference).trim(),
            expectedAmountPaise: BigInt(payment.amountPaise),
          });

          if (!verification.isValid) {
            return res.status(400).json({
              success: false,
              error: verification.error || 'On-chain settlement receipt verification failed.',
            });
          }
          if (verification.blockNumber !== undefined) verifiedBlockNumber = BigInt(verification.blockNumber);
          if (verification.gasUsed !== undefined) verifiedGasUsed = BigInt(verification.gasUsed);
        }

        const updated = await dbStore.settlePaymentAtomic({
          paymentId: payment.id,
          actorId,
          actorRole: req.user!.role,
          externalBankReference: String(externalBankReference).trim(),
          blockchainTxHash,
          contractAddress: getDeployedContractAddress('FundManagement') || '0x0000000000000000000000000000000000000000',
          isSimulated: !!isSimulated,
          auditIp: req.ip,
          blockNumber: verifiedBlockNumber,
          gasUsed: verifiedGasUsed,
        });

        return res.json({
          success: true,
          message: 'Payment settlement confirmed and recorded immutably on blockchain ledger.',
          data: serializePayment(updated),
        });
      });
    } catch (err) {
      next(err);
    }
  }

  static async getProjectFinancialSummary(req: Request, res: Response, next: NextFunction) {
    try {
      const { id: projectId } = req.params;
      const project = await dbStore.getProjectById(projectId);

      if (!project) {
        return res.status(404).json({ success: false, error: 'Project not found.' });
      }

      const totalBudget = BigInt(project.totalBudgetPaise);
      const payments = await dbStore.getPayments({ projectId });

      let settledTotal = 0n;
      let approvedTotal = 0n;
      let requestedTotal = 0n;

      for (const p of payments) {
        const amt = BigInt(p.amountPaise);
        if (p.status === 'SETTLED') settledTotal += amt;
        else if (p.status === 'APPROVED') approvedTotal += amt;
        else if (p.status === 'REQUESTED' || p.status === 'PARTIALLY_APPROVED') requestedTotal += amt;
      }

      const remainingBudget = totalBudget > settledTotal ? totalBudget - settledTotal : 0n;

      return res.json({
        success: true,
        data: {
          projectId,
          totalBudgetPaise: totalBudget.toString(),
          totalBudgetFormatted: formatPaiseToINR(totalBudget),
          settledPaise: settledTotal.toString(),
          settledFormatted: formatPaiseToINR(settledTotal),
          approvedPaise: approvedTotal.toString(),
          approvedFormatted: formatPaiseToINR(approvedTotal),
          requestedPaise: requestedTotal.toString(),
          requestedFormatted: formatPaiseToINR(requestedTotal),
          remainingBudgetPaise: remainingBudget.toString(),
          remainingBudgetFormatted: formatPaiseToINR(remainingBudget),
        },
      });
    } catch (err) {
      next(err);
    }
  }
}
