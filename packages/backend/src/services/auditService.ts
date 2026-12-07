import { dbStore } from '../db/prisma';
import { formatPaiseToINR } from '@tendertrace/shared';

export interface AnomalyAlert {
  id: string;
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  category: 'BID_COLLUSION' | 'BUDGET_OVERRUN' | 'TIMING_ANOMALY' | 'DISPUTE_SURGE';
  title: string;
  description: string;
  projectId?: string;
  tenderId?: string;
  detectedAt: Date;
}

export class AuditService {
  /**
   * Forensic analysis engine that identifies suspicious procurement patterns
   */
  async getSuspiciousActivityAlerts(): Promise<AnomalyAlert[]> {
    const alerts: AnomalyAlert[] = [];
    const tenders = await dbStore.getTenders();
    const projects = await dbStore.getProjects();

    // 1. Check for Bid Closeness / Potential Bid Rigging
    for (const tender of tenders) {
      const allBids = await dbStore.getBidsForTender(tender.id);
      const bids = allBids.filter((b: any) => b.bidAmountPaise);
      if (bids.length >= 2) {
        const amounts = bids.map((b) => Number(b.bidAmountPaise));
        amounts.sort((a, b) => a - b);
        const l1 = amounts[0];
        const l2 = amounts[1];
        const diffPercent = ((l2 - l1) / l1) * 100;

        if (diffPercent < 3.0) {
          alerts.push({
            id: `alert-bid-${tender.id}`,
            severity: 'MEDIUM',
            category: 'BID_COLLUSION',
            title: `Suspiciously Tight Bid Clustering on ${tender.tenderNumber}`,
            description: `Bids from top tenderers differ by only ${diffPercent.toFixed(2)}% (L1: ${formatPaiseToINR(l1)}, L2: ${formatPaiseToINR(l2)}). Check for horizontal tender collusion.`,
            tenderId: tender.id,
            detectedAt: new Date(),
          });
        }
      }
    }

    // 2. Check for Project Budget & Expenditure Discrepancies
    for (const project of projects) {
      const totalBudget = BigInt(project.totalBudgetPaise);
      const disbursed = BigInt(project.disbursedAmountPaise || 0n);

      if (disbursed > totalBudget) {
        alerts.push({
          id: `alert-budget-${project.id}`,
          severity: 'HIGH',
          category: 'BUDGET_OVERRUN',
          title: `Budget Limit Exceeded on Project ${project.projectCode}`,
          description: `Disbursed amount (${formatPaiseToINR(disbursed)}) exceeds allocated project budget (${formatPaiseToINR(totalBudget)}).`,
          projectId: project.id,
          detectedAt: new Date(),
        });
      }

      // Check complaints surge
      const complaints = await dbStore.getComplaints(project.id);
      if (complaints.length >= 2) {
        alerts.push({
          id: `alert-comp-${project.id}`,
          severity: 'LOW',
          category: 'DISPUTE_SURGE',
          title: `Multiple Citizen Inquiries Logged for ${project.title}`,
          description: `${complaints.length} public inquiries or grievances have been registered against this highway link.`,
          projectId: project.id,
          detectedAt: new Date(),
        });
      }
    }

    return alerts;
  }

  /**
   * Generates aggregated forensic financial statistics for Auditors
   */
  async getAuditorFinancialOverview() {
    const projects = await dbStore.getProjects();
    const payments = await dbStore.getPayments();

    let totalAllocatedPaise = 0n;
    let totalSettledPaise = 0n;
    let totalPendingApprovalPaise = 0n;

    for (const p of projects) {
      totalAllocatedPaise += BigInt(p.totalBudgetPaise);
    }

    for (const py of payments) {
      if (py.status === 'SETTLED') {
        totalSettledPaise += BigInt(py.amountPaise);
      } else if (py.status === 'REQUESTED' || py.status === 'PARTIALLY_APPROVED' || py.status === 'APPROVED') {
        totalPendingApprovalPaise += BigInt(py.amountPaise);
      }
    }

    const remainingRecordedBudgetPaise = totalAllocatedPaise - totalSettledPaise;

    return {
      totalProjects: projects.length,
      totalAllocatedPaise: totalAllocatedPaise.toString(),
      totalAllocatedFormatted: formatPaiseToINR(totalAllocatedPaise),
      totalSettledPaise: totalSettledPaise.toString(),
      totalSettledFormatted: formatPaiseToINR(totalSettledPaise),
      totalPendingApprovalPaise: totalPendingApprovalPaise.toString(),
      totalPendingApprovalFormatted: formatPaiseToINR(totalPendingApprovalPaise),
      remainingRecordedBudgetPaise: remainingRecordedBudgetPaise.toString(),
      remainingRecordedBudgetFormatted: formatPaiseToINR(remainingRecordedBudgetPaise),
      settlementRatioPercent:
        totalAllocatedPaise > 0n
          ? Number((totalSettledPaise * 10000n) / totalAllocatedPaise) / 100
          : 0,
    };
  }
}

export const auditService = new AuditService();
