# SECURITY_CHECKLIST.md – TenderTrace Security Architecture

## 1. Authentication & Access Control
- [x] Passwords hashed using `bcrypt` (10-12 salt rounds)
- [x] JWT tokens using strong secret and standard expiration (15m access, 7d refresh)
- [x] Strict Role-Based Access Control (RBAC) enforced on every API route via `requireRoles` middleware
- [x] Self-escalation to `GOVERNMENT_ADMIN` strictly prohibited via `preventSelfEscalation` middleware
- [x] Public routes clearly segregated and sanitized (no confidential bids, private contractor credentials, or unapproved records)
- [x] Web3 wallet linking validated through cryptographic signature verification (`ethers.verifyMessage`)

## 2. Financial & Data Integrity
- [x] All financial values stored as 64-bit integer paise (1 INR = 100 paise)
- [x] Zero floating-point arithmetic used anywhere in backend or smart contracts
- [x] Multi-approval requirements enforced for critical financial milestones (Engineer Inspection ➔ Officer Approval ➔ Dual Distinct Finance Approval)
- [x] External payment references (NEFT/RTGS/UTR) verified and marked explicitly
- [x] Simulated payments visibly flagged (`isSimulated = true`)
- [x] Budget overrun prevention: smart contracts strictly revert if requested disbursement exceeds allocated project budget

## 3. Smart Contract Security
- [x] OpenZeppelin battle-tested contracts used for AccessControl, ReentrancyGuard, and Pausability
- [x] Sealed-bid V2 domain-bound commitment scheme prevents front-running, cross-chain, and cross-contract replay (`keccak256(TENDERTRACE_BID_V2, chainId, contract, tenderId, bidder, amount, nonce)`)
- [x] Checks-Effects-Interactions pattern followed rigorously
- [x] Zero arbitrary external calls to untrusted addresses
- [x] No native token or arbitrary mintable cryptocurrency logic (Sepolia ETH used strictly for gas)
- [x] Safe math enforced by Solidity 0.8+ default overflow/underflow checks

## 4. API & Infrastructure Security
- [x] Helmet middleware enabled for secure HTTP headers (CSP, HSTS, X-Frame-Options)
- [x] Strict CORS policy configured
- [x] Rate limiting on public and sensitive authentication endpoints
- [x] Input validation using Zod schemas on incoming payloads
- [x] SQL injection prevention via Prisma parameterized queries
- [x] Cryptographic SHA-256 checksums computed and cross-referenced on all uploaded documents
