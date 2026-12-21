import {
  aggregateProjectPayments,
  deriveFinanceMilestoneRows,
  evaluateContractorMilestoneAction,
  filterPaymentsByProject,
} from '../src/context/financeHelpers';

describe('Finance Dashboard Project Isolation, Aggregation & Milestone Lifecycle', () => {
  const prj042Id = 'c485405b-c5bd-437f-93a7-f2909c2def35';
  const prj961Id = '5494e5d7-d688-4c0c-afc9-5756a80920ce';

  const allGlobalPayments = [
    {
      id: 'pay-042-settled',
      projectId: prj042Id,
      milestoneId: 'ms-042-1',
      paymentReference: 'PAY/2026/PWD/00101',
      amountPaise: '100000000', // ₹10,00,000
      status: 'SETTLED',
      approvalCount: 2,
    },
    {
      id: 'pay-042-approved',
      projectId: prj042Id,
      milestoneId: 'ms-042-2',
      paymentReference: 'PAY/2026/PWD/00102',
      amountPaise: '140000000', // ₹14,00,000
      status: 'APPROVED',
      approvalCount: 2,
    },
    {
      id: 'pay-other-settled',
      projectId: 'other-project-id',
      milestoneId: 'ms-other-1',
      paymentReference: 'PAY/2026/PWD/73347',
      amountPaise: '100000000',
      status: 'SETTLED',
      approvalCount: 2,
    },
  ];

  it('Strictly isolates payments by database projectId so other projects never leak into selected project', () => {
    const for961 = filterPaymentsByProject(allGlobalPayments, prj961Id);
    expect(for961).toHaveLength(0);

    const for042 = filterPaymentsByProject(allGlobalPayments, prj042Id);
    expect(for042).toHaveLength(2);
    expect(for042.every((p) => p.projectId === prj042Id)).toBe(true);
  });

  it('Independently aggregates APPROVED (₹14L) and SETTLED (₹10L) without double counting for PRJ/2026/PWD/042', () => {
    const summary = aggregateProjectPayments(allGlobalPayments, '485000000', prj042Id);
    expect(summary.totalBudgetPaise).toBe('485000000');
    expect(summary.approvedPaise).toBe('140000000');
    expect(summary.approvedFormatted).toBe('₹14,00,000');
    expect(summary.approvedCount).toBe(1);
    expect(summary.settledPaise).toBe('100000000');
    expect(summary.settledFormatted).toBe('₹10,00,000');
    expect(summary.settledCount).toBe(1);
    expect(summary.remainingBudgetPaise).toBe('385000000');
    expect(summary.remainingBudgetFormatted).toBe('₹38,50,000');
    expect(summary.uncommittedBudgetPaise).toBe('245000000');
    expect(summary.uncommittedBudgetFormatted).toBe('₹24,50,000');
  });

  it('Derives accurate milestone lifecycle and finance eligibility for PRJ/2026/PWD/961 (unallocated budget & 0 payments)', () => {
    const prj961Milestones = [
      {
        id: '945d9a2d-3887-452e-b77e-5cc1cf0f6819',
        sequenceNumber: 1,
        title: 'Stage 1: Construction Deliverable',
        status: 'APPROVED',
        allocatedAmountPaise: '30000000',
        approvals: [
          { approverRole: 'ENGINEER', decision: 'APPROVED' },
          { approverRole: 'DEPARTMENT_OFFICER', decision: 'APPROVED' },
        ],
      },
      {
        id: 'ab6aaabc-c878-43cc-8174-924bc5ac4c57',
        sequenceNumber: 2,
        title: 'Stage 2: Construction Deliverable',
        status: 'SUBMITTED',
        allocatedAmountPaise: '270000000',
        approvals: [],
      },
    ];

    const summary = aggregateProjectPayments(allGlobalPayments, '300000000', prj961Id);
    expect(summary.approvedPaise).toBe('0');
    expect(summary.settledPaise).toBe('0');
    expect(summary.remainingBudgetFormatted).toBe('₹30,00,000');

    const rowsUnallocated = deriveFinanceMilestoneRows(prj961Milestones, allGlobalPayments, false, prj961Id);
    expect(rowsUnallocated).toHaveLength(2);
    expect(rowsUnallocated[0].engineerVerified).toBe(true);
    expect(rowsUnallocated[0].departmentApproved).toBe(true);
    expect(rowsUnallocated[0].financeEligible).toBe(false);
    expect(rowsUnallocated[0].financeEligibilityStatus).toBe('AWAITING_BUDGET_ALLOCATION');
    expect(rowsUnallocated[0].approvedAmountPaise).toBe('0');
    expect(rowsUnallocated[0].settledAmountPaise).toBe('0');

    expect(rowsUnallocated[1].engineerVerified).toBe(false);
    expect(rowsUnallocated[1].departmentApproved).toBe(false);
    expect(rowsUnallocated[1].financeEligible).toBe(false);

    const rowsAllocated = deriveFinanceMilestoneRows(prj961Milestones, allGlobalPayments, true, prj961Id);
    expect(rowsAllocated[0].financeEligible).toBe(true);
    expect(rowsAllocated[0].financeEligibilityStatus).toBe('ELIGIBLE_NO_PAYMENT_REQUEST');
    expect(rowsAllocated[1].financeEligible).toBe(false);
    expect(rowsAllocated[1].financeEligibilityStatus).toBe('AWAITING_PRECEDING_APPROVALS');
  });

  it('Prevents duplicate Request Payment, detects unsynced on-chain requests, and renders accurate milestone lifecycle states', () => {
    const project = { id: prj961Id, budgetAllocated: true, chainId: 11155111 };
    const approvedMilestone = { id: 'ms-961-1', status: 'APPROVED', onChainMilestoneId: '3' };

    // Eligible when no payment exists anywhere
    const reqAllowed = evaluateContractorMilestoneAction({
      milestone: approvedMilestone,
      project,
      dbPayment: null,
      onChainPaymentStatus: { available: true, exists: false, budgetAllocatedOnChain: true },
    });
    expect(reqAllowed.actionState).toBe('REQUEST_PAYMENT');
    expect(reqAllowed.canRequestPayment).toBe(true);
    expect(reqAllowed.label).toBe('Request Milestone Payment');

    // On-chain payment exists while DB missing -> NEEDS_RECONCILIATION, blocks duplicate tx!
    const needsSync = evaluateContractorMilestoneAction({
      milestone: approvedMilestone,
      project,
      dbPayment: null,
      onChainPaymentStatus: {
        available: true,
        exists: true,
        onChainPaymentId: '1',
        state: 'REQUESTED',
        budgetAllocatedOnChain: true,
      },
    });
    expect(needsSync.actionState).toBe('NEEDS_RECONCILIATION');
    expect(needsSync.needsReconciliation).toBe(true);
    expect(needsSync.canRequestPayment).toBe(false);

    // Synced statuses prevent second request & map every stage cleanly
    for (const [status, expectedState] of [
      ['REQUESTED', 'PAYMENT_REQUESTED'],
      ['PARTIALLY_APPROVED', 'PAYMENT_PARTIALLY_APPROVED'],
      ['APPROVED', 'PAYMENT_APPROVED'],
      ['SETTLED', 'PAYMENT_SETTLED'],
    ] as const) {
      const res = evaluateContractorMilestoneAction({
        milestone: approvedMilestone,
        project,
        dbPayment: { id: 'pay-1', status },
        onChainPaymentStatus: { available: true, exists: true, state: status, onChainPaymentId: '1' },
      });
      expect(res.actionState).toBe(expectedState);
      expect(res.canRequestPayment).toBe(false);
    }

    // Rejected payment permits retry ONLY when cleared on-chain (exists: false)
    const rejectedCleared = evaluateContractorMilestoneAction({
      milestone: approvedMilestone,
      project,
      dbPayment: { id: 'pay-1', status: 'REJECTED' },
      onChainPaymentStatus: { available: true, exists: false, budgetAllocatedOnChain: true },
    });
    expect(rejectedCleared.actionState).toBe('PAYMENT_REJECTED');
    expect(rejectedCleared.canRequestPayment).toBe(true);
  });
});
