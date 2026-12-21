/**
 * TenderTrace Shared Types and Utilities
 * "Every Tender. Every Milestone. Every Rupee. Traceable."
 */

export const SEPOLIA_CHAIN_ID = 11155111;
export const SEPOLIA_CHAIN_ID_BIGINT = 11155111n;
export const SEPOLIA_CHAIN_ID_HEX = '0xaa36a7';
export const SEPOLIA_NETWORK_NAME = 'Ethereum Sepolia';
export const SEPOLIA_EXPLORER_BASE_URL = 'https://sepolia.etherscan.io';
export const DESIGNATED_SUPER_ADMIN_EMAIL = 'harshavardhanthite1011@gmail.com';

export function isDesignatedSuperAdminUser(
  user?: { email?: string | null; role?: string | null } | null
): boolean {
  if (!user || !user.email || !user.role) return false;
  return (
    user.role === 'SUPER_ADMIN' &&
    user.email.trim().toLowerCase() === DESIGNATED_SUPER_ADMIN_EMAIL
  );
}

export enum UserRole {
  SUPER_ADMIN = 'SUPER_ADMIN',
  GOVERNMENT_ADMIN = 'GOVERNMENT_ADMIN',
  DEPARTMENT_OFFICER = 'DEPARTMENT_OFFICER',
  CONTRACTOR = 'CONTRACTOR',
  ENGINEER = 'ENGINEER',
  FINANCE_OFFICER = 'FINANCE_OFFICER',
  AUDITOR = 'AUDITOR',
  PUBLIC = 'PUBLIC'
}

export enum TenderVerificationStatus {
  PENDING_REVIEW = 'PENDING_REVIEW',
  VERIFIED = 'VERIFIED',
  REJECTED = 'REJECTED',
  SUSPENDED = 'SUSPENDED',
  CANCELLED = 'CANCELLED',
  ARCHIVED = 'ARCHIVED'
}

export enum TenderStatus {
  DRAFT = 'DRAFT',
  PUBLISHED = 'PUBLISHED',
  EVALUATION = 'EVALUATION',
  AWARDED = 'AWARDED',
  CLOSED = 'CLOSED',
  CANCELLED = 'CANCELLED'
}

export enum BidStatus {
  SUBMITTED_COMMITMENT = 'SUBMITTED_COMMITMENT',
  REVEALED = 'REVEALED',
  ACCEPTED = 'ACCEPTED',
  REJECTED = 'REJECTED',
  DISQUALIFIED = 'DISQUALIFIED'
}

export enum ProjectStatus {
  INITIALIZED = 'INITIALIZED',
  IN_PROGRESS = 'IN_PROGRESS',
  UNDER_INSPECTION = 'UNDER_INSPECTION',
  COMPLETED = 'COMPLETED',
  HALTED = 'HALTED'
}

export enum MilestoneStatus {
  PENDING = 'PENDING',
  SUBMITTED = 'SUBMITTED',
  INSPECTED_PASSED = 'INSPECTED_PASSED',
  INSPECTED_FAILED = 'INSPECTED_FAILED',
  APPROVED = 'APPROVED',
  REJECTED = 'REJECTED',
  SETTLED = 'SETTLED'
}

export enum PaymentStatus {
  REQUESTED = 'REQUESTED',
  PARTIALLY_APPROVED = 'PARTIALLY_APPROVED',
  APPROVED = 'APPROVED',
  SETTLED = 'SETTLED',
  REJECTED = 'REJECTED'
}

export enum EvidenceType {
  GEO_TAGGED_IMAGE = 'GEO_TAGGED_IMAGE',
  TEST_REPORT = 'TEST_REPORT',
  INSPECTION_VIDEO = 'INSPECTION_VIDEO',
  COMPLETION_CERTIFICATE = 'COMPLETION_CERTIFICATE'
}

export enum TransactionStatus {
  PENDING = 'PENDING',
  CONFIRMED = 'CONFIRMED',
  FAILED = 'FAILED',
  REVERTED = 'REVERTED'
}

/**
 * Currency Formatting: Indian Rupee (INR) in Paise.
 * 1 INR = 100 Paise.
 * Converts integer paise into formatted INR string: e.g. 500000000 paise -> "₹50,00,000"
 */
