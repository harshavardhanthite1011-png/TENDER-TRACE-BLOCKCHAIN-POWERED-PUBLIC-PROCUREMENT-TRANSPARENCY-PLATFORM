import {
  PrismaClient,
  Prisma,
  Payment,
  Role,
  PaymentStatus,
  TransactionStatus,
  ApprovalEntityType,
  ApprovalDecision,
  MilestoneStatus,
  TenderVerificationStatus as PrismaTenderVerificationStatus,
} from '@prisma/client';
import {
  OversightEntity,
  maskUserRecord,
  sanitizeRecordForOutput,
} from '../services/governanceHelpers';
import {
  TenderReviewAction,
  assertEligibleForHardDelete,
  filterAndPaginateList,
  formatOversightCollection,
  normalizePagination,
  resolveTenderReviewTransition,
} from '../services/governanceStoreLogic';

export type PaymentWithRelations = Prisma.PaymentGetPayload<{
  include: { project: true; milestone: true; firstApprover: true; approvedBy: true };
}>;

/**
 * Production PostgreSQL Persistence Layer backed by PrismaClient & Serializable DB Transactions.
 * Active whenever DATABASE_URL is configured (`config.usePostgres === true`).
 */
export class PrismaPersistenceStore {
  private locks = new Map<string, Promise<any>>();

  constructor(private readonly prisma: PrismaClient) {}

