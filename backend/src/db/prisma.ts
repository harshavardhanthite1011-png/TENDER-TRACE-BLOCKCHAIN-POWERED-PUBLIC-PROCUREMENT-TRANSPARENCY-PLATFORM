import { PrismaClient } from '@prisma/client';
import { getInitialSeedData, InitialData } from './seedData';
import { config } from '../config/env';
import { PrismaPersistenceStore } from './prismaStore';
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
    return this.data.contractors.filter((c) => {
      const type = String((c as any).contractorType || '').toUpperCase();
      const reg = String(c.registrationNumber || '').toUpperCase();
      return type !== 'DEMO' && reg !== 'DEMO-TT-001';
    });
  }

  getContractorById(id: string) {
    return this.data.contractors.find((c) => c.id === id) || null;
  }

  findContractorByWallet(walletAddress: string) {
    return (
      this.data.contractors.find(
        (c) => c.walletAddress && c.walletAddress.toLowerCase() === walletAddress.toLowerCase()
      ) || null
    );
  }

  upsertRegisteredContractor(data: {
    walletAddress: string;
    companyName: string;
    registrationNumber: string;
    panNumber?: string | null;
    gstin?: string | null;
    isVerified?: boolean;
    blockchainTxHash?: string | null;
    contractAddress?: string | null;
    blockNumber?: bigint;
    gasUsed?: bigint;
    isSimulated?: boolean;
    actorId?: string | null;
    actorRole?: string | null;
    auditIp?: string | null;
  }) {
    const existing = this.findContractorByWallet(data.walletAddress);
    let record: any;
    let created = false;
    if (existing) {
      Object.assign(existing, {
        walletAddress: data.walletAddress,
        companyName: data.companyName || existing.companyName,
        registrationNumber: data.registrationNumber || existing.registrationNumber,
        isVerified: data.isVerified ?? true,
        updatedAt: new Date(),
      });
      record = existing;
    } else {
      created = true;
      record = {
        id: `contractor-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        companyName: data.companyName,
        registrationNumber: data.registrationNumber,
        panNumber: data.panNumber,
        gstin: data.gstin,
        walletAddress: data.walletAddress,
        isVerified: data.isVerified ?? true,
        rating: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      this.data.contractors.push(record);
    }

    if (data.blockchainTxHash && !this.findBlockchainTx(data.blockchainTxHash)) {
      this.createBlockchainTx({
        txHash: data.blockchainTxHash,
        contractName: 'BiddingSystem',
        contractAddress: (data.contractAddress || '').toLowerCase(),
        methodName: 'registerContractor',
        blockNumber: data.blockNumber ?? 0n,
        gasUsed: data.gasUsed ?? 0n,
        status: data.isSimulated ? 'SIMULATED' : 'CONFIRMED',
        isSimulated: Boolean(data.isSimulated),
        entityType: 'Contractor',
        entityId: record.id,
      });
    }

    this.createAuditLog({
      userId: data.actorId || null,
      userRole: data.actorRole || null,
      action: 'CONTRACTOR_REGISTERED',
      resourceType: 'Contractor',
      resourceId: record.id,
      newValue: 'VERIFIED',
      blockchainTxHash: data.blockchainTxHash || null,
      details: {
        companyName: record.companyName,
        registrationNumber: record.registrationNumber,
        walletAddress: record.walletAddress,
      },
      ipAddress: data.auditIp || null,
    });

    return { contractor: record, created };
  }

  getDepartments() {
    return this.data.departments;
  }

  // Tenders
  getTenders(filters: {
    status?: string;
    departmentId?: string;
    search?: string;
    category?: string;
    verificationStatus?: string;
    isSuspicious?: boolean;
  } = {}) {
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
    if (filters.verificationStatus) {
      result = result.filter((t) => (t.verificationStatus || 'PENDING_REVIEW') === filters.verificationStatus);
    }
    if (typeof filters.isSuspicious === 'boolean') {
      result = result.filter((t) => Boolean(t.isSuspicious) === filters.isSuspicious);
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
      verificationStatus: t.verificationStatus || 'VERIFIED',
      isSuspicious: Boolean(t.isSuspicious),
      isArchived: Boolean(t.isArchived),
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
    return {
      ...tender,
      verificationStatus: tender.verificationStatus || 'VERIFIED',
      isSuspicious: Boolean(tender.isSuspicious),
      isArchived: Boolean(tender.isArchived),
      department,
      bids,
      award,
      project,
    };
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

  private indexerCheckpoints: Map<string, any> = new Map();

  private assertUniqueOnChainId(
    items: any[],
    field: string,
    candidate: any,
    ignoreId?: string,
    scope?: { chainId?: number | null; contractAddress?: string | null }
  ) {
    if (candidate === undefined || candidate === null || candidate === '') return;
    const target = BigInt(candidate);
    const scopeChainId = scope?.chainId ?? null;
    const scopeAddr = scope?.contractAddress ? scope.contractAddress.toLowerCase() : null;
    const duplicate = items.find((item) => {
      if (item.id === ignoreId || item[field] === undefined || item[field] === null) return false;
      if (BigInt(item[field]) !== target) return false;
      if (scope) {
        const itemChainId = item.chainId ?? null;
        const itemAddr = item.contractAddress ? String(item.contractAddress).toLowerCase() : null;
        return itemChainId === scopeChainId && itemAddr === scopeAddr;
      }
      return true;
    });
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
    const chainId = tenderData.chainId !== undefined && tenderData.chainId !== null
      ? Number(tenderData.chainId)
      : null;
    const contractAddress = tenderData.contractAddress
      ? String(tenderData.contractAddress).toLowerCase()
      : null;
    this.assertUniqueOnChainId(this.data.tenders, 'onChainTenderId', resolvedOnChainId, undefined, {
      chainId,
      contractAddress,
    });

    const newTender = {
      id: `tender-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      status: 'DRAFT',
      verificationStatus: 'PENDING_REVIEW',
      isSuspicious: false,
      isArchived: false,
      chainId,
      contractAddress,
      blockchainNetwork: tenderData.blockchainNetwork || null,
      blockNumber: tenderData.blockNumber !== undefined && tenderData.blockNumber !== null
        ? BigInt(tenderData.blockNumber)
        : null,
      eventLogIndex: tenderData.eventLogIndex !== undefined && tenderData.eventLogIndex !== null
        ? Number(tenderData.eventLogIndex)
        : null,
      syncStatus: tenderData.syncStatus || (tenderData.blockchainTxHash ? 'SYNCED' : 'LOCAL_ONLY'),
      createdAt: new Date(),
      updatedAt: new Date(),
      ...tenderData,
      onChainTenderId: resolvedOnChainId,
    };
    this.data.tenders.unshift(newTender);
    return newTender;
  }

  findTenderByChainIdentity(params: {
    chainId?: number | null;
    contractAddress?: string | null;
    onChainTenderId?: bigint | number | string | null;
    txHash?: string | null;
  }) {
    if (params.txHash) {
      const byTx = this.data.tenders.find(
        (t) => t.blockchainTxHash && t.blockchainTxHash.toLowerCase() === params.txHash!.toLowerCase()
      );
      if (byTx) {
        return { ...byTx, department: this.data.departments.find((d) => d.id === byTx.departmentId) };
      }
    }
    if (
      params.chainId !== undefined &&
      params.chainId !== null &&
      params.contractAddress &&
      params.onChainTenderId !== undefined &&
      params.onChainTenderId !== null
    ) {
      const targetOnChainId = BigInt(params.onChainTenderId);
      const found = this.data.tenders.find(
        (t) =>
          (t.chainId ?? null) === Number(params.chainId) &&
          String(t.contractAddress || '').toLowerCase() === params.contractAddress!.toLowerCase() &&
          t.onChainTenderId !== undefined &&
          t.onChainTenderId !== null &&
          BigInt(t.onChainTenderId) === targetOnChainId
      );
      if (found) {
        return { ...found, department: this.data.departments.find((d) => d.id === found.departmentId) };
      }
    }
    return null;
  }

  upsertSyncedTender(data: {
    onChainTenderId: bigint;
    tenderNumber: string;
    title: string;
    description?: string;
    category?: string;
    location?: string;
    estimatedBudgetPaise: bigint;
    bidOpeningDate: Date;
    bidClosingDate: Date;
    blockchainTxHash: string;
    chainId: number;
    contractAddress: string;
    blockchainNetwork: string;
    blockNumber: bigint;
    eventLogIndex: number;
    gasUsed?: bigint;
    departmentId?: string;
    createdById?: string | null;
    creatorWalletAddress?: string | null;
    actorId?: string | null;
    actorRole?: string | null;
    auditIp?: string | null;
  }) {
    const normalizedAddr = data.contractAddress.toLowerCase();
    const existing = this.data.tenders.find(
      (t) =>
        (t.blockchainTxHash && t.blockchainTxHash.toLowerCase() === data.blockchainTxHash.toLowerCase()) ||
        ((t.chainId ?? null) === data.chainId &&
          String(t.contractAddress || '').toLowerCase() === normalizedAddr &&
          t.onChainTenderId !== undefined &&
          t.onChainTenderId !== null &&
          BigInt(t.onChainTenderId) === BigInt(data.onChainTenderId))
    );

    if (existing) {
      Object.assign(existing, {
        onChainTenderId: BigInt(data.onChainTenderId),
        blockchainTxHash: existing.blockchainTxHash || data.blockchainTxHash,
        chainId: data.chainId,
        contractAddress: normalizedAddr,
        blockchainNetwork: data.blockchainNetwork,
        blockNumber: data.blockNumber,
        eventLogIndex: data.eventLogIndex,
        syncStatus: 'SYNCED',
        updatedAt: new Date(),
      });
      return {
        tender: { ...existing, department: this.data.departments.find((d) => d.id === existing.departmentId) },
        created: false,
        alreadySynced: true,
      };
    }

    let resolvedCreatedById = data.createdById || null;
    let resolvedDepartmentId = data.departmentId || null;
    if ((!resolvedCreatedById || !resolvedDepartmentId) && data.creatorWalletAddress) {
      const creatorUser = this.findUserByWallet(data.creatorWalletAddress);
      if (creatorUser) {
        resolvedCreatedById = resolvedCreatedById || creatorUser.id;
        resolvedDepartmentId = resolvedDepartmentId || creatorUser.departmentId;
      }
    }
    if (!resolvedDepartmentId) {
      resolvedDepartmentId = this.data.departments[0]?.id;
    }

    let candidateNumber = data.tenderNumber;
    if (this.data.tenders.some((t) => t.tenderNumber === candidateNumber)) {
      candidateNumber = `${data.tenderNumber}-C${data.chainId}-${data.onChainTenderId.toString()}`;
    }

    const created = {
      id: `tender-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      tenderNumber: candidateNumber,
      title: data.title,
      description: data.description || `On-chain verified tender ${data.tenderNumber} registered on ${data.blockchainNetwork}.`,
      departmentId: resolvedDepartmentId,
      estimatedBudgetPaise: BigInt(data.estimatedBudgetPaise),
      category: data.category || 'Roads & Infrastructure',
      location: data.location || 'Maharashtra',
      status: 'DRAFT',
      bidOpeningDate: data.bidOpeningDate,
      bidClosingDate: data.bidClosingDate,
      onChainTenderId: BigInt(data.onChainTenderId),
      blockchainTxHash: data.blockchainTxHash,
      chainId: data.chainId,
      contractAddress: normalizedAddr,
      blockchainNetwork: data.blockchainNetwork,
      blockNumber: data.blockNumber,
      eventLogIndex: data.eventLogIndex,
      syncStatus: 'SYNCED',
      createdById: resolvedCreatedById,
      verificationStatus: 'PENDING_REVIEW',
      isSuspicious: false,
      isArchived: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    this.data.tenders.unshift(created);

    if (!this.findBlockchainTx(data.blockchainTxHash)) {
      this.createBlockchainTx({
        txHash: data.blockchainTxHash,
        contractName: 'TenderManagement',
        contractAddress: normalizedAddr,
        methodName: 'createTender',
        network: data.blockchainNetwork,
        blockNumber: data.blockNumber,
        gasUsed: data.gasUsed ?? 0n,
        status: 'CONFIRMED',
        isSimulated: false,
        entityType: 'Tender',
        entityId: created.id,
      });
    }

    this.createAuditLog({
      userId: data.actorId || resolvedCreatedById || null,
      userRole: data.actorRole || null,
      action: 'TENDER_SYNCED_FROM_CHAIN',
      resourceType: 'Tender',
      resourceId: created.id,
      newValue: 'SYNCED',
      blockchainTxHash: data.blockchainTxHash,
      details: {
        tenderNumber: created.tenderNumber,
        onChainTenderId: data.onChainTenderId.toString(),
        chainId: data.chainId,
        blockNumber: data.blockNumber.toString(),
        eventLogIndex: data.eventLogIndex,
      },
      ipAddress: data.auditIp || null,
    });

    return {
      tender: { ...created, department: this.data.departments.find((d) => d.id === created.departmentId) },
      created: true,
      alreadySynced: false,
    };
  }

  getIndexerCheckpoint(chainId: number, contractAddress: string, contractName: string) {
    const key = `${chainId}:${contractAddress.toLowerCase()}:${contractName}`;
    return this.indexerCheckpoints.get(key) || null;
  }

  saveIndexerCheckpoint(data: {
    chainId: number;
    network: string;
    contractName: string;
    contractAddress: string;
    lastProcessedBlock: bigint;
    lastError?: string | null;
  }) {
    const normalizedAddr = data.contractAddress.toLowerCase();
    const key = `${data.chainId}:${normalizedAddr}:${data.contractName}`;
    const record = {
      id: key,
      chainId: data.chainId,
      network: data.network,
      contractName: data.contractName,
      contractAddress: normalizedAddr,
      lastProcessedBlock: BigInt(data.lastProcessedBlock),
      lastSyncedAt: new Date(),
      lastError: data.lastError ?? null,
      updatedAt: new Date(),
    };
    this.indexerCheckpoints.set(key, record);
    return record;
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
  getProjects(filters: { contractorId?: string; tenderId?: string } = {}) {
    let list = [...this.data.projects];
    if (filters.contractorId) {
      list = list.filter((p) => p.contractorId === filters.contractorId);
    }
    if (filters.tenderId) {
      list = list.filter((p) => p.tenderId === filters.tenderId);
    }
    list.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

    return list.map((p) => {
      const department = this.data.departments.find((d) => d.id === p.departmentId);
      const contractor = this.data.contractors.find((c) => c.id === p.contractorId);
      const tender = this.data.tenders.find((t) => t.id === p.tenderId) || null;
      const payments = this.data.payments.filter((py) => py.projectId === p.id);
      const milestones = this.data.milestones
        .filter((m) => m.projectId === p.id)
        .sort((a, b) => a.sequenceNumber - b.sequenceNumber)
        .map((m) => ({
          ...m,
          evidence: this.data.evidence.filter((e) => e.milestoneId === m.id),
          approvals: this.data.approvals.filter((a) => a.entityId === m.id),
          payment: payments.find((py) => py.milestoneId === m.id) || null,
        }));
      return { ...p, department, contractor, tender, milestones, payments };
    });
  }

  getProjectByTenderId(tenderId: string) {
    const project = this.data.projects.find((p) => p.tenderId === tenderId);
    return project ? this.getProjectById(project.id) : null;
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
    const chainId = projectData.chainId !== undefined && projectData.chainId !== null
      ? Number(projectData.chainId)
      : null;
    const contractAddress = projectData.contractAddress
      ? String(projectData.contractAddress).toLowerCase()
      : null;
    const resolvedOnChainId = projectData.onChainProjectId !== undefined && projectData.onChainProjectId !== null
      ? BigInt(projectData.onChainProjectId)
      : this.getNextOnChainId(this.data.projects, 'onChainProjectId');
    this.assertUniqueOnChainId(this.data.projects, 'onChainProjectId', resolvedOnChainId, undefined, {
      chainId,
      contractAddress,
    });

    const newProject = {
      id: `prj-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      disbursedAmountPaise: 0n,
      budgetAllocated: false,
      status: 'INITIALIZED',
      createdAt: new Date(),
      chainId,
      contractAddress,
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
        this.assertUniqueOnChainId(this.data.projects, 'onChainProjectId', updates.onChainProjectId, project.id, {
          chainId: updates.chainId ?? project.chainId ?? null,
          contractAddress: updates.contractAddress ?? project.contractAddress ?? null,
        });
      }
      Object.assign(project, updates);
    }
    return project || null;
  }

  getMilestonesCountSettled() {
    return this.data.milestones.filter((m) => m.status === 'SETTLED').length;
  }

  createMilestone(milestoneData: any) {
    const seqConflict = this.data.milestones.find(
      (m) =>
        m.projectId === milestoneData.projectId &&
        Number(m.sequenceNumber) === Number(milestoneData.sequenceNumber)
    );
    if (seqConflict) {
      throw Object.assign(
        new Error(
          `DUPLICATE_MILESTONE_SEQUENCE: Milestone sequence #${milestoneData.sequenceNumber} already exists for project ${milestoneData.projectId}.`
        ),
        { statusCode: 409 }
      );
    }

    const chainId = milestoneData.chainId !== undefined && milestoneData.chainId !== null
      ? Number(milestoneData.chainId)
      : null;
    const contractAddress = milestoneData.contractAddress
      ? String(milestoneData.contractAddress).toLowerCase()
      : null;
    const resolvedOnChainId = milestoneData.onChainMilestoneId !== undefined && milestoneData.onChainMilestoneId !== null
      ? BigInt(milestoneData.onChainMilestoneId)
      : this.getNextOnChainId(this.data.milestones, 'onChainMilestoneId');
    this.assertUniqueOnChainId(this.data.milestones, 'onChainMilestoneId', resolvedOnChainId, undefined, {
      chainId,
      contractAddress,
    });

    const newMilestone = {
      id: `ms-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      status: 'PENDING',
      chainId,
      contractAddress,
      ...milestoneData,
      onChainMilestoneId: resolvedOnChainId,
    };
    this.data.milestones.push(newMilestone);
    return newMilestone;
  }

  getMilestonesByProjectId(projectId: string) {
    return this.data.milestones
      .filter((m) => m.projectId === projectId)
      .sort((a, b) => a.sequenceNumber - b.sequenceNumber)
      .map((m) => ({
        ...m,
        evidence: this.data.evidence.filter((e) => e.milestoneId === m.id),
        approvals: this.data.approvals.filter((a) => a.entityId === m.id),
        payment: this.data.payments.find((py) => py.milestoneId === m.id) || null,
      }));
  }

  getMilestonesForContractor(contractorId: string) {
    const ownedProjects = this.data.projects.filter((p) => p.contractorId === contractorId);
    const ownedProjectMap = new Map(ownedProjects.map((p) => [p.id, p]));
    return this.data.milestones
      .filter((m) => ownedProjectMap.has(m.projectId))
      .sort((a, b) => a.sequenceNumber - b.sequenceNumber)
      .map((m) => {
        const proj = ownedProjectMap.get(m.projectId)!;
        const tender = this.data.tenders.find((t) => t.id === proj.tenderId) || null;
        return {
          ...m,
          project: { ...proj, tender },
          evidence: this.data.evidence.filter((e) => e.milestoneId === m.id),
          approvals: this.data.approvals.filter((a) => a.entityId === m.id),
          payment: this.data.payments.find((py) => py.milestoneId === m.id) || null,
        };
      });
  }

  getAllMilestones() {
    return [...this.data.milestones]
      .sort((a, b) => a.sequenceNumber - b.sequenceNumber)
      .map((m) => {
        const proj = this.data.projects.find((p) => p.id === m.projectId) || null;
        const tender = proj ? this.data.tenders.find((t) => t.id === proj.tenderId) || null : null;
        const contractor = proj ? this.data.contractors.find((c) => c.id === proj.contractorId) || null : null;
        return {
          ...m,
          project: proj ? { ...proj, tender, contractor } : null,
          evidence: this.data.evidence.filter((e) => e.milestoneId === m.id),
          approvals: this.data.approvals.filter((a) => a.entityId === m.id),
          payment: this.data.payments.find((py) => py.milestoneId === m.id) || null,
        };
      });
  }

  getMilestoneById(id: string) {
    const ms = this.data.milestones.find((m) => m.id === id);
    if (!ms) return null;
    const project = this.getProjectById(ms.projectId);
    const approvals = this.data.approvals.filter((a) => a.entityId === ms.id);
    const evidence = this.data.evidence.filter((e) => e.milestoneId === ms.id);
    const payment = this.data.payments.find((py) => py.milestoneId === ms.id) || null;
    return { ...ms, project, approvals, evidence, payment };
  }

  updateMilestone(id: string, updates: any) {
    const milestone = this.data.milestones.find((m) => m.id === id);
    if (milestone) {
      if (updates.onChainMilestoneId !== undefined && updates.onChainMilestoneId !== null) {
        this.assertUniqueOnChainId(this.data.milestones, 'onChainMilestoneId', updates.onChainMilestoneId, id, {
          chainId: updates.chainId ?? milestone.chainId ?? null,
          contractAddress: updates.contractAddress ?? milestone.contractAddress ?? null,
        });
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
    const chainId =
      paymentData.chainId !== undefined && paymentData.chainId !== null
        ? Number(paymentData.chainId)
        : null;
    const contractAddress = paymentData.contractAddress
      ? String(paymentData.contractAddress).toLowerCase()
      : null;
    const resolvedOnChainId = paymentData.onChainPaymentId !== undefined && paymentData.onChainPaymentId !== null
      ? BigInt(paymentData.onChainPaymentId)
      : this.getNextOnChainId(this.data.payments, 'onChainPaymentId');
    this.assertUniqueOnChainId(this.data.payments, 'onChainPaymentId', resolvedOnChainId, undefined, {
      chainId,
      contractAddress,
    });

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
      chainId,
      contractAddress,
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
        this.assertUniqueOnChainId(this.data.payments, 'onChainPaymentId', updates.onChainPaymentId, id, {
          chainId: updates.chainId ?? payment.chainId ?? null,
          contractAddress: updates.contractAddress ?? payment.contractAddress ?? null,
        });
      }
      const prevStatus = payment.status;
      Object.assign(payment, updates);
      if (updates.status === 'SETTLED' && prevStatus !== 'SETTLED') {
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

  createNotification(data: { userId: string; title: string; message: string; linkUrl?: string }) {
    const note = {
      id: `notif-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      userId: data.userId,
      title: data.title,
      message: data.message,
      isRead: false,
      linkUrl: data.linkUrl || null,
      createdAt: new Date(),
    };
    this.data.notifications.unshift(note);
    return note;
  }

  getNotificationsForUser(userId: string) {
    return this.data.notifications.filter((n) => n.userId === userId).slice(0, 50);
  }

  // Super Admin Governance & Oversight Methods (in-memory store parity)
  getGovernanceOverview() {
    const tenders = this.data.tenders.map((t) => ({
      ...t,
      verificationStatus: t.verificationStatus || 'VERIFIED',
      isArchived: Boolean(t.isArchived),
      isSuspicious: Boolean(t.isSuspicious),
    }));
    const recentAdminActivities = this.data.auditLogs.slice(0, 15).map((l) => ({
      ...l,
      user: l.userId ? maskUserRecord(this.findUserById(l.userId)) : null,
    }));

    return {
      totalTenders: tenders.length,
      pendingReviewTenders: tenders.filter((t) => t.verificationStatus === 'PENDING_REVIEW' && !t.isArchived).length,
      verifiedTenders: tenders.filter((t) => t.verificationStatus === 'VERIFIED' && !t.isArchived).length,
      rejectedTenders: tenders.filter((t) => t.verificationStatus === 'REJECTED' && !t.isArchived).length,
      suspendedTenders: tenders.filter((t) => t.verificationStatus === 'SUSPENDED' && !t.isArchived).length,
      cancelledTenders: tenders.filter((t) => t.verificationStatus === 'CANCELLED' && !t.isArchived).length,
      archivedTenders: tenders.filter((t) => t.isArchived || t.verificationStatus === 'ARCHIVED').length,
      suspiciousTenders: tenders.filter((t) => t.isSuspicious).length,
      totalUsers: this.data.users.length,
      activeUsers: this.data.users.filter((u) => u.isActive !== false).length,
      suspendedUsers: this.data.users.filter((u) => u.isActive === false).length,
      blockchainVerificationFailures: this.data.blockchainTxs.filter(
        (tx) => tx.status === 'FAILED' || tx.status === 'REVERTED'
      ).length,
      recentAdminActivities: sanitizeRecordForOutput(recentAdminActivities),
    };
  }

  listTendersForGovernance(filters: {
    search?: string;
    filter?: string;
    page?: number;
    limit?: number;
  }) {
    let items = this.data.tenders.map((t) => {
      const department = this.data.departments.find((d) => d.id === t.departmentId);
      const createdBy = t.createdById ? maskUserRecord(this.findUserById(t.createdById)) : null;
      const reviewedBy = t.reviewedById ? maskUserRecord(this.findUserById(t.reviewedById)) : null;
      const archivedBy = t.archivedById ? maskUserRecord(this.findUserById(t.archivedById)) : null;
      const awardRaw = this.data.awards.find((a) => a.tenderId === t.id);
      const award = awardRaw
        ? { ...awardRaw, contractor: this.data.contractors.find((c) => c.id === awardRaw.contractorId) || null }
        : null;
      return {
        ...t,
        verificationStatus: t.verificationStatus || 'VERIFIED',
        isSuspicious: Boolean(t.isSuspicious),
        isArchived: Boolean(t.isArchived),
        department,
        createdBy,
        reviewedBy,
        archivedBy,
        award,
      };
    });

    const f = (filters.filter || 'ALL').toUpperCase();
    if (f === 'SUSPICIOUS') {
      items = items.filter((t) => t.isSuspicious);
    } else if (f === 'ARCHIVED') {
      items = items.filter((t) => t.isArchived || t.verificationStatus === 'ARCHIVED');
    } else if (['PENDING_REVIEW', 'VERIFIED', 'REJECTED', 'SUSPENDED', 'CANCELLED'].includes(f)) {
      items = items.filter((t) => t.verificationStatus === f && !t.isArchived);
    }

    return filterAndPaginateList(sanitizeRecordForOutput(items), {
      search: filters.search,
      page: filters.page,
      limit: filters.limit,
      searchFields: ['id', 'tenderNumber', 'title', 'department.name', 'createdBy.fullName', 'createdBy.email'],
    });
  }

  getTenderGovernanceDetail(id: string) {
    const t = this.data.tenders.find((x) => x.id === id || x.tenderNumber === id);
    if (!t) return null;

    const department = this.data.departments.find((d) => d.id === t.departmentId);
    const createdBy = t.createdById ? maskUserRecord(this.findUserById(t.createdById)) : null;
    const reviewedBy = t.reviewedById ? maskUserRecord(this.findUserById(t.reviewedById)) : null;
    const archivedBy = t.archivedById ? maskUserRecord(this.findUserById(t.archivedById)) : null;
    const bids = this.data.bids
      .filter((b) => b.tenderId === t.id)
      .map((b) => ({ ...b, contractor: this.data.contractors.find((c) => c.id === b.contractorId) || null }));
    const awardRaw = this.data.awards.find((a) => a.tenderId === t.id);
    const award = awardRaw
      ? { ...awardRaw, contractor: this.data.contractors.find((c) => c.id === awardRaw.contractorId) || null }
      : null;
    const projectRaw = this.data.projects.find((p) => p.tenderId === t.id);
    const project = projectRaw
      ? {
          ...projectRaw,
          contractor: this.data.contractors.find((c) => c.id === projectRaw.contractorId) || null,
          milestones: this.data.milestones
            .filter((m) => m.projectId === projectRaw.id)
            .map((m) => ({
              ...m,
              evidence: this.data.evidence.filter((e) => e.milestoneId === m.id),
              approvals: this.data.approvals.filter((ap) => ap.entityId === m.id),
              payments: this.data.payments.filter((py) => py.milestoneId === m.id),
            })),
          payments: this.data.payments.filter((py) => py.projectId === projectRaw.id),
        }
      : null;
    const blockchainTxs = this.data.blockchainTxs.filter(
      (tx) => tx.entityId === t.id || (t.blockchainTxHash && tx.txHash === t.blockchainTxHash)
    );
    const reviewHistory = this.data.tenderReviews
      .filter((r) => r.tenderId === t.id)
      .map((r) => ({ ...r, reviewer: maskUserRecord(this.findUserById(r.reviewerId)) }));

    return sanitizeRecordForOutput({
      ...t,
      verificationStatus: t.verificationStatus || 'VERIFIED',
      isSuspicious: Boolean(t.isSuspicious),
      isArchived: Boolean(t.isArchived),
      department,
      createdBy,
      reviewedBy,
      archivedBy,
      documents: [],
      bids,
      award,
      project,
      blockchainTxs,
      reviewHistory,
    });
  }

  async transitionTenderVerification(params: {
    tenderId: string;
    actorId: string;
    actorRole: string;
    action: TenderReviewAction;
    reason?: string;
    ipAddress?: string;
  }) {
    const tender = this.data.tenders.find((t) => t.id === params.tenderId || t.tenderNumber === params.tenderId);
    if (!tender) throw Object.assign(new Error('Tender not found.'), { statusCode: 404 });

    const currentStatus = tender.verificationStatus || 'VERIFIED';
    const spec = resolveTenderReviewTransition({
      currentStatus,
      isArchived: Boolean(tender.isArchived),
      action: params.action,
      reason: params.reason,
    });

    const now = new Date();
    const trimmedReason = (params.reason || '').trim() || null;
    const updates: Record<string, any> = {
      verificationStatus: spec.newStatus,
      reviewedById: params.actorId,
      reviewedAt: now,
      reviewReason: trimmedReason || tender.reviewReason || null,
      updatedAt: now,
    };

    if (spec.action === 'APPROVE') {
      updates.isSuspicious = false;
      updates.suspendedAt = null;
    } else if (spec.action === 'SUSPEND') {
      updates.suspendedAt = now;
    } else if (spec.action === 'CANCEL') {
      updates.cancelledAt = now;
    } else if (spec.action === 'ARCHIVE') {
      updates.isArchived = true;
      updates.archivedAt = now;
      updates.archivedById = params.actorId;
      updates.archiveReason = trimmedReason;
      updates.deletedAt = now;
    }

    Object.assign(tender, updates);

    const reviewEntry = {
      id: `trev-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      tenderId: tender.id,
      reviewerId: params.actorId,
      action: spec.auditAction,
      previousStatus: currentStatus,
      newStatus: spec.newStatus,
      reason: trimmedReason,
      blockchainTxHash: tender.blockchainTxHash || null,
      ipAddress: params.ipAddress || null,
      createdAt: now,
    };
    this.data.tenderReviews.unshift(reviewEntry);

    this.createAuditLog({
      userId: params.actorId,
      userRole: params.actorRole,
      action: spec.auditAction,
      resourceType: 'Tender',
      resourceId: tender.id,
      previousValue: currentStatus,
      newValue: spec.newStatus,
      reason: trimmedReason,
      blockchainTxHash: tender.blockchainTxHash || null,
      details: {
        tenderNumber: tender.tenderNumber,
        previousStatus: currentStatus,
        newStatus: spec.newStatus,
        reason: trimmedReason,
      },
      ipAddress: params.ipAddress || null,
    });

    if (tender.createdById) {
      this.createNotification({
        userId: tender.createdById,
        title: `Tender ${tender.tenderNumber}: ${spec.newStatus}`,
        message: `Platform Super Admin updated tender '${tender.title}' from ${currentStatus} to ${spec.newStatus}.${trimmedReason ? ` Reason: ${trimmedReason}` : ''}`,
        linkUrl: '/transparency',
      });
    }

    return {
      tender: sanitizeRecordForOutput(tender),
      review: sanitizeRecordForOutput(reviewEntry),
    };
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
    const tender = this.data.tenders.find((t) => t.id === params.tenderId || t.tenderNumber === params.tenderId);
    if (!tender) throw Object.assign(new Error('Tender not found.'), { statusCode: 404 });

    const prevFlag = Boolean(tender.isSuspicious);
    tender.isSuspicious = params.isSuspicious;
    tender.suspiciousReason = params.isSuspicious ? trimmedReason : null;
    tender.updatedAt = new Date();

    const currentStatus = tender.verificationStatus || 'VERIFIED';
    this.data.tenderReviews.unshift({
      id: `trev-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      tenderId: tender.id,
      reviewerId: params.actorId,
      action: params.isSuspicious ? 'TENDER_FLAGGED_SUSPICIOUS' : 'TENDER_SUSPICIOUS_CLEARED',
      previousStatus: currentStatus,
      newStatus: currentStatus,
      reason: trimmedReason,
      blockchainTxHash: tender.blockchainTxHash || null,
      ipAddress: params.ipAddress || null,
      createdAt: new Date(),
    });

    this.createAuditLog({
      userId: params.actorId,
      userRole: params.actorRole,
      action: params.isSuspicious ? 'TENDER_FLAGGED_SUSPICIOUS' : 'TENDER_SUSPICIOUS_CLEARED',
      resourceType: 'Tender',
      resourceId: tender.id,
      previousValue: String(prevFlag),
      newValue: String(params.isSuspicious),
      reason: trimmedReason,
      blockchainTxHash: tender.blockchainTxHash || null,
      details: { tenderNumber: tender.tenderNumber, isSuspicious: params.isSuspicious },
      ipAddress: params.ipAddress || null,
    });

    return sanitizeRecordForOutput(tender);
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
    const idx = this.data.tenders.findIndex((t) => t.id === params.tenderId || t.tenderNumber === params.tenderId);
    if (idx === -1) throw Object.assign(new Error('Tender not found.'), { statusCode: 404 });
    const tender = this.data.tenders[idx];

    assertEligibleForHardDelete({
      verificationStatus: tender.verificationStatus || 'VERIFIED',
      onChainTenderId: tender.onChainTenderId,
      blockchainTxHash: tender.blockchainTxHash,
      bids: this.data.bids.filter((b) => b.tenderId === tender.id),
      award: this.data.awards.find((a) => a.tenderId === tender.id),
      project: this.data.projects.find((p) => p.tenderId === tender.id),
      blockchainTxs: this.data.blockchainTxs.filter((tx) => tx.entityId === tender.id),
    });

    this.data.tenders.splice(idx, 1);
    this.data.tenderReviews = this.data.tenderReviews.filter((r) => r.tenderId !== tender.id);

    this.createAuditLog({
      userId: params.actorId,
      userRole: params.actorRole,
      action: 'TENDER_TEST_RECORD_HARD_DELETED',
      resourceType: 'Tender',
      resourceId: tender.id,
      previousValue: tender.verificationStatus,
      newValue: 'HARD_DELETED',
      reason: trimmedReason,
      details: { tenderNumber: tender.tenderNumber, title: tender.title },
      ipAddress: params.ipAddress || null,
    });

    return { deletedTenderId: tender.id, tenderNumber: tender.tenderNumber };
  }

  getUsersForGovernance(filters: {
    search?: string;
    role?: string;
    status?: string;
    page?: number;
    limit?: number;
  }) {
    let users = this.data.users.map((u) => ({
      ...maskUserRecord(u),
      department: u.departmentId ? this.data.departments.find((d) => d.id === u.departmentId) : null,
      contractor: u.contractorId ? this.data.contractors.find((c) => c.id === u.contractorId) : null,
    }));
    if (filters.role && filters.role !== 'ALL') {
      users = users.filter((u) => u.role === filters.role);
    }
    return filterAndPaginateList(sanitizeRecordForOutput(users), {
      search: filters.search,
      status: filters.status,
      page: filters.page,
      limit: filters.limit,
      searchFields: ['id', 'email', 'fullName', 'walletAddress'],
    });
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
    const target = this.findUserById(params.targetUserId);
    if (!target) throw Object.assign(new Error('Target user not found.'), { statusCode: 404 });
    if (target.role === 'SUPER_ADMIN') {
      throw Object.assign(new Error('Cannot suspend another SUPER_ADMIN account via API.'), { statusCode: 403 });
    }

    const prevState = target.isActive !== false ? 'ACTIVE' : 'SUSPENDED';
    Object.assign(
      target,
      params.suspend
        ? {
            isActive: false,
            suspendedAt: new Date(),
            suspendedById: params.actorId,
            suspensionReason: trimmedReason,
            updatedAt: new Date(),
          }
        : {
            isActive: true,
            suspendedAt: null,
            suspendedById: null,
            suspensionReason: null,
            updatedAt: new Date(),
          }
    );

    this.createAuditLog({
      userId: params.actorId,
      userRole: params.actorRole,
      action: params.suspend ? 'USER_SUSPENDED' : 'USER_REINSTATED',
      resourceType: 'User',
      resourceId: target.id,
      previousValue: prevState,
      newValue: params.suspend ? 'SUSPENDED' : 'ACTIVE',
      reason: trimmedReason,
      details: { targetEmail: target.email, targetRole: target.role },
      ipAddress: params.ipAddress || null,
    });

    return sanitizeRecordForOutput(maskUserRecord(target));
  }

  getGovernanceAuditLogs(filters: {
    search?: string;
    action?: string;
    resourceType?: string;
    userId?: string;
    dateFrom?: string;
    dateTo?: string;
    page?: number;
    limit?: number;
  }) {
    let logs = this.data.auditLogs.map((l) => ({
      ...l,
      user: l.userId ? maskUserRecord(this.findUserById(l.userId)) : null,
    }));
    if (filters.action && filters.action !== 'ALL') {
      logs = logs.filter((l) => l.action === filters.action);
    }
    if (filters.resourceType && filters.resourceType !== 'ALL') {
      logs = logs.filter((l) => l.resourceType === filters.resourceType);
    }
    if (filters.userId) {
      logs = logs.filter((l) => l.userId === filters.userId);
    }
    return filterAndPaginateList(sanitizeRecordForOutput(logs), {
      search: filters.search,
      dateFrom: filters.dateFrom,
      dateTo: filters.dateTo,
      page: filters.page,
      limit: filters.limit,
      searchFields: ['id', 'action', 'resourceType', 'resourceId', 'reason'],
    });
  }

  inspectDatabaseEntity(params: {
    entity: OversightEntity;
    search?: string;
    status?: string;
    dateFrom?: string;
    dateTo?: string;
    page?: number;
    limit?: number;
  }) {
    const map: Record<OversightEntity, { rows: any[]; searchFields: string[]; dateField?: string }> = {
      users: { rows: this.data.users, searchFields: ['id', 'email', 'fullName', 'role', 'walletAddress'] },
      departments: { rows: this.data.departments, searchFields: ['id', 'code', 'name'] },
      contractors: { rows: this.data.contractors, searchFields: ['id', 'companyName', 'registrationNumber', 'panNumber', 'gstin', 'walletAddress'] },
      tenders: { rows: this.data.tenders, searchFields: ['id', 'tenderNumber', 'title', 'category', 'location'] },
      bids: { rows: this.data.bids, searchFields: ['id', 'tenderId', 'contractorId', 'commitmentHash', 'blockchainTxHash'], dateField: 'submittedAt' },
      projects: { rows: this.data.projects, searchFields: ['id', 'projectCode', 'title', 'tenderId', 'contractorId'] },
      milestones: { rows: this.data.milestones, searchFields: ['id', 'projectId', 'title', 'blockchainTxHash'] },
      evidence: { rows: this.data.evidence, searchFields: ['id', 'milestoneId', 'title', 'fileHash', 'submittedBy'], dateField: 'timestamp' },
      payments: { rows: this.data.payments, searchFields: ['id', 'paymentReference', 'projectId', 'milestoneId', 'externalBankReference', 'blockchainTxHash'], dateField: 'requestedAt' },
      approvals: { rows: this.data.approvals, searchFields: ['id', 'entityType', 'entityId', 'approverId', 'comments'], dateField: 'approvedAt' },
      auditLogs: { rows: this.data.auditLogs, searchFields: ['id', 'userId', 'action', 'resourceType', 'resourceId', 'reason'] },
    };

    const entry = map[params.entity];
    const formatted = formatOversightCollection(params.entity, entry.rows);
    return filterAndPaginateList(formatted, {
      search: params.search,
      status: params.status,
      dateFrom: params.dateFrom,
      dateTo: params.dateTo,
      page: params.page,
      limit: params.limit,
      searchFields: entry.searchFields,
      dateField: entry.dateField,
    });
  }

  inspectDatabaseRecordDetail(entity: OversightEntity, id: string) {
    if (entity === 'tenders') return this.getTenderGovernanceDetail(id);
    const collections: Record<OversightEntity, any[]> = {
      users: this.data.users,
      departments: this.data.departments,
      contractors: this.data.contractors,
      tenders: this.data.tenders,
      bids: this.data.bids,
      projects: this.data.projects,
      milestones: this.data.milestones,
      evidence: this.data.evidence,
      payments: this.data.payments,
      approvals: this.data.approvals,
      auditLogs: this.data.auditLogs,
    };
    const found = collections[entity].find((item) => item.id === id);
    if (!found) return null;
    return entity === 'users'
      ? sanitizeRecordForOutput(maskUserRecord(found))
      : sanitizeRecordForOutput(found);
  }
}

export function createDbStore(usePostgres: boolean): ResilientDbStore | PrismaPersistenceStore {
  return usePostgres ? new PrismaPersistenceStore(prisma) : new ResilientDbStore();
}

const shouldUsePostgresAtRuntime =
  config.usePostgres && (config.env !== 'test' || process.env.TEST_USE_POSTGRES === 'true');

export const dbStore: ResilientDbStore | PrismaPersistenceStore = createDbStore(shouldUsePostgresAtRuntime);
