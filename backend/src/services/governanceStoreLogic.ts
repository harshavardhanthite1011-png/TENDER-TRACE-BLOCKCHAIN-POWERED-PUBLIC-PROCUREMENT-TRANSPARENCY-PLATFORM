import { TenderVerificationStatus } from '@tendertrace/shared';
import {
  OversightEntity,
  buildCsvDocument,
  maskUserRecord,
  sanitizeRecordForOutput,
} from './governanceHelpers';

export type TenderReviewAction = 'APPROVE' | 'REJECT' | 'SUSPEND' | 'CANCEL' | 'ARCHIVE';

export interface TransitionSpec {
  action: TenderReviewAction;
  newStatus: TenderVerificationStatus;
  auditAction: string;
  requireReason: boolean;
}

export function resolveTenderReviewTransition(params: {
  currentStatus: string;
  isArchived: boolean;
  action: TenderReviewAction;
  reason?: string;
}): TransitionSpec {
  const { currentStatus, isArchived, action, reason } = params;
  const trimmedReason = (reason || '').trim();

  if (isArchived || currentStatus === TenderVerificationStatus.ARCHIVED) {
    throw Object.assign(
      new Error('Tender is already archived and cannot transition verification state.'),
      { statusCode: 409 }
    );
  }

  switch (action) {
    case 'APPROVE': {
      if (
        currentStatus !== TenderVerificationStatus.PENDING_REVIEW &&
        currentStatus !== TenderVerificationStatus.SUSPENDED
      ) {
        throw Object.assign(
          new Error(`Cannot verify/approve tender from '${currentStatus}' status. Must be PENDING_REVIEW or SUSPENDED.`),
          { statusCode: 409 }
        );
      }
      return {
        action,
        newStatus: TenderVerificationStatus.VERIFIED,
        auditAction: 'TENDER_VERIFICATION_APPROVED',
        requireReason: false,
      };
    }

    case 'REJECT': {
      if (
        currentStatus !== TenderVerificationStatus.PENDING_REVIEW &&
        currentStatus !== TenderVerificationStatus.VERIFIED
      ) {
        throw Object.assign(
          new Error(`Cannot reject tender from '${currentStatus}' status.`),
          { statusCode: 409 }
        );
      }
      if (!trimmedReason || trimmedReason.length < 5) {
        throw Object.assign(
          new Error('A clear administrative reason (minimum 5 characters) is mandatory when rejecting a tender.'),
          { statusCode: 400 }
        );
      }
      return {
        action,
        newStatus: TenderVerificationStatus.REJECTED,
        auditAction: 'TENDER_VERIFICATION_REJECTED',
        requireReason: true,
      };
    }

    case 'SUSPEND': {
      if (
        currentStatus !== TenderVerificationStatus.VERIFIED &&
        currentStatus !== TenderVerificationStatus.PENDING_REVIEW
      ) {
        throw Object.assign(
          new Error(`Cannot suspend tender from '${currentStatus}' status.`),
          { statusCode: 409 }
        );
      }
      if (!trimmedReason || trimmedReason.length < 5) {
        throw Object.assign(
          new Error('A mandatory suspension reason (minimum 5 characters) is required.'),
          { statusCode: 400 }
        );
      }
      return {
        action,
        newStatus: TenderVerificationStatus.SUSPENDED,
        auditAction: 'TENDER_SUSPENDED',
        requireReason: true,
      };
    }

    case 'CANCEL': {
      if (
        currentStatus !== TenderVerificationStatus.VERIFIED &&
        currentStatus !== TenderVerificationStatus.PENDING_REVIEW &&
        currentStatus !== TenderVerificationStatus.SUSPENDED
      ) {
        throw Object.assign(
          new Error(`Cannot cancel tender from '${currentStatus}' status.`),
          { statusCode: 409 }
        );
      }
      if (!trimmedReason || trimmedReason.length < 5) {
        throw Object.assign(
          new Error('A mandatory cancellation reason (minimum 5 characters) is required.'),
          { statusCode: 400 }
        );
      }
      return {
        action,
        newStatus: TenderVerificationStatus.CANCELLED,
        auditAction: 'TENDER_ADMIN_CANCELLED',
        requireReason: true,
      };
    }

    case 'ARCHIVE': {
      if (
        currentStatus !== TenderVerificationStatus.REJECTED &&
        currentStatus !== TenderVerificationStatus.CANCELLED
      ) {
        throw Object.assign(
          new Error(`Only REJECTED or CANCELLED tenders can be archived (current status: '${currentStatus}').`),
          { statusCode: 409 }
        );
      }
      if (!trimmedReason || trimmedReason.length < 5) {
        throw Object.assign(
          new Error('A mandatory archive reason (minimum 5 characters) is required.'),
          { statusCode: 400 }
        );
      }
      return {
        action,
        newStatus: TenderVerificationStatus.ARCHIVED,
        auditAction: 'TENDER_ARCHIVED',
        requireReason: true,
      };
    }
  }
}

