# TenderTrace

### Every Tender. Every Milestone. Every Rupee. Traceable.

**A blockchain-powered public procurement transparency and accountability prototype.**

<p align="center">
  <strong>Deployed &amp; Verified on Ethereum Sepolia (Chain ID: 11155111)</strong><br/>
  <strong>Multi-Role Separation of Duties &amp; Dual Finance Approval</strong><br/>
  <strong>Public Transparency &amp; Cryptographic Record Verification</strong>
</p>

---

## 1. Project Overview

TenderTrace is a blockchain-powered public procurement transparency and accountability prototype designed to make tender processes, contractor selection, project execution, milestone approvals, and payment authorization records more transparent, traceable, and auditable.

It combines **Ethereum Sepolia smart contracts, role-based access control, PostgreSQL via Prisma ORM, a Node.js + Express REST API, and a React + Vite frontend** so every procurement stage produces tamper-evident, publicly verifiable records without storing private user PII or large operational documents on a public blockchain.

> **Scope Disclaimer:** TenderTrace is an academic/technical procurement transparency prototype. It is **not** officially integrated with any government procurement department and does **not** execute real government payments or INR bank transfers. Real INR payments remain within authorized banking systems, while Ethereum Sepolia records verifiable authorization events and testnet gas transactions alongside off-chain bank UTR settlement references.

---

## 2. Problem Statement

Traditional public procurement workflows frequently suffer from:

- **Opaque bidding and award decisions** with limited independent verifiability.
- **Weak separation of duties** where single accounts or uncoordinated actors can approve work and release funds.
- **Difficulty tracking physical milestone execution** against contractor evidence and engineering sign-offs.
- **Fragmented audit trails** spread across departmental silos.
- **Limited citizen visibility** into project budgets, disbursements, and approval Accountability.

---

## 3. Proposed Solution

TenderTrace anchors critical state transitions and authorization events onto four interconnected Solidity smart contracts deployed on **Ethereum Sepolia (Chain ID `11155111`)**, synchronized with a transactional **PostgreSQL + Prisma** operational store and **SHA-256** document integrity verification:

- **Sealed-bid commit-reveal (`BiddingSystem`)** bound to chain ID, contract address, tender ID, bidder wallet, bid amount, and secret nonce prevents premature bid leakage and cross-contract replay.
- **Strict least-privilege separation of duties** ensures the Root Administrator configures roles and allocates budgets only, while Department Officers, Contractors, Engineers, and two distinct Finance Officers execute their respective stages independently.
- **Dual-finance approval (`FundManagement`)** enforces two separate Finance Officer signatures (`PARTIALLY_APPROVED` -> `APPROVED`) before settlement can be recorded.
- **Public transparency portal** allows any citizen or auditor to inspect tenders, awarded projects, milestone statuses, and Sepolia transaction verification without needing a Web3 wallet.

---

## 4. Key Capabilities

| Capability | Description |
|---|---|
| Tender Lifecycle Management | Create, publish, close, evaluate, and award tenders with strict state transitions |
| Domain-Bound Sealed Bidding | V2 commit-reveal cryptographic hashing protecting bid confidentiality until reveal |
| Admin Budget Allocation | Explicit Government Admin budget authorization required before milestone payment requests |
| Milestone & Evidence Tracking | Contractor evidence submission (SHA-256 hashed), Engineer inspection, and Officer approval |
| Dual Finance Approval | Independent 1/2 and 2/2 approvals from two distinct Finance Officer wallets; self-approval & duplicate signing blocked |
| Off-Chain Settlement Recording | Records external bank UTR/NEFT reference against fully approved payments (INR stays in banking rails) |
| Transaction Replay & Integrity Guards | Rejects reused `txHash` values, mismatched senders, or forged receipt claims |
| Integer Paise Accounting | Stores monetary values in integer paise (`BigInt`) to prevent floating-point rounding drift |
| Public Transparency & Audit Trail | Wallet-free citizen dashboard plus anomaly-review tools for Auditors |

---

## 5. Technology Stack

| Layer | Technologies |
|---|---|
| **Frontend** | React 18, TypeScript, Vite, Tailwind CSS, Lucide Icons, Ethers.js v6 |
| **Backend** | Node.js, Express.js, TypeScript, JWT Authentication, Zod Validation, Multer |
| **Database & ORM** | PostgreSQL, Prisma ORM (`Serializable` transactions for payment approval & settlement) |
| **Smart Contracts** | Solidity `^0.8.24`, OpenZeppelin AccessControl, Hardhat, TypeChain |
| **Target Testnet** | Ethereum Sepolia (`Chain ID: 11155111`), MetaMask |
| **Shared Utilities** | `@tendertrace/shared` workspace package (INR/paise formatting, ID & V2 commitment helpers) |

