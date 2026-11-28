/**
 * TenderTrace Shared Types and Utilities
 * "Every Tender. Every Milestone. Every Rupee. Traceable."
 */

export enum UserRole {
  GOVERNMENT_ADMIN = 'GOVERNMENT_ADMIN',
  DEPARTMENT_OFFICER = 'DEPARTMENT_OFFICER',
  CONTRACTOR = 'CONTRACTOR',
  ENGINEER = 'ENGINEER',
  FINANCE_OFFICER = 'FINANCE_OFFICER',
  AUDITOR = 'AUDITOR',
  PUBLIC = 'PUBLIC'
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