export function formatPaiseToINR(paise: bigint | number | string): string {
  try {
    const paiseBig = typeof paise === 'bigint' ? paise : BigInt(paise.toString());
    const isNegative = paiseBig < 0n;
    const absPaise = isNegative ? -paiseBig : paiseBig;
    
    const rupees = absPaise / 100n;
    const remainingPaise = absPaise % 100n;
    
    // Format rupees with Indian Numbering System (lakhs, crores)
    const rupeeStr = rupees.toString();
    let formattedRupees = '';
    
    if (rupeeStr.length <= 3) {
      formattedRupees = rupeeStr;
    } else {
      const last3 = rupeeStr.substring(rupeeStr.length - 3);
      const remaining = rupeeStr.substring(0, rupeeStr.length - 3);
      const parts: string[] = [];
      let i = remaining.length;
      while (i > 0) {
        const start = Math.max(0, i - 2);
        parts.unshift(remaining.substring(start, i));
        i -= 2;
      }
      formattedRupees = parts.join(',') + ',' + last3;
    }
    
    const sign = isNegative ? '-' : '';
    if (remainingPaise === 0n) {
      return `${sign}₹${formattedRupees}`;
    }
    return `${sign}₹${formattedRupees}.${remainingPaise.toString().padStart(2, '0')}`;
  } catch {
    return '₹0';
  }
}

/**
 * Converts standard Rupee amount to Paise (BigInt).
 * E.g., 5000000 -> 500000000n
 */
export function inrToPaise(rupees: number | string): bigint {
  const parsed = typeof rupees === 'string' ? parseFloat(rupees.replace(/[^\d.]/g, '')) : rupees;
  if (isNaN(parsed)) return 0n;
  return BigInt(Math.round(parsed * 100));
}

/**
 * Formats a Date/Timestamp to readable Indian Standard Time (IST).
 * e.g., "28 Nov 2026, 02:45 PM IST"
 */
export function formatToIST(dateInput: Date | string | number | null | undefined): string {
  if (!dateInput) return '—';
  try {
    const date = new Date(dateInput);
    if (isNaN(date.getTime())) return '—';
    
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    }).format(date) + ' IST';
  } catch {
    return '—';
  }
}

/**
 * Formats a truncated Ethereum address or transaction hash.
 * e.g., "0x1234...abcd"
 */
export function truncateHash(hash: string | null | undefined, headChars = 6, tailChars = 4): string {
  if (!hash) return '';
  if (hash.length <= headChars + tailChars + 2) return hash;
  return `${hash.slice(0, headChars)}...${hash.slice(-tailChars)}`;
}

/**
 * Resolves a stable, collision-resistant positive numeric on-chain ID.
 * Uses persisted explicit on-chain IDs first, pure numeric strings next,
 * and falls back to a deterministic 48-bit FNV-1a hash of the full identifier
 * (never truncating via slice(-5)).
 */
export function resolveOnChainId(
  idStr: string | null | undefined,
  explicitOnChainId?: string | number | bigint | null
): number {
  if (explicitOnChainId !== undefined && explicitOnChainId !== null && explicitOnChainId !== '') {
    try {
      const parsed = typeof explicitOnChainId === 'bigint'
        ? Number(explicitOnChainId)
        : Number(String(explicitOnChainId).trim());
      if (Number.isSafeInteger(parsed) && parsed > 0) {
        return parsed;
      }
    } catch {
      // Fall through to deterministic string hashing
    }
  }

  const raw = (idStr || '').trim();
  if (!raw) return 1;

  if (/^\d+$/.test(raw)) {
    const pureNumeric = Number(raw);
    if (Number.isSafeInteger(pureNumeric) && pureNumeric > 0) {
      return pureNumeric;
    }
  }

  // Dual 32-bit FNV-1a mix -> 48-bit positive integer (always within JS MAX_SAFE_INTEGER)
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  const high16 = (h2 & 0xffff) >>> 0;
  const combined = high16 * 0x100000000 + h1;
  return combined > 0 ? combined : 1;
}
