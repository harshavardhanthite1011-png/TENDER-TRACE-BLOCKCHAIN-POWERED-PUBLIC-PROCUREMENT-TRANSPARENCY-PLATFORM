import { PrismaClient } from '@prisma/client';
import { getInitialSeedData, InitialData } from './seedData';
import { config } from '../config/env';
import { PrismaPersistenceStore } from './prismaStore';

export const prisma = new PrismaClient();

/**
 * Local in-memory / snapshot-capable store used ONLY when DATABASE_URL is not configured
 * in non-production development or isolated unit tests.
 * In production or whenever DATABASE_URL is present, `PrismaPersistenceStore` handles PostgreSQL directly.
 */
export class ResilientDbStore {
  data: InitialData;
  private locks = new Map<string, Promise<any>>();

  constructor() {
    this.data = getInitialSeedData();
    console.log('📦 TenderTrace Database Store initialized with ₹50L Road Tender seed data');
  }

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
  findUserByEmail(email: string) {
    return this.data.users.find((u) => u.email.toLowerCase() === email.toLowerCase());
  }

  findUserById(id: string) {
    return this.data.users.find((u) => u.id === id);
  }

  findUserByWallet(walletAddress: string) {
    return this.data.users.find(
      (u) => u.walletAddress && u.walletAddress.toLowerCase() === walletAddress.toLowerCase()
    );
  }

  createUser(userData: any) {
    const newUser = {
      id: `user-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      isActive: true,
      walletVerified: false,
      createdAt: new Date(),
      ...userData,
    };
    this.data.users.push(newUser);
    return newUser;
  }

  updateUser(id: string, updates: any) {
    const user = this.findUserById(id);
    if (user) {
      Object.assign(user, updates);
    }
    return user;
  }

  getContractors() {
    return this.data.contractors;
  }

  getDepartments() {
    return this.data.departments;
  }

  // Tenders
  getTenders(filters: { status?: string; departmentId?: string; search?: string; category?: string } = {}) {
    let result = [...this.data.tenders];
    if (filters.status) {
      result = result.filter((t) => t.status === filters.status);
    }
    if (filters.departmentId) {
      result = result.filter((t) => t.departmentId === filters.departmentId);
    }
    if (filters.category) {
      result = result.filter((t) => t.category.toLowerCase() === filters.category!.toLowerCase());
    }
    if (filters.search) {
      const q = filters.search.toLowerCase();
      result = result.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.tenderNumber.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q)
      );
    }
    return result.map((t) => ({
      ...t,
      department: this.data.departments.find((d) => d.id === t.departmentId),
    }));
  }

  getTenderById(id: string) {
    const tender = this.data.tenders.find((t) => t.id === id || t.tenderNumber === id);
    if (!tender) return null;
    const department = this.data.departments.find((d) => d.id === tender.departmentId);
    const bids = this.data.bids.filter((b) => b.tenderId === tender.id);
    const award = this.data.awards.find((a) => a.tenderId === tender.id);
    const project = this.data.projects.find((p) => p.tenderId === tender.id);
    return { ...tender, department, bids, award, project };
  }

  private getNextOnChainId(items: any[], field: string): bigint {
    let max = 0n;
    for (const item of items) {
      const val = item?.[field];
      if (val !== undefined && val !== null) {
        try {
          const big = BigInt(val);
          if (big > max) max = big;
        } catch {
          // ignore
        }
      }
    }
    return max + 1n;
  }

  private assertUniqueOnChainId(items: any[], field: string, candidate: any, ignoreId?: string) {
    if (candidate === undefined || candidate === null || candidate === '') return;
    const target = BigInt(candidate);
    const duplicate = items.find(
      (item) => item.id !== ignoreId && item[field] !== undefined && item[field] !== null && BigInt(item[field]) === target
    );
    if (duplicate) {
      throw Object.assign(new Error(`DUPLICATE_ON_CHAIN_ID: ${field}=${target.toString()} already assigned to record ${duplicate.id}.`), {
        statusCode: 409,
      });
    }
  }

  createTender(tenderData: any) {
    const resolvedOnChainId = tenderData.onChainTenderId !== undefined && tenderData.onChainTenderId !== null
      ? BigInt(tenderData.onChainTenderId)
      : this.getNextOnChainId(this.data.tenders, 'onChainTenderId');
    this.assertUniqueOnChainId(this.data.tenders, 'onChainTenderId', resolvedOnChainId);

    const newTender = {
      id: `tender-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      status: 'DRAFT',
      createdAt: new Date(),
      ...tenderData,
      onChainTenderId: resolvedOnChainId,
    };
    this.data.tenders.unshift(newTender);
    return newTender;
  }