export function assertEligibleForHardDelete(tender: {
  verificationStatus?: string;
  onChainTenderId?: bigint | string | null;
  blockchainTxHash?: string | null;
  bids?: any[];
  award?: any;
  project?: any;
  blockchainTxs?: any[];
}) {
  if (
    tender.verificationStatus !== TenderVerificationStatus.REJECTED &&
    tender.verificationStatus !== TenderVerificationStatus.ARCHIVED
  ) {
    throw Object.assign(
      new Error('Hard deletion is restricted exclusively to REJECTED or ARCHIVED duplicate/test records.'),
      { statusCode: 409 }
    );
  }
  if (
    tender.onChainTenderId !== undefined && tender.onChainTenderId !== null ||
    Boolean(tender.blockchainTxHash) ||
    (tender.blockchainTxs && tender.blockchainTxs.length > 0)
  ) {
    throw Object.assign(
      new Error('Immutable blockchain safeguard: tenders with on-chain IDs or transaction hashes cannot be deleted. Use archival instead.'),
      { statusCode: 409 }
    );
  }
  if ((tender.bids && tender.bids.length > 0) || tender.award || tender.project) {
    throw Object.assign(
      new Error('Referential safeguard: tenders with linked bids, awards, projects, milestones, or payments cannot be deleted. Use archival instead.'),
      { statusCode: 409 }
    );
  }
}

export function normalizePagination(pageRaw?: unknown, limitRaw?: unknown, maxLimit = 100) {
  const page = Math.max(1, Number.parseInt(String(pageRaw ?? '1'), 10) || 1);
  const limit = Math.min(maxLimit, Math.max(1, Number.parseInt(String(limitRaw ?? '25'), 10) || 25));
  return { page, limit, skip: (page - 1) * limit };
}

