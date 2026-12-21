<div align="center">

# TenderTrace

### Every Tender. Every Milestone. Every Rupee. Traceable.

**Blockchain-Powered Public Procurement Transparency, Sealed Bidding, Milestone Verification, and Dual-Control Treasury Accountability Platform**

[![Ethereum Sepolia](https://img.shields.io/badge/Ethereum-Sepolia%20(11155111)-3C3C3D?logo=ethereum&logoColor=white)](https://sepolia.etherscan.io/)
[![Solidity](https://img.shields.io/badge/Solidity-0.8.24-363636?logo=solidity&logoColor=white)](packages/contracts/contracts)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.6-3178C6?logo=typescript&logoColor=white)](tsconfig.base.json)
[![React](https://img.shields.io/badge/React-18.3-61DAFB?logo=react&logoColor=black)](frontend/package.json)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Prisma%205.22-2D3748?logo=prisma&logoColor=white)](backend/prisma/schema.prisma)

</div>

---

## 🌐 Live Application & Deployed Contracts

- **Live Vercel App:** https://tender-trace-blockchain-powered-pub.vercel.app/

> **[🚀 Launch TenderTrace — Live Application on Vercel](https://tender-trace-blockchain-powered-pub.vercel.app/)**

### Deployed Smart Contracts (Ethereum Sepolia — Chain ID `11155111`)

| Contract | Address | Block | Explorer |
|---|---|---|---|
| `TenderManagement` | `0x67F97d7F5751dAAb663eaA187aeAFBA7D2ADB653` | `12283385` | [Sepolia Etherscan](https://sepolia.etherscan.io/address/0x67F97d7F5751dAAb663eaA187aeAFBA7D2ADB653) |
| `BiddingSystem` | `0x742A6fd2979d193dF4dc74b9688b875AD49d3B39` | `12283387` | [Sepolia Etherscan](https://sepolia.etherscan.io/address/0x742A6fd2979d193dF4dc74b9688b875AD49d3B39) |
| `MilestoneManagement` | `0x70d97c09F3527d9853318cD16E37E2E2e7d0C8bC` | `12283389` | [Sepolia Etherscan](https://sepolia.etherscan.io/address/0x70d97c09F3527d9853318cD16E37E2E2e7d0C8bC) |
| `FundManagement` | `0x9b051130A43850B9E9e5d239cDbCa0c01D0Bac9a` | `12283391` | [Sepolia Etherscan](https://sepolia.etherscan.io/address/0x9b051130A43850B9E9e5d239cDbCa0c01D0Bac9a) |

> **Deployment Note:** The Vercel URL above hosts the deployed TenderTrace web frontend ([`frontend/vercel.json`](frontend/vercel.json)). Full end-to-end interactive operations require the companion Express REST API ([`backend/`](backend/)), standalone Super Admin portal ([`admin/`](admin/)), a hosted PostgreSQL database, and MetaMask configured on **Ethereum Sepolia (Chain ID `11155111`)**. See [Deployment](#-deployment) for exact service status and configuration details.

---

<details>
<summary><strong>Quick Navigation</strong></summary>

- [Live Application & Deployed Contracts](#-live-application--deployed-contracts)
- [Project Overview](#-project-overview)
- [Key Features](#-key-features)
- [Technology Stack](#-technology-stack)
- [System Architecture](#-system-architecture)
- [Project Directory Structure](#-project-directory-structure)
- [Database Architecture](#-database-architecture)
- [Smart Contract Architecture](#-smart-contract-architecture)
- [Role-Based Access Control](#-role-based-access-control)
- [Procurement Workflow](#-procurement-workflow)
- [Local Installation](#-local-installation)
- [API Overview](#-api-overview)
- [Testing and Quality Assurance](#-testing-and-quality-assurance)
- [Deployment](#-deployment)
- [Security and Limitations](#-security-and-limitations)
- [Screenshots and Demonstration](#-screenshots-and-demonstration)
- [Documentation Navigation](#-documentation-navigation)

</details>

---

## 📖 Project Overview

**TenderTrace** is an academic and technical prototype designed to bring cryptographic verifiability, strict separation of duties, and end-to-end financial traceability to public procurement workflows.

Traditional public procurement frequently struggles with opaque bidding outcomes, fragmented records across departments, weak separation between engineering sign-off and payment authorization, and minimal visibility for citizens. TenderTrace addresses these challenges with a **hybrid on-chain + relational architecture**:

- **Ethereum Sepolia Smart Contracts (Chain ID `11155111`)** serve as the immutable authorization and commitment layer for tender state transitions, domain-bound sealed bids, milestone approvals, budget ceilings, and dual-finance payment authorizations.
- **PostgreSQL + Prisma ORM + Node.js/Express** handle operational data, relational queries, role-based REST APIs, SHA-256 document verification, serializable payment state locking, and immutable governance audit logs without placing large files or private PII on a public blockchain.
- **Zero-Wallet Public Transparency Portal** enables any citizen, journalist, or auditor to inspect public tenders, awarded contracts, milestone progress, and Sepolia transaction receipts independently without connecting a Web3 wallet.

> **Prototype & Banking Scope Notice:** TenderTrace runs on the **Ethereum Sepolia testnet** and is not affiliated with any government agency. Actual INR fund transfers always occur off-chain through authorized banking channels (NEFT/RTGS); smart contracts enforce approval thresholds, budget caps, and UTR settlement audit anchoring rather than moving fiat or native crypto funds.

---

## ✨ Key Features

### 1. Tender Management
- Draft, publish, close, evaluate, and award procurement tenders via `Department Officer` role workflows.
- On-chain tender deadline enforcement (`bidClosingTime` against authoritative Sepolia `block.timestamp`) synchronizing PostgreSQL evaluation states only after on-chain closure is confirmed.
- Planned milestone definitions carried cleanly into awarded contract initialization.

### 2. Sealed Bidding (Domain-Bound V2 Commit-Reveal)
- Pre-registration and blacklisting controls on `BiddingSystem`.
- Cryptographic sealed commitments (`TENDERTRACE_BID_V2`) bound to `chainId`, `BiddingSystem` address, `tenderId`, bidder wallet, `amountPaise`, and secret `nonce` to block cross-chain, cross-contract, and cross-tender replay.
- Pre-submission ABI/selector validation (`submitBidCommitment(uint256,bytes32)`), UTC closing window checks, and strict confidential redaction until bidding closes and bids are revealed.

### 3. Contractor Management
- Verified vendor registry linked 1:1 to Ethereum wallets and user accounts (`Contractor` + `User` models).
- Read-only contractor eligibility verification combining PostgreSQL verification status with live Sepolia `BiddingSystem.contractors(wallet)` registration and blacklist checks.

### 4. Milestone Management
- Per-project milestone creation on `MilestoneManagement` with sequence uniqueness, integer-paise budget allocations, and `ContractDetailPage` / `MilestoneTimeline` progress tracking.
- Contractor evidence upload with server-side **SHA-256** cryptographic hashing anchored on-chain (`submitEvidenceHash`).
- Independent `Engineer` physical inspection (`verifyMilestone`) followed by `Department Officer` formal approval (`approveMilestone`).

### 5. Financial Management & Dual Control
- Mandatory `Government Admin` on-chain budget allocation (`FundManagement.allocateBudget`) before contractor payment claims are permitted.
- Pre-MetaMask duplicate payment guards and idempotent reconciliation (`milestoneToPayment` + `PaymentRequested` receipt inspection) preventing duplicate claim reverts.
- Strict **two-distinct-officer dual finance approval** (`REQUESTED` → `PARTIALLY_APPROVED` 1/2 → `APPROVED` 2/2) enforced identically in Solidity and PostgreSQL `Serializable` transactions.
- Off-chain INR bank transfer recording with UTR/NEFT references (`confirmPaymentSettlement`) and strict project-level disbursement/budget isolation.

### 6. Public Transparency & Forensic Auditing
- Wallet-free public overview, active/archived tender listings, contract milestone progress views, citizen complaint submissions, and live Sepolia `txHash` verification (`PublicController`).
- Dedicated `Auditor` dashboard for inspecting audit logs, payment/milestone mismatches, and flagged anomalies.

### 7. Super Admin Governance (`admin/` Portal)
- Standalone React portal reserved exclusively for the designated `SUPER_ADMIN` account (`harshavardhanthite1011@gmail.com`) with bcrypt hashing, login rate limiting, and mandatory reason logging.
- Tender legitimacy review (verify, reject, suspend, archive without destroying audit history), suspicious-activity flagging, database table oversight, CSV export, and user suspension controls.

---

## 🛠 Technology Stack

| Layer | Technologies Used (Verified from Workspace Manifests) |
|---|---|
| **Frontend (`frontend/`)** | React `18.3.1`, TypeScript `5.6.3`, Vite `5.4.10`, Tailwind CSS `3.4.14`, React Router `6.27.0`, React Hook Form `7.53.1`, Zod `3.23.8`, Axios `1.7.7`, Lucide React `0.454.0`, Ethers.js `6.13.0` |
| **Admin Portal (`admin/`)** | React `18.3.1`, TypeScript `5.6.3`, Vite `5.4.10`, Tailwind CSS `3.4.14`, React Router `6.27.0`, Axios `1.7.7`, Lucide React `0.454.0` |
| **Backend (`backend/`)** | Node.js `20+`, Express `4.21.1`, TypeScript `5.6.3`, JWT (`jsonwebtoken 9.0.2`), `bcryptjs 2.4.3`, Helmet `8.0.0`, `express-rate-limit 7.4.1`, Multer `1.4.5-lts.1`, Zod `3.23.8` |
| **Database & ORM** | PostgreSQL, Prisma Client & CLI `5.22.0` (`Serializable` isolation for approval & settlement writes) |
| **Smart Contracts (`packages/contracts/`)** | Solidity `0.8.24`, OpenZeppelin Contracts `5.0.2` (`AccessControl`, `ReentrancyGuard`, `Pausable`), Hardhat `2.22.15`, `@nomicfoundation/hardhat-toolbox 5.0.0` |
| **Blockchain Network & Wallet** | Ethereum Sepolia Testnet (Chain ID `11155111`), MetaMask (`BrowserProvider`), EIP-7702 `DelegationManager` receipt verification |
| **Shared Package (`packages/shared/`)** | Shared roles, Sepolia chain constants, INR-to-paise `BigInt` formatting, deterministic ID resolvers |
| **Testing & Tooling** | Jest `29.7.0`, Supertest `7.0.0`, Hardhat/Chai/Mocha, Concurrently `9.1.0`, Vercel (`vercel.json` per app) |

---

## 🏗 System Architecture

TenderTrace separates user interaction, backend validation/persistence, and on-chain authorization cleanly. **PostgreSQL does not execute blockchain transactions**; users sign Sepolia transactions in MetaMask (or EOA/EIP-7702 delegated accounts), after which the Express backend verifies receipts, event logs, chain ID, destination addresses, and signers before updating PostgreSQL.

```mermaid
flowchart TB
    subgraph Clients["Client Layer (Browser + MetaMask)"]
        U["Citizens & Role Users"]
        FE["Frontend App - React + Vite (frontend/)"]
        AD["Super Admin Portal - React + Vite (admin/)"]
        MM["MetaMask Wallet Provider"]
        U --> FE
        U --> AD
        FE --> MM
    end

    subgraph Backend["Application & Verification Layer (backend/)"]
        API["Express REST API (/api/v1)"]
        AUTH["JWT Auth, RBAC Middleware & Zod Validation"]
        SYNC["BlockchainSyncService & BlockchainIndexer"]
        DBSTORE["PrismaPersistenceStore (Serializable Tx)"]
        API --> AUTH
        AUTH --> SYNC
        AUTH --> DBSTORE
    end

    subgraph Storage["Relational Persistence"]
        PG["PostgreSQL Database (Prisma ORM)"]
        DOCS["Document Storage & SHA-256 Hashing"]
    end

    subgraph Sepolia["Ethereum Sepolia Testnet (Chain ID: 11155111)"]
        TM["TenderManagement.sol"]
        BS["BiddingSystem.sol"]
        MMG["MilestoneManagement.sol"]
        FM["FundManagement.sol"]
    end

    FE -->|"HTTPS REST + JWT"| API
    AD -->|"HTTPS REST + Super Admin JWT"| API
    MM -->|"Signed Transactions"| Sepolia
    SYNC -->|"Read-Only RPC Receipt & Event Verification"| Sepolia
    DBSTORE --> PG
    API --> DOCS
    BS -->|"tenderManagement()"| TM
    FM -->|"milestoneManagement()"| MMG
    MMG -->|"fundManagementContract()"| FM
```

### Major Workspace Packages

| Workspace | Purpose |
|---|---|
| [`frontend/`](frontend/) | Public transparency portal and role-specific operational dashboards with MetaMask Sepolia integration (`@tendertrace/frontend`). |
| [`admin/`](admin/) | Independent Governance & Database Oversight portal restricted to the single designated `SUPER_ADMIN` (`@tendertrace/admin`). |
| [`backend/`](backend/) | Express REST API, PostgreSQL/Prisma persistence, JWT/RBAC guards, `BlockchainSyncService`, and Vercel serverless entry [`api/index.ts`](backend/api/index.ts) (`@tendertrace/backend`). |
| [`packages/contracts/`](packages/contracts/) | Four Solidity `0.8.24` contracts, Sepolia deployment manifests, preflight checks, atomic checkpoint recovery, and Hardhat test suites (`@tendertrace/contracts`). |
| [`packages/shared/`](packages/shared/) | Shared ESM + CJS TypeScript types, role enums, Sepolia constants, INR paise formatters, and ID resolution helpers (`@tendertrace/shared`). |
| [`scripts/`](scripts/) | End-to-end verification utility [`demo-e2e.ts`](scripts/demo-e2e.ts). |

---

## 📁 Project Directory Structure

```text
Tender Trace Project/
├── .env.example                                  # Environment variable template (no real secrets)
├── .gitignore                                    # Excludes .env, node_modules, dist, uploads, checkpoints
├── package.json                                  # Root monorepo workspace & test/build scripts
├── tsconfig.base.json                            # Shared TypeScript compiler settings
│
├── frontend/                                     # User-facing React + Vite application (@tendertrace/frontend)
│   ├── jest.config.cjs                           # Frontend Jest configuration
│   ├── package.json
│   ├── vercel.json                               # Vite SPA build & rewrite rules
│   ├── vite.config.ts
│   ├── src/
│   │   ├── App.tsx                               # Public & role-protected routes
│   │   ├── api/client.ts                         # Axios API client with JWT refresh/interceptors
│   │   ├── components/
│   │   │   ├── BlockchainTxBadge.tsx             # Sepolia Etherscan transaction link badge
│   │   │   ├── Footer.tsx
│   │   │   ├── MilestoneTimeline.tsx             # 6-stage milestone lifecycle visualizer
│   │   │   ├── Modal.tsx
│   │   │   ├── Navbar.tsx
│   │   │   ├── StatusBadge.tsx
│   │   │   └── TransactionModal.tsx              # Wallet tx lifecycle & sync retry modal
│   │   ├── config/contractsDeployment.json       # Synchronized Sepolia addresses & ABIs
│   │   ├── context/
│   │   │   ├── AuthContext.tsx                   # JWT auth state & role routing
│   │   │   ├── Web3Context.tsx                   # MetaMask + Sepolia provider & destination checks
│   │   │   ├── contractValidation.ts             # ABI validation, V2 hashing & bidding eligibility
│   │   │   └── financeHelpers.ts                 # Project isolation, payment totals & milestone actions
│   │   └── pages/
│   │       ├── LandingPage.tsx
│   │       ├── LoginPage.tsx
│   │       ├── PublicTransparencyPage.tsx
│   │       ├── PublicProjectDetailPage.tsx
│   │       ├── ContractDetailPage.tsx
│   │       ├── GovernmentDashboard.tsx
│   │       ├── ContractorDashboard.tsx
│   │       ├── EngineerDashboard.tsx
│   │       ├── FinanceDashboard.tsx
│   │       └── AuditorDashboard.tsx
│   └── test/
│       ├── contractValidation.test.ts            # Sepolia ABI, V2 commit & bidding eligibility tests
│       └── financeDashboard.test.ts              # Project isolation, payment totals & duplicate-guard tests
│
├── admin/                                        # Standalone Super Admin portal (@tendertrace/admin)
│   ├── package.json
│   ├── vercel.json                               # Admin SPA build & rewrite rules
│   ├── vite.config.ts
│   └── src/
│       ├── App.tsx                               # Super Admin protected routes
│       ├── api/client.ts                         # Isolated admin token API client
│       ├── components/
│       │   ├── AdminHeader.tsx
│       │   ├── BlockchainTxBadge.tsx
│       │   ├── Modal.tsx
│       │   └── StatusBadge.tsx
│       ├── context/AuthContext.tsx
│       └── pages/
│           ├── LoginPage.tsx
│           └── SuperAdminPortalPage.tsx          # Tender oversight, DB explorer, CSV export & audit view
│
├── backend/                                      # Node.js + Express REST API (@tendertrace/backend)
│   ├── api/index.ts                              # Vercel serverless Express entrypoint
│   ├── package.json
│   ├── tsconfig.json
│   ├── tsconfig.build.json
│   ├── vercel.json                               # Serverless Node rewrites & deployment bundling
│   ├── prisma/
│   │   ├── schema.prisma                         # PostgreSQL schema (18 models, BigInt paise)
│   │   ├── seed.ts                               # Seed script with default departments/accounts
│   │   └── migrations/                           # Non-destructive Prisma SQL migrations
│   │       ├── 20261128000000_init/migration.sql
│   │       ├── 20261204000000_security_remediation/migration.sql
│   │       ├── 20261205000000_project_budget_allocation/migration.sql
│   │       ├── 20261214000000_governance_oversight/migration.sql
│   │       ├── 20261216000000_blockchain_sync_indexer/migration.sql
│   │       └── 20261220000000_payment_chain_scope/migration.sql
│   ├── scripts/
│   │   ├── bootstrapSuperAdmin.ts                # Single designated Super Admin bootstrapper
│   │   ├── hashSuperAdminPassword.ts             # Hidden-input bcrypt hash generator
│   │   └── setupSuperAdmin.ts                    # Guided local Super Admin setup utility
│   ├── src/
│   │   ├── app.ts                                # Express middleware, Helmet, CORS, rate-limit, routes
│   │   ├── server.ts                             # Standalone HTTP server & indexer startup
│   │   ├── config/
│   │   │   ├── blockchain.ts                     # Sepolia deployment resolution & provider helpers
│   │   │   ├── contractsDeployment.json          # Synchronized Sepolia manifest
│   │   │   └── env.ts                            # Strict production secret & PostgreSQL validation
│   │   ├── controllers/                          # auth, bid, tender, project, milestone, payment, public, audit, document, superAdmin
│   │   ├── db/
│   │   │   ├── prisma.ts                         # Store selector & resilient in-memory test store
│   │   │   ├── prismaStore.ts                    # Serializable PostgreSQL Prisma persistence
│   │   │   └── seedData.ts
│   │   ├── middleware/                           # auth, rbac, validate, errorHandler
│   │   ├── routes/                               # Mounted under /api/v1/*
│   │   └── services/
│   │       ├── auditService.ts
│   │       ├── blockchainIndexer.ts              # Incremental Sepolia Tender event synchronization
│   │       ├── blockchainSyncService.ts          # Receipt, event & EIP-7702 Delegation verification
│   │       ├── governanceHelpers.ts
│   │       ├── governanceStoreLogic.ts
│   │       ├── milestoneFormatter.ts
│   │       └── superAdminBootstrap.ts
│   └── test/backend.test.ts                      # 49 integration & security tests
│
├── packages/
│   ├── contracts/                                # Solidity contracts & Hardhat tooling (@tendertrace/contracts)
│   │   ├── contracts/
│   │   │   ├── TenderManagement.sol
│   │   │   ├── BiddingSystem.sol
│   │   │   ├── MilestoneManagement.sol
│   │   │   └── FundManagement.sol
│   │   ├── deployments/sepolia/contractsDeployment.json
│   │   ├── hardhat.config.ts
│   │   ├── package.json
│   │   ├── scripts/
│   │   │   ├── deploy.ts
│   │   │   ├── deploymentRecovery.ts             # Crash-safe signed tx checkpoint engine
│   │   │   ├── estimateGas.ts
│   │   │   ├── preflight.ts
│   │   │   └── rpcUtils.ts
│   │   └── test/
│   │       ├── TenderTrace.test.ts               # 27 contract & integration tests
│   │       └── DeploymentRecovery.test.ts        # 22 crash/FORCE_REDEPLOY recovery tests
│   └── shared/                                   # Shared TypeScript package (@tendertrace/shared)
│       ├── package.json
│       └── src/index.ts
│
├── scripts/demo-e2e.ts                           # End-to-end API workflow verification script
└── *.md                                          # Detailed architecture, schema, API, security & test docs
```

---

## 🗄 Database Architecture

TenderTrace uses **PostgreSQL** via **Prisma ORM** ([`backend/prisma/schema.prisma`](backend/prisma/schema.prisma)) with 18 relational models.

### Core Design Principles
- **Primary Keys:** UUID strings (`@id @default(uuid())`) across all entities.
- **Integer Paise Monetary Precision:** Budgets, bid amounts, milestone allocations, and disbursements are stored strictly as `BigInt` paise (`1 INR = 100 paise`) — avoiding IEEE-754 floating-point rounding drift.
- **Chain & Contract Scoped On-Chain IDs:** On-chain counters start at `1` per contract deployment. `Tender`, `Project`, `Milestone`, and `Payment` enforce composite unique constraints `@@unique([chainId, contractAddress, onChain*Id])` so Sepolia (`11155111`) IDs never collide with legacy pre-deployment or local records.
- **Bid Confidentiality & Uniqueness:** `Bid` enforces `@@unique([tenderId, contractorId])` (one commitment per contractor per tender) and stores `commitmentHash`, `commitmentVersion`, and `status` while keeping `bidAmountPaise` and `nonce` `null` until reveal.
- **Atomic Financial Locking & Auditability:** `Payment` enforces one record per milestone (`milestoneId @unique`), distinct `firstApproverId` and `approvedById` foreign keys, and `BlockchainTransaction` enforces `@unique` on `txHash` to block transaction replay.

### Entity Relationship Diagram

```mermaid
erDiagram
    Department ||--o{ User : "employs"
    Department ||--o{ Tender : "publishes"
    Department ||--o{ Project : "manages"
    Contractor ||--|| User : "linked_account"
    Contractor ||--o{ Bid : "submits"
    Contractor ||--o{ TenderAward : "wins"
    Contractor ||--o{ Project : "executes"
    Tender ||--o{ Bid : "receives"
    Tender ||--o| TenderAward : "grants"
    Tender ||--o| Project : "creates"
    Tender ||--o{ TenderReview : "governance_history"
    Tender ||--o{ BlockchainTransaction : "anchors"
    Project ||--o{ Milestone : "tracks"
    Project ||--o{ Payment : "funds"
    Project ||--o{ Complaint : "receives"
    Milestone ||--o{ MilestoneEvidence : "attaches"
    Milestone ||--o| Payment : "settles"
    Milestone ||--o{ Approval : "records"
    Payment ||--o{ Approval : "dual_signs"
    User ||--o{ AuditLog : "writes"
    User ||--o{ Notification : "receives"
```

---

## ⛓ Smart Contract Architecture

TenderTrace deploys four modular Solidity `0.8.24` contracts using OpenZeppelin `AccessControl`, `ReentrancyGuard`, and `Pausable` on **Ethereum Sepolia (Chain ID `11155111`)**.

| Contract | Responsibilities | Key Functions | Core Events |
|---|---|---|---|
| `TenderManagement.sol` | Tender lifecycle, deadlines, award recording & emergency pause | `createTender`, `publishTender`, `closeTender`, `recordAward`, `cancelTender`, `getTender` | `TenderCreated`, `TenderPublished`, `TenderClosed`, `TenderAwarded`, `TenderCancelled` |
| `BiddingSystem.sol` | Contractor registry, blacklisting & V2 commit-reveal sealed bidding | `registerContractor`, `setContractorBlacklist`, `computeCommitmentV2`, `submitBidCommitment`, `revealBid`, `evaluateBid` | `ContractorRegistered`, `ContractorBlacklisted`, `BidCommitmentSubmitted`, `BidRevealed`, `BidStatusUpdated` |
| `MilestoneManagement.sol` | Milestone definitions, evidence SHA-256 hashes, Engineer verification & Officer approval | `createMilestone`, `submitEvidenceHash`, `verifyMilestone`, `approveMilestone`, `rejectMilestone`, `markMilestoneSettled` | `MilestoneCreated`, `EvidenceSubmitted`, `MilestoneInspected`, `MilestoneApproved`, `MilestoneRejected`, `MilestoneSettled` |
| `FundManagement.sol` | Project budget ceilings, duplicate-guarded payment requests, dual Finance approval & UTR confirmation | `allocateBudget`, `requestPayment`, `approvePayment`, `confirmPaymentSettlement`, `rejectPayment`, `getRemainingBudget` | `BudgetAllocated`, `PaymentRequested`, `PaymentFirstApproval`, `PaymentApproved`, `PaymentSettlementConfirmed`, `PaymentRejected` |

### Deployed Sepolia Contracts (Chain ID `11155111`)

Verified from [`contractsDeployment.json`](packages/contracts/deployments/sepolia/contractsDeployment.json) (synchronized identically in [`backend/src/config/contractsDeployment.json`](backend/src/config/contractsDeployment.json) and [`frontend/src/config/contractsDeployment.json`](frontend/src/config/contractsDeployment.json)):

| Contract | Sepolia Address | Deployment Block | Deployment Transaction | Sepolia Etherscan |
|---|---|---|---|---|
| `TenderManagement` | `0x67F97d7F5751dAAb663eaA187aeAFBA7D2ADB653` | `12283385` | [`0x756b...aaee`](https://sepolia.etherscan.io/tx/0x756bafa8d84273a3b71f51a84c7186090b2bd2bf9f71edaaeda8e1f47888aaee) | [Inspect Contract](https://sepolia.etherscan.io/address/0x67F97d7F5751dAAb663eaA187aeAFBA7D2ADB653) |
| `BiddingSystem` | `0x742A6fd2979d193dF4dc74b9688b875AD49d3B39` | `12283387` | [`0x8777...1690`](https://sepolia.etherscan.io/tx/0x87778c2009ad0b9b4d3cf4e5ee60fead72a9c3eeda6fe195c0713d348ce71690) | [Inspect Contract](https://sepolia.etherscan.io/address/0x742A6fd2979d193dF4dc74b9688b875AD49d3B39) |
| `MilestoneManagement` | `0x70d97c09F3527d9853318cD16E37E2E2e7d0C8bC` | `12283389` | [`0xee80...b74c`](https://sepolia.etherscan.io/tx/0xee8092445e68a8cb3f89b375938907deb1fafb8818d2e5eeffa93df64532b74c) | [Inspect Contract](https://sepolia.etherscan.io/address/0x70d97c09F3527d9853318cD16E37E2E2e7d0C8bC) |
| `FundManagement` | `0x9b051130A43850B9E9e5d239cDbCa0c01D0Bac9a` | `12283391` | [`0xa2a4...f252`](https://sepolia.etherscan.io/tx/0xa2a45052cddf0562e6ff76a3e9a73a2da2942c66206aef9ff0fd30fc9500f252) | [Inspect Contract](https://sepolia.etherscan.io/address/0x9b051130A43850B9E9e5d239cDbCa0c01D0Bac9a) |

### Key On-Chain & Verification Safeguards
- **Sealed Bid Domain Separation:** `BiddingSystem.computeCommitmentV2` hashes `keccak256("TENDERTRACE_BID_V2")`, `block.chainid`, `address(this)`, `tenderId`, `msg.sender`, `amountPaise`, and `nonce`, eliminating bid copying and replay across contracts/chains.
- **Duplicate Payment Guard & Rejection Reset:** `FundManagement.requestPayment` enforces `milestoneToPayment[milestoneId] == 0` and clears `milestoneToPayment` only inside `rejectPayment`.
- **Dual-Control Finance Threshold:** `FundManagement.approvePayment` blocks `contractor` and `requestedBy`, prevents a wallet from signing twice (`hasApprovedPayment`), transitions to `PARTIALLY_APPROVED` at count `1`, and reaches `APPROVED` only when a distinct second `FINANCE_OFFICER_ROLE` wallet signs (`approvalCount == 2`).
- **EIP-7702 Support:** `BlockchainSyncService` validates both direct EOA contract calls and genuine EIP-7702 `0xef0100`-delegated smart-account executions targeting the exact deployed contract address (`MilestoneManagement`, `FundManagement`).

---

## 🛡 Role-Based Access Control

Authorization is enforced consistently across React route guards, Express `requireRoles(...)` + `requireVerifiedWallet` middleware, and Solidity `AccessControl` modifiers. **Root Admin has zero operational approval roles on-chain.**

| Role | Permitted Actions | Explicitly Prohibited Actions |
|---|---|---|
| **Super Admin (`SUPER_ADMIN`)** | Access standalone `admin/` portal (`harshavardhanthite1011@gmail.com` only); review, approve, reject, suspend, flag, or archive tenders; inspect masked PostgreSQL tables; export CSVs; suspend non-admin users | Operational bidding, inspecting milestones, approving payments, or registering via public signup |
| **Government Admin (`ADMIN_ROLE`)** | Register/blacklist contractors on `BiddingSystem`, verify contractor accounts, allocate project budgets on `FundManagement.allocateBudget`, cancel/pause tenders in governance emergencies | Creating/publishing/awarding tenders, inspecting milestones, approving milestones, or approving/settling payments |
| **Department Officer (`DEPARTMENT_OFFICER_ROLE`)** | Draft, publish, close (`closeTender`), evaluate & award tenders; initialize project milestones; grant final approval/rejection (`approveMilestone`) on engineer-inspected milestones | Self-approving uninspected milestones, inspecting as Engineer, allocating budgets, or approving/settling payments |
| **Contractor** | View eligible published tenders, submit & reveal V2 sealed bids, upload SHA-256 milestone completion evidence, request payment on `APPROVED` milestones once project budget is allocated | Publishing/awarding tenders, inspecting/approving milestones, or approving/settling own payments |
| **Engineer (`ENGINEER_ROLE`)** | Inspect submitted milestone evidence on `MilestoneManagement.verifyMilestone` and record pass/fail inspection remarks | Final officer milestone approval, tender creation/award, or payment authorization |
| **Finance Officer 1 (`FINANCE_OFFICER_ROLE`)** | View project-isolated milestones & disbursement summaries; cast **1st** independent approval (`1/2`, `PARTIALLY_APPROVED`); record external UTR settlement once `APPROVED` | Signing the 2nd co-approval on the same payment, settling before `approvalCount == 2`, or approving own requests |
| **Finance Officer 2 (`FINANCE_OFFICER_ROLE`)** | Cast **2nd** distinct co-approval (`2/2`, `APPROVED`); reject invalid payment claims (`rejectPayment`); record confirmed UTR bank settlement (`SETTLED`) | Signing twice on one payment or bypassing distinct-signer checks |
| **Auditor** | Read audit logs, view flagged suspicious activities, inspect cross-contract discrepancies, and audit financial ledgers | Mutating tenders, bids, milestones, or payments |
| **Public Citizen (`PUBLIC`)** | Browse transparency overview, tenders, contract progress, settled payment totals, verify Sepolia `txHash` receipts, and submit project complaints without a wallet | Viewing private unrevealed bid amounts/nonces or invoking authenticated operational endpoints |

---

## 🔄 Procurement Workflow

```mermaid
flowchart TD
    A["1. Tender Creation (Department Officer)"] --> B["2. Tender Publication (On-Chain Bid Window UTC)"]
    B --> C["3. V2 Sealed Bid Commitment (Registered Contractors)"]
    C --> D["4. Bidding Closure (On-Chain Deadline / closeTender)"]
    D --> E["5. Sealed Bid Reveal (Preimage Verified on BiddingSystem)"]
    E --> F["6. Bid Evaluation"]
    F --> G["7. Contract Award & Project Creation"]
    G --> H["8. Budget Allocation (Government Admin -> FundManagement)"]
    H --> I["9. Milestone Initialization (Department Officer -> MilestoneManagement)"]
    I --> J["10. Contractor Evidence Submission (SHA-256 Proof)"]
    J --> K["11. Physical Inspection (Quality Engineer)"]
    K -->|"Inspection Passed"| L["12. Department Officer Milestone Approval"]
    K -->|"Inspection Failed"| J
    L --> M["13. Contractor Requests Payment (Duplicate Guarded)"]
    M --> N["14. Finance Officer 1 Signs Approval (1/2 PARTIALLY_APPROVED)"]
    N --> O["15. Distinct Finance Officer 2 Co-Signs (2/2 APPROVED)"]
    O --> P["16. External Bank INR Transfer & UTR Settlement (SETTLED -> Public Verification)"]
```

---

## 💻 Local Installation

### Prerequisites
- **Node.js** `>= 20` and **npm** `>= 10`
- **PostgreSQL** `>= 14`
- **MetaMask** browser extension configured for **Ethereum Sepolia (Chain ID `11155111`)**
- An authenticated **Sepolia RPC URL** (e.g., Alchemy or Infura)

### 1. Clone and Install Dependencies

```bash
git clone https://github.com/harshavardhanthite1011-png/TENDER-TRACE-BLOCKCHAIN-POWERED-PUBLIC-PROCUREMENT-TRANSPARENCY-PLATFORM.git
cd TENDER-TRACE-BLOCKCHAIN-POWERED-PUBLIC-PROCUREMENT-TRANSPARENCY-PLATFORM
npm install
```

### 2. Configure Environment Variables

```bash
cp .env.example .env
```

Edit `.env` locally with placeholders replaced (**never commit `.env` or real keys**):

```env
PORT=5000
NODE_ENV=development
FRONTEND_URL=http://localhost:5173
ADMIN_URL=http://localhost:5174

DATABASE_URL=postgresql://USER:PASSWORD@localhost:5432/tendertrace?schema=public
JWT_ACCESS_SECRET=REPLACE_WITH_32_PLUS_CHAR_RANDOM_SECRET
JWT_REFRESH_SECRET=REPLACE_WITH_DISTINCT_32_PLUS_CHAR_RANDOM_SECRET

HARDHAT_NETWORK=sepolia
SEPOLIA_RPC_URL=https://eth-sepolia.g.alchemy.com/v2/YOUR_API_KEY
SUPER_ADMIN_EMAIL=harshavardhanthite1011@gmail.com
SUPER_ADMIN_PASSWORD_HASH=GENERATE_WITH_SUPERADMIN_SETUP
```

### 3. Build Shared Package, Migrate PostgreSQL & Bootstrap Super Admin

```bash
npm run build --workspace=@tendertrace/shared
npm run db:generate
npm run db:migrate --workspace=@tendertrace/backend   # or: npm run db:migrate:deploy --workspace=@tendertrace/backend
npm run db:seed

# Interactive hidden-input setup for the single designated SUPER_ADMIN account:
cd backend && npm run superadmin:setup
```

### 4. Start Local Development

Run all three applications concurrently from the repository root:

```bash
npm run dev
```

Or launch each application independently:

```bash
# Terminal 1 — Express Backend API (http://localhost:5000/api/v1)
cd backend && npm run dev

# Terminal 2 — User & Role Frontend (http://localhost:5173)
cd frontend && npm run dev

# Terminal 3 — Standalone Super Admin Portal (http://localhost:5174)
cd admin && npm run dev
```

---

## 📡 API Overview

All REST endpoints are mounted under `/api/v1` (with `/health` at root) via [`backend/src/routes/index.ts`](backend/src/routes/index.ts). Protected endpoints expect `Authorization: Bearer <accessToken>` JWT tokens and validate request bodies with Zod.

| Route Prefix | Controller Module | Scope |
|---|---|---|
| `/api/v1/auth` | `AuthController` | Login (rate-limited), register (operational roles blocked), refresh token, `/me`, notifications, wallet linking |
| `/api/v1/public` | `PublicController` | Wallet-free platform overview, public tenders, public projects, milestone tracking, `verify-transaction/:txHash`, citizen complaints |
| `/api/v1/tenders` | `TenderController` & `BidController` | Tender CRUD/publish/close/award, `closure-status`, contractor eligibility, sealed V2 bid commit & reveal |
| `/api/v1/projects` | `ProjectController` | Project listing/details, on-chain `allocate-budget`, milestone initialization & reconciliation (`/milestones/sync`) |
| `/api/v1/milestones` | `MilestoneController` | Evidence submission, Engineer inspection, Department Officer approval/rejection |
| `/api/v1/payments` | `PaymentController` | Project-isolated payment listing, milestone `/on-chain-status` check, idempotent `/reconcile`, payment request, dual approvals, UTR settlement, `/projects/:id/summary` |
| `/api/v1/documents` | `DocumentController` | Multipart file upload (`/upload`), SHA-256 checksum comparison (`/verify-hash`, `/verify-file`) |
| `/api/v1/audits` | `AuditController` | Immutable audit log feed & anomaly alerts for Auditors/Admins |
| `/api/v1/super-admin` | `SuperAdminController` | Strict `SUPER_ADMIN`-only governance review, archival, database browser, CSV exports & user controls |

Verified example public checks:

```bash
curl http://localhost:5000/health
curl http://localhost:5000/api/v1/public/overview
```

Full request/response contracts are documented in [`API_DOCUMENTATION.md`](API_DOCUMENTATION.md).

---

## 🧪 Testing and Quality Assurance

All workspace suites were verified locally prior to publishing this documentation:

| Check | Command | Observed Result | Scope / Notes |
|---|---|---|---|
| **Smart Contracts & Recovery** | `npm run contracts:test` | **49 / 49 passed** | Hardhat ephemeral EVM: `TenderTrace.test.ts` (27) + `DeploymentRecovery.test.ts` (22) |
| **Backend Integration & Security** | `npm test --workspace=@tendertrace/backend` | **49 / 49 passed** | Express API, RBAC parity, dual finance approval, Super Admin, EIP-7702 & payment reconciliation |
| **Frontend Validation & Finance** | `npm test --workspace=@tendertrace/frontend` | **14 / 14 passed** | `tsc --noEmit` + Jest suites (`contractValidation.test.ts` 10, `financeDashboard.test.ts` 4) |
| **Admin Portal Typecheck** | `npm run typecheck --workspace=@tendertrace/admin` | **Passed (0 errors)** | `tsc --noEmit` static verification |
| **Prisma Schema Validation** | `cd backend && npx prisma validate` | **Valid** | Checks relational schema integrity |
| **Full Monorepo Build** | `npm run build` | **Passed** | Builds `shared`, `frontend`, `backend`, `admin`, and compiles `contracts` |

---

## 🚀 Deployment

- **Live Frontend URL:** [https://tender-trace-blockchain-powered-pub.vercel.app/](https://tender-trace-blockchain-powered-pub.vercel.app/)
- **Deployment Architecture:** The monorepo is structured with independent Vercel configuration files for three separate deployments:
  - [`frontend/vercel.json`](frontend/vercel.json) — Vite React frontend (`VITE_API_URL`, `VITE_ADMIN_URL`)
  - [`admin/vercel.json`](admin/vercel.json) — Standalone Super Admin Vite app (`VITE_API_URL`, `VITE_PUBLIC_PORTAL_URL`)
  - [`backend/vercel.json`](backend/vercel.json) + [`backend/api/index.ts`](backend/api/index.ts) — Serverless Express adapter (`DATABASE_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `SEPOLIA_RPC_URL`, `FRONTEND_URL`, `ADMIN_URL`, `CORS_ALLOWED_ORIGINS`, `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_PASSWORD_HASH`)

> **Important Deployment Disclosure:** While the live frontend is accessible via Vercel, full production operation of `backend/`, `admin/`, and persistent PostgreSQL depends on provisioning a **hosted production PostgreSQL instance** (local `localhost:5432` cannot be reached from serverless functions) and setting all required production secrets on Vercel. Additionally, the Express backend falls back to ephemeral `/tmp/tendertrace-uploads` when running in read-only serverless environments unless external object storage is configured.

See [`DEPLOYMENT_GUIDE.md`](DEPLOYMENT_GUIDE.md) for the complete deployment checklist.

---

## 🔒 Security and Limitations

### Implemented Controls
- **No Secrets Committed:** `.env` and `backend/.env` are excluded via [`.gitignore`](.gitignore); `.env.example` contains placeholder values only.
- **Production Boot Fail-Safe:** `validateProductionConfig` blocks startup in `NODE_ENV=production` if `DATABASE_URL` is missing or `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` are under 32 chars, equal, or placeholder values.
- **Signed Transaction Receipt Verification:** Backend sync routes validate live Sepolia receipts, chain ID `11155111`, event arguments, destination addresses (and EIP-7702 inner call targets), and block `txHash` replay via `BlockchainTransaction`.
- **Single Fixed Super Admin & Rate Limiting:** Public registration rejects operational and administrative roles; Super Admin login routes are rate-limited (`loginRateLimiter`) and `SUPER_ADMIN` accounts cannot be created publicly.

### Known Prototype Limitations
- **Testnet Only:** Operates exclusively on **Ethereum Sepolia**; transactions require Sepolia test ETH for gas.
- **External INR Settlement:** Real banking transfers are simulated/recorded externally via UTR reference strings; no direct banking API/RTGS integration exists.
- **Serverless File Uploads:** Local disk storage (`./uploads`) on traditional hosts vs ephemeral `/tmp` in Vercel serverless functions is intended for prototype SHA-256 verification rather than long-term decentralized archiving (e.g., IPFS/S3).
- **Identity Provider:** Authentication relies on bcrypt + JWT + verified MetaMask wallet addresses rather than government PKI / e-Sign.

---

## 🖼 Screenshots and Demonstration

No pre-captured screenshot image files are currently stored in the repository (all UI workflows run live when launched locally or connected to a deployed backend).

To add presentation screenshots cleanly:
1. Start the local stack (`npm run dev`) or open your deployed instance.
2. Capture key views (`LandingPage`, `PublicTransparencyPage`, `GovernmentDashboard`, `ContractorDashboard`, `EngineerDashboard`, `FinanceDashboard`, `SuperAdminPortalPage`).
3. Save them under `docs/screenshots/` and embed them here with verified relative links.

---

## 📚 Documentation Navigation

| Document | Focus Area |
|---|---|
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | System design, layering, and trust boundaries |
| [`DATABASE_SCHEMA.md`](DATABASE_SCHEMA.md) | PostgreSQL + Prisma models, constraints, and relations |
| [`API_DOCUMENTATION.md`](API_DOCUMENTATION.md) | Complete REST API endpoint specifications |
| [`DEPLOYMENT_GUIDE.md`](DEPLOYMENT_GUIDE.md) | Sepolia deployment, recovery tooling, and Vercel setup |
| [`SECURITY_CHECKLIST.md`](SECURITY_CHECKLIST.md) | Separation-of-duties and cryptographic audit checklist |
| [`TEST_REPORT.md`](TEST_REPORT.md) | Historical verification snapshot & test matrix |
| [`PHASE_STATUS.md`](PHASE_STATUS.md) | Milestone & project phase tracking |
| [`TODO.md`](TODO.md) | Future enhancements and backlog |