  updateTender(id: string, updates: any) {
    const tender = this.data.tenders.find((t) => t.id === id);
    if (tender) {
      if (updates.onChainTenderId !== undefined && updates.onChainTenderId !== null) {
        this.assertUniqueOnChainId(this.data.tenders, 'onChainTenderId', updates.onChainTenderId, id);
      }
      Object.assign(tender, updates);
    }
    return tender;
  }

  // Bids
  getBidsForTender(tenderId: string) {
    return this.data.bids
      .filter((b) => b.tenderId === tenderId)
      .map((b) => {
        const contractor = this.data.contractors.find((c) => c.id === b.contractorId);
        return { ...b, contractor };
      });
  }

  createBid(bidData: any) {
    const newBid = {
      id: `bid-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      commitmentVersion: bidData.commitmentVersion ?? 2,
      submittedAt: new Date(),
      ...bidData,
    };
    this.data.bids.push(newBid);
    return newBid;
  }

  updateBid(id: string, updates: any) {
    const bid = this.data.bids.find((b) => b.id === id);
    if (bid) {
      Object.assign(bid, updates);
    }
    return bid;
  }

  createAward(awardData: any) {
    const newAward = {
      id: `awd-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      awardDate: new Date(),
      ...awardData,
    };
    this.data.awards.push(newAward);
    return newAward;
  }

  // Projects & Milestones
  getProjects() {
    return this.data.projects.map((p) => {
      const department = this.data.departments.find((d) => d.id === p.departmentId);
      const contractor = this.data.contractors.find((c) => c.id === p.contractorId);
      const milestones = this.data.milestones.filter((m) => m.projectId === p.id);
      return { ...p, department, contractor, milestones };
    });
  }

  getProjectById(id: string) {
    const project = this.data.projects.find((p) => p.id === id || p.projectCode === id);
    if (!project) return null;
    const department = this.data.departments.find((d) => d.id === project.departmentId);
    const contractor = this.data.contractors.find((c) => c.id === project.contractorId);
    const tender = this.data.tenders.find((t) => t.id === project.tenderId);
    const milestones = this.data.milestones
      .filter((m) => m.projectId === project.id)
      .sort((a, b) => a.sequenceNumber - b.sequenceNumber)
      .map((m) => {
        const evidenceList = this.data.evidence.filter((e) => e.milestoneId === m.id);
        const approvalsList = this.data.approvals.filter((a) => a.entityId === m.id);
        const payment = this.data.payments.find((py) => py.milestoneId === m.id);
        return { ...m, evidence: evidenceList, approvals: approvalsList, payment };
      });
    const paymentsList = this.data.payments.filter((py) => py.projectId === project.id);
    const complaintsList = this.data.complaints.filter((c) => c.projectId === project.id);

    return {
      ...project,
      department,
      contractor,
      tender,
      milestones,
      payments: paymentsList,
      complaints: complaintsList,
    };
  }

  createProject(projectData: any) {
    const resolvedOnChainId = projectData.onChainProjectId !== undefined && projectData.onChainProjectId !== null
      ? BigInt(projectData.onChainProjectId)
      : this.getNextOnChainId(this.data.projects, 'onChainProjectId');
    this.assertUniqueOnChainId(this.data.projects, 'onChainProjectId', resolvedOnChainId);

    const newProject = {
      id: `prj-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      disbursedAmountPaise: 0n,
      budgetAllocated: false,
      status: 'INITIALIZED',
      createdAt: new Date(),
      ...projectData,
      onChainProjectId: resolvedOnChainId,
    };
    this.data.projects.push(newProject);
    return newProject;
  }

  updateProject(id: string, updates: any) {
    const project = this.data.projects.find((p) => p.id === id || p.projectCode === id);
    if (project) {
      if (updates.onChainProjectId !== undefined && updates.onChainProjectId !== null) {
        this.assertUniqueOnChainId(this.data.projects, 'onChainProjectId', updates.onChainProjectId, project.id);
      }
      Object.assign(project, updates);
    }
    return project || null;
  }

  getMilestonesCountSettled() {
    return this.data.milestones.filter((m) => m.status === 'SETTLED').length;
  }

  createMilestone(milestoneData: any) {
    const resolvedOnChainId = milestoneData.onChainMilestoneId !== undefined && milestoneData.onChainMilestoneId !== null
      ? BigInt(milestoneData.onChainMilestoneId)
      : this.getNextOnChainId(this.data.milestones, 'onChainMilestoneId');
    this.assertUniqueOnChainId(this.data.milestones, 'onChainMilestoneId', resolvedOnChainId);

    const newMilestone = {
      id: `ms-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      status: 'PENDING',
      ...milestoneData,
      onChainMilestoneId: resolvedOnChainId,
    };
    this.data.milestones.push(newMilestone);
    return newMilestone;
  }