export function filterAndPaginateList(
  items: any[],
  opts: {
    search?: string;
    status?: string;
    dateFrom?: string;
    dateTo?: string;
    page?: number;
    limit?: number;
    searchFields: string[];
    dateField?: string;
  }
) {
  let filtered = [...items];
  const q = (opts.search || '').trim().toLowerCase();
  if (q) {
    filtered = filtered.filter((item) =>
      opts.searchFields.some((fieldPath) => {
        const val = fieldPath.split('.').reduce<any>((acc, part) => (acc ? acc[part] : undefined), item);
        return val !== undefined && val !== null && String(val).toLowerCase().includes(q);
      })
    );
  }

  if (opts.status && opts.status !== 'ALL') {
    const targetStatus = opts.status.trim().toUpperCase();
    filtered = filtered.filter((item) => {
      if (item.verificationStatus && String(item.verificationStatus).toUpperCase() === targetStatus) return true;
      if (item.status && String(item.status).toUpperCase() === targetStatus) return true;
      if (item.decision && String(item.decision).toUpperCase() === targetStatus) return true;
      if (typeof item.isActive === 'boolean') {
        if (targetStatus === 'ACTIVE' && item.isActive) return true;
        if (targetStatus === 'SUSPENDED' && !item.isActive) return true;
      }
      return false;
    });
  }

  const df = opts.dateField || 'createdAt';
  if (opts.dateFrom) {
    const fromMs = Date.parse(opts.dateFrom);
    if (!Number.isNaN(fromMs)) {
      filtered = filtered.filter((item) => {
        const rawDate = item[df] || item.submittedAt || item.approvedAt || item.timestamp || item.requestedAt;
        return rawDate ? new Date(rawDate).getTime() >= fromMs : false;
      });
    }
  }
  if (opts.dateTo) {
    const toDate = new Date(opts.dateTo);
    if (!Number.isNaN(toDate.getTime())) {
      // Include full end day if YYYY-MM-DD format
      if (/^\d{4}-\d{2}-\d{2}$/.test(opts.dateTo.trim())) {
        toDate.setUTCHours(23, 59, 59, 999);
      }
      const toMs = toDate.getTime();
      filtered = filtered.filter((item) => {
        const rawDate = item[df] || item.submittedAt || item.approvedAt || item.timestamp || item.requestedAt;
        return rawDate ? new Date(rawDate).getTime() <= toMs : false;
      });
    }
  }

  const total = filtered.length;
  const { page, limit, skip } = normalizePagination(opts.page, opts.limit);
  const sliced = filtered.slice(skip, skip + limit);
  return {
    records: sliced,
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}

export function formatOversightCollection(entity: OversightEntity, rawRecords: any[]): any[] {
  return rawRecords.map((r) => {
    if (entity === 'users') {
      return sanitizeRecordForOutput(maskUserRecord(r));
    }
    return sanitizeRecordForOutput(r);
  });
}

export function buildOversightCsv(entity: OversightEntity, sanitizedRecords: any[]): string {
  const columnMap: Record<OversightEntity, string[]> = {
    users: ['id', 'email', 'fullName', 'role', 'walletAddress', 'walletVerified', 'isActive', 'departmentId', 'contractorId', 'suspendedAt', 'suspensionReason', 'createdAt', 'updatedAt'],
    departments: ['id', 'code', 'name', 'annualBudgetPaise', 'createdAt', 'updatedAt'],
    contractors: ['id', 'companyName', 'registrationNumber', 'panNumber', 'gstin', 'walletAddress', 'isVerified', 'rating', 'createdAt', 'updatedAt'],
    tenders: ['id', 'tenderNumber', 'title', 'departmentId', 'createdById', 'estimatedBudgetPaise', 'status', 'verificationStatus', 'isSuspicious', 'isArchived', 'onChainTenderId', 'blockchainTxHash', 'createdAt', 'updatedAt'],
    bids: ['id', 'tenderId', 'contractorId', 'bidAmountPaise', 'commitmentHash', 'commitmentVersion', 'status', 'blockchainTxHash', 'submittedAt', 'revealedAt'],
    projects: ['id', 'projectCode', 'tenderId', 'contractorId', 'departmentId', 'title', 'totalBudgetPaise', 'disbursedAmountPaise', 'budgetAllocated', 'status', 'onChainProjectId', 'createdAt', 'updatedAt'],
    milestones: ['id', 'projectId', 'sequenceNumber', 'title', 'allocatedAmountPaise', 'status', 'onChainMilestoneId', 'blockchainTxHash', 'createdAt', 'updatedAt'],
    evidence: ['id', 'milestoneId', 'submittedBy', 'title', 'evidenceType', 'fileUrl', 'fileHash', 'timestamp'],
    payments: ['id', 'paymentReference', 'projectId', 'milestoneId', 'amountPaise', 'status', 'requestedById', 'firstApproverId', 'approvedById', 'approvalCount', 'externalBankReference', 'blockchainTxHash', 'requestedAt', 'approvedAt', 'settledAt'],
    approvals: ['id', 'entityType', 'entityId', 'approverId', 'approverRole', 'decision', 'comments', 'approvedAt'],
    auditLogs: ['id', 'userId', 'userRole', 'action', 'resourceType', 'resourceId', 'previousValue', 'newValue', 'reason', 'blockchainTxHash', 'ipAddress', 'createdAt'],
  };

  return buildCsvDocument(columnMap[entity], sanitizedRecords);
}
