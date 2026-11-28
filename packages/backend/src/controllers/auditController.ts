import { Request, Response, NextFunction } from 'express';
import { dbStore } from '../db/prisma';
import { auditService } from '../services/auditService';

export class AuditController {
  static async getSuspiciousActivity(req: Request, res: Response, next: NextFunction) {
    try {
      const alerts = auditService.getSuspiciousActivityAlerts();
      const overview = auditService.getAuditorFinancialOverview();

      return res.json({
        success: true,
        alertsCount: alerts.length,
        overview,
        data: alerts,
      });
    } catch (err) {
      next(err);
    }
  }

  static async getAuditLogs(req: Request, res: Response, next: NextFunction) {
    try {
      const logs = dbStore.getAuditLogs();
      return res.json({
        success: true,
        count: logs.length,
        data: logs,
      });
    } catch (err) {
      next(err);
    }
  }

  static async exportAuditReport(req: Request, res: Response, next: NextFunction) {
    try {
      const overview = auditService.getAuditorFinancialOverview();
      const alerts = auditService.getSuspiciousActivityAlerts();
      const projects = dbStore.getProjects();
      const payments = dbStore.getPayments();

      const report = {
        generatedAt: new Date().toISOString(),
        auditor: req.user?.fullName || 'Lead Auditor',
        financialOverview: overview,
        anomaliesDetected: alerts,
        activeProjectsSummary: projects.map((p) => ({
          projectCode: p.projectCode,
          title: p.title,
          status: p.status,
          totalBudget: p.totalBudgetPaise.toString(),
          disbursed: p.disbursedAmountPaise.toString(),
        })),
        settledPaymentsCount: payments.filter((py) => py.status === 'SETTLED').length,
      };

      return res.json({
        success: true,
        report,
      });
    } catch (err) {
      next(err);
    }
  }
}