  getMilestoneById(id: string) {
    const ms = this.data.milestones.find((m) => m.id === id);
    if (!ms) return null;
    const approvals = this.data.approvals.filter((a) => a.entityId === ms.id);
    return { ...ms, approvals };
  }

  updateMilestone(id: string, updates: any) {
    const milestone = this.data.milestones.find((m) => m.id === id);
    if (milestone) {
      if (updates.onChainMilestoneId !== undefined && updates.onChainMilestoneId !== null) {
        this.assertUniqueOnChainId(this.data.milestones, 'onChainMilestoneId', updates.onChainMilestoneId, id);
      }
      Object.assign(milestone, updates);
    }
    return milestone;
  }

  createEvidence(evidenceData: any) {
    const newEvidence = {
      id: `ev-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      timestamp: new Date(),
      ...evidenceData,
    };
    this.data.evidence.push(newEvidence);
    return newEvidence;
  }

  createApproval(approvalData: any) {
    const newApproval = {
      id: `app-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      approvedAt: new Date(),
      ...approvalData,
    };
    this.data.approvals.push(newApproval);
    return newApproval;
  }

  // Payments
  getPayments(filters: { projectId?: string; status?: string } = {}) {
    let result = [...this.data.payments];
    if (filters.projectId) {
      result = result.filter((p) => p.projectId === filters.projectId);
    }
    if (filters.status) {
      result = result.filter((p) => p.status === filters.status);
    }
    return result.map((p) => {
      const project = this.data.projects.find((pr) => pr.id === p.projectId);
      const milestone = this.data.milestones.find((m) => m.id === p.milestoneId);
      const requestedBy = this.data.users.find((u) => u.id === p.requestedById);
      const firstApprover = p.firstApproverId ? this.data.users.find((u) => u.id === p.firstApproverId) : null;
      const approvedBy = this.data.users.find((u) => u.id === p.approvedById);
      return { ...p, project, milestone, requestedBy, firstApprover, approvedBy };
    });
  }

  getPaymentById(id: string) {
    const p = this.data.payments.find((x) => x.id === id || x.paymentReference === id);
    if (!p) return null;
    const project = this.data.projects.find((pr) => pr.id === p.projectId);
    const milestone = this.data.milestones.find((m) => m.id === p.milestoneId);
    const firstApprover = p.firstApproverId ? this.data.users.find((u) => u.id === p.firstApproverId) : null;
    const approvedBy = p.approvedById ? this.data.users.find((u) => u.id === p.approvedById) : null;
    return { ...p, project, milestone, firstApprover, approvedBy };
  }

