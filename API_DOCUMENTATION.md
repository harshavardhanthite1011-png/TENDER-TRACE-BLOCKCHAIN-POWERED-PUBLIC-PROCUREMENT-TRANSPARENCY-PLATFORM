# API_DOCUMENTATION.md – TenderTrace REST API Specification

## Base URL
`/api/v1`

---

## 1. Authentication & User Management
- `POST /api/v1/auth/register` - Register a new user (Role restricted)
- `POST /api/v1/auth/login` - Authenticate with email/password; returns JWT access and refresh token
- `POST /api/v1/auth/refresh-token` - Refresh access token
- `POST /api/v1/auth/link-wallet` - Link Ethereum wallet via EIP-712 / personal_sign
- `GET /api/v1/auth/me` - Retrieve current user profile and role

---

## 2. Tenders
- `GET /api/v1/tenders` - List tenders (supports search, department, category, status filters, pagination)
- `GET /api/v1/tenders/contractors` - List verified registered contractors (authenticated)
- `GET /api/v1/tenders/:id` - Detailed tender view
- `POST /api/v1/tenders` - Create tender (Department Officer only)
- `POST /api/v1/tenders/:id/publish` - Publish tender (Department Officer only, commits on-chain)
- `POST /api/v1/tenders/:id/close` - Close tender bidding window (Department Officer only)

---

## 3. Bidding System
- `POST /api/v1/tenders/:id/bids/commit` - Contractor submits sealed-bid commitment (`hash(amount, nonce)`)
- `POST /api/v1/tenders/:id/bids/reveal` - Contractor reveals bid amount and nonce after bid closing
- `GET /api/v1/tenders/:id/bids` - List bids for tender (sealed bids show commitment only; revealed after closing)
- `POST /api/v1/tenders/:id/award` - Department Officer records contractor award with rationale

---

## 4. Projects & Milestones
- `GET /api/v1/projects` - List projects
- `GET /api/v1/projects/:id` - Detailed project view with milestones and expenditure breakdown
- `POST /api/v1/projects/:id/allocate-budget` - Authorize project budget in `FundManagement` (Government Admin only)
- `POST /api/v1/projects/:id/milestones` - Configure project milestones (Department Officer only)
- `POST /api/v1/milestones/:id/evidence` - Contractor submits milestone progress evidence (photos, documents, SHA-256 hash)
- `POST /api/v1/milestones/:id/inspect` - Engineer submits inspection report and verify/reject determination (Engineer only)
- `POST /api/v1/milestones/:id/approve` - Department Officer signs off on inspected milestone (Department Officer only)
- `POST /api/v1/milestones/:id/reject` - Department Officer rejects milestone deliverable (Department Officer only)

---

## 5. Fund Management & Payments
- `GET /api/v1/payments` - List payment records
- `POST /api/v1/payments/request` - Contractor or Department Officer requests payment against approved milestone (requires Admin budget allocation)
- `POST /api/v1/payments/:id/approve` - Authorized Finance Officer approves payment (2 distinct Finance Officers required: `PARTIALLY_APPROVED` ➔ `APPROVED`)
- `POST /api/v1/payments/:id/settle` - Record external bank settlement confirmation (UTR/NEFT reference, marked as SETTLED or simulated)
- `GET /api/v1/payments/projects/:id/summary` - Budget allocation, requested, approved, and settled totals

---

## 6. Public Transparency & Audit
- `GET /api/v1/public/overview` - Platform high-level statistics (Total tenders, active projects, settled INR amount)
- `GET /api/v1/public/tenders` - Public tender search & filter
- `GET /api/v1/public/projects/:id` - Citizen public project inspection view (strictly non-confidential data)
- `GET /api/v1/public/verify-transaction/:txHash` - Verify blockchain transaction on Sepolia / Hardhat
- `POST /api/v1/public/complaints` - Citizen complaint submission against project
- `GET /api/v1/audits/suspicious-activity` - Anomaly detection alerts for Auditors
- `GET /api/v1/audits/logs` - Immutable audit trail logs (Auditor / Government Admin)
- `GET /api/v1/audits/report/export` - Export formal audit report in JSON
