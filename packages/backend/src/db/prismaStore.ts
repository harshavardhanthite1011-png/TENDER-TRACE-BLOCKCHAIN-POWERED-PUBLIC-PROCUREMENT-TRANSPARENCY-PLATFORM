import { PrismaClient, Prisma, Payment, Role, PaymentStatus, TransactionStatus, ApprovalEntityType, ApprovalDecision, MilestoneStatus } from '@prisma/client';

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
  async getTenders(filters: { status?: string; departmentId?: string; search?: string; category?: string } = {}) {
    const where: Prisma.TenderWhereInput = {};
    if (filters.status) where.status = filters.status as any;
    if (filters.departmentId) where.departmentId = filters.departmentId;
    if (filters.category) where.category = { equals: filters.category, mode: 'insensitive' };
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
    return this.prisma.auditLog.create({ data: logData });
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
}
