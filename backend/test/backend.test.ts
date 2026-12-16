import request from 'supertest';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { ethers } from 'ethers';
import { createApp } from '../src/app';
import { config, isConfiguredPostgresUrl, validateProductionConfig } from '../src/config/env';
import * as blockchainConfig from '../src/config/blockchain';
import {
  deploymentData,
  getDeployedContractAddress,
  HARDHAT_LOCAL_DEFAULT_ADDRESSES,
  resolveSepoliaDeploymentRecord,
} from '../src/config/blockchain';
import { createDbStore, dbStore, ResilientDbStore } from '../src/db/prisma';
import { PrismaPersistenceStore } from '../src/db/prismaStore';
import { resolveOnChainId } from '@tendertrace/shared';

const app = createApp();

describe('TenderTrace Backend API Integration Test Suite', () => {
  let adminToken: string;
  let officerToken: string;
  let contractorToken: string;
  let engineerToken: string;
  let financeToken: string;
  let financeToken2: string;

  beforeAll(async () => {
    // 1. Login as Admin
    const adminRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'admin@tendertrace.gov.in', password: 'Password@123' });
    expect(adminRes.status).toBe(200);
    adminToken = adminRes.body.data.tokens.accessToken;

    // 1b. Login as Department Officer
    const officerRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'officer@pwd.gov.in', password: 'Password@123' });
    expect(officerRes.status).toBe(200);
    officerToken = officerRes.body.data.tokens.accessToken;

    // 2. Login as Contractor
    const contractorRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'contact@apexinfra.com', password: 'Password@123' });
    expect(contractorRes.status).toBe(200);
    contractorToken = contractorRes.body.data.tokens.accessToken;

    // 3. Login as Engineer
    const engineerRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'engineer@inspections.gov.in', password: 'Password@123' });
    expect(engineerRes.status).toBe(200);
    engineerToken = engineerRes.body.data.tokens.accessToken;

    // 4. Login as Finance Officer 1 & 2
    const financeRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'finance@treasury.gov.in', password: 'Password@123' });
    expect(financeRes.status).toBe(200);
    financeToken = financeRes.body.data.tokens.accessToken;

    const financeRes2 = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'finance2@treasury.gov.in', password: 'Password@123' });
    expect(financeRes2.status).toBe(200);
    financeToken2 = financeRes2.body.data.tokens.accessToken;
  });

  describe('1. Health & Public Transparency Endpoints', () => {
    it('GET /health - should return UP status', async () => {
      const res = await request(app).get('/health');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('UP');
    });

    it('GET /api/v1/public/overview - should return public platform statistics without auth', async () => {
      const res = await request(app).get('/api/v1/public/overview');
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.totalTenders).toBeGreaterThanOrEqual(1);
      expect(res.body.data.totalBudgetFormatted).toContain('₹');
    });

    it('GET /api/v1/public/tenders - should return public tender list without auth', async () => {
      const res = await request(app).get('/api/v1/public/tenders');
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(Array.isArray(res.body.data)).toBe(true);
    });

    it('GET /api/v1/public/projects/prj-pwd-042 - should return public project view without private bids', async () => {
      const res = await request(app).get('/api/v1/public/projects/prj-pwd-042');
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.title).toContain('Hinjawadi');
      expect(res.body.data.milestones.length).toBe(4);
      expect(res.body.data.settledPayments.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('2. Authentication & RBAC Enforcement', () => {
    it('POST /api/v1/auth/login - should reject invalid password', async () => {
      const res = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'admin@tendertrace.gov.in', password: 'WrongPassword' });
      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
    });

    it('POST /api/v1/tenders - contractor should be forbidden from creating tender', async () => {
      const res = await request(app)
        .post('/api/v1/tenders')
        .set('Authorization', `Bearer ${contractorToken}`)
        .send({
          title: 'Unauthorized Tender',
          estimatedBudgetRupees: 5000000,
          bidClosingDate: new Date(Date.now() + 86400000),
        });
      expect(res.status).toBe(403);
      expect(res.body.error).toContain('Access Denied');
    });

    it('POST /api/v1/tenders - admin should be forbidden (403) and department officer should succeed (201)', async () => {
      const adminRes = await request(app)
        .post('/api/v1/tenders')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          title: 'Admin Operational Bypass Attempt',
          estimatedBudgetRupees: 2500000,
          bidClosingDate: new Date(Date.now() + 86400000 * 14),
        });
      expect(adminRes.status).toBe(403);
      expect(adminRes.body.error).toContain('Access Denied');

      const res = await request(app)
        .post('/api/v1/tenders')
        .set('Authorization', `Bearer ${officerToken}`)
        .send({
          title: 'Bypass Expressway Culvert Widening',
          description: 'Widening of 6 drainage culverts along SH-12.',
          estimatedBudgetRupees: 2500000, // ₹25 Lakhs
          bidClosingDate: new Date(Date.now() + 86400000 * 14),
          category: 'Roads & Highways',
          location: 'Pune',
        });
      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.estimatedBudgetFormatted).toBe('₹25,00,000');
    });
  });

  describe('3. Milestone & Payment Lifecycle Workflow', () => {
    it('POST /api/v1/milestones/ms-002/inspect - engineer should inspect and pass milestone 2', async () => {
      const res = await request(app)
        .post('/api/v1/milestones/ms-002/inspect')
        .set('Authorization', `Bearer ${engineerToken}`)
        .send({
          passed: true,
          remarks: 'Core tests and cross drainage culvert dimensions verified on-site.',
        });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.status).toBe('INSPECTED_PASSED');
    });

    it('POST /api/v1/milestones/ms-002/approve - admin is forbidden (403) and department officer approves milestone 2 (200)', async () => {
      const adminRes = await request(app)
        .post('/api/v1/milestones/ms-002/approve')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ comments: 'Admin bypass attempt' });
      expect(adminRes.status).toBe(403);

      const res = await request(app)
        .post('/api/v1/milestones/ms-002/approve')
        .set('Authorization', `Bearer ${officerToken}`)
        .send({ comments: 'Milestone 2 certified. Forwarded for payment.' });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.milestone.status).toBe('APPROVED');
    });

    it('POST /api/v1/payments/pay-002/settle - finance officer settles payment with external UTR', async () => {
      const res = await request(app)
        .post('/api/v1/payments/pay-002/settle')
        .set('Authorization', `Bearer ${financeToken}`)
        .send({
          externalBankReference: 'RBI-NEFT-20261128-999881',
          isSimulated: true,
        });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.status).toBe('SETTLED');
      expect(res.body.data.externalBankReference).toBe('RBI-NEFT-20261128-999881');
    });

    it('RBAC Separation - engineer cannot approve milestone or authorize/settle payments', async () => {
      const approveMsRes = await request(app)
        .post('/api/v1/milestones/ms-002/approve')
        .set('Authorization', `Bearer ${engineerToken}`)
        .send({ comments: 'Unauthorized self-approval attempt' });
      expect(approveMsRes.status).toBe(403);

      const approvePayRes = await request(app)
        .post('/api/v1/payments/pay-002/approve')
        .set('Authorization', `Bearer ${engineerToken}`)
        .send({ comments: 'Unauthorized finance approval attempt' });
      expect(approvePayRes.status).toBe(403);

      const settlePayRes = await request(app)
        .post('/api/v1/payments/pay-002/settle')
        .set('Authorization', `Bearer ${engineerToken}`)
        .send({ externalBankReference: 'UNAUTH-UTR', isSimulated: true });
      expect(settlePayRes.status).toBe(403);
    });

    it('RBAC Separation - contractor cannot verify milestone or release funds', async () => {
      const inspectRes = await request(app)
        .post('/api/v1/milestones/ms-002/inspect')
        .set('Authorization', `Bearer ${contractorToken}`)
        .send({ passed: true, remarks: 'Contractor trying to inspect own work' });
      expect(inspectRes.status).toBe(403);

      const settleRes = await request(app)
        .post('/api/v1/payments/pay-002/settle')
        .set('Authorization', `Bearer ${contractorToken}`)
        .send({ externalBankReference: 'CONTRACTOR-UTR', isSimulated: true });
      expect(settleRes.status).toBe(403);
    });
  });

  describe('4. Document Hash Verification & Auditor Anomaly Detection', () => {
    it('POST /api/v1/documents/upload - should upload document and compute SHA-256 hash from file bytes', async () => {
      const fileContent = Buffer.from('Official Government Inspection Report - MoRTH Section 305 Road Core Sample');
      const expectedSha256 = crypto.createHash('sha256').update(fileContent).digest('hex');

      const res = await request(app)
        .post('/api/v1/documents/upload')
        .set('Authorization', `Bearer ${engineerToken}`)
        .attach('file', fileContent, 'inspection-core-sample.pdf');

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.sha256Hash).toBe(expectedSha256);
      expect(res.body.data.fileName).toBe('inspection-core-sample.pdf');
    });

    it('POST /api/v1/documents/verify-file - should verify uploaded file against expected hash', async () => {
      const fileContent = Buffer.from('Official Government Inspection Report - MoRTH Section 305 Road Core Sample');
      const expectedSha256 = crypto.createHash('sha256').update(fileContent).digest('hex');

      const res = await request(app)
        .post('/api/v1/documents/verify-file')
        .attach('file', fileContent, 'inspection-core-sample.pdf')
        .field('expectedHash', expectedSha256);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.isMatch).toBe(true);
      expect(res.body.computedHash).toBe(expectedSha256);
    });

    it('POST /api/v1/documents/verify-hash - should confirm matching SHA-256 hash', async () => {
      const hash = 'a591a6d40bf420404a011733cfb7b190d62c65bf0bcda32b57b277d9ad9f146e';
      const res = await request(app)
        .post('/api/v1/documents/verify-hash')
        .send({ expectedHash: hash, providedHash: hash });
      expect(res.status).toBe(200);
      expect(res.body.isMatch).toBe(true);
    });

    it('GET /api/v1/audits/suspicious-activity - auditor should receive forensic alerts', async () => {
      const res = await request(app)
        .get('/api/v1/audits/suspicious-activity')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.overview.totalAllocatedFormatted).toContain('₹');
    });

    it('GET /api/v1/public/verify-transaction - should reject fake or non-existent transaction hashes honestly', async () => {
      const fakeTxHash = '0x0000000000000000000000000000000000000000000000000000000000000000';
      const res = await request(app).get(`/api/v1/public/verify-transaction/${fakeTxHash}`);
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.isValid).toBe(false);
      expect(res.body.data.status).toBe('NOT_FOUND');
      expect(res.body.data.explorerUrl).toBeNull();
    });

    it('GET /api/v1/public/verify-transaction - should reject malformed transaction hashes', async () => {
      const invalidHash = '0x123';
      const res = await request(app).get(`/api/v1/public/verify-transaction/${invalidHash}`);
      expect(res.status).toBe(200);
      expect(res.body.data.isValid).toBe(false);
      expect(res.body.data.status).toBe('NOT_FOUND');
    });

    it('GET /api/v1/tenders/:id/bids - should redact non-accepted competitor bid amounts and secret nonces', async () => {
      const res = await request(app)
        .get('/api/v1/tenders/tender-pwd-089/bids')
        .set('Authorization', `Bearer ${contractorToken}`);
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      const bharatBid = res.body.data.find((b: any) => b.contractorId === 'contractor-bharat-002');
      expect(bharatBid).toBeDefined();
      expect(bharatBid.nonce).toBeUndefined();
      expect(bharatBid.bidAmountFormatted).toBe('Sealed');
      expect(bharatBid.bidAmountPaise).toBeUndefined();
    });

    it('POST /api/v1/milestones/ms-004/approve - should reject approving PENDING milestone skipping engineer inspection', async () => {
      const res = await request(app)
        .post('/api/v1/milestones/ms-004/approve')
        .set('Authorization', `Bearer ${officerToken}`)
        .send({ comments: 'Attempting to bypass engineer inspection' });
      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });
  });

  describe('5. Dual-Approval Sync, Production JWT Hardening & ID Stability', () => {
    it('Dual Finance Approval - 1st yields PARTIALLY_APPROVED, same officer 2nd fails 409, distinct 2nd yields APPROVED', async () => {
      // Inspect & approve ms-003 cleanly first
      const inspectRes = await request(app)
        .post('/api/v1/milestones/ms-003/inspect')
        .set('Authorization', `Bearer ${engineerToken}`)
        .send({ passed: true, remarks: 'Dense Bituminous Macadam core density verified.', isSimulated: true });
      expect(inspectRes.status).toBe(200);

      const officerApproveRes = await request(app)
        .post('/api/v1/milestones/ms-003/approve')
        .set('Authorization', `Bearer ${officerToken}`)
        .send({ comments: 'Milestone 3 approved by PWD executive engineer.', isSimulated: true });
      expect(officerApproveRes.status).toBe(200);

      // Request payment against ms-003
      const payReqRes = await request(app)
        .post('/api/v1/payments/request')
        .set('Authorization', `Bearer ${contractorToken}`)
        .send({ projectId: 'prj-pwd-042', milestoneId: 'ms-003', isSimulated: true });
      expect(payReqRes.status).toBe(201);
      const newPaymentId = payReqRes.body.data.id;
      expect(payReqRes.body.data.status).toBe('REQUESTED');

      // GOVERNMENT_ADMIN cannot approve payments (strict finance-only role separation)
      const adminBypassRes = await request(app)
        .post(`/api/v1/payments/${newPaymentId}/approve`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ isSimulated: true });
      expect(adminBypassRes.status).toBe(403);

      // Non-simulated claim without verified on-chain tx receipt must be rejected
      const fakeOnChainRes = await request(app)
        .post(`/api/v1/payments/${newPaymentId}/approve`)
        .set('Authorization', `Bearer ${financeToken}`)
        .send({
          blockchainTxHash: '0x1111111111111111111111111111111111111111111111111111111111111111',
          isSimulated: false,
        });
      expect(fakeOnChainRes.status).toBe(400);

      // 1st Finance Officer approval -> PARTIALLY_APPROVED
      const firstApproveRes = await request(app)
        .post(`/api/v1/payments/${newPaymentId}/approve`)
        .set('Authorization', `Bearer ${financeToken}`)
        .send({ comments: 'First treasury check cleared.', isSimulated: true });
      expect(firstApproveRes.status).toBe(200);
      expect(firstApproveRes.body.data.status).toBe('PARTIALLY_APPROVED');
      expect(firstApproveRes.body.data.approvalCount).toBe(1);

      // Settling a PARTIALLY_APPROVED payment must fail
      const prematureSettleRes = await request(app)
        .post(`/api/v1/payments/${newPaymentId}/settle`)
        .set('Authorization', `Bearer ${financeToken2}`)
        .send({ externalBankReference: 'PREMATURE-UTR', isSimulated: true });
      expect(prematureSettleRes.status).toBe(400);

      // Duplicate 2nd approval from same Finance Officer -> 409 Conflict
      const duplicateApproveRes = await request(app)
        .post(`/api/v1/payments/${newPaymentId}/approve`)
        .set('Authorization', `Bearer ${financeToken}`)
        .send({ comments: 'Attempting duplicate self-co-sign.', isSimulated: true });
      expect(duplicateApproveRes.status).toBe(409);

      // 2nd distinct Finance Officer co-signs -> APPROVED
      const secondApproveRes = await request(app)
        .post(`/api/v1/payments/${newPaymentId}/approve`)
        .set('Authorization', `Bearer ${financeToken2}`)
        .send({ comments: 'Second distinct finance director sign-off.', isSimulated: true });
      expect(secondApproveRes.status).toBe(200);
      expect(secondApproveRes.body.data.status).toBe('APPROVED');
      expect(secondApproveRes.body.data.approvalCount).toBe(2);
    });

    it('Production Config - rejects missing, short, or fallback JWT secrets when NODE_ENV=production', () => {
      expect(() =>
        validateProductionConfig({ NODE_ENV: 'production' } as NodeJS.ProcessEnv)
      ).toThrow(/SECURITY_CONFIG_ERROR/);

      expect(() =>
        validateProductionConfig({
          NODE_ENV: 'production',
          JWT_ACCESS_SECRET: 'tendertrace_super_secret_access_jwt_key_2026_xyz',
          JWT_REFRESH_SECRET: 'strong_random_refresh_secret_over_32_characters_long_123',
        } as NodeJS.ProcessEnv)
      ).toThrow(/SECURITY_CONFIG_ERROR/);

      expect(() =>
        validateProductionConfig({
          NODE_ENV: 'production',
          JWT_ACCESS_SECRET: 'short_secret',
          JWT_REFRESH_SECRET: 'strong_random_refresh_secret_over_32_characters_long_123',
        } as NodeJS.ProcessEnv)
      ).toThrow(/SECURITY_CONFIG_ERROR/);

      expect(() =>
        validateProductionConfig({
          NODE_ENV: 'production',
          JWT_ACCESS_SECRET: 'prod_access_secret_alpha_9f2a8c1e7b3d4056_secure_key',
          JWT_REFRESH_SECRET: 'prod_refresh_secret_beta_4e8d2f9a1c6b7031_secure_key',
        } as NodeJS.ProcessEnv)
      ).toThrow(/DATABASE_URL/);

      expect(() =>
        validateProductionConfig({
          NODE_ENV: 'production',
          JWT_ACCESS_SECRET: 'same_secret_over_32_characters_long_alpha_beta_gamma_1234',
          JWT_REFRESH_SECRET: 'same_secret_over_32_characters_long_alpha_beta_gamma_1234',
          DATABASE_URL: 'postgresql://postgres:secret@localhost:5432/tendertrace',
        } as NodeJS.ProcessEnv)
      ).toThrow(/distinct/);

      const resolved = validateProductionConfig({
        NODE_ENV: 'production',
        JWT_ACCESS_SECRET: 'prod_access_secret_alpha_9f2a8c1e7b3d4056_secure_key',
        JWT_REFRESH_SECRET: 'prod_refresh_secret_beta_4e8d2f9a1c6b7031_secure_key',
        DATABASE_URL: 'postgresql://postgres:secret@localhost:5432/tendertrace',
      } as NodeJS.ProcessEnv);
      expect(resolved.accessSecret).toContain('prod_access_secret');
      expect(resolved.refreshSecret).toContain('prod_refresh_secret');
      expect(resolved.databaseUrl).toContain('postgresql://');
    });

    it('Deterministic ID Resolver - avoids trailing-5-digit collisions and preserves explicit onChainId', () => {
      const idA = resolveOnChainId('PAY/2026/PWD/00101');
      const idB = resolveOnChainId('PAY/2027/PWD/00101');
      expect(idA).not.toBe(idB);
      expect(Number.isSafeInteger(idA)).toBe(true);
      expect(Number.isSafeInteger(idB)).toBe(true);
      expect(resolveOnChainId('PAY/2026/PWD/00101', 42)).toBe(42);
      expect(resolveOnChainId('PAY/2026/PWD/00101', '108')).toBe(108);
    });

    it('Auth & Role Security - blocks operational self-registration and enforces verified wallet before role assignment', async () => {
      // 1. Public registration attempts for FINANCE_OFFICER, ENGINEER, DEPARTMENT_OFFICER, GOVERNMENT_ADMIN must fail 403
      for (const blockedRole of ['FINANCE_OFFICER', 'ENGINEER', 'DEPARTMENT_OFFICER', 'GOVERNMENT_ADMIN', 'AUDITOR']) {
        const res = await request(app)
          .post('/api/v1/auth/register')
          .send({
            email: `attacker_${blockedRole.toLowerCase()}@example.com`,
            password: 'Password@123',
            fullName: 'Attacker Account',
            role: blockedRole,
          });
        expect(res.status).toBe(403);
      }

      // 2. Public registration succeeds for PUBLIC with walletVerified=false
      const pubEmail = `citizen_reg_${Date.now()}@example.com`;
      const regRes = await request(app)
        .post('/api/v1/auth/register')
        .send({
          email: pubEmail,
          password: 'Password@123',
          fullName: 'Registered Citizen',
          role: 'PUBLIC',
        });
      expect(regRes.status).toBe(201);
      expect(regRes.body.data.role).toBe('PUBLIC');
      expect(regRes.body.data.walletVerified).toBe(false);
      const newUserId = regRes.body.data.id;

      // 3. Admin cannot assign FINANCE_OFFICER before wallet is cryptographically linked
      const unverifiedAssignRes = await request(app)
        .post('/api/v1/auth/assign-role')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ userId: newUserId, role: 'FINANCE_OFFICER' });
      expect(unverifiedAssignRes.status).toBe(400);

      // 4. Non-admin cannot assign operational roles
      const loginNewRes = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: pubEmail, password: 'Password@123' });
      const newToken = loginNewRes.body.data.tokens.accessToken;

      const randomWallet = ethers.Wallet.createRandom();
      const challengeMsg = 'Link wallet to TenderTrace account';
      const sig = await randomWallet.signMessage(challengeMsg);

      // Mismatched wallet signature rejected
      const badLink = await request(app)
        .post('/api/v1/auth/link-wallet')
        .set('Authorization', `Bearer ${newToken}`)
        .send({
          walletAddress: '0x000000000000000000000000000000000000dEaD',
          signature: sig,
          message: challengeMsg,
        });
      expect(badLink.status).toBe(400);

      // Valid wallet signature links & verifies wallet
      const goodLink = await request(app)
        .post('/api/v1/auth/link-wallet')
        .set('Authorization', `Bearer ${newToken}`)
        .send({
          walletAddress: randomWallet.address,
          signature: sig,
          message: challengeMsg,
        });
      expect(goodLink.status).toBe(200);
      expect(goodLink.body.data.walletVerified).toBe(true);

      // Unauth officer cannot call /assign-role
      const officerAssignAttempt = await request(app)
        .post('/api/v1/auth/assign-role')
        .set('Authorization', `Bearer ${officerToken}`)
        .send({ userId: newUserId, role: 'FINANCE_OFFICER' });
      expect(officerAssignAttempt.status).toBe(403);

      // Admin succeeds once walletVerified=true
      const verifiedAssign = await request(app)
        .post('/api/v1/auth/assign-role')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ userId: newUserId, role: 'FINANCE_OFFICER' });
      expect(verifiedAssign.status).toBe(200);
      expect(verifiedAssign.body.data.role).toBe('FINANCE_OFFICER');
    });

    it('Concurrency, Unverified Wallet, Settlement Security & Production Simulation Blocks', async () => {
      // Inspect & approve ms-004 cleanly so we have a fresh REQUESTED payment
      await request(app)
        .post('/api/v1/milestones/ms-004/inspect')
        .set('Authorization', `Bearer ${engineerToken}`)
        .send({ passed: true, remarks: 'Thermoplastic markings verified.', isSimulated: true });
      await request(app)
        .post('/api/v1/milestones/ms-004/approve')
        .set('Authorization', `Bearer ${officerToken}`)
        .send({ comments: 'Milestone 4 approved.', isSimulated: true });

      const reqPay = await request(app)
        .post('/api/v1/payments/request')
        .set('Authorization', `Bearer ${contractorToken}`)
        .send({ projectId: 'prj-pwd-042', milestoneId: 'ms-004', isSimulated: true });
      expect(reqPay.status).toBe(201);
      const concurrentPayId = reqPay.body.data.id;

      // 1. Concurrent simultaneous requests from the same Finance Officer: only ONE succeeds (PARTIALLY_APPROVED), second gets 409
      const [c1, c2] = await Promise.all([
        request(app)
          .post(`/api/v1/payments/${concurrentPayId}/approve`)
          .set('Authorization', `Bearer ${financeToken}`)
          .send({ isSimulated: true }),
        request(app)
          .post(`/api/v1/payments/${concurrentPayId}/approve`)
          .set('Authorization', `Bearer ${financeToken}`)
          .send({ isSimulated: true }),
      ]);
      const statuses = [c1.status, c2.status].sort();
      expect(statuses).toEqual([200, 409]);

      // Complete 2nd approval cleanly by distinct finance2
      const secondRes = await request(app)
        .post(`/api/v1/payments/${concurrentPayId}/approve`)
        .set('Authorization', `Bearer ${financeToken2}`)
        .send({ isSimulated: true });
      expect(secondRes.status).toBe(200);
      expect(secondRes.body.data.status).toBe('APPROVED');

      // 2. Non-simulated settlement with missing or fake txHash rejected 400
      const fakeSettle = await request(app)
        .post(`/api/v1/payments/${concurrentPayId}/settle`)
        .set('Authorization', `Bearer ${financeToken}`)
        .send({
          externalBankReference: 'FAKE-UTR-001',
          blockchainTxHash: '0x2222222222222222222222222222222222222222222222222222222222222222',
          isSimulated: false,
        });
      expect(fakeSettle.status).toBe(400);

      // 3. Requester/Contractor attempting settlement -> 403
      const contractorSettle = await request(app)
        .post(`/api/v1/payments/${concurrentPayId}/settle`)
        .set('Authorization', `Bearer ${contractorToken}`)
        .send({ externalBankReference: 'CONTRACTOR-SELF-UTR', isSimulated: true });
      expect(contractorSettle.status).toBe(403);

      // 4. Simulated settlement & unverified wallet checks when config.env === 'production'
      const origEnv = config.env;
      config.env = 'production';
      try {
        const prodSimSettle = await request(app)
          .post(`/api/v1/payments/${concurrentPayId}/settle`)
          .set('Authorization', `Bearer ${financeToken}`)
          .send({ externalBankReference: 'PROD-SIM-UTR', isSimulated: true });
        expect(prodSimSettle.status).toBe(403);

        const prodSimBid = await request(app)
          .post('/api/v1/tenders/tender-pwd-089/bids/commit')
          .set('Authorization', `Bearer ${contractorToken}`)
          .send({
            commitmentHash: '0x' + 'a'.repeat(64),
            isSimulated: true,
          });
        expect(prodSimBid.status).toBe(403);
      } finally {
        config.env = origEnv;
      }
    });

    it('Bid Reveal V2 Verification & Transaction/ID Collision Guards', async () => {
      // Create a fresh tender so Apex Infra (contractor-apex-001) can commit & test reveal preimage verification
      const tRes = await request(app)
        .post('/api/v1/tenders')
        .set('Authorization', `Bearer ${officerToken}`)
        .send({
          title: 'V2 Preimage Verification Test Tender',
          description: 'Road resurfacing',
          estimatedBudgetRupees: 2000000,
          bidClosingDate: new Date(Date.now() + 86400000).toISOString(),
          isSimulated: true,
        });
      expect(tRes.status).toBe(201);
      const tid = tRes.body.data.id;
      const onChainTid = BigInt(tRes.body.data.onChainTenderId);

      // Duplicate onChainTenderId explicitly throws collision error (409)
      expect(() =>
        (dbStore as any).createTender({
          tenderNumber: 'TN/COLLIDE/999',
          title: 'Colliding Tender',
          description: 'Should fail',
          departmentId: 'dept-pwd-001',
          estimatedBudgetPaise: 100000n,
          category: 'Roads',
          location: 'Pune',
          bidOpeningDate: new Date(),
          bidClosingDate: new Date(Date.now() + 3600000),
          onChainTenderId: onChainTid,
        })
      ).toThrow(/DUPLICATE_ON_CHAIN_ID/);

      const bidPaise = 190000000n;
      const secretNonce = 'reveal_guard_nonce_v2';
      const contractorWallet = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
      const domainTag = ethers.keccak256(ethers.toUtf8Bytes('TENDERTRACE_BID_V2'));
      const fixtureBiddingAddress = '0x742A6fd2979d193dF4dc74b9688b875AD49d3B39';
      const mismatchedBiddingAddress = '0x9999999999999999999999999999999999999999';
      const v2Hash = ethers.keccak256(
        ethers.solidityPacked(
          ['bytes32', 'uint256', 'address', 'uint256', 'address', 'uint256', 'bytes32'],
          [
            domainTag,
            11155111n,
            fixtureBiddingAddress,
            onChainTid,
            contractorWallet,
            bidPaise,
            ethers.encodeBytes32String(secretNonce.slice(0, 31)),
          ]
        )
      );

      const addrSpy = jest.spyOn(blockchainConfig, 'getDeployedContractAddress');
      try {
        addrSpy.mockImplementation((contractName: string) =>
          contractName === 'BiddingSystem' ? fixtureBiddingAddress : null
        );

        const commitRes = await request(app)
          .post(`/api/v1/tenders/${tid}/bids/commit`)
          .set('Authorization', `Bearer ${contractorToken}`)
          .send({ commitmentHash: v2Hash, isSimulated: true });
        expect(commitRes.status).toBe(201);

        // Wrong contract address domain must be rejected (cross-contract replay / collision protection)
        addrSpy.mockImplementation((contractName: string) =>
          contractName === 'BiddingSystem' ? mismatchedBiddingAddress : null
        );
        const wrongContractReveal = await request(app)
          .post(`/api/v1/tenders/${tid}/bids/reveal`)
          .set('Authorization', `Bearer ${contractorToken}`)
          .send({ bidAmountPaise: bidPaise.toString(), nonce: secretNonce, isSimulated: true });
        expect(wrongContractReveal.status).toBe(400);

        // Restore isolated BiddingSystem fixture address for remainder of preimage checks
        addrSpy.mockImplementation((contractName: string) =>
          contractName === 'BiddingSystem' ? fixtureBiddingAddress : null
        );

        // Wrong amount must be rejected
        const badAmountReveal = await request(app)
          .post(`/api/v1/tenders/${tid}/bids/reveal`)
          .set('Authorization', `Bearer ${contractorToken}`)
          .send({ bidAmountPaise: '180000000', nonce: secretNonce, isSimulated: true });
        expect(badAmountReveal.status).toBe(400);

        // Wrong nonce must be rejected
        const badNonceReveal = await request(app)
          .post(`/api/v1/tenders/${tid}/bids/reveal`)
          .set('Authorization', `Bearer ${contractorToken}`)
          .send({ bidAmountPaise: bidPaise.toString(), nonce: 'tampered_nonce', isSimulated: true });
        expect(badNonceReveal.status).toBe(400);

        // Exact matching preimage against explicitly configured BiddingSystem fixture succeeds
        const goodReveal = await request(app)
          .post(`/api/v1/tenders/${tid}/bids/reveal`)
          .set('Authorization', `Bearer ${contractorToken}`)
          .send({ bidAmountPaise: bidPaise.toString(), nonce: secretNonce, isSimulated: true });
        expect(goodReveal.status).toBe(200);
        expect(goodReveal.body.data.status).toBe('REVEALED');
      } finally {
        addrSpy.mockRestore();
      }
    });

    it('PrismaPersistenceStore - verifies transactional commit across store re-instantiation & atomic rollback on error', async () => {
      // Transactional SQL store test double validating PrismaPersistenceStore $transaction isolation & rollback semantics
      let persistedState = {
        payment: {
          id: 'pg-pay-1',
          paymentReference: 'PAY/PG/001',
          projectId: 'pg-prj-1',
          milestoneId: 'pg-ms-1',
          amountPaise: 500000n,
          status: 'REQUESTED',
          requestedById: 'u-contractor',
          firstApproverId: null as string | null,
          firstApprovedAt: null as Date | null,
          approvedById: null as string | null,
          approvedAt: null as Date | null,
          approvalCount: 0,
          blockchainTxHash: null as string | null,
        },
        approvals: [] as any[],
        txs: [] as any[],
        audits: [] as any[],
      };

      const fakePrisma: any = {
        $transaction: async (cb: any) => {
          const snapshot = {
            payment: { ...persistedState.payment },
            approvals: [...persistedState.approvals],
            txs: [...persistedState.txs],
            audits: [...persistedState.audits],
          };
          const txClient = {
            payment: {
              findUnique: async () => ({ ...snapshot.payment }),
              update: async ({ data }: any) => {
                Object.assign(snapshot.payment, data);
                return { ...snapshot.payment };
              },
            },
            blockchainTransaction: {
              findUnique: async ({ where }: any) =>
                snapshot.txs.find((t) => t.txHash === where.txHash) || null,
              create: async ({ data }: any) => {
                snapshot.txs.push(data);
                return data;
              },
            },
            approval: {
              create: async ({ data }: any) => {
                snapshot.approvals.push(data);
                return data;
              },
            },
            auditLog: {
              create: async ({ data }: any) => {
                if (data.details?.forceDbError) throw new Error('SIMULATED_PG_WRITE_FAILURE');
                snapshot.audits.push(data);
                return data;
              },
            },
          };
          const result = await cb(txClient);
          persistedState = snapshot;
          return result;
        },
        payment: {
          findFirst: async () => ({ ...persistedState.payment }),
        },
      };

      const storeInstance1 = new PrismaPersistenceStore(fakePrisma);
      const step1 = await storeInstance1.approvePaymentAtomic({
        paymentId: 'pg-pay-1',
        actorId: 'u-fin-1',
        actorRole: 'FINANCE_OFFICER',
        blockchainTxHash: '0x' + '1'.repeat(64),
        isSimulated: false,
      });
      expect(step1.status).toBe('PARTIALLY_APPROVED');
      expect(step1.approvalCount).toBe(1);

      // Re-instantiating store preserves persisted approval across restart
      const storeInstance2 = new PrismaPersistenceStore(fakePrisma);
      const reloaded = await storeInstance2.getPaymentById('pg-pay-1');
      expect(reloaded?.status).toBe('PARTIALLY_APPROVED');
      expect(reloaded?.firstApproverId).toBe('u-fin-1');

      // Replaying consumed txHash triggers rollback without mutating state
      await expect(
        storeInstance2.approvePaymentAtomic({
          paymentId: 'pg-pay-1',
          actorId: 'u-fin-2',
          actorRole: 'FINANCE_OFFICER',
          blockchainTxHash: '0x' + '1'.repeat(64),
          isSimulated: false,
        })
      ).rejects.toThrow(/Transaction replay rejected/);
      expect(persistedState.payment.approvalCount).toBe(1);
    });

    it('Database Selection - selects PrismaPersistenceStore when valid PostgreSQL DATABASE_URL is configured', () => {
      expect(isConfiguredPostgresUrl(undefined)).toBe(false);
      expect(isConfiguredPostgresUrl('postgresql://tendertrace_app:<YOUR_POSTGRES_PASSWORD>@localhost:5432/tendertrace?schema=public')).toBe(false);
      expect(isConfiguredPostgresUrl('postgresql://tendertrace_app:local_dev_pw@localhost:5432/tendertrace?schema=public')).toBe(true);

      expect(createDbStore(true)).toBeInstanceOf(PrismaPersistenceStore);
      expect(createDbStore(false)).toBeInstanceOf(ResilientDbStore);
    });
  });

  describe('8. Strict Role Separation & Admin Budget Allocation Workflow', () => {
    it('Blocks GOVERNMENT_ADMIN from all operational endpoints (Solidity parity)', async () => {
      const forbiddenCalls = await Promise.all([
        request(app).post('/api/v1/tenders/tender-pwd-089/publish').set('Authorization', `Bearer ${adminToken}`).send({ isSimulated: true }),
        request(app).post('/api/v1/tenders/tender-pwd-089/close').set('Authorization', `Bearer ${adminToken}`).send({}),
        request(app).post('/api/v1/tenders/tender-pwd-089/award').set('Authorization', `Bearer ${adminToken}`).send({ contractorId: 'contractor-apex-001', awardedAmountRupees: 100000, isSimulated: true }),
        request(app).post('/api/v1/projects/prj-pwd-042/milestones').set('Authorization', `Bearer ${adminToken}`).send({ milestones: [{ title: 'X', allocatedAmountRupees: 1000 }] }),
        request(app).post('/api/v1/milestones/ms-004/evidence').set('Authorization', `Bearer ${adminToken}`).send({ fileHash: 'abc' }),
        request(app).post('/api/v1/milestones/ms-004/inspect').set('Authorization', `Bearer ${adminToken}`).send({ passed: true }),
        request(app).post('/api/v1/milestones/ms-004/approve').set('Authorization', `Bearer ${adminToken}`).send({}),
        request(app).post('/api/v1/milestones/ms-004/reject').set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test' }),
        request(app).post('/api/v1/payments/request').set('Authorization', `Bearer ${adminToken}`).send({ projectId: 'prj-pwd-042', milestoneId: 'ms-002', isSimulated: true }),
        request(app).post('/api/v1/payments/pay-002/approve').set('Authorization', `Bearer ${adminToken}`).send({ isSimulated: true }),
        request(app).post('/api/v1/payments/pay-002/settle').set('Authorization', `Bearer ${adminToken}`).send({ externalBankReference: 'UTR-1', isSimulated: true }),
      ]);

      for (const r of forbiddenCalls) {
        expect(r.status).toBe(403);
      }
    });

    it('Requires Admin allocateBudget before payment request and rejects unauthorized/duplicate/unverified calls', async () => {
      // 1. Department Officer creates, publishes, and awards a fresh tender -> new project starts unallocated
      const tRes = await request(app)
        .post('/api/v1/tenders')
        .set('Authorization', `Bearer ${officerToken}`)
        .send({
          title: 'Budget Allocation Gating Test Road',
          description: 'End-to-end budget allocation check',
          estimatedBudgetRupees: 1200000,
          bidClosingDate: new Date(Date.now() + 86400000 * 7),
        });
      expect(tRes.status).toBe(201);
      const tId = tRes.body.data.id;

      const pubRes = await request(app)
        .post(`/api/v1/tenders/${tId}/publish`)
        .set('Authorization', `Bearer ${officerToken}`)
        .send({ isSimulated: true });
      expect(pubRes.status).toBe(200);

      const awardRes = await request(app)
        .post(`/api/v1/tenders/${tId}/award`)
        .set('Authorization', `Bearer ${officerToken}`)
        .send({
          contractorId: 'contractor-apex-001',
          awardedAmountRupees: 1200000,
          isSimulated: true,
        });
      expect(awardRes.status).toBe(201);
      const proj = awardRes.body.data.project;
      expect(proj.budgetAllocated).toBe(false);

      // 2. Officer configures milestone, Contractor submits evidence, Engineer inspects, Officer approves
      const msRes = await request(app)
        .post(`/api/v1/projects/${proj.id}/milestones`)
        .set('Authorization', `Bearer ${officerToken}`)
        .send({
          milestones: [{ sequenceNumber: 1, title: 'Stage 1 Earthwork', allocatedAmountRupees: 600000 }],
        });
      expect(msRes.status).toBe(201);
      const mId = msRes.body.data[0].id;

      await request(app)
        .post(`/api/v1/milestones/${mId}/evidence`)
        .set('Authorization', `Bearer ${contractorToken}`)
        .send({ fileHash: 'a'.repeat(64), isSimulated: true })
        .expect(201);

      await request(app)
        .post(`/api/v1/milestones/${mId}/inspect`)
        .set('Authorization', `Bearer ${engineerToken}`)
        .send({ passed: true, remarks: 'Verified' })
        .expect(200);

      await request(app)
        .post(`/api/v1/milestones/${mId}/approve`)
        .set('Authorization', `Bearer ${officerToken}`)
        .send({ comments: 'Approved by officer' })
        .expect(200);

      // 3. Contractor payment request MUST fail (400) before Admin allocates budget
      const blockedPayRes = await request(app)
        .post('/api/v1/payments/request')
        .set('Authorization', `Bearer ${contractorToken}`)
        .send({ projectId: proj.id, milestoneId: mId, amountRupees: 600000, isSimulated: true });
      expect(blockedPayRes.status).toBe(400);
      expect(blockedPayRes.body.error).toContain('Administrator');

      // 4. Non-admin roles MUST fail (403) on /allocate-budget
      for (const nonAdminToken of [officerToken, contractorToken, engineerToken, financeToken]) {
        const denyRes = await request(app)
          .post(`/api/v1/projects/${proj.id}/allocate-budget`)
          .set('Authorization', `Bearer ${nonAdminToken}`)
          .send({ isSimulated: true });
        expect(denyRes.status).toBe(403);
      }

      // 5. Fake txHash without isSimulated must fail (400)
      const badTxRes = await request(app)
        .post(`/api/v1/projects/${proj.id}/allocate-budget`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ blockchainTxHash: '0x' + '2'.repeat(64) });
      expect(badTxRes.status).toBe(400);

      // 6. Admin allocates budget cleanly (simulated mode in test environment)
      const allocRes = await request(app)
        .post(`/api/v1/projects/${proj.id}/allocate-budget`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          onChainProjectId: proj.onChainProjectId || 501,
          blockchainTxHash: '0x' + '3'.repeat(64),
          isSimulated: true,
        });
      expect(allocRes.status).toBe(200);
      expect(allocRes.body.data.budgetAllocated).toBe(true);

      // 7. Duplicate allocation must return 409
      const dupRes = await request(app)
        .post(`/api/v1/projects/${proj.id}/allocate-budget`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ isSimulated: true });
      expect(dupRes.status).toBe(409);

      // 8. Contractor payment request succeeds after Admin budget allocation
      const okPayRes = await request(app)
        .post('/api/v1/payments/request')
        .set('Authorization', `Bearer ${contractorToken}`)
        .send({ projectId: proj.id, milestoneId: mId, amountRupees: 600000, isSimulated: true });
      expect(okPayRes.status).toBe(201);
      expect(okPayRes.body.data.status).toBe('REQUESTED');
    });
  });

  describe('9. Sepolia-Only Application Network Configuration (Option B)', () => {
    it('Targets Ethereum Sepolia (11155111) exclusively with zero Hardhat 31337 runtime fallback', () => {
      expect(config.blockchain.chainId).toBe(11155111);
      expect(config.blockchain.network).toBe('sepolia');
      expect(config.blockchain.rpcUrl).not.toContain('127.0.0.1');
      expect(config.blockchain.rpcUrl).not.toContain(':8545');
    });

    it('Rejects undeployed fixtures, Hardhat 31337 artifacts, and known local addresses; resolves only valid Sepolia 11155111 deployments', () => {
      // Isolated undeployed Sepolia fixture must return null (no fallback to local 31337)
      const undeployedSepoliaFixture = {
        network: 'sepolia',
        chainId: '11155111',
        deployed: false,
        contracts: {
          TenderManagement: { address: '0x1234567890123456789012345678901234567890', abi: [] },
        },
        networks: {
          '11155111': {
            network: 'sepolia',
            chainId: '11155111',
            deployed: false,
            contracts: {
              TenderManagement: { address: '0x1234567890123456789012345678901234567890', abi: [] },
            },
          },
        },
      };
      expect(resolveSepoliaDeploymentRecord(undeployedSepoliaFixture)).toBeNull();
      expect(getDeployedContractAddress('TenderManagement', undeployedSepoliaFixture)).toBeNull();
      expect(getDeployedContractAddress('FundManagement', undeployedSepoliaFixture)).toBeNull();

      // Local Hardhat 31337 artifact payload must never resolve
      const localOnlyPayload = {
        network: 'hardhat',
        chainId: '31337',
        contracts: {
          TenderManagement: { address: '0x5FbDB2315678afecb367f032d93F642f64180aa3', abi: [] },
        },
        networks: {
          '31337': {
            network: 'hardhat',
            chainId: '31337',
            contracts: {
              TenderManagement: { address: '0x5FbDB2315678afecb367f032d93F642f64180aa3', abi: [] },
            },
          },
        },
      };
      expect(resolveSepoliaDeploymentRecord(localOnlyPayload)).toBeNull();
      expect(getDeployedContractAddress('TenderManagement', localOnlyPayload)).toBeNull();

      // Even if a known local Hardhat address appears inside 11155111, guard rejects it
      const pollutedSepoliaPayload = {
        network: 'sepolia',
        chainId: '11155111',
        contracts: {
          TenderManagement: { address: '0x5FbDB2315678afecb367f032d93F642f64180aa3', abi: [] },
        },
      };
      expect(getDeployedContractAddress('TenderManagement', pollutedSepoliaPayload)).toBeNull();

      // Valid verified Sepolia deployment resolves cleanly
      const validSepoliaAddress = '0x1234567890123456789012345678901234567890';
      const validSepoliaPayload = {
        network: 'sepolia',
        chainId: '11155111',
        deployed: true,
        contracts: {
          TenderManagement: { address: validSepoliaAddress, abi: [] },
        },
        networks: {
          '11155111': {
            network: 'sepolia',
            chainId: '11155111',
            contracts: {
              TenderManagement: { address: validSepoliaAddress, abi: [] },
            },
          },
        },
      };
      expect(getDeployedContractAddress('TenderManagement', validSepoliaPayload)).toBe(validSepoliaAddress);
    });

    it('Resolves the deployed Sepolia (11155111) contract addresses cleanly from active backend config', () => {
      const activeRecord = resolveSepoliaDeploymentRecord(deploymentData);
      expect(activeRecord).not.toBeNull();
      expect(String(activeRecord.chainId)).toBe('11155111');
      expect(activeRecord.network).toBe('sepolia');

      const expectedSepoliaAddresses = {
        TenderManagement: '0x67F97d7F5751dAAb663eaA187aeAFBA7D2ADB653',
        BiddingSystem: '0x742A6fd2979d193dF4dc74b9688b875AD49d3B39',
        MilestoneManagement: '0x70d97c09F3527d9853318cD16E37E2E2e7d0C8bC',
        FundManagement: '0x9b051130A43850B9E9e5d239cDbCa0c01D0Bac9a',
      };

      for (const [contractName, expectedAddress] of Object.entries(expectedSepoliaAddresses)) {
        const resolved = getDeployedContractAddress(contractName);
        expect(resolved).toBe(expectedAddress);
        expect(HARDHAT_LOCAL_DEFAULT_ADDRESSES.has(resolved!.toLowerCase())).toBe(false);
      }
    });
  });

  describe('10. Super Admin Governance, Tender Verification & Database Oversight', () => {
    const superAdminEmail = 'governance-test@tendertrace.local';
    const superAdminPassword = 'GovernanceTest#2026!';
    let superAdminToken: string;
    let superAdminUserId: string;

    beforeAll(async () => {
      const passwordHash = await bcrypt.hash(superAdminPassword, 10);
      const created = (dbStore as any).createUser({
        email: superAdminEmail,
        passwordHash,
        fullName: 'Test Platform Super Admin',
        role: 'SUPER_ADMIN',
        walletVerified: false,
        isActive: true,
      });
      superAdminUserId = created.id;

      const loginRes = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: superAdminEmail, password: superAdminPassword });
      expect(loginRes.status).toBe(200);
      expect(loginRes.body.data.user.role).toBe('SUPER_ADMIN');
      superAdminToken = loginRes.body.data.tokens.accessToken;
    });

    it('Enforces strict SUPER_ADMIN isolation and blocks privilege escalation & GOVERNMENT_ADMIN access', async () => {
      // Unauthenticated blocked (401)
      const unauth = await request(app).get('/api/v1/super-admin/overview');
      expect(unauth.status).toBe(401);

      // Ordinary GOVERNMENT_ADMIN & all operational/public roles blocked (403)
      for (const token of [adminToken, officerToken, contractorToken, engineerToken, financeToken]) {
        const res = await request(app)
          .get('/api/v1/super-admin/overview')
          .set('Authorization', `Bearer ${token}`);
        expect(res.status).toBe(403);
      }

      // CSV export blocked for GOVERNMENT_ADMIN
      const exportBlocked = await request(app)
        .get('/api/v1/super-admin/export/tenders')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(exportBlocked.status).toBe(403);

      // Self-registration cannot claim SUPER_ADMIN
      const selfRegRes = await request(app).post('/api/v1/auth/register').send({
        email: 'attacker-super@example.com',
        password: 'Password@1234',
        fullName: 'Attacker',
        role: 'SUPER_ADMIN',
      });
      expect(selfRegRes.status).toBe(403);

      // GOVERNMENT_ADMIN cannot assign SUPER_ADMIN role or reassign an existing SUPER_ADMIN
      const assignSuperRes = await request(app)
        .post('/api/v1/auth/assign-role')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ userId: 'user-officer-002', role: 'SUPER_ADMIN' });
      expect(assignSuperRes.status).toBe(400);

      const reassignSuperRes = await request(app)
        .post('/api/v1/auth/assign-role')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ userId: superAdminUserId, role: 'PUBLIC' });
      expect(reassignSuperRes.status).toBe(409);
    });

    it('Executes complete tender review workflow, mandatory reason validation, re-auth, archival & public warning', async () => {
      // Officer creates a new tender -> must enter PENDING_REVIEW queue with createdById
      const tCreateRes = await request(app)
        .post('/api/v1/tenders')
        .set('Authorization', `Bearer ${officerToken}`)
        .send({
          title: 'Suspicious Rural Culvert Reconstruction',
          description: 'Culvert widening and concrete abutment',
          estimatedBudgetRupees: 1500000,
          bidClosingDate: new Date(Date.now() + 86400000).toISOString(),
          isSimulated: true,
          blockchainTxHash: '0x' + 'b'.repeat(64),
          onChainTenderId: 99101,
        });
      expect(tCreateRes.status).toBe(201);
      const tid = tCreateRes.body.data.id;
      expect(tCreateRes.body.data.verificationStatus).toBe('PENDING_REVIEW');

      // Overview reflects real data & pending review count
      const ovRes = await request(app)
        .get('/api/v1/super-admin/overview')
        .set('Authorization', `Bearer ${superAdminToken}`);
      expect(ovRes.status).toBe(200);
      expect(ovRes.body.data.pendingReviewTenders).toBeGreaterThanOrEqual(1);

      // Reject without reason fails (400)
      const rejectNoReason = await request(app)
        .post(`/api/v1/super-admin/tenders/${tid}/reject`)
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({ reason: 'bad' });
      expect(rejectNoReason.status).toBe(400);

      // Approve tender -> VERIFIED
      const approveRes = await request(app)
        .post(`/api/v1/super-admin/tenders/${tid}/approve`)
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({ reason: 'Verified against PWD tender dossier.' });
      expect(approveRes.status).toBe(200);
      expect(approveRes.body.data.tender.verificationStatus).toBe('VERIFIED');

      // Suspend tender requires reason -> SUSPENDED
      const suspendRes = await request(app)
        .post(`/api/v1/super-admin/tenders/${tid}/suspend`)
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({ reason: 'Irregular cost breakdown reported by oversight cell.' });
      expect(suspendRes.status).toBe(200);
      expect(suspendRes.body.data.tender.verificationStatus).toBe('SUSPENDED');

      // Operational publish blocked while SUSPENDED (403)
      const blockedPublish = await request(app)
        .post(`/api/v1/tenders/${tid}/publish`)
        .set('Authorization', `Bearer ${officerToken}`)
        .send({ isSimulated: true });
      expect(blockedPublish.status).toBe(403);

      // Cancel requires confirmPassword re-authentication
      const badCancel = await request(app)
        .post(`/api/v1/super-admin/tenders/${tid}/cancel`)
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({ reason: 'Confirmed duplicate fraudulent entry.', confirmPassword: 'wrong-password' });
      expect(badCancel.status).toBe(403);

      const goodCancel = await request(app)
        .post(`/api/v1/super-admin/tenders/${tid}/cancel`)
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          reason: 'Confirmed invalid specification; preserved on-chain history.',
          confirmPassword: superAdminPassword,
        });
      expect(goodCancel.status).toBe(200);
      expect(goodCancel.body.data.tender.verificationStatus).toBe('CANCELLED');
      // Immutable on-chain references preserved intact
      expect(goodCancel.body.data.tender.blockchainTxHash).toBe('0x' + 'b'.repeat(64));

      // Hard delete blocked for on-chain tender (409)
      const blockedHardDelete = await request(app)
        .delete(`/api/v1/super-admin/tenders/${tid}/test-record`)
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          reason: 'Attempting invalid physical delete of blockchain tender',
          confirmPassword: superAdminPassword,
        });
      expect(blockedHardDelete.status).toBe(409);

      // Archive CANCELLED tender -> ARCHIVED preserving audit history & blockchain tx
      const archiveRes = await request(app)
        .post(`/api/v1/super-admin/tenders/${tid}/archive`)
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          reason: 'Archived after administrative cancellation with warning preserved.',
          confirmPassword: superAdminPassword,
        });
      expect(archiveRes.status).toBe(200);
      expect(archiveRes.body.data.tender.isArchived).toBe(true);
      expect(archiveRes.body.data.tender.verificationStatus).toBe('ARCHIVED');

      // Public transparency still preserves historical txHash & surfaces clear public warning
      const pubRes = await request(app).get('/api/v1/public/tenders');
      expect(pubRes.status).toBe(200);
      const pubRow = pubRes.body.data.find((x: any) => x.id === tid);
      expect(pubRow).toBeDefined();
      expect(pubRow.verificationLabel).toBe('ARCHIVED');
      expect(pubRow.blockchainTxHash).toBe('0x' + 'b'.repeat(64));
      expect(pubRow.publicWarning).toContain('ARCHIVED');

      // Creator notification was recorded
      const notifRes = await request(app)
        .get('/api/v1/auth/notifications')
        .set('Authorization', `Bearer ${officerToken}`);
      expect(notifRes.status).toBe(200);
      expect(notifRes.body.data.some((n: any) => n.title.includes(tCreateRes.body.data.tenderNumber))).toBe(true);
    });

    it('Supports off-chain duplicate rejection & hard-delete, database oversight masking, pagination, CSV export, and user suspension', async () => {
      // Create an off-chain duplicate draft tender (without blockchain tx/id)
      const draftRes = await request(app)
        .post('/api/v1/tenders')
        .set('Authorization', `Bearer ${officerToken}`)
        .send({
          title: 'Accidental Off-Chain Duplicate Test Draft',
          description: 'Duplicate draft test entry',
          estimatedBudgetRupees: 100000,
          bidClosingDate: new Date(Date.now() + 86400000).toISOString(),
          isSimulated: true,
        });
      expect(draftRes.status).toBe(201);
      const draftId = draftRes.body.data.id;
      // Clear auto-assigned onChainTenderId in-memory so record simulates purely off-chain test draft
      const rawDraft = (dbStore as any).data.tenders.find((x: any) => x.id === draftId);
      rawDraft.onChainTenderId = null;
      rawDraft.blockchainTxHash = null;

      const rejRes = await request(app)
        .post(`/api/v1/super-admin/tenders/${draftId}/reject`)
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({ reason: 'Duplicate off-chain test entry' });
      expect(rejRes.status).toBe(200);
      expect(rejRes.body.data.tender.verificationStatus).toBe('REJECTED');

      // Eligible off-chain rejected test record can be hard-deleted with re-auth
      const delRes = await request(app)
        .delete(`/api/v1/super-admin/tenders/${draftId}/test-record`)
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          reason: 'Confirmed non-financial off-chain duplicate test record',
          confirmPassword: superAdminPassword,
        });
      expect(delRes.status).toBe(200);

      // Database oversight masks passwordHash and supports pagination & search
      const usersDbRes = await request(app)
        .get('/api/v1/super-admin/database/users?page=1&limit=5')
        .set('Authorization', `Bearer ${superAdminToken}`);
      expect(usersDbRes.status).toBe(200);
      expect(usersDbRes.body.records.length).toBeLessThanOrEqual(5);
      for (const u of usersDbRes.body.records) {
        expect(u.passwordHash).toBeUndefined();
      }

      // Invalid entity rejected cleanly (400)
      const badEntity = await request(app)
        .get('/api/v1/super-admin/database/pg_shadow')
        .set('Authorization', `Bearer ${superAdminToken}`);
      expect(badEntity.status).toBe(400);

      // Authorized CSV export returns text/csv without passwordHash & logs DATABASE_EXPORT
      const csvRes = await request(app)
        .get('/api/v1/super-admin/export/users')
        .set('Authorization', `Bearer ${superAdminToken}`);
      expect(csvRes.status).toBe(200);
      expect(csvRes.headers['content-type']).toContain('text/csv');
      expect(csvRes.text).not.toContain('passwordHash');

      const auditRes = await request(app)
        .get('/api/v1/super-admin/audit-logs?action=DATABASE_EXPORT')
        .set('Authorization', `Bearer ${superAdminToken}`);
      expect(auditRes.status).toBe(200);
      expect(auditRes.body.records.some((a: any) => a.action === 'DATABASE_EXPORT')).toBe(true);

      // User suspension blocks login & reinstatement restores login
      const tempUserEmail = 'temp-suspended-user@tendertrace.local';
      const regRes = await request(app).post('/api/v1/auth/register').send({
        email: tempUserEmail,
        password: 'Password@123',
        fullName: 'Temporary Public User',
        role: 'PUBLIC',
      });
      expect(regRes.status).toBe(201);
      const tempUserId = regRes.body.data.id;

      const suspRes = await request(app)
        .post(`/api/v1/super-admin/users/${tempUserId}/suspend`)
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          reason: 'Suspicious scripted registration spike',
          confirmPassword: superAdminPassword,
        });
      expect(suspRes.status).toBe(200);
      expect(suspRes.body.data.isActive).toBe(false);

      const blockedLogin = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: tempUserEmail, password: 'Password@123' });
      expect(blockedLogin.status).toBe(403);

      const reinstateRes = await request(app)
        .post(`/api/v1/super-admin/users/${tempUserId}/reinstate`)
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          reason: 'Account verified manually',
          confirmPassword: superAdminPassword,
        });
      expect(reinstateRes.status).toBe(200);
      expect(reinstateRes.body.data.isActive).toBe(true);

      const restoredLogin = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: tempUserEmail, password: 'Password@123' });
      expect(restoredLogin.status).toBe(200);
    });
  });
});
