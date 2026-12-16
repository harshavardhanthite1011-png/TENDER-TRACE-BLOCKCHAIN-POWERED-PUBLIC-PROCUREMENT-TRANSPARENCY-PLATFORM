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
- `role`: Enum (`SUPER_ADMIN`, `GOVERNMENT_ADMIN`, `DEPARTMENT_OFFICER`, `CONTRACTOR`, `ENGINEER`, `FINANCE_OFFICER`, `AUDITOR`, `PUBLIC`)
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

---

## 4. Governance & Verification Extensions (`20261214000000_governance_oversight`)

### `Tender` Administrative Verification Fields
- `createdById`: UUID? (FK to `User`)
- `verificationStatus`: Enum `TenderVerificationStatus` (`PENDING_REVIEW`, `VERIFIED`, `REJECTED`, `SUSPENDED`, `CANCELLED`, `ARCHIVED`)
- `isSuspicious`, `suspiciousReason`
- `reviewedById`, `reviewedAt`, `reviewReason`
- `suspendedAt`, `cancelledAt`
- `isArchived`, `archivedAt`, `archivedById`, `archiveReason`, `deletedAt`

### `TenderReview` (Immutable Governance Decision History)
- `id`: UUID
- `tenderId`: UUID (FK to `Tender`, `ON DELETE RESTRICT`)
- `reviewerId`: UUID (FK to `User`, `ON DELETE RESTRICT`)
- `action`: String (`TENDER_VERIFICATION_APPROVED`, `TENDER_VERIFICATION_REJECTED`, `TENDER_SUSPENDED`, `TENDER_ADMIN_CANCELLED`, `TENDER_ARCHIVED`, `TENDER_FLAGGED_SUSPICIOUS`, etc.)
- `previousStatus`, `newStatus`: `TenderVerificationStatus`
- `reason`: String?
- `blockchainTxHash`: String?
- `ipAddress`: String?
- `createdAt`: Timestamp

### `User` Suspension & `AuditLog` Extensions
- `User`: `suspendedAt`, `suspendedById`, `suspensionReason`
- `AuditLog`: `previousValue`, `newValue`, `reason`, `blockchainTxHash`

---

## 5. Inspecting PostgreSQL Outside the Website (pgAdmin, DBeaver & `psql`)

TenderTrace stores operational state in a standard **PostgreSQL** database managed by Prisma ORM. You can inspect records independently using read-only SQL queries without opening the web UI.

### Connection Parameters (Never Commit Real Credentials)

Check your local `.env` `DATABASE_URL` (`postgresql://<USER>:<PASSWORD>@<HOST>:<PORT>/<DB>?schema=public`):

| Parameter | Local Default / Placeholder |
|---|---|
| **Host** | `localhost` (or `POSTGRES_HOST` in hosted deployments) |
| **Port** | `5432` |
| **Database** | `tendertrace` |
| **Schema** | `public` |
| **Username** | `POSTGRES_USER` (e.g., `tendertrace_app`) |
| **Password** | Set locally in `.env` (`<YOUR_POSTGRES_PASSWORD>`) |

### Connecting with pgAdmin 4

1. Open **pgAdmin 4** (`/Applications/pgAdmin 4.app` on macOS).
2. Right-click **Servers** → **Register** → **Server...**
3. On the **General** tab, set **Name** to `TenderTrace Local`.
4. On the **Connection** tab:
   - **Host name/address**: `localhost`
   - **Port**: `5432`
   - **Maintenance database**: `tendertrace`
   - **Username**: `<YOUR_POSTGRES_USER>`
   - **Password**: `<YOUR_POSTGRES_PASSWORD>`
5. Expand **Servers → TenderTrace Local → Databases → tendertrace → Schemas → public → Tables**.
6. Open **Tools → Query Tool** to run read-only `SELECT` queries.

### Connecting with DBeaver

1. Open **DBeaver** → **Database → New Database Connection → PostgreSQL**.
2. Enter:
   - **Host**: `localhost`
   - **Port**: `5432`
   - **Database**: `tendertrace`
   - **Username**: `<YOUR_POSTGRES_USER>`
   - **Password**: `<YOUR_POSTGRES_PASSWORD>`
3. Click **Test Connection**, then **Finish**.
4. Open a **SQL Editor** against `tendertrace` (`public` schema).

### Connecting via `psql` CLI

```bash
psql "postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@${POSTGRES_HOST:-localhost}:${POSTGRES_PORT:-5432}/${POSTGRES_DB:-tendertrace}?schema=public"
```

### Safe Read-Only Verification Queries (Exact Schema Field Names)

Inspect recent tenders and administrative verification status:
```sql
SELECT id, "tenderNumber", title, status, "verificationStatus", "isSuspicious", "isArchived", "createdAt"
FROM "Tender"
ORDER BY "createdAt" DESC
LIMIT 25;
```

Inspect users (never select `"passwordHash"` in shared screens):
```sql
SELECT id, "fullName", email, role, "walletAddress", "walletVerified", "isActive", "createdAt"
FROM "User"
ORDER BY "createdAt" DESC;
```

Inspect bids and contractors:
```sql
SELECT b.id, t."tenderNumber", c."companyName", b."bidAmountPaise", b.status, b."submittedAt"
FROM "Bid" b
JOIN "Tender" t ON t.id = b."tenderId"
JOIN "Contractor" c ON c.id = b."contractorId"
ORDER BY b."submittedAt" DESC;
```

Inspect milestones and payments (note `Payment` uses `"amountPaise"` and `"requestedAt"`):
```sql
SELECT id, "paymentReference", status, "amountPaise", "approvalCount", "firstApproverId", "approvedById", "requestedAt", "settledAt"
FROM "Payment"
ORDER BY "requestedAt" DESC;
```

Inspect administrative review history & audit logs:
```sql
SELECT id, "tenderId", action, "previousStatus", "newStatus", reason, "createdAt"
FROM "TenderReview"
ORDER BY "createdAt" DESC;

SELECT id, "userRole", action, "resourceType", "resourceId", "previousValue", "newValue", reason, "createdAt"
FROM "AuditLog"
ORDER BY "createdAt" DESC
LIMIT 50;
```

### Verifying End-to-End Persistence After Creating a Tender

1. Log in as a **Department Officer** in the web app and create a new tender.
2. Run in `psql` / pgAdmin / DBeaver:
   ```sql
   SELECT id, "tenderNumber", title, status, "verificationStatus", "createdById", "createdAt"
   FROM "Tender"
   ORDER BY "createdAt" DESC
   LIMIT 5;
   ```
3. Confirm the new row appears immediately with `"verificationStatus" = 'PENDING_REVIEW'` and a corresponding `'TENDER_CREATED'` entry in `"AuditLog"`.
4. Approve, reject, suspend, or archive it in `/super-admin`, then re-run the `TenderReview` query above to verify the immutable decision row.

---

## 6. Super Admin Initial Bootstrap (CLI Only — No Hardcoded Passwords)

Never self-register or hardcode a `SUPER_ADMIN` password. Provision an initial Super Admin from the backend CLI:

```bash
SUPER_ADMIN_EMAIL="superadmin@tendertrace.gov.in" \
SUPER_ADMIN_PASSWORD="<STRONG_MIN_12_CHAR_PASSWORD>" \
SUPER_ADMIN_NAME="Platform Governance Super Admin" \
npm run superadmin:bootstrap --workspace=@tendertrace/backend
```
