export interface FinanceMilestoneRow {
  id: string;
  sequenceNumber: number;
  title: string;
  status: string;
  allocatedAmountPaise: string;
  allocatedAmountFormatted: string;
  engineerVerificationStatus: string;
  engineerVerified: boolean;
  departmentApprovalStatus: string;
  departmentApproved: boolean;
  precedingApprovalsComplete: boolean;
  financeEligible: boolean;
  financeEligibilityStatus: string;
  financeEligibilityLabel: string;
  paymentId: string | null;
  paymentReference: string | null;
  paymentStatus: string | null;
  paymentApprovalCount: number;
  firstApproverId: string | null;
  externalBankReference: string | null;
  blockchainTxHash: string | null;
  approvedAmountPaise: string;
  approvedAmountFormatted: string;
  settledAmountPaise: string;
  settledAmountFormatted: string;
}

export function formatPaiseToInrLocal(paise: bigint | string | number): string {
  const num = Number(BigInt(paise || 0)) / 100;
  return '₹' + Math.round(num).toLocaleString('en-IN');
}

export function filterPaymentsByProject<T extends { projectId?: string | null }>(
  payments: T[],
  projectId: string
): T[] {
  if (!projectId) return [];
  return (payments || []).filter((p) => p?.projectId === projectId);
}

export interface ProjectPaymentAggregation {
  totalBudgetPaise: string;
  totalBudgetFormatted: string;
  approvedPaise: string;
  approvedFormatted: string;
  settledPaise: string;
  settledFormatted: string;
  requestedPaise: string;
  requestedFormatted: string;
  remainingBudgetPaise: string;
  remainingBudgetFormatted: string;
  uncommittedBudgetPaise: string;
  uncommittedBudgetFormatted: string;
  approvedCount: number;
  settledCount: number;
  requestedCount: number;
}

