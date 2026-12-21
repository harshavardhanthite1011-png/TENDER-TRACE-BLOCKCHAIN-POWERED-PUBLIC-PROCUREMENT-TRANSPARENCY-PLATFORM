import { Request, Response, NextFunction } from 'express';
import { dbStore } from '../db/prisma';
import { formatPaiseToINR, inrToPaise, resolveOnChainId, SEPOLIA_CHAIN_ID } from '@tendertrace/shared';
import { blockchainSyncService } from '../services/blockchainSyncService';
import { getDeployedContractAddress } from '../config/blockchain';
import { config } from '../config/env';
import { formatMilestoneList } from '../services/milestoneFormatter';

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
      const cleanProjectQuery = typeof projectId === 'string' && projectId.trim() ? projectId.trim() : undefined;
      const cleanStatus = typeof status === 'string' && status.trim() ? status.trim().toUpperCase() : undefined;

      let resolvedProjectId = cleanProjectQuery;
      if (cleanProjectQuery) {
        const project = await dbStore.getProjectById(cleanProjectQuery);
        if (!project) {
          return res.json({
            success: true,
            count: 0,
            projectId: cleanProjectQuery,
            data: [],
          });
        }
        resolvedProjectId = project.id;
      }

      const payments = await dbStore.getPayments({
        projectId: resolvedProjectId,
        status: cleanStatus,
      });

      const strictlyFiltered = resolvedProjectId
        ? payments.filter((p: any) => p.projectId === resolvedProjectId)
        : payments;

      const formatted = strictlyFiltered.map(serializePayment);

      return res.json({
        success: true,
        count: formatted.length,
        projectId: resolvedProjectId || null,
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

        if (
          req.user?.role === 'CONTRACTOR' &&
          (!req.user.contractorId || project.contractorId !== req.user.contractorId)
        ) {
          return res.status(403).json({
            success: false,
            error: 'Access denied: contractors may only request milestone payments for their own assigned projects.',
          });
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

        const existingPayments = await dbStore.getPayments({ projectId: project.id });
        const existingPayment = existingPayments.find((p: any) => p.milestoneId === milestoneId);
        if (existingPayment && existingPayment.status !== 'REJECTED') {
          if (
            blockchainTxHash &&
            existingPayment.blockchainTxHash &&
            existingPayment.blockchainTxHash.toLowerCase() === String(blockchainTxHash).toLowerCase()
          ) {
            return res.json({
              success: true,
              idempotent: true,
              message: 'Payment request already synchronized for this transaction.',
              data: serializePayment(existingPayment),
            });
          }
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

        const deployedFundAddr = getDeployedContractAddress('FundManagement');
        let resolvedOnChainId: bigint | undefined = onChainPaymentId ? BigInt(onChainPaymentId) : undefined;
        let resolvedChainId: number | null = isSimulated ? null : SEPOLIA_CHAIN_ID;
        let resolvedContractAddress: string | null = isSimulated
          ? null
          : deployedFundAddr
            ? deployedFundAddr.toLowerCase()
            : null;
        let verifiedBlockNumber: bigint | undefined;
        let verifiedGasUsed: bigint | undefined;

        if (blockchainTxHash && !isSimulated) {
          const txVerify = await blockchainSyncService.verifyPaymentRequestedTransaction({
            txHash: blockchainTxHash,
            expectedOnChainProjectId: project.onChainProjectId,
            expectedOnChainMilestoneId: milestone.onChainMilestoneId,
            expectedContractorWallet: project.contractor?.walletAddress,
            expectedAmountPaise: amount,
            signerAddress: req.user?.walletAddress || project.contractor?.walletAddress,
          });
          if (!txVerify.isValid) {
            return res.status(400).json({
              success: false,
              error: txVerify.error || 'On-chain payment request receipt verification failed.',
            });
          }
          if (txVerify.onChainPaymentId !== undefined) {
            resolvedOnChainId = txVerify.onChainPaymentId;
          }
          if (txVerify.chainId !== undefined) resolvedChainId = txVerify.chainId;
          if (txVerify.contractAddress) resolvedContractAddress = txVerify.contractAddress.toLowerCase();
          if (txVerify.blockNumber !== undefined) verifiedBlockNumber = BigInt(txVerify.blockNumber);
          if (txVerify.gasUsed !== undefined) verifiedGasUsed = BigInt(txVerify.gasUsed);
        }

        const paymentReference = existingPayment?.paymentReference || `PAY/2026/PWD/${Math.floor(10000 + Math.random() * 90000)}`;

        const newPayment = existingPayment
          ? await dbStore.updatePayment(existingPayment.id, {
              amountPaise: amount,
              status: 'REQUESTED',
              requestedById: req.user!.id,
              firstApproverId: null,
              firstApprovedAt: null,
              approvedById: null,
              approvedAt: null,
              approvalCount: 0,
              externalBankReference: null,
              onChainPaymentId: resolvedOnChainId ?? existingPayment.onChainPaymentId,
              chainId: resolvedChainId,
              contractAddress: resolvedContractAddress,
              blockchainTxHash: blockchainTxHash || existingPayment.blockchainTxHash,
              isSimulated,
            })
          : await dbStore.createPayment({
              paymentReference,
              projectId,
              milestoneId,
              amountPaise: amount,
              requestedById: req.user!.id,
              onChainPaymentId: resolvedOnChainId,
              chainId: resolvedChainId,
              contractAddress: resolvedContractAddress,
              blockchainTxHash,
              isSimulated,
            });

        if (blockchainTxHash) {
          const existingTx = await dbStore.findBlockchainTx(blockchainTxHash);
          if (!existingTx) {
            await blockchainSyncService.recordConfirmedTransaction({
              txHash: blockchainTxHash,
              contractName: 'FundManagement',
              contractAddress: resolvedContractAddress || deployedFundAddr || '0x0000000000000000000000000000000000000000',
              methodName: 'requestPayment',
              blockNumber: verifiedBlockNumber,
              gasUsed: verifiedGasUsed,
              isSimulated,
              entityType: 'Payment',
              entityId: newPayment.id,
            });
          }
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
      const { id: requestedProjectParam } = req.params;
      const project = await dbStore.getProjectById(requestedProjectParam);

      if (!project) {
        return res.status(404).json({ success: false, error: 'Project not found.' });
      }

      const projectId = project.id;
      const totalBudget = BigInt(project.totalBudgetPaise || 0);
      const rawPayments = await dbStore.getPayments({ projectId });
      const payments = rawPayments.filter((p: any) => p.projectId === projectId);

      let settledTotal = 0n;
      let approvedTotal = 0n;
      let requestedTotal = 0n;
      let approvedCount = 0;
      let settledCount = 0;
      let requestedCount = 0;

      for (const p of payments) {
        const amt = BigInt(p.amountPaise || 0);
        const statusNorm = String(p.status || '').toUpperCase().trim();
        if (statusNorm === 'SETTLED') {
          settledTotal += amt;
          settledCount += 1;
        } else if (statusNorm === 'APPROVED') {
          approvedTotal += amt;
          approvedCount += 1;
        } else if (statusNorm === 'REQUESTED' || statusNorm === 'PARTIALLY_APPROVED') {
          requestedTotal += amt;
          requestedCount += 1;
        }
      }

      const remainingBudget = totalBudget > settledTotal ? totalBudget - settledTotal : 0n;
      const committedTotal = settledTotal + approvedTotal;
      const uncommittedBudget = totalBudget > committedTotal ? totalBudget - committedTotal : 0n;

      const formattedMilestones = formatMilestoneList(project.milestones || [], {
        projectStartDate: project.startDate,
        projectPayments: payments,
        includePrivateDetails: true,
      }).map((ms: any) => {
        const approvals: any[] = Array.isArray(ms.approvals) ? ms.approvals : [];
        const latestEngineerApproval = [...approvals]
          .reverse()
          .find((a) => String(a.approverRole || '').toUpperCase() === 'ENGINEER');
        const latestOfficerApproval = [...approvals]
          .reverse()
          .find((a) => String(a.approverRole || '').toUpperCase() === 'DEPARTMENT_OFFICER');

        const msStatus = String(ms.status || '').toUpperCase().trim();

        const engineerVerificationStatus = latestEngineerApproval
          ? String(latestEngineerApproval.decision || '').toUpperCase() === 'APPROVED'
            ? 'PASSED'
            : 'FAILED'
          : ['INSPECTED_PASSED', 'APPROVED', 'SETTLED'].includes(msStatus)
            ? 'PASSED'
            : ['INSPECTED_FAILED', 'REJECTED'].includes(msStatus)
              ? 'FAILED'
              : msStatus === 'SUBMITTED'
                ? 'SUBMITTED'
                : 'PENDING';

        const departmentApprovalStatus = latestOfficerApproval
          ? String(latestOfficerApproval.decision || '').toUpperCase() === 'APPROVED'
            ? 'APPROVED'
            : 'REJECTED'
          : ['APPROVED', 'SETTLED'].includes(msStatus)
            ? 'APPROVED'
            : msStatus === 'REJECTED'
              ? 'REJECTED'
              : engineerVerificationStatus === 'PASSED'
                ? 'PENDING_APPROVAL'
                : 'PENDING';

        const engineerVerified = engineerVerificationStatus === 'PASSED';
        const departmentApproved = departmentApprovalStatus === 'APPROVED';
        const precedingApprovalsComplete = engineerVerified && departmentApproved;

        const linkedPayment = payments.find((py: any) => py.milestoneId === ms.id) || null;
        const payStatus = linkedPayment ? String(linkedPayment.status || '').toUpperCase().trim() : null;
        const payAmount = linkedPayment ? BigInt(linkedPayment.amountPaise || 0) : 0n;

        const approvedAmount = payStatus === 'APPROVED' ? payAmount : 0n;
        const settledAmount = payStatus === 'SETTLED' ? payAmount : 0n;

        let financeEligibilityStatus = 'NOT_ELIGIBLE';
        let financeEligibilityLabel = 'Awaiting Preceding Approvals';
        let financeEligible = false;

        if (!project.budgetAllocated) {
          financeEligibilityStatus = 'AWAITING_BUDGET_ALLOCATION';
          financeEligibilityLabel = 'Awaiting Admin Budget Allocation';
        } else if (!precedingApprovalsComplete) {
          financeEligibilityStatus = 'AWAITING_PRECEDING_APPROVALS';
          financeEligibilityLabel = engineerVerified
            ? 'Awaiting Department Approval'
            : 'Awaiting Engineer Verification';
        } else if (!linkedPayment) {
          financeEligibilityStatus = 'ELIGIBLE_NO_PAYMENT_REQUEST';
          financeEligibilityLabel = 'Eligible — Awaiting Payment Request';
          financeEligible = true;
        } else if (payStatus === 'REQUESTED') {
          financeEligibilityStatus = 'READY_FOR_FIRST_APPROVAL';
          financeEligibilityLabel = 'Eligible — Sign Approval (1/2)';
          financeEligible = true;
        } else if (payStatus === 'PARTIALLY_APPROVED') {
          financeEligibilityStatus = 'READY_FOR_SECOND_APPROVAL';
          financeEligibilityLabel = 'Eligible — Co-Sign Approval (2/2)';
          financeEligible = true;
        } else if (payStatus === 'APPROVED') {
          financeEligibilityStatus = 'READY_FOR_SETTLEMENT';
          financeEligibilityLabel = 'Dual-Approved — Ready for Bank Settlement';
          financeEligible = true;
        } else if (payStatus === 'SETTLED') {
          financeEligibilityStatus = 'SETTLED';
          financeEligibilityLabel = 'Settled & Disbursed';
        } else {
          financeEligibilityStatus = payStatus || 'UNKNOWN';
          financeEligibilityLabel = payStatus || 'Unknown';
        }

        return {
          id: ms.id,
          sequenceNumber: ms.sequenceNumber,
          title: ms.title,
          status: ms.status,
          allocatedAmountPaise: ms.allocatedAmountPaise,
          allocatedAmountFormatted: ms.allocatedAmountFormatted,
          engineerVerificationStatus,
          engineerVerified,
          departmentApprovalStatus,
          departmentApproved,
          precedingApprovalsComplete,
          financeEligible,
          financeEligibilityStatus,
          financeEligibilityLabel,
          paymentId: linkedPayment?.id || null,
          paymentReference: linkedPayment?.paymentReference || null,
          paymentStatus: payStatus,
          paymentApprovalCount: linkedPayment?.approvalCount ?? 0,
          firstApproverId: linkedPayment?.firstApproverId || null,
          externalBankReference: linkedPayment?.externalBankReference || null,
          blockchainTxHash: linkedPayment?.blockchainTxHash || null,
          approvedAmountPaise: approvedAmount.toString(),
          approvedAmountFormatted: formatPaiseToINR(approvedAmount),
          settledAmountPaise: settledAmount.toString(),
          settledAmountFormatted: formatPaiseToINR(settledAmount),
        };
      });

      return res.json({
        success: true,
        data: {
          projectId,
          projectCode: project.projectCode,
          title: project.title,
          budgetAllocated: Boolean(project.budgetAllocated),
          contractor: project.contractor
            ? {
                id: project.contractor.id,
                companyName: project.contractor.companyName,
                registrationNumber: project.contractor.registrationNumber,
                walletAddress: project.contractor.walletAddress,
              }
            : null,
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
          uncommittedBudgetPaise: uncommittedBudget.toString(),
          uncommittedBudgetFormatted: formatPaiseToINR(uncommittedBudget),
          paymentCount: payments.length,
          approvedCount,
          settledCount,
          requestedCount,
          milestoneCount: formattedMilestones.length,
          milestones: formattedMilestones,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Read-only combined PostgreSQL + Sepolia FundManagement milestone payment check.
   */
  static async getMilestonePaymentStatus(req: Request, res: Response, next: NextFunction) {
    try {
      const { milestoneId } = req.params;
      const milestone = await dbStore.getMilestoneById(milestoneId);
      if (!milestone) {
        return res.status(404).json({ success: false, error: 'Milestone not found.' });
      }

      const project = await dbStore.getProjectById(milestone.projectId);
      if (!project) {
        return res.status(404).json({ success: false, error: 'Project not found for milestone.' });
      }

      if (
        req.user?.role === 'CONTRACTOR' &&
        (!req.user.contractorId || project.contractorId !== req.user.contractorId)
      ) {
        return res.status(403).json({
          success: false,
          error: 'Access denied: contractors may only inspect milestones for their own assigned projects.',
        });
      }

      const payments = await dbStore.getPayments({ projectId: project.id });
      const dbPayment = payments.find((p: any) => p.milestoneId === milestone.id) || null;

      let onChain: any = null;
      if (
        milestone.onChainMilestoneId !== null &&
        milestone.onChainMilestoneId !== undefined &&
        (Number(project.chainId) === SEPOLIA_CHAIN_ID || Number(milestone.chainId) === SEPOLIA_CHAIN_ID)
      ) {
        onChain = await blockchainSyncService.getMilestoneOnChainPaymentState(
          milestone.onChainMilestoneId
        );
      }

      const onChainExists = Boolean(onChain?.available && onChain.exists);
      const needsReconciliation = Boolean(onChainExists && !dbPayment);
      const statusMismatch = Boolean(onChainExists && dbPayment && onChain.state && dbPayment.status !== onChain.state);
      const effectiveBudgetAllocated = Boolean(
        project.budgetAllocated || (onChain?.available && onChain.budgetAllocatedOnChain === true)
      );
      const canRequestNewPayment =
        milestone.status === 'APPROVED' &&
        effectiveBudgetAllocated &&
        !dbPayment &&
        !onChainExists;

      return res.json({
        success: true,
        data: {
          milestoneId: milestone.id,
          projectId: project.id,
          projectCode: project.projectCode,
          onChainProjectId: project.onChainProjectId?.toString() || null,
          onChainMilestoneId: milestone.onChainMilestoneId?.toString() || null,
          milestoneStatus: milestone.status,
          budgetAllocated: effectiveBudgetAllocated,
          dbPayment: dbPayment ? serializePayment(dbPayment) : null,
          onChain,
          needsReconciliation,
          statusMismatch,
          canRequestNewPayment,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Idempotently reconciles an existing Sepolia FundManagement payment request into PostgreSQL
   * after verifying the original PaymentRequested receipt, event, milestone ID, project ID, and contractor wallet.
   * Never broadcasts a duplicate transaction or creates duplicate records.
   */
  static async reconcileMilestonePayment(req: Request, res: Response, next: NextFunction) {
    try {
      const { milestoneId } = req.params;
      const providedTxHash = req.body?.blockchainTxHash ? String(req.body.blockchainTxHash).trim() : '';

      const milestoneLookup = await dbStore.getMilestoneById(milestoneId);
      if (!milestoneLookup) {
        return res.status(404).json({ success: false, error: 'Milestone not found.' });
      }

      const projectLookup = await dbStore.getProjectById(milestoneLookup.projectId);
      if (!projectLookup) {
        return res.status(404).json({ success: false, error: 'Project not found.' });
      }

      if (
        req.user?.role === 'CONTRACTOR' &&
        (!req.user.contractorId || projectLookup.contractorId !== req.user.contractorId)
      ) {
        return res.status(403).json({
          success: false,
          error: 'Access denied: contractors may only reconcile milestones for their own assigned projects.',
        });
      }

      return await dbStore.withResourceLock(`milestone-pay:${milestoneLookup.id}`, async () => {
        const milestone = await dbStore.getMilestoneById(milestoneId);
        const project = await dbStore.getProjectById(milestoneLookup.projectId);
        if (!milestone || !project) {
          return res.status(404).json({ success: false, error: 'Milestone or project not found.' });
        }

        if (milestone.onChainMilestoneId === null || milestone.onChainMilestoneId === undefined) {
          return res.status(400).json({
            success: false,
            error: 'Milestone does not have a valid onChainMilestoneId for Sepolia reconciliation.',
          });
        }

        const onChain = await blockchainSyncService.getMilestoneOnChainPaymentState(milestone.onChainMilestoneId);
        if (!onChain.available) {
          return res.status(503).json({
            success: false,
            error: onChain.error || 'Sepolia RPC unavailable while inspecting FundManagement payment state.',
          });
        }
        if (!onChain.exists || !onChain.onChainPaymentId) {
          return res.status(404).json({
            success: false,
            error: 'No payment request exists yet on Sepolia FundManagement for this milestone.',
          });
        }

        if (
          project.onChainProjectId !== null &&
          project.onChainProjectId !== undefined &&
          onChain.onChainProjectId &&
          BigInt(project.onChainProjectId) !== BigInt(onChain.onChainProjectId)
        ) {
          return res.status(400).json({
            success: false,
            error: `On-chain payment projectId (${onChain.onChainProjectId}) does not match project (${project.onChainProjectId.toString()}).`,
          });
        }

        const expectedContractorWallet = project.contractor?.walletAddress || '';
        if (
          expectedContractorWallet &&
          onChain.contractor &&
          expectedContractorWallet.toLowerCase() !== onChain.contractor.toLowerCase()
        ) {
          return res.status(400).json({
            success: false,
            error: `On-chain contractor wallet (${onChain.contractor}) does not match assigned contractor (${expectedContractorWallet}).`,
          });
        }

        if (
          onChain.amountPaise &&
          BigInt(onChain.amountPaise) !== BigInt(milestone.allocatedAmountPaise)
        ) {
          return res.status(400).json({
            success: false,
            error: `On-chain payment amount (${onChain.amountPaise}) does not match milestone allocation (${milestone.allocatedAmountPaise.toString()}).`,
          });
        }

        const payments = await dbStore.getPayments({ projectId: project.id });
        const existingPayment = payments.find((p: any) => p.milestoneId === milestone.id) || null;

        let txHash = providedTxHash || existingPayment?.blockchainTxHash || '';
        if (!txHash && onChain.requestedAt) {
          const foundEvent = await blockchainSyncService.findPaymentRequestedTxForOnChainPayment({
            onChainPaymentId: onChain.onChainPaymentId,
            requestedAtTimestamp: onChain.requestedAt,
          });
          if (foundEvent?.txHash) {
            txHash = foundEvent.txHash;
          }
        }

        if (!txHash) {
          return res.status(400).json({
            success: false,
            error: 'Could not locate or verify the original Sepolia PaymentRequested transaction hash.',
          });
        }

        const txVerify = await blockchainSyncService.verifyPaymentRequestedTransaction({
          txHash,
          expectedOnChainProjectId: project.onChainProjectId,
          expectedOnChainMilestoneId: milestone.onChainMilestoneId,
          expectedContractorWallet: expectedContractorWallet || onChain.contractor,
          expectedAmountPaise: BigInt(milestone.allocatedAmountPaise),
          signerAddress: onChain.requestedBy || expectedContractorWallet || onChain.contractor,
          overrides: { skipReplayCheck: true },
        });

        if (!txVerify.isValid || txVerify.onChainPaymentId !== BigInt(onChain.onChainPaymentId)) {
          return res.status(400).json({
            success: false,
            error: txVerify.error || 'Verified PaymentRequested receipt does not match on-chain payment state.',
          });
        }

        if (existingPayment) {
          const targetStatus = onChain.state || existingPayment.status;
          const needsUpdate =
            existingPayment.status !== targetStatus ||
            existingPayment.approvalCount !== onChain.approvalCount ||
            !existingPayment.onChainPaymentId ||
            !existingPayment.blockchainTxHash ||
            !existingPayment.chainId ||
            !existingPayment.contractAddress;

          if (!needsUpdate) {
            return res.json({
              success: true,
              reconciled: false,
              alreadyInSync: true,
              message: 'Payment record is already synchronized with Sepolia FundManagement.',
              data: serializePayment(existingPayment),
            });
          }

          const updated = await dbStore.updatePayment(existingPayment.id, {
            status: targetStatus,
            approvalCount: onChain.approvalCount,
            externalBankReference: onChain.externalBankReference || existingPayment.externalBankReference,
            onChainPaymentId: BigInt(onChain.onChainPaymentId),
            chainId: onChain.chainId,
            contractAddress: onChain.fundAddress,
            blockchainTxHash: existingPayment.blockchainTxHash || txHash,
          });

          await dbStore.createAuditLog({
            userId: req.user!.id,
            userRole: req.user!.role,
            action: 'PAYMENT_STATUS_SYNCHRONIZED_FROM_CHAIN',
            resourceType: 'Payment',
            resourceId: existingPayment.id,
            details: {
              previousStatus: existingPayment.status,
              newStatus: targetStatus,
              onChainPaymentId: onChain.onChainPaymentId,
              txHash,
            },
            ipAddress: req.ip,
          });

          return res.json({
            success: true,
            reconciled: true,
            updated: true,
            message: 'Existing payment status synchronized from verified Sepolia state.',
            data: serializePayment(updated),
          });
        }

        const requesterUser = onChain.requestedBy
          ? await dbStore.findUserByWallet(onChain.requestedBy)
          : null;
        const requestedById = requesterUser?.id || req.user!.id;
        const paymentReference = `PAY/2026/PWD/${Math.floor(10000 + Math.random() * 90000)}`;

        const created = await dbStore.createPayment({
          paymentReference,
          projectId: project.id,
          milestoneId: milestone.id,
          amountPaise: BigInt(onChain.amountPaise || milestone.allocatedAmountPaise),
          requestedById,
          onChainPaymentId: BigInt(onChain.onChainPaymentId),
          chainId: onChain.chainId,
          contractAddress: onChain.fundAddress,
          status: onChain.state || 'REQUESTED',
          approvalCount: onChain.approvalCount,
          externalBankReference: onChain.externalBankReference || null,
          blockchainTxHash: txHash,
          isSimulated: false,
        });

        const existingTx = await dbStore.findBlockchainTx(txHash);
        if (!existingTx) {
          await blockchainSyncService.recordConfirmedTransaction({
            txHash,
            contractName: 'FundManagement',
            contractAddress: onChain.fundAddress || getDeployedContractAddress('FundManagement') || '0x0000000000000000000000000000000000000000',
            methodName: 'requestPayment',
            blockNumber: txVerify.blockNumber !== undefined ? BigInt(txVerify.blockNumber) : undefined,
            gasUsed: txVerify.gasUsed !== undefined ? BigInt(txVerify.gasUsed) : undefined,
            isSimulated: false,
            entityType: 'Payment',
            entityId: created.id,
          });
        }

        await dbStore.createAuditLog({
          userId: req.user!.id,
          userRole: req.user!.role,
          action: 'PAYMENT_RECONCILED_FROM_CHAIN',
          resourceType: 'Payment',
          resourceId: created.id,
          details: {
            paymentReference,
            milestoneId: milestone.id,
            onChainMilestoneId: onChain.onChainMilestoneId,
            onChainPaymentId: onChain.onChainPaymentId,
            status: onChain.state,
            txHash,
          },
          ipAddress: req.ip,
        });

        return res.json({
          success: true,
          reconciled: true,
          created: true,
          message: 'Existing Sepolia payment request verified and synchronized into PostgreSQL.',
          data: serializePayment(created),
        });
      });
    } catch (err) {
      next(err);
    }
  }
}