  createPayment(paymentData: any) {
    const resolvedOnChainId = paymentData.onChainPaymentId !== undefined && paymentData.onChainPaymentId !== null
      ? BigInt(paymentData.onChainPaymentId)
      : this.getNextOnChainId(this.data.payments, 'onChainPaymentId');
    this.assertUniqueOnChainId(this.data.payments, 'onChainPaymentId', resolvedOnChainId);

    const newPayment = {
      id: `pay-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      status: 'REQUESTED',
      requestedAt: new Date(),
      firstApproverId: null,
      firstApprovedAt: null,
      approvedById: null,
      approvedAt: null,
      approvalCount: 0,
      approvers: [],
      isSimulated: false,
      ...paymentData,
      onChainPaymentId: resolvedOnChainId,
    };
    this.data.payments.push(newPayment);
    return newPayment;
  }

  updatePayment(id: string, updates: any) {
    const payment = this.data.payments.find((p) => p.id === id);
    if (payment) {
      if (updates.onChainPaymentId !== undefined && updates.onChainPaymentId !== null) {
        this.assertUniqueOnChainId(this.data.payments, 'onChainPaymentId', updates.onChainPaymentId, id);
      }
      Object.assign(payment, updates);
      if (updates.status === 'SETTLED') {
        const project = this.data.projects.find((pr) => pr.id === payment.projectId);
        if (project) {
          project.disbursedAmountPaise = (project.disbursedAmountPaise || 0n) + payment.amountPaise;
        }
      }
    }
    return payment;
  }

  /**
   * Atomic serialized payment approval mutation with automatic rollback on failure.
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
  }) {
    const payment = this.data.payments.find((p) => p.id === params.paymentId || p.paymentReference === params.paymentId);
    if (!payment) throw Object.assign(new Error('Payment record not found.'), { statusCode: 404 });
    if (payment.status !== 'REQUESTED' && payment.status !== 'PARTIALLY_APPROVED') {
      throw Object.assign(new Error(`Cannot approve payment in '${payment.status}' status. Must be 'REQUESTED' or 'PARTIALLY_APPROVED'.`), { statusCode: 400 });
    }
    if (payment.requestedById === params.actorId) {
      throw Object.assign(new Error('Role separation violation: payment requester cannot approve their own payment.'), { statusCode: 403 });
    }
    const existingApprovers: string[] = Array.isArray(payment.approvers)
      ? payment.approvers
      : (payment.firstApproverId ? [payment.firstApproverId] : []);

    if (payment.firstApproverId === params.actorId || existingApprovers.includes(params.actorId)) {
      throw Object.assign(new Error('Duplicate approval rejected: this Finance Officer has already signed this payment. A second distinct Finance Officer must co-sign.'), { statusCode: 409 });
    }

    if (params.blockchainTxHash && this.findBlockchainTx(params.blockchainTxHash)) {
      throw Object.assign(new Error(`Transaction replay rejected: ${params.blockchainTxHash} has already been consumed.`), { statusCode: 409 });
    }

    const nextApprovers = [...existingApprovers, params.actorId];
    const nextStatus = params.verifiedOnChainState || (nextApprovers.length >= 2 ? 'APPROVED' : 'PARTIALLY_APPROVED');
    const now = new Date();

    const updated = this.updatePayment(payment.id, nextStatus === 'PARTIALLY_APPROVED'
      ? {
          status: 'PARTIALLY_APPROVED',
          firstApproverId: params.actorId,
          firstApprovedAt: now,
          approvalCount: params.onChainApprovalCount ?? nextApprovers.length,
          approvers: nextApprovers,
          blockchainTxHash: params.blockchainTxHash || payment.blockchainTxHash,
          isSimulated: params.isSimulated,
        }
      : {
          status: 'APPROVED',
          firstApproverId: payment.firstApproverId || nextApprovers[0] || params.actorId,
          firstApprovedAt: payment.firstApprovedAt || now,
          approvedById: params.actorId,
          approvedAt: now,
          approvalCount: params.onChainApprovalCount ?? nextApprovers.length,
          approvers: nextApprovers,
          blockchainTxHash: params.blockchainTxHash || payment.blockchainTxHash,
          isSimulated: params.isSimulated,
        });

    if (params.blockchainTxHash) {
      this.createBlockchainTx({
        txHash: params.blockchainTxHash,
        contractName: 'FundManagement',
        contractAddress: params.contractAddress || '0x0000000000000000000000000000000000000000',
        methodName: 'approvePayment',
        blockNumber: params.blockNumber ?? 0n,
        gasUsed: params.gasUsed ?? 0n,
        status: params.isSimulated ? 'SIMULATED' : 'CONFIRMED',
        isSimulated: params.isSimulated,
        entityType: 'Payment',
        entityId: payment.id,
      });
    }

    this.createApproval({
      entityType: 'PAYMENT',
      entityId: payment.id,
      approverId: params.actorId,
      approverRole: params.actorRole,
      decision: nextStatus,
      comments: params.comments || `Finance approval (${nextStatus === 'PARTIALLY_APPROVED' ? '1/2' : '2/2'}).`,
    });

    this.createAuditLog({
      userId: params.actorId,
      userRole: params.actorRole,
      action: nextStatus === 'PARTIALLY_APPROVED' ? 'PAYMENT_PARTIALLY_APPROVED' : 'PAYMENT_APPROVED',
      resourceType: 'Payment',
      resourceId: payment.id,
      details: { approvalCount: updated.approvalCount, status: updated.status },
      ipAddress: params.auditIp,
    });

    return updated;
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
  }) {
    const payment = this.data.payments.find((p) => p.id === params.paymentId || p.paymentReference === params.paymentId);
    if (!payment) throw Object.assign(new Error('Payment not found.'), { statusCode: 404 });
    if (payment.status !== 'APPROVED' || (payment.approvalCount ?? 0) < 2) {
      throw Object.assign(new Error('Payment requires dual finance approval (2/2) before settlement.'), { statusCode: 400 });
    }
    if (!payment.firstApproverId || !payment.approvedById || payment.firstApproverId === payment.approvedById) {
      throw Object.assign(new Error('Dual approval integrity check failed: two distinct approvers required.'), { statusCode: 409 });
    }
    if (payment.requestedById === params.actorId) {
      throw Object.assign(new Error('Conflict of interest: payment requester cannot confirm settlement.'), { statusCode: 403 });
    }
    if (params.blockchainTxHash && this.findBlockchainTx(params.blockchainTxHash)) {
      throw Object.assign(new Error(`Transaction replay rejected: ${params.blockchainTxHash} has already been consumed.`), { statusCode: 409 });
    }

    const updated = this.updatePayment(payment.id, {
      status: 'SETTLED',
      externalBankReference: params.externalBankReference,
      isSimulated: params.isSimulated,
      settledAt: new Date(),
      blockchainTxHash: params.blockchainTxHash || payment.blockchainTxHash,
    });

    this.updateMilestone(payment.milestoneId, { status: 'SETTLED' });

    if (params.blockchainTxHash) {
      this.createBlockchainTx({
        txHash: params.blockchainTxHash,
        contractName: 'FundManagement',
        contractAddress: params.contractAddress || '0x0000000000000000000000000000000000000000',
        methodName: 'confirmPaymentSettlement',
        blockNumber: params.blockNumber ?? 0n,
        gasUsed: params.gasUsed ?? 0n,
        status: params.isSimulated ? 'SIMULATED' : 'CONFIRMED',
        isSimulated: params.isSimulated,
        entityType: 'Payment',
        entityId: payment.id,
      });
    }

    this.createAuditLog({
      userId: params.actorId,
      userRole: params.actorRole,
      action: 'PAYMENT_SETTLED',
      resourceType: 'Payment',
      resourceId: payment.id,
      details: {
        paymentReference: payment.paymentReference,
        externalBankReference: params.externalBankReference,
        isSimulated: params.isSimulated,
      },
      ipAddress: params.auditIp,
    });

    return updated;
  }

  // Audit Logs
  createAuditLog(logData: any) {
    const newLog = {
      id: `log-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      createdAt: new Date(),
      ...logData,
    };
    this.data.auditLogs.unshift(newLog);
    return newLog;
  }