export function aggregateProjectPayments(
  payments: any[],
  totalBudgetPaise: bigint | string | number,
  projectId?: string
): ProjectPaymentAggregation {
  const scoped = projectId ? filterPaymentsByProject(payments, projectId) : payments || [];
  const totalBudget = BigInt(totalBudgetPaise || 0);

  let approvedTotal = 0n;
  let settledTotal = 0n;
  let requestedTotal = 0n;
  let approvedCount = 0;
  let settledCount = 0;
  let requestedCount = 0;

  for (const p of scoped) {
    const statusNorm = String(p?.status || '').toUpperCase().trim();
    const amt = BigInt(p?.amountPaise || 0);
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
  const committed = settledTotal + approvedTotal;
  const uncommittedBudget = totalBudget > committed ? totalBudget - committed : 0n;

  return {
    totalBudgetPaise: totalBudget.toString(),
    totalBudgetFormatted: formatPaiseToInrLocal(totalBudget),
    approvedPaise: approvedTotal.toString(),
    approvedFormatted: formatPaiseToInrLocal(approvedTotal),
    settledPaise: settledTotal.toString(),
    settledFormatted: formatPaiseToInrLocal(settledTotal),
    requestedPaise: requestedTotal.toString(),
    requestedFormatted: formatPaiseToInrLocal(requestedTotal),
    remainingBudgetPaise: remainingBudget.toString(),
    remainingBudgetFormatted: formatPaiseToInrLocal(remainingBudget),
    uncommittedBudgetPaise: uncommittedBudget.toString(),
    uncommittedBudgetFormatted: formatPaiseToInrLocal(uncommittedBudget),
    approvedCount,
    settledCount,
    requestedCount,
  };
}

export function deriveFinanceMilestoneRows(
  milestones: any[],
  projectPayments: any[],
  budgetAllocated: boolean,
  projectId: string
): FinanceMilestoneRow[] {
  const scopedPayments = filterPaymentsByProject(projectPayments, projectId);
  return [...(milestones || [])]
    .sort((a, b) => Number(a.sequenceNumber || 0) - Number(b.sequenceNumber || 0))
    .map((ms) => {
      if (typeof ms.financeEligibilityStatus === 'string' && ms.allocatedAmountFormatted) {
        return ms as FinanceMilestoneRow;
      }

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

      const linkedPayment =
        scopedPayments.find((py) => py.milestoneId === ms.id) || ms.payment || null;
      const payStatus = linkedPayment ? String(linkedPayment.status || '').toUpperCase().trim() : null;
      const payAmt = linkedPayment ? BigInt(linkedPayment.amountPaise || 0) : 0n;
      const approvedAmount = payStatus === 'APPROVED' ? payAmt : 0n;
      const settledAmount = payStatus === 'SETTLED' ? payAmt : 0n;

      let financeEligibilityStatus = 'AWAITING_PRECEDING_APPROVALS';
      let financeEligibilityLabel = 'Awaiting Preceding Approvals';
      let financeEligible = false;

      if (!budgetAllocated) {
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
      }

      const allocatedPaise = BigInt(ms.allocatedAmountPaise || 0);

      return {
        id: ms.id,
        sequenceNumber: Number(ms.sequenceNumber || 0),
        title: ms.title,
        status: ms.status,
        allocatedAmountPaise: allocatedPaise.toString(),
        allocatedAmountFormatted: ms.allocatedAmountFormatted || formatPaiseToInrLocal(allocatedPaise),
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
        approvedAmountFormatted: formatPaiseToInrLocal(approvedAmount),
        settledAmountPaise: settledAmount.toString(),
        settledAmountFormatted: formatPaiseToInrLocal(settledAmount),
      };
    });
}

export type ContractorMilestoneActionState =
  | 'UPLOAD_PROOF'
  | 'AWAITING_ENGINEER_VERIFICATION'
  | 'AWAITING_DEPARTMENT_APPROVAL'
  | 'AWAITING_ADMIN_BUDGET'
  | 'REQUEST_PAYMENT'
  | 'NEEDS_RECONCILIATION'
  | 'PAYMENT_REQUESTED'
  | 'PAYMENT_PARTIALLY_APPROVED'
  | 'PAYMENT_APPROVED'
  | 'PAYMENT_SETTLED'
  | 'PAYMENT_REJECTED'
  | 'MILESTONE_REJECTED';

export interface ContractorMilestoneActionInput {
  milestone: {
    id: string;
    status: string;
    onChainMilestoneId?: string | number | null;
    payment?: any;
  };
  project: {
    id: string;
    budgetAllocated?: boolean;
    chainId?: number | null;
  };
  dbPayment?: {
    id: string;
    paymentReference?: string;
    status: string;
    blockchainTxHash?: string | null;
  } | null;
  onChainPaymentStatus?: {
    available?: boolean;
    exists?: boolean;
    onChainPaymentId?: string | null;
    state?: string | null;
    budgetAllocatedOnChain?: boolean | null;
  } | null;
}

export interface ContractorMilestoneActionDecision {
  actionState: ContractorMilestoneActionState;
  label: string;
  canRequestPayment: boolean;
  canUploadProof: boolean;
  needsReconciliation: boolean;
  existingPaymentStatus: string | null;
  reason: string;
}

export function evaluateContractorMilestoneAction(
  input: ContractorMilestoneActionInput
): ContractorMilestoneActionDecision {
  const { milestone, project, dbPayment, onChainPaymentStatus } = input;
  const effectiveDbPayment = dbPayment || milestone.payment || null;
  const msStatus = String(milestone.status || '').toUpperCase().trim();
  const onChainExists = Boolean(onChainPaymentStatus?.available && onChainPaymentStatus.exists);
  const effectiveBudgetAllocated = Boolean(
    project.budgetAllocated ||
      (onChainPaymentStatus?.available && onChainPaymentStatus.budgetAllocatedOnChain === true)
  );

  // 1. Existing on-chain payment request missing from DB -> Reconcile, NEVER allow duplicate tx!
  if (onChainExists && !effectiveDbPayment) {
    const chainState = String(onChainPaymentStatus?.state || 'REQUESTED').toUpperCase();
    return {
      actionState: 'NEEDS_RECONCILIATION',
      label: 'Sync Existing On-Chain Payment',
      canRequestPayment: false,
      canUploadProof: false,
      needsReconciliation: true,
      existingPaymentStatus: chainState,
      reason: `Payment #${onChainPaymentStatus?.onChainPaymentId || '?'} already exists on Sepolia (${chainState}) and needs backend synchronization.`,
    };
  }

  // 2. Existing payment record (prefer live on-chain status if authoritative, else DB status)
  const effectivePayStatus =
    onChainExists && onChainPaymentStatus?.state
      ? String(onChainPaymentStatus.state).toUpperCase()
      : effectiveDbPayment?.status
        ? String(effectiveDbPayment.status).toUpperCase()
        : null;

  if (effectivePayStatus === 'SETTLED' || msStatus === 'SETTLED') {
    return {
      actionState: 'PAYMENT_SETTLED',
      label: 'Payment Settled',
      canRequestPayment: false,
      canUploadProof: false,
      needsReconciliation: false,
      existingPaymentStatus: 'SETTLED',
      reason: 'External bank settlement confirmed and anchored on-chain.',
    };
  }

  if (effectivePayStatus === 'APPROVED') {
    return {
      actionState: 'PAYMENT_APPROVED',
      label: 'Approved for Disbursement',
      canRequestPayment: false,
      canUploadProof: false,
      needsReconciliation: false,
      existingPaymentStatus: 'APPROVED',
      reason: 'Dual finance approval complete; awaiting Finance Officer bank UTR settlement.',
    };
  }

  if (effectivePayStatus === 'PARTIALLY_APPROVED') {
    return {
      actionState: 'PAYMENT_PARTIALLY_APPROVED',
      label: 'Awaiting Finance Co-Sign (1/2)',
      canRequestPayment: false,
      canUploadProof: false,
      needsReconciliation: false,
      existingPaymentStatus: 'PARTIALLY_APPROVED',
      reason: 'First Finance Officer signed (1/2); awaiting second distinct Finance Officer approval.',
    };
  }

  if (effectivePayStatus === 'REQUESTED') {
    return {
      actionState: 'PAYMENT_REQUESTED',
      label: 'Payment Request Submitted — Awaiting Finance Approval',
      canRequestPayment: false,
      canUploadProof: false,
      needsReconciliation: false,
      existingPaymentStatus: 'REQUESTED',
      reason: 'Payment request already submitted on-chain and awaiting dual-control Finance review.',
    };
  }

  if (effectivePayStatus === 'REJECTED') {
    const canRetryAfterReject =
      msStatus === 'APPROVED' &&
      effectiveBudgetAllocated &&
      (!onChainPaymentStatus?.available || !onChainExists);
    return {
      actionState: 'PAYMENT_REJECTED',
      label: canRetryAfterReject ? 'Payment Request Rejected (Retry Permitted)' : 'Payment Request Rejected',
      canRequestPayment: canRetryAfterReject,
      canUploadProof: false,
      needsReconciliation: false,
      existingPaymentStatus: 'REJECTED',
      reason: canRetryAfterReject
        ? 'Previous payment request was rejected by Finance Officer and cleared on-chain; eligible to submit a corrected request.'
        : 'Payment request rejected.',
    };
  }

  // 3. No active payment request -> evaluate milestone verification workflow
  if (msStatus === 'PENDING' || msStatus === 'INSPECTED_FAILED') {
    return {
      actionState: 'UPLOAD_PROOF',
      label: msStatus === 'INSPECTED_FAILED' ? 'Re-Upload Proof (Inspection Failed)' : 'Upload Proof',
      canRequestPayment: false,
      canUploadProof: true,
      needsReconciliation: false,
      existingPaymentStatus: null,
      reason: 'Contractor must submit milestone completion evidence before verification.',
    };
  }

  if (msStatus === 'SUBMITTED') {
    return {
      actionState: 'AWAITING_ENGINEER_VERIFICATION',
      label: 'Awaiting Engineer Verification',
      canRequestPayment: false,
      canUploadProof: false,
      needsReconciliation: false,
      existingPaymentStatus: null,
      reason: 'Completion evidence submitted; awaiting Quality Engineer physical inspection.',
    };
  }

  if (msStatus === 'INSPECTED_PASSED') {
    return {
      actionState: 'AWAITING_DEPARTMENT_APPROVAL',
      label: 'Awaiting Department Approval',
      canRequestPayment: false,
      canUploadProof: false,
      needsReconciliation: false,
      existingPaymentStatus: null,
      reason: 'Engineer verification passed; awaiting Department Officer formal approval.',
    };
  }

  if (msStatus === 'REJECTED') {
    return {
      actionState: 'MILESTONE_REJECTED',
      label: 'Milestone Rejected',
      canRequestPayment: false,
      canUploadProof: false,
      needsReconciliation: false,
      existingPaymentStatus: null,
      reason: 'Milestone was rejected during review.',
    };
  }

  if (msStatus === 'APPROVED') {
    if (!effectiveBudgetAllocated) {
      return {
        actionState: 'AWAITING_ADMIN_BUDGET',
        label: 'Awaiting Admin Budget Allocation',
        canRequestPayment: false,
        canUploadProof: false,
        needsReconciliation: false,
        existingPaymentStatus: null,
        reason: 'Government Admin must allocate project budget in FundManagement before payment requests.',
      };
    }

    return {
      actionState: 'REQUEST_PAYMENT',
      label: 'Request Milestone Payment',
      canRequestPayment: true,
      canUploadProof: false,
      needsReconciliation: false,
      existingPaymentStatus: null,
      reason: 'Milestone approved and budget allocated; eligible to request milestone payment.',
    };
  }

  return {
    actionState: 'AWAITING_ENGINEER_VERIFICATION',
    label: 'Awaiting Verification',
    canRequestPayment: false,
    canUploadProof: false,
    needsReconciliation: false,
    existingPaymentStatus: null,
    reason: `Milestone status: ${msStatus}`,
  };
}
