# DATABASE_SCHEMA.md – TenderTrace Database Design

## 1. Overview
The database uses **PostgreSQL** managed through **Prisma ORM**.
All monetary amounts are stored as **64-bit BigInt/Integer in paise** (1 INR = 100 paise) to prevent floating-point calculation errors.

---

## 2. Entity Relationship Diagram

```mermaid
erDiagram
    User ||--o{ Department : belongs_to
    User ||--o{ Contractor : represents
    User ||--o{ AuditLog : performs
    User ||--o{ Notification : receives
    User ||--o{ Approval : signs

    Department ||--o{ Tender : publishes
    Department ||--o{ Project : oversees

    Contractor ||--o{ Bid : submits
    Contractor ||--o{ TenderAward : receives
    Contractor ||--o{ Project : executes

    Tender ||--o{ Bid : receives
    Tender ||--o| TenderAward : results_in
    Tender ||--o| Project : initiates
    Tender ||--o{ Document : attaches

    Project ||--o{ Milestone : divided_into
    Project ||--o{ Payment : incurs
    Project ||--o{ Complaint : receives
    Project ||--o{ Document : attaches

    Milestone ||--o{ MilestoneEvidence : has
    Milestone ||--o{ Approval : requires
    Milestone ||--o{ Payment : triggers

    MilestoneEvidence ||--o{ Document : contains

    Payment ||--o{ Approval : requires
    Payment ||--o| BlockchainTransaction : confirmed_by

    Tender ||--o| BlockchainTransaction : recorded_by
    Bid ||--o| BlockchainTransaction : committed_by
    Milestone ||--o| BlockchainTransaction : anchored_by
```

---

## 3. Core Models & Schema Specifications

### `User` & `Role`
- `id`: UUID (Primary Key)
- `email`: String (Unique)
- `passwordHash`: String
- `fullName`: String
- `phoneNumber`: String?
- `role`: Enum (`GOVERNMENT_ADMIN`, `DEPARTMENT_OFFICER`, `CONTRACTOR`, `ENGINEER`, `FINANCE_OFFICER`, `AUDITOR`, `PUBLIC`)
- `walletAddress`: String? (Unique, normalized checksum)
- `departmentId`: UUID? (Foreign Key)
- `contractorId`: UUID? (Foreign Key)
- `isActive`: Boolean (Default: true)
- `createdAt`, `updatedAt`: Timestamps

### `Department`
- `id`: UUID
- `code`: String (Unique, e.g. "PWD", "IRR", "HEALTH")
- `name`: String
- `description`: String?
- `annualBudgetPaise`: BigInt

### `Contractor`
- `id`: UUID
- `companyName`: String
- `registrationNumber`: String (Unique, CIN/GSTIN)
- `panNumber`: String (Unique)
- `gstin`: String (Unique)
- `walletAddress`: String (Unique)
- `isVerified`: Boolean (Default: false)
- `rating`: Float?

### `Tender`
- `id`: UUID
- `tenderNumber`: String (Unique, e.g. "TN/PWD/2026/001")
- `title`: String
- `description`: String
- `departmentId`: UUID (Foreign Key)
- `estimatedBudgetPaise`: BigInt
- `category`: String (e.g. "Roads & Highways", "Water Resources")
- `location`: String
- `status`: Enum (`DRAFT`, `PUBLISHED`, `EVALUATION`, `AWARDED`, `CLOSED`, `CANCELLED`)
- `bidOpeningDate`: Timestamp
- `bidClosingDate`: Timestamp
- `onChainTenderId`: BigInt?
- `blockchainTxHash`: String?

### `Bid`
- `id`: UUID
- `tenderId`: UUID (Foreign Key)
- `contractorId`: UUID (Foreign Key)
- `bidAmountPaise`: BigInt? (Revealed amount)
- `commitmentHash`: String (keccak256 hash of bidAmount + nonce)
- `nonce`: String? (Stored only during reveal phase)
- `status`: Enum (`SUBMITTED_COMMITMENT`, `REVEALED`, `ACCEPTED`, `REJECTED`, `DISQUALIFIED`)
- `submittedAt`: Timestamp
- `revealedAt`: Timestamp?
- `blockchainTxHash`: String?

### `TenderAward`
- `id`: UUID
- `tenderId`: UUID (Unique Foreign Key)
- `contractorId`: UUID (Foreign Key)
- `awardedAmountPaise`: BigInt
- `awardReason`: String
- `awardDate`: Timestamp
- `blockchainTxHash`: String?

