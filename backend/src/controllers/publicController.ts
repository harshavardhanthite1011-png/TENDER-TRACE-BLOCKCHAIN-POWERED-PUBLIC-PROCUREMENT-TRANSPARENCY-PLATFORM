import { Request, Response, NextFunction } from 'express';
import { dbStore } from '../db/prisma';
import { formatPaiseToINR } from '@tendertrace/shared';
import { blockchainSyncService } from '../services/blockchainSyncService';
import { buildPublicVerificationMeta } from '../services/governanceHelpers';
import { formatMilestoneList } from '../services/milestoneFormatter';

export class PublicController {
  static async getPlatformOverview(_req: Request, res: Response, next: NextFunction) {
    try {
      const tenders = await dbStore.getTenders();
      const projects = await dbStore.getProjects();
      const payments = await dbStore.getPayments();

      let totalPublicBudgetPaise = 0n;
      let totalSettledPaise = 0n;

      for (const t of tenders) {
        totalPublicBudgetPaise += BigInt(t.estimatedBudgetPaise);
      }

      for (const p of payments) {
        if (p.status === 'SETTLED') {
          totalSettledPaise += BigInt(p.amountPaise);
        }
      }

      const activeTendersCount = tenders.filter((t) => t.status === 'PUBLISHED').length;
      const awardedTendersCount = tenders.filter((t) => t.status === 'AWARDED').length;
      const completedMilestonesCount = await dbStore.getMilestonesCountSettled();

      return res.json({
        success: true,
        data: {
          totalTenders: tenders.length,
          activeTenders: activeTendersCount,
          awardedTenders: awardedTendersCount,
          activeProjects: projects.length,
          completedMilestones: completedMilestonesCount,
          totalBudgetPaise: totalPublicBudgetPaise.toString(),
          totalBudgetFormatted: formatPaiseToINR(totalPublicBudgetPaise),
          totalSettledPaise: totalSettledPaise.toString(),
          totalSettledFormatted: formatPaiseToINR(totalSettledPaise),
        },
      });
    } catch (err) {
      next(err);
    }
  }

  static async listPublicTenders(req: Request, res: Response, next: NextFunction) {
    try {
      const { category, search, status } = req.query as any;
      const tenders = await dbStore.getTenders({ category, search, status });
      const departments = await dbStore.getDepartments();

      const visibleTenders = tenders.filter(
        (t: any) =>
          t.status !== 'DRAFT' ||
          t.isArchived ||
          ['CANCELLED', 'REJECTED', 'SUSPENDED', 'ARCHIVED'].includes(t.verificationStatus)
      );

      const sanitized = visibleTenders.map((t: any) => ({
        id: t.id,
        tenderNumber: t.tenderNumber,
        title: t.title,
        description: t.description,
        departmentId: t.departmentId,
        departmentName: t.department?.name || departments.find((d: any) => d.id === t.departmentId)?.name || 'Government Dept',
        estimatedBudgetPaise: t.estimatedBudgetPaise.toString(),
        estimatedBudgetFormatted: formatPaiseToINR(t.estimatedBudgetPaise),
        category: t.category,
        location: t.location,
        status: t.status,
        bidOpeningDate: t.bidOpeningDate,
        bidClosingDate: t.bidClosingDate,
        onChainTenderId: t.onChainTenderId !== undefined && t.onChainTenderId !== null ? t.onChainTenderId.toString() : undefined,
        blockchainTxHash: t.blockchainTxHash,
        ...buildPublicVerificationMeta(t),
      }));

      return res.json({
        success: true,
        count: sanitized.length,
        data: sanitized,
      });
    } catch (err) {
      next(err);
    }
  }

