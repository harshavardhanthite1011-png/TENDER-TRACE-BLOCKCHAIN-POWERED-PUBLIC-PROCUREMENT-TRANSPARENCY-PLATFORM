# DEPLOYMENT_GUIDE.md – TenderTrace Deployment Guide

## 1. System Requirements
- Node.js >= 20.0.0
- npm >= 10.0.0
- PostgreSQL >= 15.0
- Ethereum Sepolia RPC endpoint (Alchemy / Infura / Public RPC)
- MetaMask or compatible Web3 wallet

---

## 2. Environment Variables Configuration

Create `.env` in the root and respective packages:

```env
# Backend & General
NODE_ENV=development
PORT=5000
FRONTEND_URL=http://localhost:5173
ADMIN_URL=http://localhost:5174
JWT_ACCESS_SECRET=your_jwt_access_secret_min_32_chars
JWT_REFRESH_SECRET=your_jwt_refresh_secret_min_32_chars
JWT_ACCESS_EXPIRY=15m
JWT_REFRESH_EXPIRY=7d

# Database (PostgreSQL)
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/tendertrace?schema=public

# Blockchain (Sepolia / Local Hardhat)
HARDHAT_NETWORK=hardhat
SEPOLIA_RPC_URL=https://eth-sepolia.g.alchemy.com/v2/your_alchemy_key
DEPLOYER_PRIVATE_KEY=your_testnet_private_key_without_0x
TENDER_MANAGEMENT_ADDRESS=
BIDDING_SYSTEM_ADDRESS=
MILESTONE_MANAGEMENT_ADDRESS=
FUND_MANAGEMENT_ADDRESS=

# Document Storage
UPLOAD_DIR=./uploads
MAX_FILE_SIZE_MB=10
```

---

## 3. Local Development Steps

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Initialize Database**:
   ```bash
   npm run db:migrate
   npm run db:seed
   ```

3. **Deploy Smart Contracts to Local Hardhat Node**:
   ```bash
   npm run contracts:node # Terminal 1
   npm run contracts:deploy:local # Terminal 2
   ```

4. **Start Application**:
   ```bash
   npm run dev
   ```

---

## 4. Sepolia Testnet Deployment (Pre-Deployment Safe Recovery Flow)

> Note: The local verification environment runs exclusively on Hardhat Local (`chainId 31337`). Sepolia remains undeployed until explicitly authorized.

1. Ensure `SEPOLIA_RPC_URL` and 5 distinct role-holder addresses (`ROOT_ADMIN_ADDRESS`, `DEPARTMENT_OFFICER_ADDRESS`, `ENGINEER_ADDRESS`, `FINANCE_OFFICER_ADDRESS`, `FINANCE_APPROVER_2_ADDRESS`) plus a funded testnet `DEPLOYER_PRIVATE_KEY` are configured in `.env`.
2. Run read-only preflight validation and gas estimation first:
   ```bash
   npm run contracts:preflight:sepolia
   ```
3. Run checkpointed deployment:
   ```bash
   npm run contracts:deploy:sepolia
   ```
4. Exported deployment artifacts and ABIs are written automatically to `backend/src/config/contractsDeployment.json` and `frontend/src/config/contractsDeployment.json`.