  async withResourceLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(key) || Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const queued = prev.then(() => current);
    this.locks.set(key, queued);
    try {
      await prev;
      return await fn();
    } finally {
      release();
      if (this.locks.get(key) === queued) {
        this.locks.delete(key);
      }
    }
  }

  // Users
  async findUserByEmail(email: string) {
    return this.prisma.user.findUnique({ where: { email: email.toLowerCase() } })
      ?? this.prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
  }

  async findUserById(id: string) {
    return this.prisma.user.findUnique({ where: { id } });
  }

  async findUserByWallet(walletAddress: string) {
    return this.prisma.user.findFirst({
      where: { walletAddress: { equals: walletAddress, mode: 'insensitive' } },
    });
  }

  async createUser(userData: any) {
    return this.prisma.user.create({
      data: {
        email: userData.email,
        passwordHash: userData.passwordHash,
        fullName: userData.fullName,
        phoneNumber: userData.phoneNumber,
        role: (userData.role || 'PUBLIC') as Role,
        walletAddress: userData.walletAddress,
        walletVerified: Boolean(userData.walletVerified),
        departmentId: userData.departmentId,
        contractorId: userData.contractorId,
        isActive: userData.isActive ?? true,
      },
    });
  }

  async updateUser(id: string, updates: any) {
    return this.prisma.user.update({ where: { id }, data: updates });
  }

  // Tenders
  async getTenders(filters: {
    status?: string;
    departmentId?: string;
    search?: string;
    category?: string;
    verificationStatus?: string;
    isSuspicious?: boolean;
  } = {}) {
    const where: Prisma.TenderWhereInput = {};
    if (filters.status) where.status = filters.status as any;
    if (filters.departmentId) where.departmentId = filters.departmentId;
    if (filters.category) where.category = { equals: filters.category, mode: 'insensitive' };
    if (filters.verificationStatus) {
      where.verificationStatus = filters.verificationStatus as PrismaTenderVerificationStatus;
    }
    if (typeof filters.isSuspicious === 'boolean') {
      where.isSuspicious = filters.isSuspicious;
    }
    if (filters.search) {
      where.OR = [
        { title: { contains: filters.search, mode: 'insensitive' } },
        { tenderNumber: { contains: filters.search, mode: 'insensitive' } },
        { description: { contains: filters.search, mode: 'insensitive' } },
      ];
    }
    return this.prisma.tender.findMany({
      where,
      include: { department: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getTenderById(id: string) {
    return this.prisma.tender.findFirst({
      where: { OR: [{ id }, { tenderNumber: id }] },
      include: {
        department: true,
        bids: true,
        award: true,
        project: true,
      },
    });
  }

  async createTender(tenderData: any) {
    return this.prisma.$transaction(async (tx) => {
      if (tenderData.onChainTenderId !== undefined && tenderData.onChainTenderId !== null) {
        const collision = await tx.tender.findFirst({
          where: { onChainTenderId: BigInt(tenderData.onChainTenderId) },
        });
        if (collision) {
          throw new Error(`DUPLICATE_ON_CHAIN_ID: onChainTenderId ${tenderData.onChainTenderId} already exists.`);
        }
      }
      return tx.tender.create({
        data: {
          tenderNumber: tenderData.tenderNumber,
          title: tenderData.title,
          description: tenderData.description,
          departmentId: tenderData.departmentId,
          estimatedBudgetPaise: BigInt(tenderData.estimatedBudgetPaise),
          category: tenderData.category,
          location: tenderData.location,
          status: tenderData.status || 'DRAFT',
          bidOpeningDate: tenderData.bidOpeningDate,
          bidClosingDate: tenderData.bidClosingDate,
          onChainTenderId: tenderData.onChainTenderId ? BigInt(tenderData.onChainTenderId) : null,
          blockchainTxHash: tenderData.blockchainTxHash || null,
          createdById: tenderData.createdById || null,
          verificationStatus: (tenderData.verificationStatus || 'PENDING_REVIEW') as PrismaTenderVerificationStatus,
          isSuspicious: Boolean(tenderData.isSuspicious),
          suspiciousReason: tenderData.suspiciousReason || null,
          isArchived: Boolean(tenderData.isArchived),
        },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async updateTender(id: string, updates: any) {
    return this.prisma.tender.update({ where: { id }, data: updates });
  }

  // Bids
  async getBidsForTender(tenderId: string) {
    return this.prisma.bid.findMany({
      where: { tenderId },
      include: { contractor: true },
    });
  }

  async createBid(bidData: any) {
    return this.prisma.bid.create({
      data: {
        tenderId: bidData.tenderId,
        contractorId: bidData.contractorId,
        commitmentHash: bidData.commitmentHash,
        commitmentVersion: bidData.commitmentVersion ?? 2,
        status: bidData.status || 'SUBMITTED_COMMITMENT',
        blockchainTxHash: bidData.blockchainTxHash || null,
      },
    });
  }

  async updateBid(id: string, updates: any) {
    return this.prisma.bid.update({ where: { id }, data: updates });
  }

  async createAward(awardData: any) {
    return this.prisma.tenderAward.create({
      data: {
        tenderId: awardData.tenderId,
        contractorId: awardData.contractorId,
        awardedAmountPaise: BigInt(awardData.awardedAmountPaise),
        awardReason: awardData.awardReason,
        blockchainTxHash: awardData.blockchainTxHash || null,
      },
    });
  }

  // Projects & Milestones
  async getProjects() {
    return this.prisma.project.findMany({
      include: { department: true, contractor: true, milestones: true },
    });
  }

  async getProjectById(id: string) {
    return this.prisma.project.findFirst({
      where: { OR: [{ id }, { projectCode: id }] },
      include: {
        department: true,
        contractor: true,
        tender: true,
        milestones: {
          orderBy: { sequenceNumber: 'asc' },
          include: { evidence: true, approvals: true, payments: true },
        },
        payments: true,
        complaints: true,
      },
    });
  }

  async createProject(projectData: any) {
    return this.prisma.$transaction(async (tx) => {
      let resolvedOnChainId: bigint | null = projectData.onChainProjectId !== undefined && projectData.onChainProjectId !== null
        ? BigInt(projectData.onChainProjectId)
        : null;
      if (resolvedOnChainId === null) {
        const highest = await tx.project.findFirst({
          where: { onChainProjectId: { not: null } },
          orderBy: { onChainProjectId: 'desc' },
          select: { onChainProjectId: true },
        });
        resolvedOnChainId = highest?.onChainProjectId ? highest.onChainProjectId + 1n : 1n;
      } else {
        const collision = await tx.project.findFirst({
          where: { onChainProjectId: resolvedOnChainId },
        });
        if (collision) {
          throw new Error(`DUPLICATE_ON_CHAIN_ID: onChainProjectId ${resolvedOnChainId.toString()} already exists.`);
        }
      }
      return tx.project.create({
        data: {
          ...projectData,
          onChainProjectId: resolvedOnChainId,
          budgetAllocated: Boolean(projectData.budgetAllocated),
        },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async updateProject(id: string, updates: any) {
    const existing = await this.prisma.project.findFirst({
      where: { OR: [{ id }, { projectCode: id }] },
    });
    if (!existing) return null;
    return this.prisma.project.update({ where: { id: existing.id }, data: updates });
  }

  async createMilestone(milestoneData: any) {
    return this.prisma.$transaction(async (tx) => {
      if (milestoneData.onChainMilestoneId !== undefined && milestoneData.onChainMilestoneId !== null) {
        const collision = await tx.milestone.findFirst({
          where: { onChainMilestoneId: BigInt(milestoneData.onChainMilestoneId) },
        });
        if (collision) {
          throw new Error(`DUPLICATE_ON_CHAIN_ID: onChainMilestoneId ${milestoneData.onChainMilestoneId} already exists.`);
        }
      }
      return tx.milestone.create({
        data: {
          projectId: milestoneData.projectId,
          sequenceNumber: milestoneData.sequenceNumber,
          title: milestoneData.title,
          description: milestoneData.description || '',
          estimatedDurationDays: milestoneData.estimatedDurationDays || 30,
          allocatedAmountPaise: BigInt(milestoneData.allocatedAmountPaise),
          status: (milestoneData.status || 'PENDING') as MilestoneStatus,
          onChainMilestoneId: milestoneData.onChainMilestoneId ? BigInt(milestoneData.onChainMilestoneId) : null,
          blockchainTxHash: milestoneData.blockchainTxHash || null,
        },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async getMilestoneById(id: string) {
    return this.prisma.milestone.findUnique({
      where: { id },
      include: { approvals: true },
    });
  }

  async updateMilestone(id: string, updates: any) {
    return this.prisma.milestone.update({ where: { id }, data: updates });
  }

  async createEvidence(evidenceData: any) {
    return this.prisma.milestoneEvidence.create({ data: evidenceData });
  }

  async createApproval(approvalData: any) {
    return this.prisma.approval.create({
      data: {
        entityType: approvalData.entityType as ApprovalEntityType,
        entityId: approvalData.entityId,
        approverId: approvalData.approverId,
        approverRole: approvalData.approverRole as Role,
        decision: (approvalData.decision === 'PARTIALLY_APPROVED' ? 'APPROVED' : approvalData.decision) as ApprovalDecision,
        comments: approvalData.comments,
        milestoneId: approvalData.entityType === 'MILESTONE' ? approvalData.entityId : null,
        paymentId: approvalData.entityType === 'PAYMENT' ? approvalData.entityId : null,
      },
    });
  }

  // Payments
  async getPayments(filters: { projectId?: string; status?: string } = {}) {
    const where: Prisma.PaymentWhereInput = {};
    if (filters.projectId) where.projectId = filters.projectId;
    if (filters.status) where.status = filters.status as PaymentStatus;
    return this.prisma.payment.findMany({
      where,
      include: { project: true, milestone: true, requestedBy: true, firstApprover: true, approvedBy: true },
      orderBy: { requestedAt: 'asc' },
    });
  }

  async getPaymentById(id: string): Promise<PaymentWithRelations | null> {
    return this.prisma.payment.findFirst({
      where: { OR: [{ id }, { paymentReference: id }] },
      include: { project: true, milestone: true, firstApprover: true, approvedBy: true },
    });
  }

  async createPayment(paymentData: any) {
    return this.prisma.$transaction(async (tx) => {
      if (paymentData.onChainPaymentId !== undefined && paymentData.onChainPaymentId !== null) {
        const collision = await tx.payment.findFirst({
          where: { onChainPaymentId: BigInt(paymentData.onChainPaymentId) },
        });
        if (collision) {
          throw new Error(`DUPLICATE_ON_CHAIN_ID: onChainPaymentId ${paymentData.onChainPaymentId} already exists.`);
        }
      }
      return tx.payment.create({
        data: {
          paymentReference: paymentData.paymentReference,
          onChainPaymentId: paymentData.onChainPaymentId ? BigInt(paymentData.onChainPaymentId) : null,
          projectId: paymentData.projectId,
          milestoneId: paymentData.milestoneId,
          amountPaise: BigInt(paymentData.amountPaise),
          status: PaymentStatus.REQUESTED,
          requestedById: paymentData.requestedById,
          approvalCount: 0,
          isSimulated: Boolean(paymentData.isSimulated),
          blockchainTxHash: paymentData.blockchainTxHash || null,
        },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  /**
   * Atomic Serializable PostgreSQL transaction for dual-finance approval.
   */
  async approvePaymentAtomic(params: {
    paymentId: string;
    actorId: string;
    actorRole: string;
    comments?: string;
    blockchainTxHash?: string;
    contractAddress?: string;
    isSimulated: boolean;
    verifiedOnChainState?: 'PARTIALLY_APPROVED' | 'APPROVED';
    onChainApprovalCount?: number;
    auditIp?: string;
    blockNumber?: bigint;
    gasUsed?: bigint;
  }): Promise<Payment> {
    return this.prisma.$transaction(async (tx) => {
      const payment = await tx.payment.findUnique({ where: { id: params.paymentId } });
      if (!payment) throw Object.assign(new Error('Payment record not found.'), { statusCode: 404 });
      if (payment.status !== 'REQUESTED' && payment.status !== 'PARTIALLY_APPROVED') {
        throw Object.assign(new Error(`Cannot approve payment in '${payment.status}' status.`), { statusCode: 400 });
      }
      if (payment.requestedById === params.actorId) {
        throw Object.assign(new Error('Role separation violation: payment requester cannot approve their own payment.'), { statusCode: 403 });
      }
      if (payment.firstApproverId === params.actorId || payment.approvedById === params.actorId) {
        throw Object.assign(new Error('Duplicate approval rejected: this Finance Officer has already signed this payment.'), { statusCode: 409 });
      }

      if (params.blockchainTxHash) {
        const existingTx = await tx.blockchainTransaction.findUnique({
          where: { txHash: params.blockchainTxHash },
        });
        if (existingTx) {
          throw Object.assign(new Error(`Transaction replay rejected: ${params.blockchainTxHash} has already been consumed.`), { statusCode: 409 });
        }
        await tx.blockchainTransaction.create({
          data: {
            txHash: params.blockchainTxHash,
            contractName: 'FundManagement',
            contractAddress: params.contractAddress || '0x0',
            methodName: 'approvePayment',
            blockNumber: params.blockNumber ?? 0n,
            gasUsed: params.gasUsed ?? 0n,
            status: params.isSimulated ? TransactionStatus.PENDING : TransactionStatus.CONFIRMED,
            isSimulated: params.isSimulated,
            entityType: 'Payment',
            entityId: payment.id,
          },
        });
      }

      const nextCount = payment.approvalCount + 1;
      const nextStatus: PaymentStatus = params.verifiedOnChainState
        ? (params.verifiedOnChainState === 'APPROVED' ? PaymentStatus.APPROVED : PaymentStatus.PARTIALLY_APPROVED)
        : (nextCount >= 2 ? PaymentStatus.APPROVED : PaymentStatus.PARTIALLY_APPROVED);

      if (nextStatus === PaymentStatus.APPROVED && !payment.firstApproverId && params.actorId === payment.firstApproverId) {
        throw Object.assign(new Error('Dual approval requires two distinct Finance Officers.'), { statusCode: 409 });
      }

      const updated = await tx.payment.update({
        where: { id: payment.id },
        data: nextStatus === PaymentStatus.PARTIALLY_APPROVED
          ? {
              status: PaymentStatus.PARTIALLY_APPROVED,
              firstApproverId: params.actorId,
              firstApprovedAt: new Date(),
              approvalCount: params.onChainApprovalCount ?? nextCount,
              blockchainTxHash: params.blockchainTxHash || payment.blockchainTxHash,
              isSimulated: params.isSimulated,
            }
          : {
              status: PaymentStatus.APPROVED,
              approvedById: params.actorId,
              approvedAt: new Date(),
              approvalCount: params.onChainApprovalCount ?? nextCount,
              blockchainTxHash: params.blockchainTxHash || payment.blockchainTxHash,
              isSimulated: params.isSimulated,
            },
      });

      await tx.approval.create({
        data: {
          entityType: ApprovalEntityType.PAYMENT,
          entityId: payment.id,
          approverId: params.actorId,
          approverRole: params.actorRole as Role,
          decision: ApprovalDecision.APPROVED,
          comments: params.comments || `Finance approval (${nextStatus === PaymentStatus.PARTIALLY_APPROVED ? '1/2' : '2/2'})`,
          paymentId: payment.id,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: params.actorId,
          userRole: params.actorRole as Role,
          action: nextStatus === PaymentStatus.PARTIALLY_APPROVED ? 'PAYMENT_PARTIALLY_APPROVED' : 'PAYMENT_APPROVED',
          resourceType: 'Payment',
          resourceId: payment.id,
          details: { approvalCount: updated.approvalCount, status: updated.status },
          ipAddress: params.auditIp,
        },
      });

      return updated;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async settlePaymentAtomic(params: {
    paymentId: string;
    actorId: string;
    actorRole: string;
    externalBankReference: string;
    blockchainTxHash?: string;
    contractAddress?: string;
    isSimulated: boolean;
    auditIp?: string;
    blockNumber?: bigint;
    gasUsed?: bigint;
  }): Promise<Payment> {
    return this.prisma.$transaction(async (tx) => {
      const payment = await tx.payment.findUnique({ where: { id: params.paymentId } });
      if (!payment) throw Object.assign(new Error('Payment not found.'), { statusCode: 404 });
      if (payment.status !== PaymentStatus.APPROVED || payment.approvalCount < 2) {
        throw Object.assign(new Error('Payment requires dual finance approval (2/2) before settlement.'), { statusCode: 400 });
      }
      if (!payment.firstApproverId || !payment.approvedById || payment.firstApproverId === payment.approvedById) {
        throw Object.assign(new Error('Dual approval integrity check failed: two distinct approvers required.'), { statusCode: 409 });
      }
      if (payment.requestedById === params.actorId) {
        throw Object.assign(new Error('Conflict of interest: payment requester cannot confirm settlement.'), { statusCode: 403 });
      }

      if (params.blockchainTxHash) {
        const existingTx = await tx.blockchainTransaction.findUnique({
          where: { txHash: params.blockchainTxHash },
        });
        if (existingTx) {
          throw Object.assign(new Error(`Transaction replay rejected: ${params.blockchainTxHash} has already been consumed.`), { statusCode: 409 });
        }
        await tx.blockchainTransaction.create({
          data: {
            txHash: params.blockchainTxHash,
            contractName: 'FundManagement',
            contractAddress: params.contractAddress || '0x0',
            methodName: 'confirmPaymentSettlement',
            blockNumber: params.blockNumber ?? 0n,
            gasUsed: params.gasUsed ?? 0n,
            status: params.isSimulated ? TransactionStatus.PENDING : TransactionStatus.CONFIRMED,
            isSimulated: params.isSimulated,
            entityType: 'Payment',
            entityId: payment.id,
          },
        });
      }

      const updated = await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: PaymentStatus.SETTLED,
          externalBankReference: params.externalBankReference,
          isSimulated: params.isSimulated,
          settledAt: new Date(),
          blockchainTxHash: params.blockchainTxHash || payment.blockchainTxHash,
        },
      });

      await tx.milestone.update({
        where: { id: payment.milestoneId },
        data: { status: MilestoneStatus.SETTLED },
      });

      await tx.project.update({
        where: { id: payment.projectId },
        data: { disbursedAmountPaise: { increment: payment.amountPaise } },
      });

      await tx.auditLog.create({
        data: {
          userId: params.actorId,
          userRole: params.actorRole as Role,
          action: 'PAYMENT_SETTLED',
          resourceType: 'Payment',
          resourceId: payment.id,
          details: { externalBankReference: params.externalBankReference, isSimulated: params.isSimulated },
          ipAddress: params.auditIp,
        },
      });

      return updated;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async updatePayment(id: string, updates: any) {
    return this.prisma.payment.update({ where: { id }, data: updates });
  }

  async createAuditLog(logData: any) {
    return this.prisma.auditLog.create({
      data: {
        userId: logData.userId || null,
        userRole: (logData.userRole || null) as Role | null,
        action: logData.action,
        resourceType: logData.resourceType,
        resourceId: logData.resourceId || null,
        previousValue: logData.previousValue ?? null,
        newValue: logData.newValue ?? null,
        reason: logData.reason ?? null,
        blockchainTxHash: logData.blockchainTxHash ?? null,
        details: logData.details ?? {},
        ipAddress: logData.ipAddress ?? null,
      },
    });
  }

  async getAuditLogs() {
    return this.prisma.auditLog.findMany({ orderBy: { createdAt: 'desc' } });
  }

  async createComplaint(complaintData: any) {
    return this.prisma.complaint.create({ data: complaintData });
  }

  async getComplaints(projectId?: string) {
    return this.prisma.complaint.findMany({
      where: projectId ? { projectId } : undefined,
      orderBy: { createdAt: 'desc' },
    });
  }

  async createBlockchainTx(txData: any) {
    const existing = txData?.txHash ? await this.findBlockchainTx(txData.txHash) : null;
    if (existing) {
      throw new Error(`DUPLICATE_TX_HASH: Transaction ${txData.txHash} already recorded.`);
    }
    return this.prisma.blockchainTransaction.create({
      data: {
        txHash: txData.txHash,
        contractName: txData.contractName,
        contractAddress: txData.contractAddress,
        methodName: txData.methodName,
        blockNumber: txData.blockNumber ?? 0n,
        gasUsed: txData.gasUsed ?? 0n,
        status: (txData.status === 'SIMULATED' ? 'PENDING' : (txData.status || 'CONFIRMED')) as TransactionStatus,
        isSimulated: Boolean(txData.isSimulated),
        entityType: txData.entityType || null,
        entityId: txData.entityId || null,
      },
    });
  }

  async getMilestonesCountSettled() {
    return this.prisma.milestone.count({ where: { status: MilestoneStatus.SETTLED } });
  }

  async getDepartments() {
    return this.prisma.department.findMany();
  }

  async getContractors() {
    return this.prisma.contractor.findMany({ orderBy: { createdAt: 'asc' } });
  }

  async findBlockchainTx(txHash: string) {
    return this.prisma.blockchainTransaction.findFirst({
      where: { txHash: { equals: txHash, mode: 'insensitive' } },
    });
  }

  async createNotification(data: { userId: string; title: string; message: string; linkUrl?: string }) {
    return this.prisma.notification.create({
      data: {
        userId: data.userId,
        title: data.title,
        message: data.message,
        linkUrl: data.linkUrl || null,
      },
    });
  }

  async getNotificationsForUser(userId: string) {
    return this.prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  // Super Admin Governance & Oversight Methods
  async getGovernanceOverview() {
    const [
      totalTenders,
      pendingReviewTenders,
      verifiedTenders,
      rejectedTenders,
      suspendedTenders,
      cancelledTenders,
      archivedTenders,
      suspiciousTenders,
      totalUsers,
      activeUsers,
      suspendedUsers,
      blockchainVerificationFailures,
      recentAdminActivities,
    ] = await Promise.all([
      this.prisma.tender.count(),
      this.prisma.tender.count({
        where: { verificationStatus: PrismaTenderVerificationStatus.PENDING_REVIEW, isArchived: false },
      }),
      this.prisma.tender.count({
        where: { verificationStatus: PrismaTenderVerificationStatus.VERIFIED, isArchived: false },
      }),
      this.prisma.tender.count({
        where: { verificationStatus: PrismaTenderVerificationStatus.REJECTED, isArchived: false },
      }),
      this.prisma.tender.count({
        where: { verificationStatus: PrismaTenderVerificationStatus.SUSPENDED, isArchived: false },
      }),
      this.prisma.tender.count({
        where: { verificationStatus: PrismaTenderVerificationStatus.CANCELLED, isArchived: false },
      }),
      this.prisma.tender.count({
        where: { OR: [{ isArchived: true }, { verificationStatus: PrismaTenderVerificationStatus.ARCHIVED }] },
      }),
      this.prisma.tender.count({ where: { isSuspicious: true } }),
      this.prisma.user.count(),
      this.prisma.user.count({ where: { isActive: true } }),
      this.prisma.user.count({ where: { isActive: false } }),
      this.prisma.blockchainTransaction.count({
        where: { status: { in: [TransactionStatus.FAILED, TransactionStatus.REVERTED] } },
      }),
      this.prisma.auditLog.findMany({
        include: { user: { select: { id: true, fullName: true, email: true, role: true } } },
        orderBy: { createdAt: 'desc' },
        take: 15,
      }),
    ]);

    return {
      totalTenders,
      pendingReviewTenders,
      verifiedTenders,
      rejectedTenders,
      suspendedTenders,
      cancelledTenders,
      archivedTenders,
      suspiciousTenders,
      totalUsers,
      activeUsers,
      suspendedUsers,
      blockchainVerificationFailures,
      recentAdminActivities: sanitizeRecordForOutput(recentAdminActivities),
    };
  }

  async listTendersForGovernance(filters: {
    search?: string;
    filter?: string;
    page?: number;
    limit?: number;
  }) {
    const where: Prisma.TenderWhereInput = {};
    const f = (filters.filter || 'ALL').toUpperCase();
    if (f === 'SUSPICIOUS') {
      where.isSuspicious = true;
    } else if (f === 'ARCHIVED') {
      where.OR = [{ isArchived: true }, { verificationStatus: PrismaTenderVerificationStatus.ARCHIVED }];
    } else if (
      f === 'PENDING_REVIEW' ||
      f === 'VERIFIED' ||
      f === 'REJECTED' ||
      f === 'SUSPENDED' ||
      f === 'CANCELLED'
    ) {
      where.verificationStatus = f as PrismaTenderVerificationStatus;
      where.isArchived = false;
    }

    if (filters.search) {
      const q = filters.search.trim();
      const searchCond: Prisma.TenderWhereInput[] = [
        { id: { contains: q, mode: 'insensitive' } },
        { tenderNumber: { contains: q, mode: 'insensitive' } },
        { title: { contains: q, mode: 'insensitive' } },
        { department: { name: { contains: q, mode: 'insensitive' } } },
        { createdBy: { fullName: { contains: q, mode: 'insensitive' } } },
        { createdBy: { email: { contains: q, mode: 'insensitive' } } },
      ];
      if (where.OR) {
        where.AND = [{ OR: where.OR }, { OR: searchCond }];
        delete where.OR;
      } else {
        where.OR = searchCond;
      }
    }

    const { page, limit, skip } = normalizePagination(filters.page, filters.limit);
    const [total, rows] = await Promise.all([
      this.prisma.tender.count({ where }),
      this.prisma.tender.findMany({
        where,
        include: {
          department: true,
          createdBy: { select: { id: true, fullName: true, email: true, role: true } },
          reviewedBy: { select: { id: true, fullName: true, email: true, role: true } },
          archivedBy: { select: { id: true, fullName: true, email: true, role: true } },
          award: { include: { contractor: { select: { id: true, companyName: true, registrationNumber: true } } } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
    ]);

    return {
      records: sanitizeRecordForOutput(rows),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async getTenderGovernanceDetail(id: string) {
    const tender = await this.prisma.tender.findFirst({
      where: { OR: [{ id }, { tenderNumber: id }] },
      include: {
        department: true,
        createdBy: true,
        reviewedBy: true,
        archivedBy: true,
        documents: true,
        bids: {
          include: {
            contractor: true,
            documents: true,
          },
          orderBy: { submittedAt: 'desc' },
        },
        award: { include: { contractor: true } },
        project: {
          include: {
            contractor: true,
            milestones: {
              include: {
                evidence: true,
                approvals: { include: { approver: true } },
                payments: {
                  include: {
                    firstApprover: true,
                    approvedBy: true,
                    approvals: { include: { approver: true } },
                  },
                },
              },
              orderBy: { sequenceNumber: 'asc' },
            },
            payments: true,
          },
        },
        blockchainTxs: { orderBy: { createdAt: 'desc' } },
        reviewHistory: {
          include: { reviewer: true },
          orderBy: { createdAt: 'desc' },
        },
      },
    });
    if (!tender) return null;

    return {
      ...sanitizeRecordForOutput(tender),
      createdBy: maskUserRecord(tender.createdBy),
      reviewedBy: maskUserRecord(tender.reviewedBy),
      archivedBy: maskUserRecord(tender.archivedBy),
      reviewHistory: (tender.reviewHistory || []).map((rh) => ({
        ...sanitizeRecordForOutput(rh),
        reviewer: maskUserRecord(rh.reviewer),
      })),
    };
  }

  async transitionTenderVerification(params: {
    tenderId: string;
    actorId: string;
    actorRole: string;
    action: TenderReviewAction;
    reason?: string;
    ipAddress?: string;
  }) {
    return this.prisma.$transaction(async (tx) => {
      const tender = await tx.tender.findFirst({
        where: { OR: [{ id: params.tenderId }, { tenderNumber: params.tenderId }] },
      });
      if (!tender) {
        throw Object.assign(new Error('Tender not found.'), { statusCode: 404 });
      }

      const spec = resolveTenderReviewTransition({
        currentStatus: tender.verificationStatus,
        isArchived: tender.isArchived,
        action: params.action,
        reason: params.reason,
      });

      const now = new Date();
      const trimmedReason = (params.reason || '').trim() || null;
      const updateData: Prisma.TenderUncheckedUpdateInput = {
        verificationStatus: spec.newStatus as PrismaTenderVerificationStatus,
        reviewedById: params.actorId,
        reviewedAt: now,
        reviewReason: trimmedReason || tender.reviewReason,
      };

      if (spec.action === 'APPROVE') {
        updateData.isSuspicious = false;
        updateData.suspendedAt = null;
      } else if (spec.action === 'SUSPEND') {
        updateData.suspendedAt = now;
      } else if (spec.action === 'CANCEL') {
        updateData.cancelledAt = now;
      } else if (spec.action === 'ARCHIVE') {
        updateData.isArchived = true;
        updateData.archivedAt = now;
        updateData.archivedById = params.actorId;
        updateData.archiveReason = trimmedReason;
        updateData.deletedAt = now;
      }

      const updated = await tx.tender.update({
        where: { id: tender.id },
        data: updateData,
      });

      const reviewEntry = await tx.tenderReview.create({
        data: {
          tenderId: tender.id,
          reviewerId: params.actorId,
          action: spec.auditAction,
          previousStatus: tender.verificationStatus,
          newStatus: spec.newStatus as PrismaTenderVerificationStatus,
          reason: trimmedReason,
          blockchainTxHash: tender.blockchainTxHash,
          ipAddress: params.ipAddress || null,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: params.actorId,
          userRole: params.actorRole as Role,
          action: spec.auditAction,
          resourceType: 'Tender',
          resourceId: tender.id,
          previousValue: tender.verificationStatus,
          newValue: spec.newStatus,
          reason: trimmedReason,
          blockchainTxHash: tender.blockchainTxHash,
          details: {
            tenderNumber: tender.tenderNumber,
            previousStatus: tender.verificationStatus,
            newStatus: spec.newStatus,
            reason: trimmedReason,
          },
          ipAddress: params.ipAddress || null,
        },
      });

      if (tender.createdById) {
        await tx.notification.create({
          data: {
            userId: tender.createdById,
            title: `Tender ${tender.tenderNumber}: ${spec.newStatus}`,
            message: `Platform Super Admin updated tender '${tender.title}' from ${tender.verificationStatus} to ${spec.newStatus}.${trimmedReason ? ` Reason: ${trimmedReason}` : ''}`,
            linkUrl: `/transparency`,
          },
        });
      }

      return {
        tender: sanitizeRecordForOutput(updated),
        review: sanitizeRecordForOutput(reviewEntry),
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async flagTenderSuspicious(params: {
    tenderId: string;
    actorId: string;
    actorRole: string;
    isSuspicious: boolean;
    reason: string;
    ipAddress?: string;
  }) {
    const trimmedReason = (params.reason || '').trim();
    if (!trimmedReason || trimmedReason.length < 5) {
      throw Object.assign(new Error('A descriptive reason (minimum 5 characters) is required.'), { statusCode: 400 });
    }
    return this.prisma.$transaction(async (tx) => {
      const tender = await tx.tender.findFirst({
        where: { OR: [{ id: params.tenderId }, { tenderNumber: params.tenderId }] },
      });
      if (!tender) throw Object.assign(new Error('Tender not found.'), { statusCode: 404 });

      const updated = await tx.tender.update({
        where: { id: tender.id },
        data: {
          isSuspicious: params.isSuspicious,
          suspiciousReason: params.isSuspicious ? trimmedReason : null,
        },
      });

      await tx.tenderReview.create({
        data: {
          tenderId: tender.id,
          reviewerId: params.actorId,
          action: params.isSuspicious ? 'TENDER_FLAGGED_SUSPICIOUS' : 'TENDER_SUSPICIOUS_CLEARED',
          previousStatus: tender.verificationStatus,
          newStatus: tender.verificationStatus,
          reason: trimmedReason,
          blockchainTxHash: tender.blockchainTxHash,
          ipAddress: params.ipAddress || null,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: params.actorId,
          userRole: params.actorRole as Role,
          action: params.isSuspicious ? 'TENDER_FLAGGED_SUSPICIOUS' : 'TENDER_SUSPICIOUS_CLEARED',
          resourceType: 'Tender',
          resourceId: tender.id,
          previousValue: String(tender.isSuspicious),
          newValue: String(params.isSuspicious),
          reason: trimmedReason,
          blockchainTxHash: tender.blockchainTxHash,
          details: { tenderNumber: tender.tenderNumber, isSuspicious: params.isSuspicious },
          ipAddress: params.ipAddress || null,
        },
      });

      return sanitizeRecordForOutput(updated);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async hardDeleteDuplicateTestTender(params: {
    tenderId: string;
    actorId: string;
    actorRole: string;
    reason: string;
    ipAddress?: string;
  }) {
    const trimmedReason = (params.reason || '').trim();
    if (!trimmedReason || trimmedReason.length < 5) {
      throw Object.assign(new Error('A mandatory deletion justification (minimum 5 characters) is required.'), { statusCode: 400 });
    }
    return this.prisma.$transaction(async (tx) => {
      const tender = await tx.tender.findFirst({
        where: { OR: [{ id: params.tenderId }, { tenderNumber: params.tenderId }] },
        include: { bids: true, award: true, project: true, blockchainTxs: true },
      });
      if (!tender) throw Object.assign(new Error('Tender not found.'), { statusCode: 404 });

      assertEligibleForHardDelete(tender);

      // Remove linked review history for this eligible non-financial duplicate test record only after audit check
      await tx.tenderReview.deleteMany({ where: { tenderId: tender.id } });
      await tx.tender.delete({ where: { id: tender.id } });

      await tx.auditLog.create({
        data: {
          userId: params.actorId,
          userRole: params.actorRole as Role,
          action: 'TENDER_TEST_RECORD_HARD_DELETED',
          resourceType: 'Tender',
          resourceId: tender.id,
          previousValue: tender.verificationStatus,
          newValue: 'HARD_DELETED',
          reason: trimmedReason,
          details: { tenderNumber: tender.tenderNumber, title: tender.title },
          ipAddress: params.ipAddress || null,
        },
      });

      return { deletedTenderId: tender.id, tenderNumber: tender.tenderNumber };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async getUsersForGovernance(filters: {
    search?: string;
    role?: string;
    status?: string;
    page?: number;
    limit?: number;
  }) {
    const where: Prisma.UserWhereInput = {};
    if (filters.role && filters.role !== 'ALL') {
      where.role = filters.role as Role;
    }
    if (filters.status === 'ACTIVE') where.isActive = true;
    if (filters.status === 'SUSPENDED') where.isActive = false;
    if (filters.search) {
      const q = filters.search.trim();
      where.OR = [
        { id: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
        { fullName: { contains: q, mode: 'insensitive' } },
        { walletAddress: { contains: q, mode: 'insensitive' } },
      ];
    }

    const { page, limit, skip } = normalizePagination(filters.page, filters.limit);
    const [total, users] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        include: { department: true, contractor: true },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
    ]);

    return {
      records: users.map((u) => sanitizeRecordForOutput(maskUserRecord(u))),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async suspendOrReinstateUser(params: {
    targetUserId: string;
    actorId: string;
    actorRole: string;
    suspend: boolean;
    reason: string;
    ipAddress?: string;
  }) {
    const trimmedReason = (params.reason || '').trim();
    if (!trimmedReason || trimmedReason.length < 5) {
      throw Object.assign(new Error('A mandatory reason (minimum 5 characters) is required.'), { statusCode: 400 });
    }
    if (params.targetUserId === params.actorId) {
      throw Object.assign(new Error('Administrator cannot suspend or modify their own active session account.'), { statusCode: 400 });
    }

    return this.prisma.$transaction(async (tx) => {
      const target = await tx.user.findUnique({ where: { id: params.targetUserId } });
      if (!target) throw Object.assign(new Error('Target user not found.'), { statusCode: 404 });
      if (target.role === Role.SUPER_ADMIN) {
        throw Object.assign(new Error('Cannot suspend another SUPER_ADMIN account via API.'), { statusCode: 403 });
      }

      const updated = await tx.user.update({
        where: { id: target.id },
        data: params.suspend
          ? {
              isActive: false,
              suspendedAt: new Date(),
              suspendedById: params.actorId,
              suspensionReason: trimmedReason,
            }
          : {
              isActive: true,
              suspendedAt: null,
              suspendedById: null,
              suspensionReason: null,
            },
      });

      await tx.auditLog.create({
        data: {
          userId: params.actorId,
          userRole: params.actorRole as Role,
          action: params.suspend ? 'USER_SUSPENDED' : 'USER_REINSTATED',
          resourceType: 'User',
          resourceId: target.id,
          previousValue: target.isActive ? 'ACTIVE' : 'SUSPENDED',
          newValue: params.suspend ? 'SUSPENDED' : 'ACTIVE',
          reason: trimmedReason,
          details: { targetEmail: target.email, targetRole: target.role },
          ipAddress: params.ipAddress || null,
        },
      });

      return sanitizeRecordForOutput(maskUserRecord(updated));
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async getGovernanceAuditLogs(filters: {
    search?: string;
    action?: string;
    resourceType?: string;
    userId?: string;
    dateFrom?: string;
    dateTo?: string;
    page?: number;
    limit?: number;
  }) {
    const where: Prisma.AuditLogWhereInput = {};
    if (filters.action && filters.action !== 'ALL') where.action = filters.action;
    if (filters.resourceType && filters.resourceType !== 'ALL') where.resourceType = filters.resourceType;
    if (filters.userId) where.userId = filters.userId;
    if (filters.dateFrom || filters.dateTo) {
      where.createdAt = {};
      if (filters.dateFrom) where.createdAt.gte = new Date(filters.dateFrom);
      if (filters.dateTo) {
        const end = new Date(filters.dateTo);
        if (/^\d{4}-\d{2}-\d{2}$/.test(filters.dateTo.trim())) end.setUTCHours(23, 59, 59, 999);
        where.createdAt.lte = end;
      }
    }
    if (filters.search) {
      const q = filters.search.trim();
      where.OR = [
        { id: { contains: q, mode: 'insensitive' } },
        { action: { contains: q, mode: 'insensitive' } },
        { resourceType: { contains: q, mode: 'insensitive' } },
        { resourceId: { contains: q, mode: 'insensitive' } },
        { reason: { contains: q, mode: 'insensitive' } },
      ];
    }

    const { page, limit, skip } = normalizePagination(filters.page, filters.limit);
    const [total, logs] = await Promise.all([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({
        where,
        include: { user: { select: { id: true, email: true, fullName: true, role: true } } },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
    ]);

    return {
      records: sanitizeRecordForOutput(logs),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async inspectDatabaseEntity(params: {
    entity: OversightEntity;
    search?: string;
    status?: string;
    dateFrom?: string;
    dateTo?: string;
    page?: number;
    limit?: number;
  }) {
    let rawRows: any[] = [];
    let searchFields: string[] = ['id'];
    let dateField = 'createdAt';

    switch (params.entity) {
      case 'users':
        rawRows = await this.prisma.user.findMany({ orderBy: { createdAt: 'desc' }, take: 500 });
        searchFields = ['id', 'email', 'fullName', 'role', 'walletAddress'];
        break;
      case 'departments':
        rawRows = await this.prisma.department.findMany({ orderBy: { createdAt: 'desc' }, take: 500 });
        searchFields = ['id', 'code', 'name'];
        break;
      case 'contractors':
        rawRows = await this.prisma.contractor.findMany({ orderBy: { createdAt: 'desc' }, take: 500 });
        searchFields = ['id', 'companyName', 'registrationNumber', 'panNumber', 'gstin', 'walletAddress'];
        break;
      case 'tenders':
        rawRows = await this.prisma.tender.findMany({ include: { department: true }, orderBy: { createdAt: 'desc' }, take: 500 });
        searchFields = ['id', 'tenderNumber', 'title', 'category', 'location'];
        break;
      case 'bids':
        rawRows = await this.prisma.bid.findMany({ include: { tender: true, contractor: true }, orderBy: { submittedAt: 'desc' }, take: 500 });
        searchFields = ['id', 'tenderId', 'contractorId', 'commitmentHash', 'blockchainTxHash'];
        dateField = 'submittedAt';
        break;
      case 'projects':
        rawRows = await this.prisma.project.findMany({ include: { department: true, contractor: true }, orderBy: { createdAt: 'desc' }, take: 500 });
        searchFields = ['id', 'projectCode', 'title', 'tenderId', 'contractorId'];
        break;
      case 'milestones':
        rawRows = await this.prisma.milestone.findMany({ include: { project: true }, orderBy: { createdAt: 'desc' }, take: 500 });
        searchFields = ['id', 'projectId', 'title', 'blockchainTxHash'];
        break;
      case 'evidence':
        rawRows = await this.prisma.milestoneEvidence.findMany({ include: { milestone: true }, orderBy: { timestamp: 'desc' }, take: 500 });
        searchFields = ['id', 'milestoneId', 'title', 'fileHash', 'submittedBy'];
        dateField = 'timestamp';
        break;
      case 'payments':
        rawRows = await this.prisma.payment.findMany({ include: { project: true, milestone: true }, orderBy: { requestedAt: 'desc' }, take: 500 });
        searchFields = ['id', 'paymentReference', 'projectId', 'milestoneId', 'externalBankReference', 'blockchainTxHash'];
        dateField = 'requestedAt';
        break;
      case 'approvals':
        rawRows = await this.prisma.approval.findMany({ include: { approver: true }, orderBy: { approvedAt: 'desc' }, take: 500 });
        searchFields = ['id', 'entityType', 'entityId', 'approverId', 'comments'];
        dateField = 'approvedAt';
        break;
      case 'auditLogs':
        rawRows = await this.prisma.auditLog.findMany({ include: { user: true }, orderBy: { createdAt: 'desc' }, take: 500 });
        searchFields = ['id', 'userId', 'action', 'resourceType', 'resourceId', 'reason'];
        break;
    }

    const formatted = formatOversightCollection(params.entity, rawRows);
    return filterAndPaginateList(formatted, {
      search: params.search,
      status: params.status,
      dateFrom: params.dateFrom,
      dateTo: params.dateTo,
      page: params.page,
      limit: params.limit,
      searchFields,
      dateField,
    });
  }

  async inspectDatabaseRecordDetail(entity: OversightEntity, id: string) {
    let record: any = null;
    switch (entity) {
      case 'users':
        record = await this.prisma.user.findUnique({ where: { id }, include: { department: true, contractor: true } });
        return record ? sanitizeRecordForOutput(maskUserRecord(record)) : null;
      case 'departments':
        record = await this.prisma.department.findUnique({ where: { id }, include: { tenders: true, projects: true } });
        break;
      case 'contractors':
        record = await this.prisma.contractor.findUnique({ where: { id }, include: { awards: true, projects: true } });
        break;
      case 'tenders':
        return this.getTenderGovernanceDetail(id);
      case 'bids':
        record = await this.prisma.bid.findUnique({ where: { id }, include: { tender: true, contractor: true, documents: true } });
        break;
      case 'projects':
        record = await this.prisma.project.findUnique({ where: { id }, include: { department: true, contractor: true, tender: true, milestones: true, payments: true } });
        break;
      case 'milestones':
        record = await this.prisma.milestone.findUnique({ where: { id }, include: { project: true, evidence: true, approvals: true, payments: true } });
        break;
      case 'evidence':
        record = await this.prisma.milestoneEvidence.findUnique({ where: { id }, include: { milestone: true, submitter: true, documents: true } });
        break;
      case 'payments':
        record = await this.prisma.payment.findUnique({ where: { id }, include: { project: true, milestone: true, firstApprover: true, approvedBy: true, approvals: true } });
        break;
      case 'approvals':
        record = await this.prisma.approval.findUnique({ where: { id }, include: { approver: true, milestone: true, payment: true } });
        break;
      case 'auditLogs':
        record = await this.prisma.auditLog.findUnique({ where: { id }, include: { user: true } });
        break;
    }
    return record ? sanitizeRecordForOutput(record) : null;
  }
}