  static async getPublicProjectDetails(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const project = await dbStore.getProjectById(id);

      if (!project) {
        return res.status(404).json({ success: false, error: 'Project not found.' });
      }

      const totalBudget = BigInt(project.totalBudgetPaise);
      const disbursed = BigInt(project.disbursedAmountPaise || 0n);
      const remaining = totalBudget > disbursed ? totalBudget - disbursed : 0n;

      // Sanitize milestones via shared formatter (public progress & payment refs only; omit private notes/docs)
      const publicMilestones = formatMilestoneList(project.milestones || [], {
        projectStartDate: project.startDate,
        projectPayments: project.payments,
        includePrivateDetails: false,
      });

      // Sanitize settled payments only (do not expose internal bank details)
      const publicSettledPayments = (project.payments || [])
        .filter((py: any) => py.status === 'SETTLED')
        .map((py: any) => ({
          id: py.id,
          paymentReference: py.paymentReference,
          amountFormatted: formatPaiseToINR(py.amountPaise),
          status: py.status,
          settledAt: py.settledAt,
          blockchainTxHash: py.blockchainTxHash,
          isSimulated: py.isSimulated,
        }));

      const linkedTender = project.tender ? buildPublicVerificationMeta(project.tender) : null;

      return res.json({
        success: true,
        data: {
          id: project.id,
          projectCode: project.projectCode,
          title: project.title,
          description: project.description,
          department: project.department?.name,
          contractor: project.contractor?.companyName,
          status: project.status,
          onChainProjectId:
            project.onChainProjectId !== undefined && project.onChainProjectId !== null
              ? project.onChainProjectId.toString()
              : undefined,
          budgetAllocated: Boolean(project.budgetAllocated),
          budgetAllocationTxHash: project.budgetAllocationTxHash || null,
          tenderNumber: project.tender?.tenderNumber || null,
          tenderTitle: project.tender?.title || null,
          tenderStatus: project.tender?.status || null,
          tenderBlockchainTxHash: project.tender?.blockchainTxHash || null,
          tenderVerification: linkedTender,
          startDate: project.startDate,
          targetCompletionDate: project.targetCompletionDate,
          totalBudgetFormatted: formatPaiseToINR(totalBudget),
          disbursedAmountFormatted: formatPaiseToINR(disbursed),
          remainingBudgetFormatted: formatPaiseToINR(remaining),
          milestonesCount: publicMilestones.length,
          milestonesConfigured: publicMilestones.length > 0,
          milestones: publicMilestones,
          settledPayments: publicSettledPayments,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  static async getPublicProjectMilestones(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const project = await dbStore.getProjectById(id);
      if (!project) {
        return res.status(404).json({ success: false, error: 'Project not found.' });
      }

      const publicMilestones = formatMilestoneList(project.milestones || [], {
        projectStartDate: project.startDate,
        projectPayments: project.payments,
        includePrivateDetails: false,
      });

      return res.json({
        success: true,
        data: {
          projectId: project.id,
          projectCode: project.projectCode,
          title: project.title,
          tenderNumber: project.tender?.tenderNumber || null,
          contractor: project.contractor?.companyName || null,
          totalBudgetFormatted: formatPaiseToINR(BigInt(project.totalBudgetPaise)),
          milestonesCount: publicMilestones.length,
          milestonesConfigured: publicMilestones.length > 0,
          milestones: publicMilestones,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  static async verifyBlockchainTransaction(req: Request, res: Response, next: NextFunction) {
    try {
      const { txHash } = req.params;
      const verification = await blockchainSyncService.verifyTransaction(txHash);

      // Sepolia is the sole application blockchain network; only emit Etherscan link for real confirmed non-simulated txs
      const explorerUrl = (!verification.isSimulated && verification.isValid && verification.status === 'CONFIRMED')
        ? `https://sepolia.etherscan.io/tx/${txHash}`
        : null;

      return res.json({
        success: true,
        data: {
          txHash,
          ...verification,
          explorerUrl,
          verifiedAt: new Date(),
        },
      });
    } catch (err) {
      next(err);
    }
  }

  static async submitComplaint(req: Request, res: Response, next: NextFunction) {
    try {
      const { projectId, citizenName, contactEmail, subject, description, evidenceUrl } = req.body;

      if (!projectId || !subject || !description) {
        return res.status(400).json({
          success: false,
          error: 'projectId, subject, and description are required.',
        });
      }

      const complaint = await dbStore.createComplaint({
        projectId,
        citizenName: citizenName || 'Anonymous Citizen',
        contactEmail: contactEmail || '',
        subject,
        description,
        evidenceUrl,
      });

      return res.status(201).json({
        success: true,
        message: 'Grievance submitted successfully. It will be reviewed by the auditing authority.',
        data: complaint,
      });
    } catch (err) {
      next(err);
    }
  }
}
