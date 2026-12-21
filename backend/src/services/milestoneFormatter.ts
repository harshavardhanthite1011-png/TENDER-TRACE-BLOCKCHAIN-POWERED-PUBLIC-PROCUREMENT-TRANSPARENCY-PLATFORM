import { formatPaiseToINR } from '@tendertrace/shared';

export interface FormattedMilestoneOptions {
  projectStartDate?: Date | string | null;
  projectPayments?: any[];
  includePrivateDetails?: boolean;
}

export function deriveMilestoneDisplayStage(
  milestoneStatus: string,
  payment?: { status?: string | null } | null
): {
  stageKey: string;
  stageLabel: string;
} {
  if (milestoneStatus === 'SETTLED' || payment?.status === 'SETTLED') {
    return { stageKey: 'PAYMENT_RELEASED', stageLabel: 'Payment Released' };
  }
  if (payment && ['REQUESTED', 'PARTIALLY_APPROVED', 'APPROVED'].includes(String(payment.status))) {
    return { stageKey: 'PAYMENT_REQUESTED', stageLabel: 'Payment Requested' };
  }
  switch (milestoneStatus) {
    case 'APPROVED':
      return { stageKey: 'APPROVED', stageLabel: 'Approved' };
    case 'INSPECTED_PASSED':
      return { stageKey: 'UNDER_INSPECTION', stageLabel: 'Inspection Passed (Awaiting Officer Approval)' };
    case 'INSPECTED_FAILED':
    case 'REJECTED':
      return { stageKey: 'REJECTED', stageLabel: 'Rejected / Revision Required' };
    case 'SUBMITTED':
      return { stageKey: 'SUBMITTED', stageLabel: 'Submitted for Inspection' };
    case 'PENDING':
    default:
      return { stageKey: 'NOT_STARTED', stageLabel: 'Not Started' };
  }
}

export function formatMilestoneList(milestones: any[] = [], options: FormattedMilestoneOptions = {}) {
  const sorted = [...milestones].sort((a, b) => Number(a.sequenceNumber) - Number(b.sequenceNumber));
  const startDateMs = options.projectStartDate ? new Date(options.projectStartDate).getTime() : NaN;
  const hasValidStart = Number.isFinite(startDateMs);
  let cumulativeDays = 0;

  return sorted.map((m) => {
    const durationDays = Number(m.estimatedDurationDays || 0);
    cumulativeDays += durationDays > 0 ? durationDays : 0;
    const plannedDeadline =
      hasValidStart && durationDays > 0
        ? new Date(startDateMs + cumulativeDays * 86400 * 1000).toISOString()
        : null;

    const rawPayment =
      m.payment ||
      (Array.isArray(m.payments) && m.payments.length > 0 ? m.payments[0] : null) ||
      (Array.isArray(options.projectPayments)
        ? options.projectPayments.find((py) => py.milestoneId === m.id) || null
        : null);

    const amountBig = BigInt(m.allocatedAmountPaise || 0);
    const displayStage = deriveMilestoneDisplayStage(m.status, rawPayment);

    const approvals = Array.isArray(m.approvals) ? m.approvals : [];
    const latestEngineerReview = [...approvals]
      .reverse()
      .find((a) => a.approverRole === 'ENGINEER');
    const latestRejection = [...approvals]
      .reverse()
      .find((a) => a.decision === 'REJECTED');

    const base: Record<string, any> = {
      id: m.id,
      projectId: m.projectId,
      sequenceNumber: Number(m.sequenceNumber),
      title: m.title,
      description: m.description || '',
      estimatedDurationDays: durationDays,
      plannedDeadline,
      allocatedAmountPaise: amountBig.toString(),
      allocatedAmountFormatted: formatPaiseToINR(amountBig),
      status: m.status,
      displayStageKey: displayStage.stageKey,
      displayStageLabel: displayStage.stageLabel,
      onChainMilestoneId:
        m.onChainMilestoneId !== undefined && m.onChainMilestoneId !== null
          ? m.onChainMilestoneId.toString()
          : undefined,
      chainId: m.chainId ?? null,
      contractAddress: m.contractAddress ?? null,
      evidenceHash: m.evidenceHash || null,
      evidenceCount: Array.isArray(m.evidence) ? m.evidence.length : 0,
      blockchainTxHash: m.blockchainTxHash || null,
      payment: rawPayment
        ? {
            id: rawPayment.id,
            paymentReference: rawPayment.paymentReference,
            status: rawPayment.status,
            amountPaise: BigInt(rawPayment.amountPaise || 0).toString(),
            amountFormatted: formatPaiseToINR(BigInt(rawPayment.amountPaise || 0)),
            blockchainTxHash: rawPayment.blockchainTxHash || null,
            settledAt: rawPayment.settledAt || null,
            isSimulated: Boolean(rawPayment.isSimulated),
          }
        : null,
    };

    if (options.includePrivateDetails) {
      base.inspectionRemarks = latestEngineerReview?.comments || null;
      base.rejectionReason = latestRejection?.comments || null;
      base.approvals = approvals;
      base.evidence = Array.isArray(m.evidence)
        ? m.evidence.map((ev: any) => ({
            id: ev.id,
            title: ev.title,
            description: ev.description,
            evidenceType: ev.evidenceType,
            fileHash: ev.fileHash,
            fileUrl: ev.fileUrl,
            timestamp: ev.timestamp,
          }))
        : [];
    }

    return base;
  });
}

