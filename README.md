# TenderTrace 🏛️
> **"Every Tender. Every Milestone. Every Rupee. Traceable."**

TenderTrace is a blockchain-powered public procurement transparency and accountability platform designed to make government tenders, contractor selection, project execution, milestone approvals, and financial disbursement records easier to track, verify, and audit.

---

## 🌟 Key Capabilities

1. **Tamper-Evident Blockchain Records**: Smart contracts record critical milestones, tender publication, contractor awards, and verified payment settlements on Ethereum Sepolia / Hardhat network.
2. **Citizen-First Transparency**: Public dashboard accessible without any Web3 wallet or technical knowledge to search projects, inspect milestones, and verify cryptographic receipts.
3. **Multi-Role Governance**: Tailored, role-based workflows for:
   - **Government Admin & Department Officers**: Tender lifecycle, bid evaluation, award, and milestone assignment.
   - **Contractors**: Profile management, sealed bidding, milestone completion evidence submission.
   - **Engineers / Inspectors**: Physical work inspection, evidence verification, and structured accept/reject reports.
   - **Finance Officers**: Payment request validation, dual approval, and external INR settlement confirmation recording.
   - **Auditors**: Forensic spending analysis, discrepancy detection, and automated audit report generation.
   - **Public**: Real-time project tracking, expenditure metrics, and blockchain hash verification.
4. **Strict Financial Integrity**:
   - Stored in integer paise (1 INR = 100 paise) preventing floating-point imprecision.
   - Real INR payments remain through authorised banking systems (no speculative cryptocurrency).
   - Testnet ETH used strictly for smart contract gas.
   - Clear lifecycle distinction: `REQUESTED` ➔ `APPROVED` ➔ `SETTLED`.

---

## 🏗️ Technology Architecture

- **Frontend**: React 18, Vite, TypeScript, Tailwind CSS, Lucide Icons, React Hook Form, Zod, ethers.js v6.
- **Backend**: Node.js, Express.js, TypeScript, Prisma ORM, JWT authentication, centralized error handling.
- **Database**: PostgreSQL with Prisma ORM, relational models, constraints, and audit trails.
- **Blockchain**: Solidity 0.8.24, Hardhat, OpenZeppelin Contracts, ethers.js v6.
- **Storage**: Off-chain document storage with on-chain cryptographic SHA-256 / IPFS hash verification.

---

## 🚀 Quick Start Guide

### Prerequisites
- Node.js >= 20.x
- npm >= 10.x
- PostgreSQL database

### Installation & Running Locally
```bash
# Install root and workspace dependencies
npm install

# Setup environment variables
cp .env.example .env

# Run database migrations and seed data
npm run db:migrate
npm run db:seed

# Compile and test smart contracts
npm run contracts:test

# Start backend & frontend in development mode
npm run dev
```

---

## 📜 Documentation Index
- [Architecture & Design](ARCHITECTURE.md)
- [Database Schema & ERD](DATABASE_SCHEMA.md)
- [API Documentation](API_DOCUMENTATION.md)
- [Phase Status & Roadmap](PHASE_STATUS.md)
- [Security Checklist](SECURITY_CHECKLIST.md)
- [Test Report](TEST_REPORT.md)
- [Deployment Guide](DEPLOYMENT_GUIDE.md)
- [Task Tracker](TODO.md)