---

## 6. System Architecture

```mermaid
flowchart TD
    USERS["Citizen / Admin / Officer / Contractor / Engineer / Finance / Auditor"]
    FE["React + Vite Frontend"]
    BE["Node.js + Express Backend"]
    DB["PostgreSQL + Prisma"]
    SC["Ethereum Sepolia Smart Contracts"]

    USERS --> FE
    FE --> BE
    BE --> DB
    DB --> SC
```

### Component Breakdown

- **`frontend`**: Public & Role-facing React + Vite application (`http://localhost:5173`) featuring Public Transparency, Admin, Department Officer, Contractor, Engineer, Finance Officer, and Auditor dashboards plus MetaMask integration (`Web3Context`).
- **`admin`**: Standalone Super Admin Governance & Database Oversight React + Vite application (`http://localhost:5174`) enforcing strict `SUPER_ADMIN` access for tender verification, archival, PostgreSQL table inspection, CSV export, and audit trails.
- **`backend`**: Authoritative Express REST API (`http://localhost:5000/api/v1`), JWT/RBAC middleware, `BlockchainSyncService` on-chain receipt verification, `PrismaPersistenceStore` (PostgreSQL), and Super Admin APIs.
- **`packages/contracts`**: Four modular Solidity contracts (`TenderManagement`, `BiddingSystem`, `MilestoneManagement`, `FundManagement`), Hardhat test suites, and crash-safe deployment recovery tooling (`deploymentRecovery.ts`).
- **`packages/shared`**: Shared TypeScript constants, Sepolia chain ID configuration, INR formatting utilities, and deterministic on-chain ID resolvers.

---

## 7. Tender Lifecycle Workflow

```mermaid
flowchart TD
    S1["1. Tender Creation"] --> S2["2. Publication"]
    S2 --> S3["3. Sealed Bidding"]
    S3 --> S4["4. Bid Reveal"]
    S4 --> S5["5. Evaluation"]
    S5 --> S6["6. Award"]
    S6 --> S7["7. Admin Budget Allocation"]
    S7 --> S8["8. Milestone Execution"]
    S8 --> S9["9. Evidence Submission"]
    S9 --> S10["10. Engineer Inspection"]
    S10 --> S11["11. Officer Approval"]
    S11 --> S12["12. Dual Finance Approval"]
    S12 --> S13["13. Settlement Recording"]
    S13 --> S14["14. Public Verification"]
```

---

## 8. Smart Contract Responsibilities

| Contract | Core Responsibilities |
|---|---|
| `TenderManagement.sol` | Tender creation, publication, closing, contractor registration/blacklisting, and tender award recording |
| `BiddingSystem.sol` | Sealed V2 bid commitment storage, reveal preimage verification, and tender evaluation support |
| `MilestoneManagement.sol` | Project milestone lifecycle, contractor evidence hash logging, engineer inspection, and officer sign-off |
| `FundManagement.sol` | Project budget allocation (`ADMIN_ROLE`), contractor payment requests, dual Finance Officer approvals, and external UTR settlement recording |

### Cross-Contract Wiring

```mermaid
flowchart LR
    BS["BiddingSystem"] -->|"tenderManagement()"| TM["TenderManagement"]
    FM["FundManagement"] -->|"milestoneManagement()"| MM["MilestoneManagement"]
    MM -->|"fundManagementContract()"| FM
```

---

## 9. Role-Based Access Control (RBAC)

TenderTrace enforces strict parity between backend REST authorization and Solidity `AccessControl` roles:

| Role | Assigned Responsibilities | Explicitly Restricted From |
|---|---|---|
| **Government Admin (`ADMIN_ROLE` / `DEFAULT_ADMIN_ROLE`)** | Role governance, contractor verification, and project budget allocation | Creating/awarding tenders, inspecting milestones, approving milestones, or approving/settling payments |
| **Department Officer (`DEPARTMENT_OFFICER_ROLE`)** | Creating, publishing, closing, and awarding tenders; creating and giving final approval to inspected milestones | Inspecting milestones as Engineer, allocating budgets, or approving/settling payments |
| **Contractor** | Submitting sealed bids, revealing bids, uploading milestone evidence, requesting payment for approved milestones | Publishing/awarding tenders, inspecting/approving milestones, or approving payments |
| **Engineer (`ENGINEER_ROLE`)** | Inspecting submitted milestone evidence and recording pass/fail decisions | Creating/awarding tenders, final milestone approval, or financial approvals |
| **Finance Officer 1 (`FINANCE_OFFICER_ROLE`)** | Casting the first independent payment approval (`1/2`) and recording UTR settlements | Casting the second approval on the same payment |
| **Finance Officer 2 (`FINANCE_OFFICER_ROLE`)** | Casting the independent second payment approval (`2/2`) | Re-signing an approval already granted by Finance Officer 1 |
| **Auditor** | Inspecting immutable audit logs, flagged anomalies, and cross-checking transactions | Modifying tenders, milestones, or payments |
| **Public Citizen** | Viewing public tenders, project progress, and verifying transaction receipts | Any authenticated write actions |

