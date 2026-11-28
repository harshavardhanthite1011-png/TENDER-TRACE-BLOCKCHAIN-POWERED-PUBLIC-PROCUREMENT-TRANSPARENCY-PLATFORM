import { Request, Response, NextFunction } from 'express';
import { dbStore } from '../db/prisma';
import { formatPaiseToINR, inrToPaise } from '@tendertrace/shared';
import { blockchainSyncService } from '../services/blockchainSyncService';

export class PaymentController {
  static async listPayments(req: Request, res: Response, next: NextFunction) {
    try {
      const { projectId, status } = req.query as any;
      const payments = dbStore.getPayments({ projectId, status });

      const formatted = payments.map((p) => ({
        ...p,
        amountPaise: p.amountPaise.toString(),
        amountFormatted: formatPaiseToINR(p.amountPaise),
      }));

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
      const { projectId, milestoneId, amountPaise, amountRupees, blockchainTxHash } = req.body;

      const project = dbStore.getProjectById(projectId);
      if (!project) {
        return res.status(404).json({ success: false, error: 'Project not found.' });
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

      // Check if payment already requested
      const existingPayment = dbStore.getPayments().find((p) => p.milestoneId === milestoneId);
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

      // Verify budget limit
      const currentDisbursed = BigInt(project.disbursedAmountPaise || 0n);
      const totalBudget = BigInt(project.totalBudgetPaise);
      if (currentDisbursed + amount > totalBudget) {
        return res.status(400).json({
          success: false,
          error: `Payment amount (${formatPaiseToINR(amount)}) exceeds total remaining project budget (${formatPaiseToINR(totalBudget - currentDisbursed)}).`,
        });
      }

      const paymentReference = `PAY/2026/PWD/${Math.floor(10000 + Math.random() * 90000)}`;

      const newPayment = dbStore.createPayment({
        paymentReference,
        projectId,
        milestoneId,
        amountPaise: amount,
        requestedById: req.user!.id,
        blockchainTxHash,
      });

      if (blockchainTxHash) {
        await blockchainSyncService.recordConfirmedTransaction({
          txHash: blockchainTxHash,
          contractName: 'FundManagement',
          contractAddress: '0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9',
          methodName: 'requestPayment',
        });
      }

      dbStore.createAuditLog({
        userId: req.user!.id,
        userRole: req.user!.role,
        action: 'PAYMENT_REQUESTED',
        resourceType: 'Payment',
        resourceId: newPayment.id,
        details: { paymentReference, amount: formatPaiseToINR(amount), milestoneId },
        ipAddress: req.ip,
      });

      return res.status(201).json({
        success: true,
        message: 'Payment request recorded and routed to Finance Treasury.',
        data: {
          ...newPayment,
          amountPaise: newPayment.amountPaise.toString(),
          amountFormatted: formatPaiseToINR(newPayment.amountPaise),
        },
      });
    } catch (err) {
      next(err);
    }
  }

  static async approvePayment(req: Request, res: Response, next: NextFunction) {
    try {
      const { id: paymentId } = req.params;
      const { comments, blockchainTxHash } = req.body;

      const payment = dbStore.getPaymentById(paymentId);
      if (!payment) {
        return res.status(404).json({ success: false, error: 'Payment record not found.' });
      }

      if (payment.status !== 'REQUESTED') {
        return res.status(400).json({
          success: false,
          error: `Cannot approve payment in '${payment.status}' status. Must be 'REQUESTED'.`,
        });
      }

      const updated = dbStore.updatePayment(payment.id, {
        status: 'APPROVED',
        approvedById: req.user!.id,
        approvedAt: new Date(),
        blockchainTxHash: blockchainTxHash || payment.blockchainTxHash,
      });

      dbStore.createApproval({
        entityType: 'PAYMENT',
        entityId: payment.id,
        approverId: req.user!.id,
        approverRole: req.user!.role,
        decision: 'APPROVED',
        comments: comments || 'Payment authorized by Finance Treasury.',
      });

      dbStore.createAuditLog({
        userId: req.user!.id,
        userRole: req.user!.role,
        action: 'PAYMENT_APPROVED',
        resourceType: 'Payment',
        resourceId: payment.id,
        details: { paymentReference: payment.paymentReference, amount: formatPaiseToINR(payment.amountPaise) },
        ipAddress: req.ip,
      });

      return res.json({
        success: true,
        message: 'Payment approved. Awaiting external INR bank transfer confirmation.',
        data: {
          ...updated,
          amountPaise: updated.amountPaise.toString(),
          amountFormatted: formatPaiseToINR(updated.amountPaise),
        },
      });
    } catch (err) {
      next(err);
    }
  }

  static async settlePayment(req: Request, res: Response, next: NextFunction) {
    try {
      const { id: paymentId } = req.params;
      const { externalBankReference, isSimulated, blockchainTxHash } = req.body;

      if (!externalBankReference) {
        return res.status(400).json({
          success: false,
          error: 'External banking UTR/NEFT settlement confirmation reference is required.',
        });
      }

      const payment = dbStore.getPaymentById(paymentId);
      if (!payment) {
        return res.status(404).json({ success: false, error: 'Payment not found.' });
      }

      if (payment.status !== 'APPROVED') {
        return res.status(400).json({
          success: false,
          error: 'Only approved payments can be settled.',
        });
      }

      // Mark payment as SETTLED
      const updated = dbStore.updatePayment(payment.id, {
        status: 'SETTLED',
        externalBankReference,
        isSimulated: !!isSimulated,
        settledAt: new Date(),
        blockchainTxHash: blockchainTxHash || payment.blockchainTxHash,
      });

      // Mark milestone as SETTLED
      dbStore.updateMilestone(payment.milestoneId, {
        status: 'SETTLED',
      });

      if (blockchainTxHash) {
        await blockchainSyncService.recordConfirmedTransaction({
          txHash: blockchainTxHash,
          contractName: 'FundManagement',
          contractAddress: '0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9',
          methodName: 'confirmPaymentSettlement',
        });
      }

      dbStore.createAuditLog({
        userId: req.user!.id,
        userRole: req.user!.role,
        action: 'PAYMENT_SETTLED',
        resourceType: 'Payment',
        resourceId: payment.id,
        details: {
          paymentReference: payment.paymentReference,
          amount: formatPaiseToINR(payment.amountPaise),
          externalBankReference,
          isSimulated: !!isSimulated,
        },
        ipAddress: req.ip,
      });

      return res.json({
        success: true,
        message: 'Payment settlement confirmed and recorded immutably on blockchain ledger.',
        data: {
          ...updated,
          amountPaise: updated.amountPaise.toString(),
          amountFormatted: formatPaiseToINR(updated.amountPaise),
        },
      });
    } catch (err) {
      next(err);
    }
  }

  static async getProjectFinancialSummary(req: Request, res: Response, next: NextFunction) {
    try {
      const { id: projectId } = req.params;
      const project = dbStore.getProjectById(projectId);

      if (!project) {
        return res.status(404).json({ success: false, error: 'Project not found.' });
      }

      const totalBudget = BigInt(project.totalBudgetPaise);
      const payments = dbStore.getPayments({ projectId });

      let settledTotal = 0n;
      let approvedTotal = 0n;
      let requestedTotal = 0n;

      for (const p of payments) {
        const amt = BigInt(p.amountPaise);
        if (p.status === 'SETTLED') settledTotal += amt;
        else if (p.status === 'APPROVED') approvedTotal += amt;
        else if (p.status === 'REQUESTED') requestedTotal += amt;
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
