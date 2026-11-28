# ARCHITECTURE.md – TenderTrace System Architecture

## 1. System Overview

TenderTrace implements a hybrid architecture combining an off-chain relational database (PostgreSQL with Prisma ORM) for high-performance querying, search, and document management, with an on-chain smart contract layer (Ethereum Sepolia / Hardhat) for tamper-evident provenance, verifiable commitments, milestone approvals, and financial settlement records.

```mermaid
flowchart TD
    subgraph Client["Client Tier (React 18 + Vite + TypeScript)"]
        Landing["Public Landing & Transparency Portal\n(Zero Wallet Required)"]
        Dashboards["Role-Based Dashboards\n(Gov, Contractor, Engineer, Finance, Auditor)"]
        Web3["Ethers.js v6 + MetaMask Integration"]
    end

    subgraph Backend["API & Service Tier (Node.js + Express + TypeScript)"]
        AuthService["Auth & RBAC Service (JWT + EIP-712 Wallet Signatures)"]
        TenderService["Tender & Bid Evaluation Service"]
        MilestoneService["Milestone & Evidence Service"]
        FundService["Fund Management & Settlement Tracker"]
        SyncWorker["Blockchain Event Synchronizer & Verifier"]
        DocManager["Document Store & SHA-256 Hasher"]
    end

    subgraph Data["Persistence Tier"]
        Postgres[(PostgreSQL via Prisma ORM)]
        DocStore[(Off-Chain Document Storage)]
    end

    subgraph Blockchain["Decentralized Ledger Tier (Ethereum / Sepolia)"]
        TM[TenderManagement.sol]
        BS[BiddingSystem.sol - Commit & Reveal]
        MM[MilestoneManagement.sol]
        FM[FundManagement.sol]
    end

    Landing -->|REST API| Backend
    Dashboards -->|REST API| Backend
    Dashboards -->|Direct Smart Contract Read/Write| Web3
    Web3 -->|RPC / Transactions| Blockchain
    Backend -->|Prisma Queries| Postgres
    Backend -->|Read / Write| DocStore
    SyncWorker -->|Listen & Verify Receipts| Blockchain
    SyncWorker -->|Synchronize State| Postgres
```

---

## 2. Architectural Layers

### 2.1 Presentation Layer (Frontend)
- **Framework**: React 18 with Vite and TypeScript.
- **Styling**: Tailwind CSS adhering to the government enterprise aesthetic (Navy `#0F172A`/`#1E3A8A`, Slate `#F8FAFC`, Teal/Emerald `#0D9488`).
- **State & Forms**: React Hook Form with Zod schemas for client-side validation.
- **Web3 Connectivity**: ethers.js v6 with MetaMask provider. Citizens can browse all public project data with **zero wallet interaction required**.
- **Localization**: Indian Rupee currency formatting (`₹50,00,000`), Indian numbering system, and IST date formatting.

### 2.2 Application & Business Logic Layer (Backend)
- **Framework**: Express.js with TypeScript in a clean architecture (Routes ➔ Controllers ➔ Services ➔ Repositories).
- **Security**: Helmet, CORS, express-rate-limit, JWT tokens (short-lived access + secure refresh), input sanitization.
- **Database Access**: Prisma ORM with explicit transaction boundaries (`prisma.$transaction`) for atomic state updates.
- **Event Synchronization Worker**: Listens to smart contract events, confirms transaction receipts before updating database states, ensuring zero discrepancy between on-chain truth and database views.

### 2.3 Blockchain & Smart Contract Layer
- **Language**: Solidity `^0.8.24` with OpenZeppelin `AccessControl`, `ReentrancyGuard`, and `Pausable`.
- **Contracts**:
  1. `TenderManagement.sol`: Tender creation, publishing, closing, and award records.
  2. `BiddingSystem.sol`: Cryptographic commit-and-reveal sealed bidding (`keccak256(bidAmount, nonce)`) protecting bid confidentiality prior to tender deadline.
  3. `MilestoneManagement.sol`: Milestone definition, SHA-256 evidence anchoring, dual approval (Engineer inspection + Department signoff).
  4. `FundManagement.sol`: Budget allocation guardrails, payment request lifecycle, multi-signature/dual finance signoff, external bank settlement reference recording.
- **Financial Rule**: No native cryptocurrency token or arbitrary coin. All values track real-world INR amounts in paise (1 INR = 100 paise). Sepolia ETH is used strictly to pay transaction gas fees.

### 2.4 Document Management & Cryptographic Hashing
- Documents (RFP specifications, bidder technical proposals, geo-tagged site inspection photos, settlement receipts) are stored off-chain.
- SHA-256 cryptographic checksums are computed upon upload and committed to smart contracts.
- Any citizen or auditor can verify file integrity in real-time by comparing the recomputed file hash against the blockchain immutable anchor.
