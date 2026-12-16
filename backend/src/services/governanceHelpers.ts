import { TenderVerificationStatus } from '@tendertrace/shared';

export const OVERSIGHT_ENTITIES = [
  'users',
  'departments',
  'contractors',
  'tenders',
  'bids',
  'projects',
  'milestones',
  'evidence',
  'payments',
  'approvals',
  'auditLogs',
] as const;

export type OversightEntity = (typeof OVERSIGHT_ENTITIES)[number];

export function isOversightEntity(value: string): value is OversightEntity {
  return (OVERSIGHT_ENTITIES as readonly string[]).includes(value);
}

/**
 * Strips authentication hashes and credential fields from User records before returning via API or CSV.
 */
export function maskUserRecord(user: any) {
  if (!user) return null;
  const {
    passwordHash: _hiddenPasswordHash,
    ...safeFields
  } = user;
  return {
    ...safeFields,
    walletVerified: Boolean(user.walletVerified),
    isActive: user.isActive !== false,
  };
}

/**
 * Recursively converts BigInt values into strings so Prisma rows serialize cleanly across JSON responses.
 */
export function sanitizeRecordForOutput<T>(value: T): any {
  if (value === null || value === undefined) return value;
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((item) => sanitizeRecordForOutput(item));
  if (typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value as Record<string, any>)) {
      if (k === 'passwordHash') continue;
      out[k] = sanitizeRecordForOutput(v);
    }
    return out;
  }
  return value;
}

/**
 * Escapes RFC-4180 CSV cells and neutralizes spreadsheet formula injection (`=`, `+`, `-`, `@`).
 */
export function escapeCsvCell(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  let str = typeof raw === 'bigint'
    ? raw.toString()
    : raw instanceof Date
      ? raw.toISOString()
      : typeof raw === 'object'
        ? JSON.stringify(sanitizeRecordForOutput(raw))
        : String(raw);

  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsvDocument(headers: string[], rows: Record<string, unknown>[]): string {
  const headerLine = headers.map((h) => escapeCsvCell(h)).join(',');
  const dataLines = rows.map((row) =>
    headers.map((h) => escapeCsvCell(row[h])).join(',')
  );
  return [headerLine, ...dataLines].join('\n');
}

export function getVerificationLabel(verificationStatus: string | undefined | null): string {
  switch (verificationStatus) {
    case TenderVerificationStatus.VERIFIED:
      return 'VERIFIED';
    case TenderVerificationStatus.REJECTED:
      return 'REJECTED';
    case TenderVerificationStatus.SUSPENDED:
      return 'SUSPENDED';
    case TenderVerificationStatus.CANCELLED:
      return 'CANCELLED';
    case TenderVerificationStatus.ARCHIVED:
      return 'ARCHIVED';
    case TenderVerificationStatus.PENDING_REVIEW:
    default:
      return 'PENDING VERIFICATION';
  }
}

export function buildPublicVerificationMeta(tender: any) {
  const effectiveStatus = tender.isArchived
    ? TenderVerificationStatus.ARCHIVED
    : (tender.verificationStatus || TenderVerificationStatus.PENDING_REVIEW);

  const verificationLabel = getVerificationLabel(effectiveStatus);
  const invalidatedStatuses = new Set<string>([
    TenderVerificationStatus.REJECTED,
    TenderVerificationStatus.SUSPENDED,
    TenderVerificationStatus.CANCELLED,
    TenderVerificationStatus.ARCHIVED,
  ]);
  const isInvalidated = invalidatedStatuses.has(effectiveStatus);

  let publicWarning: string | null = null;
  if (isInvalidated) {
    const reasonText = tender.archiveReason || tender.reviewReason || 'Administrative governance action.';
    if (tender.blockchainTxHash || tender.onChainTenderId) {
      publicWarning = `ADMINISTRATIVE NOTICE (${verificationLabel}): Historical Ethereum Sepolia ledger record remains immutable, but this tender has been marked ${verificationLabel} by platform governance. Reason: ${reasonText}`;
    } else {
      publicWarning = `ADMINISTRATIVE NOTICE (${verificationLabel}): This tender has been marked ${verificationLabel}. Reason: ${reasonText}`;
    }
  } else if (tender.isSuspicious) {
    publicWarning = `SUSPICIOUS ACTIVITY FLAG: Under administrative review. ${tender.suspiciousReason || 'Automated or manual anomaly indicator raised.'}`;
  }

  return {
    verificationStatus: effectiveStatus,
    verificationLabel,
    isInvalidated,
    isSuspicious: Boolean(tender.isSuspicious),
    suspiciousReason: tender.suspiciousReason || null,
    reviewReason: tender.reviewReason || null,
    reviewedAt: tender.reviewedAt || null,
    isArchived: Boolean(tender.isArchived),
    archivedAt: tender.archivedAt || null,
    archiveReason: tender.archiveReason || null,
    publicWarning,
  };
}