---

## 10. Financial Approval Workflow

```mermaid
flowchart TD
    REQ["Contractor Requests Payment for Approved Milestone"] --> FIN1["Finance Officer 1 Approves"]
    FIN1 --> PART["Status: PARTIALLY_APPROVED (1/2)"]
    PART --> DUP{"Same Officer or Replayed txHash?"}
    DUP -->|"Yes"| REJ["Rejected (409 Conflict / Contract Revert)"]
    DUP -->|"No: Distinct Finance Officer 2"| FIN2["Finance Officer 2 Approves"]
    FIN2 --> APP["Status: APPROVED (2/2)"]
    APP --> BANK["External Authorized Bank Processes INR Transfer"]
    BANK --> SET["UTR Settlement Recorded -> Status: SETTLED"]
```

---

## 11. Ethereum Sepolia Deployment

TenderTrace uses **Ethereum Sepolia (Chain ID: `11155111`)** as its sole application blockchain network.

| Contract | Sepolia Address | Sepolia Etherscan |
|---|---|---|
| `TenderManagement` | `0x67F97d7F5751dAAb663eaA187aeAFBA7D2ADB653` | [View Contract](https://sepolia.etherscan.io/address/0x67F97d7F5751dAAb663eaA187aeAFBA7D2ADB653) |
| `BiddingSystem` | `0x742A6fd2979d193dF4dc74b9688b875AD49d3B39` | [View Contract](https://sepolia.etherscan.io/address/0x742A6fd2979d193dF4dc74b9688b875AD49d3B39) |
| `MilestoneManagement` | `0x70d97c09F3527d9853318cD16E37E2E2e7d0C8bC` | [View Contract](https://sepolia.etherscan.io/address/0x70d97c09F3527d9853318cD16E37E2E2e7d0C8bC) |
| `FundManagement` | `0x9b051130A43850B9E9e5d239cDbCa0c01D0Bac9a` | [View Contract](https://sepolia.etherscan.io/address/0x9b051130A43850B9E9e5d239cDbCa0c01D0Bac9a) |

Synchronized Sepolia deployment artifacts (containing public contract addresses, ABIs, and deployment transaction hashes) are stored in:
- `packages/contracts/deployments/sepolia/contractsDeployment.json`
- `backend/src/config/contractsDeployment.json`
- `frontend/src/config/contractsDeployment.json`

---

## 12. Installation & Setup

### Prerequisites

- **Node.js** `20+` and **npm** `10+`
- **PostgreSQL** (`14+` recommended)
- **MetaMask** browser extension configured for Ethereum Sepolia (`11155111`)

### 1. Clone the Repository

```bash
git clone https://github.com/harshavardhanthite1011-png/TENDER-TRACE-BLOCKCHAIN-POWERED-PUBLIC-PROCUREMENT-TRANSPARENCY-PLATFORM.git
cd TENDER-TRACE-BLOCKCHAIN-POWERED-PUBLIC-PROCUREMENT-TRANSPARENCY-PLATFORM
```

### 2. Install Dependencies

```bash
npm install
```

### 3. Environment Setup

```bash
cp .env.example .env
```

Update `.env` with your local values (**never commit `.env` or real credentials**):

```env
DATABASE_URL=postgresql://USER:PASSWORD@localhost:5432/tendertrace?schema=public
SEPOLIA_RPC_URL=https://eth-sepolia.g.alchemy.com/v2/YOUR_API_KEY
JWT_ACCESS_SECRET=YOUR_JWT_ACCESS_SECRET_MIN_32_CHARS
JWT_REFRESH_SECRET=YOUR_JWT_REFRESH_SECRET_MIN_32_CHARS
DEPLOYER_PRIVATE_KEY=YOUR_PRIVATE_KEY
```

### 4. Database Setup (PostgreSQL + Prisma)

Generate the Prisma Client, apply migrations, and optionally seed demo records:

```bash
npm run db:generate
npm run db:migrate
npm run db:seed
```

### 5. Local Development

Start the backend REST API (`http://localhost:5000/api/v1`), public React frontend (`http://localhost:5173`), and standalone Super Admin portal (`http://localhost:5174`) together:

```bash
npm run dev
```

Or run each application independently from its own directory in separate terminals:

```bash
# Terminal 1: Backend API
cd backend
npm install
npm run dev

# Terminal 2: Public & Role Frontend
cd frontend
npm install
npm run dev

# Terminal 3: Super Admin Governance Portal
cd admin
npm install
npm run dev
```

> **Note:** The running frontend and backend target **Ethereum Sepolia (`11155111`) exclusively**. Hardhat (`31337`) is retained strictly for Solidity compilation (`npm run contracts:compile`) and automated contract/recovery test suites.

---

## 13. Testing Instructions

Run the complete test and build suite:

```bash
# 1. Smart contract & deployment recovery tests (Hardhat ephemeral EVM)
npm run contracts:test

# 2. Backend API, RBAC, dual-finance, & persistence tests
npm test --workspace=@tendertrace/backend

# 3. TypeScript checks across all workspaces
./node_modules/.bin/tsc --noEmit -p packages/shared/tsconfig.json
./node_modules/.bin/tsc --noEmit -p backend/tsconfig.json
./node_modules/.bin/tsc --noEmit -p frontend/tsconfig.json
./node_modules/.bin/tsc --noEmit -p admin/tsconfig.json
./node_modules/.bin/tsc --noEmit -p packages/contracts/tsconfig.json

# 4. Full monorepo build
npm run build
```

---

## 14. Screenshots

UI views included in the application (run `npm run dev` and open `http://localhost:5173` to preview interactively):

- **Landing Page & Public Transparency Portal** (`/`, `/public`): Public KPIs, tender search, milestone tracking, and Sepolia transaction verification.
- **Role Dashboards** (`/login` -> role-based routes): Dedicated workflows for Government Admin, Department Officer, Contractor, Engineer, Finance Officer, and Auditor.

*(No fabricated screenshots or synthetic telemetry are attached; capture live screenshots from your local deployment when preparing presentation slides.)*

---

## 15. Security Considerations

- **Access Control & Least Privilege**: Root Admin holds administrative governance roles only and holds zero operational roles (`DEPARTMENT_OFFICER_ROLE`, `ENGINEER_ROLE`, `FINANCE_OFFICER_ROLE`) on-chain.
- **Dual Finance Separation**: First and second approvals must come from distinct `FINANCE_OFFICER_ROLE` accounts; replay of consumed `blockchainTxHash` values is rejected at both database (`BlockchainTransaction` unique index) and controller levels.
- **Production Secret Hardening**: `validateProductionConfig` fails startup if `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` are short or placeholder values, or if `DATABASE_URL` is unconfigured in `NODE_ENV=production`.
- **Deployment Safety**: Atomic checkpointed transaction recovery (`deploymentRecovery.ts`) validates `keccak256(rawSignedTx)`, chain ID, signer, nonce, and deterministic `CREATE` address before rebroadcasting, scrubs `rawSignedTx` upon confirmation, and never commits real `.env` files or checkpoints to Git.

---

## 16. Current Limitations

- TenderTrace is a **prototype** running on Ethereum Sepolia testnet, not a government-integrated production deployment.
- Monetary settlement executes actual INR transfers **outside** the blockchain in authorized banking systems; TenderTrace records UTR references and on-chain authorization state only.
- Uploaded procurement evidence files are stored locally under `uploads/` and integrity-verified via SHA-256 hashes rather than decentralized storage (such as IPFS/Filecoin).
- Role authentication relies on JWT credentials + verified wallet ownership rather than government PKI / e-Sign / Aadhaar identity providers.

---

## 17. Future Enhancements

- Integration with decentralized document storage (IPFS) for immutable evidence archiving.
- Hardware/multi-sig wallet governance (e.g., Safe) for administrative `DEFAULT_ADMIN_ROLE` operations.
- Automated bank-feed reconciliation for UTR settlement verification.
- Formal third-party smart contract security audit and mainnet L2 deployment evaluation.
- Real-time blockchain event indexing and automated anomaly alerts for public oversight bodies.

---

## Project Documentation

| Document | Description |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | System design and architectural decisions |
| [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) | PostgreSQL + Prisma data model |
| [API_DOCUMENTATION.md](API_DOCUMENTATION.md) | Backend REST endpoint reference |
| [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md) | Sepolia deployment and verification guide |
| [SECURITY_CHECKLIST.md](SECURITY_CHECKLIST.md) | Security controls and separation-of-duties checklist |
| [TEST_REPORT.md](TEST_REPORT.md) | Testing coverage and verification summary |
| [PHASE_STATUS.md](PHASE_STATUS.md) | Project milestone and completion status |
| [TODO.md](TODO.md) | Backlog and future enhancements |