export function formatProjectSummary(p: any, includePrivateDetails = true) {
  const formattedMilestones = formatMilestoneList(p.milestones || [], {
    projectStartDate: p.startDate,
    projectPayments: p.payments,
    includePrivateDetails,
  });

  const totalBudget = BigInt(p.totalBudgetPaise || 0);
  const disbursed = BigInt(p.disbursedAmountPaise || 0n);
  const remaining = totalBudget > disbursed ? totalBudget - disbursed : 0n;
  const allocatedMilestonesTotal = (p.milestones || []).reduce(
    (sum: bigint, ms: any) => sum + BigInt(ms.allocatedAmountPaise || 0),
    0n
  );

  return {
    ...p,
    onChainProjectId:
      p.onChainProjectId !== undefined && p.onChainProjectId !== null
        ? p.onChainProjectId.toString()
        : undefined,
    chainId: p.chainId ?? null,
    contractAddress: p.contractAddress ?? null,
    budgetAllocated: Boolean(p.budgetAllocated),
    budgetAllocationTxHash: p.budgetAllocationTxHash || undefined,
    totalBudgetPaise: totalBudget.toString(),
    totalBudgetFormatted: formatPaiseToINR(totalBudget),
    disbursedAmountPaise: disbursed.toString(),
    disbursedAmountFormatted: formatPaiseToINR(disbursed),
    remainingBudgetPaise: remaining.toString(),
    remainingBudgetFormatted: formatPaiseToINR(remaining),
    allocatedMilestonesTotalPaise: allocatedMilestonesTotal.toString(),
    allocatedMilestonesTotalFormatted: formatPaiseToINR(allocatedMilestonesTotal),
    milestonesCount: formattedMilestones.length,
    milestonesConfigured: formattedMilestones.length > 0,
    milestones: formattedMilestones,
    tender: p.tender
      ? {
          id: p.tender.id,
          tenderNumber: p.tender.tenderNumber,
          title: p.tender.title,
          status: p.tender.status,
          verificationStatus: p.tender.verificationStatus,
          onChainTenderId:
            p.tender.onChainTenderId !== undefined && p.tender.onChainTenderId !== null
              ? p.tender.onChainTenderId.toString()
              : undefined,
          chainId: p.tender.chainId ?? null,
          contractAddress: p.tender.contractAddress ?? null,
          blockchainTxHash: p.tender.blockchainTxHash || null,
          plannedMilestones: Array.isArray(p.tender.plannedMilestones) ? p.tender.plannedMilestones : null,
        }
      : p.tender,
  };
}
