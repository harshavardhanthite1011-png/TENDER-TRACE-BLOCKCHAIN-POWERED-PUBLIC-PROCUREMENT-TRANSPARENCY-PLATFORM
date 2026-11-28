import { Request, Response, NextFunction } from 'express';
import { dbStore } from '../db/prisma';
import { formatPaiseToINR, inrToPaise } from '@tendertrace/shared';

export class ProjectController {
  static async listProjects(req: Request, res: Response, next: NextFunction) {
    try {
      const projects = dbStore.getProjects();

      const formatted = projects.map((p) => ({
        ...p,
        totalBudgetPaise: p.totalBudgetPaise.toString(),
        totalBudgetFormatted: formatPaiseToINR(p.totalBudgetPaise),
        disbursedAmountPaise: p.disbursedAmountPaise.toString(),
        disbursedAmountFormatted: formatPaiseToINR(p.disbursedAmountPaise),
        milestonesCount: p.milestones?.length || 0,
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

  static async getProjectById(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const project = dbStore.getProjectById(id);

      if (!project) {
        return res.status(404).json({ success: false, error: 'Project not found.' });
      }

      const totalBudget = BigInt(project.totalBudgetPaise);
      const disbursed = BigInt(project.disbursedAmountPaise || 0n);
      const remaining = totalBudget > disbursed ? totalBudget - disbursed : 0n;

      const formattedMilestones = (project.milestones || []).map((m: any) => ({
        ...m,
        allocatedAmountPaise: m.allocatedAmountPaise.toString(),
        allocatedAmountFormatted: formatPaiseToINR(m.allocatedAmountPaise),
      }));

      const formattedPayments = (project.payments || []).map((py: any) => ({
        ...py,
        amountPaise: py.amountPaise.toString(),
        amountFormatted: formatPaiseToINR(py.amountPaise),
      }));

      return res.json({
        success: true,
        data: {
          ...project,
          totalBudgetPaise: totalBudget.toString(),
          totalBudgetFormatted: formatPaiseToINR(totalBudget),
          disbursedAmountPaise: disbursed.toString(),
          disbursedAmountFormatted: formatPaiseToINR(disbursed),
          remainingBudgetPaise: remaining.toString(),
          remainingBudgetFormatted: formatPaiseToINR(remaining),
          milestones: formattedMilestones,
          payments: formattedPayments,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  static async configureMilestones(req: Request, res: Response, next: NextFunction) {
    try {
      const { id: projectId } = req.params;
      const { milestones } = req.body; // Array of { title, description, allocatedAmountRupees, sequenceNumber }

      const project = dbStore.getProjectById(projectId);
      if (!project) {
        return res.status(404).json({ success: false, error: 'Project not found.' });
      }

      if (!Array.isArray(milestones) || milestones.length === 0) {
        return res.status(400).json({ success: false, error: 'Milestones array is required.' });
      }

      let totalAllocated = 0n;
      const createdMilestones = [];

      for (let i = 0; i < milestones.length; i++) {
        const item = milestones[i];
        const amount = item.allocatedAmountPaise ? BigInt(item.allocatedAmountPaise) : inrToPaise(item.allocatedAmountRupees);
        totalAllocated += amount;

        const ms = dbStore.createMilestone({
          projectId: project.id,
          sequenceNumber: item.sequenceNumber || i + 1,
          title: item.title,
          description: item.description || '',
          estimatedDurationDays: item.estimatedDurationDays || 30,
          allocatedAmountPaise: amount,
          status: 'PENDING',
        });
        createdMilestones.push(ms);
      }

      return res.status(201).json({
        success: true,
        message: `${createdMilestones.length} milestones successfully configured for project.`,
        data: createdMilestones,
      });
    } catch (err) {
      next(err);
    }
  }
}