### `Project`
- `id`: UUID
- `projectCode`: String (Unique)
- `tenderId`: UUID (Unique Foreign Key)
- `contractorId`: UUID (Foreign Key)
- `departmentId`: UUID (Foreign Key)
- `title`: String
- `description`: String
- `totalBudgetPaise`: BigInt
- `disbursedAmountPaise`: BigInt (Default: 0)
- `onChainProjectId`: BigInt? (Unique)
- `budgetAllocated`: Boolean (Default: false)
- `budgetAllocationTxHash`: String? (Unique)
- `status`: Enum (`INITIALIZED`, `IN_PROGRESS`, `UNDER_INSPECTION`, `COMPLETED`, `HALTED`)
- `startDate`: Timestamp
- `targetCompletionDate`: Timestamp
- `actualCompletionDate`: Timestamp?

### `Milestone`
- `id`: UUID
- `projectId`: UUID (Foreign Key)
- `sequenceNumber`: Integer (1, 2, 3...)
- `title`: String
- `description`: String
- `estimatedDurationDays`: Integer
- `allocatedAmountPaise`: BigInt
- `status`: Enum (`PENDING`, `SUBMITTED`, `INSPECTED_PASSED`, `INSPECTED_FAILED`, `APPROVED`, `REJECTED`, `SETTLED`)
- `onChainMilestoneId`: BigInt?
- `evidenceHash`: String? (SHA-256)

### `MilestoneEvidence`
- `id`: UUID
- `milestoneId`: UUID (Foreign Key)
- `submittedBy`: UUID (Foreign Key to User)
- `title`: String
- `description`: String
- `evidenceType`: Enum (`GEO_TAGGED_IMAGE`, `TEST_REPORT`, `INSPECTION_VIDEO`, `COMPLETION_CERTIFICATE`)
- `fileUrl`: String
- `fileHash`: String (SHA-256)
- `latitude`: Float?
- `longitude`: Float?
- `timestamp`: Timestamp

### `Approval`
- `id`: UUID
- `entityType`: Enum (`MILESTONE`, `PAYMENT`, `TENDER_AWARD`)
- `entityId`: UUID
- `approverId`: UUID (Foreign Key to User)
- `approverRole`: String
- `decision`: Enum (`APPROVED`, `REJECTED`, `REVISION_REQUESTED`)
- `comments`: String
- `signature`: String?
- `approvedAt`: Timestamp

### `Payment`
- `id`: UUID
- `paymentReference`: String (Unique, e.g. "PAY/2026/00042")
- `projectId`: UUID (Foreign Key)
- `milestoneId`: UUID (Foreign Key)
- `amountPaise`: BigInt
- `status`: Enum (`REQUESTED`, `APPROVED`, `SETTLED`, `REJECTED`)
- `requestedById`: UUID (Foreign Key to User)
- `approvedById`: UUID? (Foreign Key to User)
- `externalBankReference`: String? (UTR / NEFT / RTGS confirmation)
- `isSimulated`: Boolean (Default: false)
- `requestedAt`: Timestamp
- `approvedAt`: Timestamp?
- `settledAt`: Timestamp?
- `blockchainTxHash`: String?

### `BlockchainTransaction`
- `id`: UUID
- `txHash`: String (Unique)
- `contractAddress`: String
- `contractName`: String
- `methodName`: String
- `blockNumber`: BigInt?
- `status`: Enum (`PENDING`, `CONFIRMED`, `FAILED`, `REVERTED`)
- `gasUsed`: BigInt?
- `errorMessage`: String?
- `createdAt`: Timestamp
- `confirmedAt`: Timestamp?

### `AuditLog`
- `id`: UUID
- `userId`: UUID?
- `userRole`: String?
- `action`: String
- `resourceType`: String
- `resourceId`: String?
- `details`: JSON
- `ipAddress`: String?
- `createdAt`: Timestamp

### `Complaint`
- `id`: UUID
- `projectId`: UUID (Foreign Key)
- `citizenName`: String?
- `contactEmail`: String?
- `subject`: String
- `description`: String
- `status`: Enum (`SUBMITTED`, `INVESTIGATING`, `RESOLVED`, `DISMISSED`)
- `evidenceUrl`: String?
- `createdAt`: Timestamp