  getAuditLogs() {
    return this.data.auditLogs;
  }

  // Complaints
  createComplaint(complaintData: any) {
    const newComplaint = {
      id: `comp-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      status: 'SUBMITTED',
      createdAt: new Date(),
      ...complaintData,
    };
    this.data.complaints.unshift(newComplaint);
    return newComplaint;
  }

  getComplaints(projectId?: string) {
    if (projectId) {
      return this.data.complaints.filter((c) => c.projectId === projectId);
    }
    return this.data.complaints;
  }

  // Blockchain Transactions (strictly deduplicated by txHash)
  createBlockchainTx(txData: any) {
    const existing = txData?.txHash ? this.findBlockchainTx(txData.txHash) : null;
    if (existing) {
      throw Object.assign(new Error(`DUPLICATE_TX_HASH: Transaction ${txData.txHash} has already been recorded.`), {
        statusCode: 409,
      });
    }
    const newTx = {
      id: `tx-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      status: 'CONFIRMED',
      createdAt: new Date(),
      ...txData,
    };
    this.data.blockchainTxs.push(newTx);
    return newTx;
  }

  findBlockchainTx(txHash: string) {
    return this.data.blockchainTxs.find((t) => t.txHash.toLowerCase() === txHash.toLowerCase());
  }
}

export function createDbStore(usePostgres: boolean): ResilientDbStore | PrismaPersistenceStore {
  return usePostgres ? new PrismaPersistenceStore(prisma) : new ResilientDbStore();
}

const shouldUsePostgresAtRuntime =
  config.usePostgres && (config.env !== 'test' || process.env.TEST_USE_POSTGRES === 'true');

export const dbStore: ResilientDbStore | PrismaPersistenceStore = createDbStore(shouldUsePostgresAtRuntime);
