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
import { DESIGNATED_SUPER_ADMIN_EMAIL, resolveOnChainId } from '@tendertrace/shared';
import { bootstrapDesignatedSuperAdmin, upsertSuperAdminEnvFile } from '../src/services/superAdminBootstrap';
import { blockchainSyncService } from '../src/services/blockchainSyncService';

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
      // Submit evidence, inspect & approve ms-004 cleanly so we have a fresh REQUESTED payment
      await request(app)
        .post('/api/v1/milestones/ms-004/evidence')
        .set('Authorization', `Bearer ${contractorToken}`)
        .send({ fileHash: 'c'.repeat(64), isSimulated: true })
        .expect(201);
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
      const contractorWallet = '0xEb73E9ca8df1A555AECD8d7cF2d74E43Ba2Cda8D';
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
    const superAdminEmail = DESIGNATED_SUPER_ADMIN_EMAIL;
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

    it('Restricts SUPER_ADMIN strictly to harshavardhanthite1011@gmail.com, enforces login rate limiting & bootstrap idempotency', async () => {
      // 1. Even if another email has role=SUPER_ADMIN in DB, login & endpoints must reject it (403)
      const rogueHash = await bcrypt.hash('RogueSuperAdmin#2026!', 10);
      const rogueUser = (dbStore as any).createUser({
        email: 'rogue-superadmin@example.com',
        passwordHash: rogueHash,
        fullName: 'Rogue Super Admin',
        role: 'SUPER_ADMIN',
        walletVerified: false,
        isActive: true,
      });

      const rogueLogin = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'rogue-superadmin@example.com', password: 'RogueSuperAdmin#2026!' });
      expect(rogueLogin.status).toBe(403);

      // Even with a signed JWT for rogue user, /super-admin/overview rejects non-designated email (403)
      const jwtLib = require('jsonwebtoken');
      const forgedSuperToken = jwtLib.sign(
        { id: rogueUser.id, email: rogueUser.email, role: 'SUPER_ADMIN' },
        config.jwt.accessSecret,
        { expiresIn: '5m' }
      );
      const rogueAccess = await request(app)
        .get('/api/v1/super-admin/overview')
        .set('Authorization', `Bearer ${forgedSuperToken}`);
      expect(rogueAccess.status).toBe(403);

      // 2. Invalid password on designated Super Admin email fails with 401 and logs LOGIN_FAILED audit entry
      const badPwdRes = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: DESIGNATED_SUPER_ADMIN_EMAIL, password: 'WrongPassword#999!' });
      expect(badPwdRes.status).toBe(401);

      const failedLogsRes = await request(app)
        .get('/api/v1/super-admin/audit-logs?action=LOGIN_FAILED')
        .set('Authorization', `Bearer ${superAdminToken}`);
      expect(failedLogsRes.status).toBe(200);
      expect(Array.isArray(failedLogsRes.body.records)).toBe(true);
      expect(failedLogsRes.body.records.some((r: any) => r.action === 'LOGIN_FAILED')).toBe(true);

      // 3. Brute-force login attempts on a single email trigger rate limiting (429)
      const rateTestEmail = 'ratelimit-probe@example.com';
      let saw429 = false;
      for (let i = 0; i < 18; i++) {
        const res = await request(app)
          .post('/api/v1/auth/login')
          .send({ email: rateTestEmail, password: 'WrongPassword#123!' });
        if (res.status === 429) {
          saw429 = true;
          break;
        }
      }
      expect(saw429).toBe(true);

      // 4. Bootstrap logic enforces single designated account, rejects plaintext/wrong-email, & avoids overwriting existing account
      const fakeUsers: any[] = [];
      const fakeLogs: any[] = [];
      const fakePrisma = {
        user: {
          findMany: async ({ where }: any) =>
            fakeUsers.filter((u) => !where?.role || u.role === where.role),
          findUnique: async ({ where }: any) =>
            fakeUsers.find((u) => u.email === where.email) || null,
          create: async ({ data }: any) => {
            const rec = { id: `sa-${fakeUsers.length + 1}`, ...data };
            fakeUsers.push(rec);
            return rec;
          },
          update: async ({ where, data }: any) => {
            const idx = fakeUsers.findIndex((u) => u.id === where.id);
            fakeUsers[idx] = { ...fakeUsers[idx], ...data };
            return fakeUsers[idx];
          },
        },
        auditLog: {
          create: async ({ data }: any) => {
            fakeLogs.push(data);
            return data;
          },
        },
      };

      const validBcryptHash = await bcrypt.hash('InitialBootstrapSecret#2026!', 10);

      await expect(
        bootstrapDesignatedSuperAdmin(fakePrisma, {
          email: DESIGNATED_SUPER_ADMIN_EMAIL,
          passwordHash: validBcryptHash,
          plaintextPasswordEnv: 'should-be-rejected',
        })
      ).rejects.toThrow(/Plaintext SUPER_ADMIN_PASSWORD is disabled/i);

      await expect(
        bootstrapDesignatedSuperAdmin(fakePrisma, {
          email: 'other-admin@gmail.com',
          passwordHash: validBcryptHash,
        })
      ).rejects.toThrow(/Only 'harshavardhanthite1011@gmail\.com'/i);

      await expect(
        bootstrapDesignatedSuperAdmin(fakePrisma, {
          email: DESIGNATED_SUPER_ADMIN_EMAIL,
          passwordHash: 'not-a-valid-bcrypt-hash',
        })
      ).rejects.toThrow(/valid bcrypt hash/i);

      const firstRun = await bootstrapDesignatedSuperAdmin(fakePrisma, {
        email: DESIGNATED_SUPER_ADMIN_EMAIL,
        passwordHash: validBcryptHash,
      });
      expect(firstRun.status).toBe('CREATED');
      expect(fakeUsers).toHaveLength(1);

      const differentHash = await bcrypt.hash('AnotherHashSecret#2026!', 10);
      const secondRun = await bootstrapDesignatedSuperAdmin(fakePrisma, {
        email: DESIGNATED_SUPER_ADMIN_EMAIL,
        passwordHash: differentHash,
      });
      expect(secondRun.status).toBe('PRESERVED');
      expect(fakeUsers).toHaveLength(1);
      expect(fakeUsers[0].passwordHash).toBe(validBcryptHash);

      // 5. Env updater stores only email & quoted bcrypt hash while preserving existing vars
      const fs = require('fs');
      const os = require('os');
      const path = require('path');
      const tmpEnv = path.join(os.tmpdir(), `tt-superadmin-env-${Date.now()}.env`);
      fs.writeFileSync(tmpEnv, 'PORT=5000\nSUPER_ADMIN_PASSWORD=legacy_plaintext_to_remove\n', 'utf8');
      try {
        upsertSuperAdminEnvFile(tmpEnv, DESIGNATED_SUPER_ADMIN_EMAIL, validBcryptHash);
        const updatedEnv = fs.readFileSync(tmpEnv, 'utf8');
        expect(updatedEnv).toContain('PORT=5000');
        expect(updatedEnv).not.toContain('SUPER_ADMIN_PASSWORD=');
        expect(updatedEnv).toContain(`SUPER_ADMIN_EMAIL=${DESIGNATED_SUPER_ADMIN_EMAIL}`);
        expect(updatedEnv).toContain(`SUPER_ADMIN_PASSWORD_HASH='${validBcryptHash}'`);
      } finally {
        fs.rmSync(tmpEnv, { force: true });
      }
    });
  });

  describe('11. Blockchain-to-Backend Tender Synchronization, Indexer & Portal Consistency', () => {
    it('Verifies TenderCreated receipt/event, prevents wrong network/contract/reverted/duplicate sync, & supports retry + indexer restart recovery', async () => {
      const { blockchainSyncService } = require('../src/services/blockchainSyncService');
      const { TenderBlockchainIndexer } = require('../src/services/blockchainIndexer');

      const tmAddr = getDeployedContractAddress('TenderManagement')!;
      const tmAbi = deploymentData.contracts.TenderManagement.abi;
      const tmIface = new ethers.Interface(tmAbi);

      const sampleTxHash = '0x' + 'd'.repeat(64);
      const creatorAddr = '0xb3E0c4B020a07CbF73ee530363e4DdC2603d7b37';
      const closingTs = BigInt(Math.floor(Date.now() / 1000) + 86400 * 10);
      const createdTs = BigInt(Math.floor(Date.now() / 1000) - 120);
      const onChainId = 1n; // Deliberately tests Sepolia ID #1 coexisting without colliding with legacy Hardhat ID #1
      const encodedLog = tmIface.encodeEventLog('TenderCreated', [
        onChainId,
        'TN/PWD/2026/771',
        'Sepolia Synchronized Ringroad Phase 2',
        750000000n,
        closingTs,
        creatorAddr,
      ]);

      const mockReceipt = {
        status: 1,
        to: tmAddr,
        from: creatorAddr,
        blockNumber: 12349100,
        gasUsed: 245000n,
        logs: [
          {
            address: tmAddr,
            topics: encodedLog.topics,
            data: encodedLog.data,
            index: 0,
          },
        ],
      };

      const makeProvider = (overrides: { chainId?: bigint; receipt?: any; shouldThrow?: boolean } = {}) =>
        ({
          getNetwork: async () => {
            if (overrides.shouldThrow) throw new Error('ETIMEDOUT RPC disconnected');
            return { chainId: overrides.chainId ?? 11155111n };
          },
          getBlockNumber: async () => {
            if (overrides.shouldThrow) throw new Error('ETIMEDOUT RPC disconnected');
            return 12349102;
          },
          getBlock: async (bn: number) => ({ number: bn, timestamp: Number(createdTs) }),
          getTransaction: async () => ({ hash: sampleTxHash, to: tmAddr, from: creatorAddr, chainId: overrides.chainId ?? 11155111n }),
          getTransactionReceipt: async () =>
            overrides.receipt !== undefined ? overrides.receipt : mockReceipt,
        }) as any;

      const makeContract = (receiptLogs: any[] = []) => {
        const c = new ethers.Contract(tmAddr, tmAbi, makeProvider());
        (c as any).getTenderCount = async () => 1n;
        (c as any).getTender = async () => ({
          id: onChainId,
          tenderNumber: 'TN/PWD/2026/771',
          title: 'Sepolia Synchronized Ringroad Phase 2',
          estimatedBudgetPaise: 750000000n,
          createdAt: createdTs,
          bidClosingTime: closingTs,
          status: 0,
          creator: creatorAddr,
        });
        (c as any).queryFilter = async () => receiptLogs;
        return c;
      };

      // 1-2. Rejects invalid hash, wrong network, wrong contract, and reverted tx
      const badHashRes = await blockchainSyncService.verifyTenderCreationTransaction({
        txHash: '0x1234',
        providerOverride: makeProvider(),
      });
      expect(badHashRes.isValid).toBe(false);
      expect(badHashRes.status).toBe('INVALID');

      const wrongNetRes = await blockchainSyncService.verifyTenderCreationTransaction({
        txHash: sampleTxHash,
        providerOverride: makeProvider({ chainId: 1n }),
      });
      expect(wrongNetRes.isValid).toBe(false);
      expect(wrongNetRes.status).toBe('WRONG_NETWORK');

      const wrongContractRes = await blockchainSyncService.verifyTenderCreationTransaction({
        txHash: sampleTxHash,
        providerOverride: makeProvider({
          receipt: {
            ...mockReceipt,
            to: '0x9999999999999999999999999999999999999999',
            logs: [{ ...mockReceipt.logs[0], address: '0x9999999999999999999999999999999999999999' }],
          },
        }),
      });
      expect(wrongContractRes.isValid).toBe(false);
      expect(wrongContractRes.status).toBe('WRONG_CONTRACT');

      // Supports MetaMask EIP-7702 Smart Account delegation (receipt.to = delegator, log.address = TenderManagement)
      const eip7702DelegatedRes = await blockchainSyncService.verifyTenderCreationTransaction({
        txHash: sampleTxHash,
        providerOverride: makeProvider({
          receipt: {
            ...mockReceipt,
            to: '0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3',
          },
        }),
      });
      expect(eip7702DelegatedRes.isValid).toBe(true);
      expect(eip7702DelegatedRes.data?.onChainTenderId.toString()).toBe('1');

      const revertedRes = await blockchainSyncService.verifyTenderCreationTransaction({
        txHash: sampleTxHash,
        providerOverride: makeProvider({
          receipt: { ...mockReceipt, status: 0 },
        }),
      });
      expect(revertedRes.isValid).toBe(false);
      expect(revertedRes.status).toBe('FAILED');

      // 3-6. Verifies valid Sepolia TenderCreated log, synchronizes once, & deduplicates repeat sync
      const sync1 = await blockchainSyncService.synchronizeTenderFromReceipt({
        txHash: sampleTxHash,
        providerOverride: makeProvider(),
        contractOverride: makeContract(),
        expectedContractAddress: tmAddr,
        expectedChainId: 11155111n,
        description: 'Official on-chain ringroad project',
      });
      expect(sync1.isValid).toBe(true);
      expect(sync1.alreadySynced).toBe(false);
      expect(sync1.tender.title).toBe('Sepolia Synchronized Ringroad Phase 2');
      expect(sync1.tender.onChainTenderId.toString()).toBe('1');
      expect(sync1.tender.syncStatus).toBe('SYNCED');
      expect(sync1.tender.chainId).toBe(11155111);

      const sync2 = await blockchainSyncService.synchronizeTenderFromReceipt({
        txHash: sampleTxHash,
        providerOverride: makeProvider(),
        contractOverride: makeContract(),
        expectedContractAddress: tmAddr,
        expectedChainId: 11155111n,
      });
      expect(sync2.isValid).toBe(true);
      expect(sync2.alreadySynced).toBe(true);
      expect(sync2.tender.id).toBe(sync1.tender.id);

      // 7. Admin Portal /super-admin/tenders retrieves the newly synchronized tender cleanly
      const saLogin = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: DESIGNATED_SUPER_ADMIN_EMAIL, password: 'GovernanceTest#2026!' });
      const saToken = saLogin.body.data.tokens.accessToken;

      const adminListRes = await request(app)
        .get('/api/v1/super-admin/tenders?search=Ringroad')
        .set('Authorization', `Bearer ${saToken}`);
      expect(adminListRes.status).toBe(200);
      const adminRow = adminListRes.body.records.find((r: any) => r.id === sync1.tender.id);
      expect(adminRow).toBeDefined();
      expect(adminRow.syncStatus).toBe('SYNCED');
      expect(adminRow.blockchainTxHash).toBe(sampleTxHash);

      // 8. Citizen Portal hides unpublished PENDING_REVIEW DRAFT tenders until published
      const publicDraftRes = await request(app).get('/api/v1/public/tenders');
      expect(publicDraftRes.status).toBe(200);
      expect(publicDraftRes.body.data.some((r: any) => r.id === sync1.tender.id)).toBe(false);

      // Publish on-chain simulated/verified & approve -> now visible in Citizen Portal
      (dbStore as any).updateTender(sync1.tender.id, { status: 'PUBLISHED', verificationStatus: 'VERIFIED' });
      const publicLiveRes = await request(app).get('/api/v1/public/tenders');
      expect(publicLiveRes.body.data.some((r: any) => r.id === sync1.tender.id)).toBe(true);

      // 9. Unauthorized roles rejected on /api/v1/tenders/sync & /api/v1/super-admin/tenders/sync
      const unauthSync = await request(app).post('/api/v1/tenders/sync').send({ txHash: sampleTxHash });
      expect(unauthSync.status).toBe(401);

      const contractorSync = await request(app)
        .post('/api/v1/tenders/sync')
        .set('Authorization', `Bearer ${contractorToken}`)
        .send({ txHash: sampleTxHash });
      expect(contractorSync.status).toBe(403);

      const officerAdminSync = await request(app)
        .post('/api/v1/super-admin/tenders/sync')
        .set('Authorization', `Bearer ${officerToken}`)
        .send({});
      expect(officerAdminSync.status).toBe(403);

      // 10. Indexer RPC failure resilience + checkpoint recovery across restart
      const failingIndexer = new TenderBlockchainIndexer({
        provider: makeProvider({ shouldThrow: true }),
        contract: makeContract(),
        contractAddress: tmAddr,
        chainId: 11155111,
      });
      const failSummary = await failingIndexer.syncOnce();
      expect(failSummary.errors.length).toBeGreaterThanOrEqual(1);

      const recoveringIndexer = new TenderBlockchainIndexer({
        provider: makeProvider(),
        contract: makeContract([{ transactionHash: sampleTxHash }]),
        contractAddress: tmAddr,
        chainId: 11155111,
      });
      const recSummary = await recoveringIndexer.syncOnce();
      expect(recSummary.errors).toHaveLength(0);
      expect(recSummary.alreadySyncedCount).toBeGreaterThanOrEqual(1);
    });

    it('Verifies BiddingSystem.registerContractor receipts, enforces GOVERNMENT_ADMIN RBAC, and checks contractor eligibility', async () => {
      const { blockchainSyncService } = require('../src/services/blockchainSyncService');

      const bsAddr = getDeployedContractAddress('BiddingSystem')!;
      const bsAbi = deploymentData.contracts.BiddingSystem.abi;
      const bsIface = new ethers.Interface(bsAbi);

      const contractorWallet = '0x1111111111111111111111111111111111111111';
      const regNum = 'CIN-U45200MH2026PTC001122';
      const txHash = '0x' + 'e'.repeat(64);
      const encoded = bsIface.encodeEventLog('ContractorRegistered', [contractorWallet, regNum]);

      const mockBsReceipt = {
        status: 1,
        to: bsAddr,
        blockNumber: 12349200,
        gasUsed: 78000n,
        logs: [{ address: bsAddr, topics: encoded.topics, data: encoded.data, index: 0 }],
      };

      const makeBsProvider = () =>
        ({
          getNetwork: async () => ({ chainId: 11155111n }),
          getTransaction: async () => ({ hash: txHash, to: bsAddr, chainId: 11155111n }),
          getTransactionReceipt: async () => mockBsReceipt,
        }) as any;

      const adminRole = ethers.keccak256(ethers.toUtf8Bytes('ADMIN_ROLE'));
      const officerRole = ethers.keccak256(ethers.toUtf8Bytes('DEPARTMENT_OFFICER_ROLE'));
      const makeBsContract = (isReg = true) =>
        ({
          interface: bsIface,
          contractors: async () => ({ registrationNumber: isReg ? regNum : '', isRegistered: isReg, isBlacklisted: false }),
          ADMIN_ROLE: async () => adminRole,
          DEPARTMENT_OFFICER_ROLE: async () => officerRole,
          hasRole: async () => false,
        }) as any;

      const verifyOk = await blockchainSyncService.verifyContractorRegistrationTransaction({
        txHash,
        expectedWallet: contractorWallet,
        providerOverride: makeBsProvider(),
        contractOverride: makeBsContract(true),
        expectedContractAddress: bsAddr,
        expectedChainId: 11155111n,
      });
      expect(verifyOk.isValid).toBe(true);
      expect(verifyOk.data?.walletAddress).toBe(contractorWallet);
      expect(verifyOk.data?.registrationNumber).toBe(regNum);

      // Unauthorized roles blocked (403)
      for (const tok of [officerToken, contractorToken, engineerToken, financeToken]) {
        const denied = await request(app)
          .post('/api/v1/tenders/contractors')
          .set('Authorization', `Bearer ${tok}`)
          .send({
            walletAddress: contractorWallet,
            companyName: 'Sahyadri Infra Builders',
            registrationNumber: regNum,
            panNumber: 'AABCS1234E',
            gstin: '27AABCS1234E1Z5',
            isSimulated: true,
          });
        expect(denied.status).toBe(403);
      }

      // GOVERNMENT_ADMIN authorized registration persists contractor & check eligibility endpoint works
      const regRes = await request(app)
        .post('/api/v1/tenders/contractors')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          walletAddress: contractorWallet,
          companyName: 'Sahyadri Infra Builders',
          registrationNumber: regNum,
          panNumber: 'AABCS1234E',
          gstin: '27AABCS1234E1Z5',
          isSimulated: true,
        });
      expect(regRes.status).toBe(201);
      expect(regRes.body.data.walletAddress).toBe(contractorWallet);
      expect(regRes.body.data.isVerified).toBe(true);

      const eligMock = await blockchainSyncService.checkContractorEligibilityOnChain(contractorWallet, {
        provider: makeBsProvider(),
        biddingAddress: bsAddr,
        biddingContract: makeBsContract(true),
      });
      expect(eligMock.isRegistered).toBe(true);
      expect(eligMock.isBlacklisted).toBe(false);
    });
  });

  describe('12. Default Contractors Restoration, Demo Removal & Bidding/Award Guards', () => {
    it('Lists both default verified contractors and excludes demo contractor entries', async () => {
      const storeData = (dbStore as any).data;
      storeData.contractors.push({
        id: 'contractor-demo-excluded',
        companyName: 'TenderTrace Demo Contractor',
        registrationNumber: 'DEMO-TT-001',
        walletAddress: '0x000000000000000000000000000000000000dEaD',
        contractorType: 'DEMO',
        isVerified: false,
      });

      try {
        const res = await request(app)
          .get('/api/v1/tenders/contractors')
          .set('Authorization', `Bearer ${officerToken}`);
        expect(res.status).toBe(200);
        const list = res.body.data;
        const names = list.map((c: any) => c.companyName);
        expect(names).toContain('Apex Infra Projects Pvt Ltd');
        expect(names).toContain('Bharat Infrastructure Consortium');
        expect(names).not.toContain('TenderTrace Demo Contractor');
        const apexRec = list.find((c: any) => c.companyName === 'Apex Infra Projects Pvt Ltd');
        const bharatRec = list.find((c: any) => c.companyName === 'Bharat Infrastructure Consortium');
        expect(apexRec?.walletAddress).toBe('0xEb73E9ca8df1A555AECD8d7cF2d74E43Ba2Cda8D');
        expect(bharatRec?.walletAddress).toBe('0x7cCf171C274072c592aA7442cB1e4df12BdAaE86');
      } finally {
        storeData.contractors = storeData.contractors.filter(
          (c: any) => c.id !== 'contractor-demo-excluded'
        );
      }
    });

    it('Enforces Sepolia BiddingSystem registration, wallet match, closed-tender & preimage guards', async () => {
      const { blockchainSyncService } = require('../src/services/blockchainSyncService');
      const bsAddr = getDeployedContractAddress('BiddingSystem')!;
      const bsIface = new ethers.Interface(deploymentData.contracts.BiddingSystem.abi);
      const apexWallet = '0xEb73E9ca8df1A555AECD8d7cF2d74E43Ba2Cda8D';
      const wrongWallet = '0x7cCf171C274072c592aA7442cB1e4df12BdAaE86';
      const onChainTid = 991n;
      const commitmentHash = '0x' + 'c'.repeat(64);
      const txHash = '0x' + 'f0'.repeat(32);
      const encodedCommit = bsIface.encodeEventLog('BidCommitmentSubmitted', [
        onChainTid,
        apexWallet,
        commitmentHash,
        1766000000n,
      ]);

      const makeProvider = (fromAddr: string) =>
        ({
          getNetwork: async () => ({ chainId: 11155111n }),
          getTransaction: async () => ({ hash: txHash, to: bsAddr, from: fromAddr, chainId: 11155111n }),
          getTransactionReceipt: async () => ({
            status: 1,
            to: bsAddr,
            from: fromAddr,
            blockNumber: 12350000,
            gasUsed: 85000n,
            logs: [{ address: bsAddr, topics: encodedCommit.topics, data: encodedCommit.data, index: 0 }],
          }),
        }) as any;

      const makeContract = (isRegistered: boolean, isBlacklisted = false) =>
        ({
          interface: bsIface,
          contractors: async () => ({
            registrationNumber: isRegistered ? 'CIN-U45200MH2014PTC254890' : '',
            isRegistered,
            isBlacklisted,
          }),
          ADMIN_ROLE: async () => ethers.keccak256(ethers.toUtf8Bytes('ADMIN_ROLE')),
          DEPARTMENT_OFFICER_ROLE: async () => ethers.keccak256(ethers.toUtf8Bytes('DEPARTMENT_OFFICER_ROLE')),
          hasRole: async () => false,
        }) as any;

      // Unregistered contractor blocked on live BiddingSystem verification
      const unregVerify = await blockchainSyncService.verifyBidTransaction({
        txHash,
        expectedEvent: 'BidCommitmentSubmitted',
        expectedWallet: apexWallet,
        expectedOnChainTenderId: onChainTid,
        expectedCommitmentHash: commitmentHash,
        providerOverride: makeProvider(apexWallet),
        contractOverride: makeContract(false),
        expectedContractAddress: bsAddr,
        expectedChainId: 11155111n,
      });
      expect(unregVerify.isValid).toBe(false);
      expect(unregVerify.error).toMatch(/not registered/i);

      // Registered default contractor passes eligibility + verified bid tx
      const eligRes = await blockchainSyncService.checkContractorEligibilityOnChain(apexWallet, {
        provider: makeProvider(apexWallet),
        biddingAddress: bsAddr,
        biddingContract: makeContract(true, false),
      });
      expect(eligRes.isRegistered).toBe(true);
      expect(eligRes.isBlacklisted).toBe(false);

      const okVerify = await blockchainSyncService.verifyBidTransaction({
        txHash,
        expectedEvent: 'BidCommitmentSubmitted',
        expectedWallet: apexWallet,
        expectedOnChainTenderId: onChainTid,
        expectedCommitmentHash: commitmentHash,
        providerOverride: makeProvider(apexWallet),
        contractOverride: makeContract(true, false),
        expectedContractAddress: bsAddr,
        expectedChainId: 11155111n,
      });
      expect(okVerify.isValid).toBe(true);

      // Wrong MetaMask signer rejected
      const wrongSigner = await blockchainSyncService.verifyBidTransaction({
        txHash,
        expectedEvent: 'BidCommitmentSubmitted',
        expectedWallet: apexWallet,
        expectedOnChainTenderId: onChainTid,
        expectedCommitmentHash: commitmentHash,
        providerOverride: makeProvider(wrongWallet),
        contractOverride: makeContract(true, false),
        expectedContractAddress: bsAddr,
        expectedChainId: 11155111n,
      });
      expect(wrongSigner.isValid).toBe(false);
      expect(wrongSigner.error).toMatch(/Wrong MetaMask signer/i);

      // Closed / Evaluation tender rejects new bid commitments
      const closedTender = await request(app)
        .post('/api/v1/tenders')
        .set('Authorization', `Bearer ${officerToken}`)
        .send({
          title: 'Closed Tender Guard Check',
          description: 'Verifies closed tenders reject sealed commitments.',
          estimatedBudgetRupees: 1500000,
          bidClosingDate: new Date(Date.now() + 86400000).toISOString(),
          isSimulated: true,
        });
      expect(closedTender.status).toBe(201);
      const cTid = closedTender.body.data.id;
      await request(app)
        .post(`/api/v1/tenders/${cTid}/close`)
        .set('Authorization', `Bearer ${officerToken}`)
        .send({ isSimulated: true });
      const closedBid = await request(app)
        .post(`/api/v1/tenders/${cTid}/bids/commit`)
        .set('Authorization', `Bearer ${contractorToken}`)
        .send({ commitmentHash, isSimulated: true });
      expect(closedBid.status).toBe(400);

      // Awarding an unverified / demo contractor or bidder without revealed bid is rejected
      const unverifiedC = {
        id: 'contractor-unverified-test',
        companyName: 'Unverified Test Corp',
        registrationNumber: 'UNVER-001',
        walletAddress: '0x2222222222222222222222222222222222222222',
        contractorType: 'DEMO',
        isVerified: false,
      };
      (dbStore as any).data.contractors.push(unverifiedC);
      try {
        const badAward = await request(app)
          .post(`/api/v1/tenders/${cTid}/award`)
          .set('Authorization', `Bearer ${officerToken}`)
          .send({
            contractorId: unverifiedC.id,
            awardedAmountRupees: 1400000,
            isSimulated: true,
          });
        expect(badAward.status).toBe(400);

        // Awarding a tender that already has a sealed/unrevealed bid to Bharat without reveal fails
        await (dbStore as any).createBid({
          tenderId: cTid,
          contractorId: 'contractor-apex-001',
          commitmentHash,
          commitmentVersion: 2,
          status: 'SUBMITTED_COMMITMENT',
        });
        const nonBidderAward = await request(app)
          .post(`/api/v1/tenders/${cTid}/award`)
          .set('Authorization', `Bearer ${officerToken}`)
          .send({
            contractorId: 'contractor-bharat-002',
            awardedAmountRupees: 1400000,
            isSimulated: true,
          });
        expect(nonBidderAward.status).toBe(400);
      } finally {
        (dbStore as any).data.contractors = (dbStore as any).data.contractors.filter(
          (c: any) => c.id !== unverifiedC.id
        );
      }
    });

    it('Supports independent Bharat Infrastructure login & sealed bidding, blocks blacklisted/demo accounts, and preserves existing records', async () => {
      const { blockchainSyncService } = require('../src/services/blockchainSyncService');
      const bsAddr = getDeployedContractAddress('BiddingSystem')!;
      const bsIface = new ethers.Interface(deploymentData.contracts.BiddingSystem.abi);

      // 1. Apex & Bharat independently authenticate with their corrected mapped wallets
      const apexLogin = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'contact@apexinfra.com', password: 'Password@123' });
      expect(apexLogin.status).toBe(200);
      expect(apexLogin.body.data.user.contractorId).toBe('contractor-apex-001');
      expect(apexLogin.body.data.user.walletAddress).toBe('0xEb73E9ca8df1A555AECD8d7cF2d74E43Ba2Cda8D');

      const bharatLogin = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'contact@bharatinfra.com', password: 'Password@123' });
      expect(bharatLogin.status).toBe(200);
      expect(bharatLogin.body.data.user.contractorId).toBe('contractor-bharat-002');
      expect(bharatLogin.body.data.user.walletAddress).toBe('0x7cCf171C274072c592aA7442cB1e4df12BdAaE86');
      const bharatToken = bharatLogin.body.data.tokens.accessToken;

      // 2. Unauthorized contractor wallet (Bharat) cannot register contractors on-chain via API
      const unauthReg = await request(app)
        .post('/api/v1/tenders/contractors')
        .set('Authorization', `Bearer ${bharatToken}`)
        .send({
          walletAddress: '0x7cCf171C274072c592aA7442cB1e4df12BdAaE86',
          companyName: 'Bharat Infrastructure Consortium',
          registrationNumber: 'CIN-U45201DL2016PTC301245',
          isSimulated: true,
        });
      expect(unauthReg.status).toBe(403);

      // 3. Create & publish a tender; both Apex & Bharat view and submit/reveal V2 bids
      const newTender = await request(app)
        .post('/api/v1/tenders')
        .set('Authorization', `Bearer ${officerToken}`)
        .send({
          title: 'Dual Contractor V2 Sealed Bidding Verification Tender',
          description: 'Verifies both default contractors participate cleanly.',
          estimatedBudgetRupees: 2500000,
          bidClosingDate: new Date(Date.now() + 86400000).toISOString(),
          isSimulated: true,
        });
      expect(newTender.status).toBe(201);
      const tId = newTender.body.data.id;
      const onChainTid = BigInt(newTender.body.data.onChainTenderId);

      const pubRes = await request(app)
        .post(`/api/v1/tenders/${tId}/publish`)
        .set('Authorization', `Bearer ${officerToken}`)
        .send({ isSimulated: true });
      expect(pubRes.status).toBe(200);

      const bharatTenders = await request(app)
        .get('/api/v1/tenders')
        .set('Authorization', `Bearer ${bharatToken}`);
      expect(bharatTenders.status).toBe(200);
      expect(bharatTenders.body.data.some((t: any) => t.id === tId)).toBe(true);

      const domainTag = ethers.keccak256(ethers.toUtf8Bytes('TENDERTRACE_BID_V2'));
      const bharatAmount = 240000000n;
      const bharatNonce = 'bharat_v2_secret_nonce';
      const bharatWallet = '0x7cCf171C274072c592aA7442cB1e4df12BdAaE86';
      const bharatHash = ethers.keccak256(
        ethers.solidityPacked(
          ['bytes32', 'uint256', 'address', 'uint256', 'address', 'uint256', 'bytes32'],
          [
            domainTag,
            11155111n,
            bsAddr,
            onChainTid,
            bharatWallet,
            bharatAmount,
            ethers.encodeBytes32String(bharatNonce),
          ]
        )
      );

      // Wallet mismatch: Bharat user temporarily pointing to Apex wallet is rejected (403)
      const storeData = (dbStore as any).data;
      const bharatUserRow = storeData.users.find((u: any) => u.email === 'contact@bharatinfra.com');
      const originalBharatWallet = bharatUserRow.walletAddress;
      bharatUserRow.walletAddress = '0xEb73E9ca8df1A555AECD8d7cF2d74E43Ba2Cda8D';
      try {
        const crossWalletCommit = await request(app)
          .post(`/api/v1/tenders/${tId}/bids/commit`)
          .set('Authorization', `Bearer ${bharatToken}`)
          .send({ commitmentHash: bharatHash, isSimulated: true });
        expect(crossWalletCommit.status).toBe(403);
      } finally {
        bharatUserRow.walletAddress = originalBharatWallet;
      }

      const bharatCommit = await request(app)
        .post(`/api/v1/tenders/${tId}/bids/commit`)
        .set('Authorization', `Bearer ${bharatToken}`)
        .send({ commitmentHash: bharatHash, isSimulated: true });
      expect(bharatCommit.status).toBe(201);

      const bharatReveal = await request(app)
        .post(`/api/v1/tenders/${tId}/bids/reveal`)
        .set('Authorization', `Bearer ${bharatToken}`)
        .send({ bidAmountPaise: bharatAmount.toString(), nonce: bharatNonce, isSimulated: true });
      expect(bharatReveal.status).toBe(200);
      expect(bharatReveal.body.data.status).toBe('REVEALED');

      // 4. Blacklisted contractor rejected by eligibility check and verifyBidTransaction
      const txHashBlack = '0x' + 'b1'.repeat(32);
      const bharatEncoded = bsIface.encodeEventLog('BidCommitmentSubmitted', [
        onChainTid,
        bharatWallet,
        bharatHash,
        1766000000n,
      ]);
      const blackContract = {
        interface: bsIface,
        contractors: async () => ({
          registrationNumber: 'CIN-U45201DL2016PTC301245',
          isRegistered: true,
          isBlacklisted: true,
        }),
        ADMIN_ROLE: async () => ethers.keccak256(ethers.toUtf8Bytes('ADMIN_ROLE')),
        DEPARTMENT_OFFICER_ROLE: async () => ethers.keccak256(ethers.toUtf8Bytes('DEPARTMENT_OFFICER_ROLE')),
        hasRole: async () => false,
      } as any;
      const blackProvider = {
        getNetwork: async () => ({ chainId: 11155111n }),
        getTransaction: async () => ({
          hash: txHashBlack,
          to: bsAddr,
          from: bharatWallet,
          chainId: 11155111n,
        }),
        getTransactionReceipt: async () => ({
          status: 1,
          to: bsAddr,
          from: bharatWallet,
          blockNumber: 12350010,
          gasUsed: 84000n,
          logs: [{ address: bsAddr, topics: bharatEncoded.topics, data: bharatEncoded.data, index: 0 }],
        }),
      } as any;

      const blackVerify = await blockchainSyncService.verifyBidTransaction({
        txHash: txHashBlack,
        expectedEvent: 'BidCommitmentSubmitted',
        expectedWallet: bharatWallet,
        expectedOnChainTenderId: onChainTid,
        expectedCommitmentHash: bharatHash,
        providerOverride: blackProvider,
        contractOverride: blackContract,
        expectedContractAddress: bsAddr,
        expectedChainId: 11155111n,
      });
      expect(blackVerify.isValid).toBe(false);
      expect(blackVerify.error).toMatch(/blacklisted/i);

      // 5. Deactivated Demo Contractor user cannot log in (403)
      const demoPassHash = await bcrypt.hash('DemoBlocked@123', 10);
      storeData.users.push({
        id: 'user-demo-blocked',
        email: 'demo-tt-001@wallet.tendertrace.local',
        passwordHash: demoPassHash,
        fullName: 'TenderTrace Demo Contractor',
        role: 'CONTRACTOR',
        walletAddress: null,
        walletVerified: false,
        contractorId: null,
        isActive: false,
      });
      try {
        const demoLoginRes = await request(app)
          .post('/api/v1/auth/login')
          .send({ email: 'demo-tt-001@wallet.tendertrace.local', password: 'DemoBlocked@123' });
        expect(demoLoginRes.status).toBe(403);
      } finally {
        storeData.users = storeData.users.filter((u: any) => u.id !== 'user-demo-blocked');
      }

      // 6. Existing historical tender & seed bids remain intact
      const existingBids = await request(app)
        .get('/api/v1/tenders/tender-pwd-089/bids')
        .set('Authorization', `Bearer ${officerToken}`);
      expect(existingBids.status).toBe(200);
      expect(existingBids.body.data.length).toBeGreaterThanOrEqual(2);
    });
  });

  describe('13. Close Bidding Sepolia Synchronization, On-Chain Gating & Review Restrictions', () => {
    it('Enforces Sepolia closure before review/reveal, handles pending/failed txs, and rejects invalid/duplicate reveals or premature awards', async () => {
      const { blockchainSyncService } = require('../src/services/blockchainSyncService');
      const tmAddr = getDeployedContractAddress('TenderManagement')!;
      const bsAddr = getDeployedContractAddress('BiddingSystem')!;
      const tmIface = new ethers.Interface(deploymentData.contracts.TenderManagement.abi);
      const bsIface = new ethers.Interface(deploymentData.contracts.BiddingSystem.abi);

      const officerWallet = '0xb3E0c4B020a07CbF73ee530363e4DdC2603d7b37';
      const apexWallet = '0xEb73E9ca8df1A555AECD8d7cF2d74E43Ba2Cda8D';
      const onChainTid = 777n;
      const storeData = (dbStore as any).data;
      const sepoliaTenderId = `tender-sepolia-sync-${Date.now()}`;
      const futureClose = new Date(Date.now() + 86400000 * 10);

      storeData.tenders.push({
        id: sepoliaTenderId,
        tenderNumber: 'TN/PWD/2026/777',
        title: 'Sepolia Closure Sync Test Tender',
        description: 'Tests strict on-chain closure gating',
        departmentId: 'dept-pwd-001',
        estimatedBudgetPaise: 500000000n,
        category: 'Roads & Highways',
        location: 'Pune',
        status: 'PUBLISHED',
        bidOpeningDate: new Date(),
        bidClosingDate: futureClose,
        onChainTenderId: onChainTid,
        chainId: 11155111,
        contractAddress: tmAddr.toLowerCase(),
        blockchainNetwork: 'sepolia',
        syncStatus: 'SYNCED',
        verificationStatus: 'VERIFIED',
        isArchived: false,
      });

      // Apex submits V2 sealed commitment while tender is PUBLISHED on Sepolia
      const domainTag = ethers.keccak256(ethers.toUtf8Bytes('TENDERTRACE_BID_V2'));
      const apexAmount = 475000000n;
      const apexNonce = 'apex_sync_guard_nonce';
      const apexCommitHash = ethers.keccak256(
        ethers.solidityPacked(
          ['bytes32', 'uint256', 'address', 'uint256', 'address', 'uint256', 'bytes32'],
          [
            domainTag,
            11155111n,
            bsAddr,
            onChainTid,
            apexWallet,
            apexAmount,
            ethers.encodeBytes32String(apexNonce),
          ]
        )
      );
      await (dbStore as any).createBid({
        tenderId: sepoliaTenderId,
        contractorId: 'contractor-apex-001',
        commitmentHash: apexCommitHash,
        commitmentVersion: 2,
        status: 'SUBMITTED_COMMITMENT',
      });

      const closureSpy = jest.spyOn(blockchainSyncService, 'getTenderOnChainClosureState');
      const verifyCloseSpy = jest.spyOn(blockchainSyncService, 'verifyTenderClosedTransaction');
      const verifyBidSpy = jest.spyOn(blockchainSyncService, 'verifyBidTransaction');

      try {
        // 1. Bidding remains open on Sepolia -> reveal & review disabled; unrevealed amount stays Sealed
        closureSpy.mockResolvedValue({
          available: true,
          onChainStatus: 'PUBLISHED',
          bidClosingTime: Math.floor(futureClose.getTime() / 1000),
          currentBlockTimestamp: Math.floor(Date.now() / 1000),
          secondsRemaining: 864000,
          deadlineReached: false,
          canCloseOnChain: false,
          canRevealOnChain: false,
          closureConfirmedOnChain: false,
          tenderAddress: tmAddr,
          rpcError: null,
        });

        const openStatusRes = await request(app)
          .get(`/api/v1/tenders/${sepoliaTenderId}/closure-status`)
          .set('Authorization', `Bearer ${officerToken}`);
        expect(openStatusRes.status).toBe(200);
        expect(openStatusRes.body.data.closureConfirmedOnChain).toBe(false);
        expect(openStatusRes.body.data.canRevealBids).toBe(false);
        expect(openStatusRes.body.data.canReviewRevealedBids).toBe(false);
        expect(openStatusRes.body.data.canSubmitCommitment).toBe(true);
        expect(openStatusRes.body.data.openingReached).toBe(true);
        expect(typeof openStatusRes.body.data.closingDateIso).toBe('string');

        const officerBidsWhileOpen = await request(app)
          .get(`/api/v1/tenders/${sepoliaTenderId}/bids`)
          .set('Authorization', `Bearer ${officerToken}`);
        expect(officerBidsWhileOpen.status).toBe(200);
        expect(officerBidsWhileOpen.body.meta.closureConfirmedOnChain).toBe(false);
        expect(officerBidsWhileOpen.body.meta.canReviewRevealedBids).toBe(false);
        expect(officerBidsWhileOpen.body.data[0].bidAmountFormatted).toBe('Sealed');

        // Simulated close rejected on Sepolia-anchored tender (403)
        const simCloseDenied = await request(app)
          .post(`/api/v1/tenders/${sepoliaTenderId}/close`)
          .set('Authorization', `Bearer ${officerToken}`)
          .send({ isSimulated: true });
        expect(simCloseDenied.status).toBe(403);

        // Premature close without Sepolia confirmation rejected (400), PG stays PUBLISHED
        const earlyCloseDenied = await request(app)
          .post(`/api/v1/tenders/${sepoliaTenderId}/close`)
          .set('Authorization', `Bearer ${officerToken}`)
          .send({});
        expect(earlyCloseDenied.status).toBe(400);

        // 2. PG manually desynchronized to EVALUATION while Sepolia says PUBLISHED -> review & reveal still blocked
        const tRef = storeData.tenders.find((x: any) => x.id === sepoliaTenderId);
        tRef.status = 'EVALUATION';
        const mismatchStatus = await request(app)
          .get(`/api/v1/tenders/${sepoliaTenderId}/closure-status`)
          .set('Authorization', `Bearer ${contractorToken}`);
        expect(mismatchStatus.status).toBe(200);
        expect(mismatchStatus.body.data.pgOutOfSync).toBe(true);
        expect(mismatchStatus.body.data.closureConfirmedOnChain).toBe(false);
        expect(mismatchStatus.body.data.canRevealBids).toBe(false);
        expect(mismatchStatus.body.data.canReviewRevealedBids).toBe(false);

        const earlyRevealDenied = await request(app)
          .post(`/api/v1/tenders/${sepoliaTenderId}/bids/reveal`)
          .set('Authorization', `Bearer ${contractorToken}`)
          .send({
            bidAmountPaise: apexAmount.toString(),
            nonce: apexNonce,
            blockchainTxHash: '0x' + '11'.repeat(32),
          });
        expect(earlyRevealDenied.status).toBe(400);
        expect(earlyRevealDenied.body.error).toMatch(/before bidding closes/i);
        tRef.status = 'PUBLISHED';

        // 3 & 4 & 12. Real verifyTenderClosedTransaction rejects pending (receipt=null), reverted (status=0), wrong chainId (31337), and wrong signer
        const closeTxHash = '0x' + '71'.repeat(32);
        const closedEvent = tmIface.encodeEventLog('TenderClosed', [onChainTid, BigInt(Math.floor(Date.now() / 1000))]);

        const pendingRes = await blockchainSyncService.verifyTenderClosedTransaction({
          txHash: closeTxHash,
          expectedOnChainTenderId: onChainTid,
          signerWallet: officerWallet,
          expectedContractAddress: tmAddr,
          expectedChainId: 11155111n,
          providerOverride: {
            getNetwork: async () => ({ chainId: 11155111n }),
            getTransaction: async () => ({ hash: closeTxHash, to: tmAddr, from: officerWallet, chainId: 11155111n }),
            getTransactionReceipt: async () => null,
          } as any,
          contractOverride: { interface: tmIface } as any,
        });
        expect(pendingRes.isValid).toBe(false);
        expect(pendingRes.status).toBe('PENDING');

        const revertedRes = await blockchainSyncService.verifyTenderClosedTransaction({
          txHash: closeTxHash,
          expectedOnChainTenderId: onChainTid,
          signerWallet: officerWallet,
          expectedContractAddress: tmAddr,
          expectedChainId: 11155111n,
          providerOverride: {
            getNetwork: async () => ({ chainId: 11155111n }),
            getTransaction: async () => ({ hash: closeTxHash, to: tmAddr, from: officerWallet, chainId: 11155111n }),
            getTransactionReceipt: async () => ({ status: 0, to: tmAddr, from: officerWallet, logs: [] }),
          } as any,
          contractOverride: { interface: tmIface } as any,
        });
        expect(revertedRes.isValid).toBe(false);
        expect(revertedRes.status).toBe('REVERTED');

        const wrongNetClose = await blockchainSyncService.verifyTenderClosedTransaction({
          txHash: closeTxHash,
          expectedOnChainTenderId: onChainTid,
          signerWallet: officerWallet,
          expectedContractAddress: tmAddr,
          expectedChainId: 11155111n,
          providerOverride: {
            getNetwork: async () => ({ chainId: 31337n }),
            getTransaction: async () => ({ hash: closeTxHash, to: tmAddr, from: officerWallet, chainId: 31337n }),
            getTransactionReceipt: async () => ({ status: 1, to: tmAddr, from: officerWallet, logs: [] }),
          } as any,
          contractOverride: { interface: tmIface } as any,
        });
        expect(wrongNetClose.isValid).toBe(false);
        expect(wrongNetClose.error).toMatch(/Wrong network/i);

        // API route keeps PG PUBLISHED when closure tx fails/pending
        verifyCloseSpy.mockResolvedValueOnce({
          isValid: false,
          status: 'PENDING',
          error: 'Close Bidding transaction is still pending on Sepolia.',
        });
        const apiPendingClose = await request(app)
          .post(`/api/v1/tenders/${sepoliaTenderId}/close`)
          .set('Authorization', `Bearer ${officerToken}`)
          .send({ blockchainTxHash: closeTxHash });
        expect(apiPendingClose.status).toBe(409);
        expect(tRef.status).toBe('PUBLISHED');

        // 5. Confirmed TenderClosed receipt on Sepolia transitions PG cleanly and enables reveal
        const confirmedCloseCheck = await blockchainSyncService.verifyTenderClosedTransaction({
          txHash: closeTxHash,
          expectedOnChainTenderId: onChainTid,
          signerWallet: officerWallet,
          expectedContractAddress: tmAddr,
          expectedChainId: 11155111n,
          providerOverride: {
            getNetwork: async () => ({ chainId: 11155111n }),
            getTransaction: async () => ({ hash: closeTxHash, to: tmAddr, from: officerWallet, chainId: 11155111n }),
            getTransactionReceipt: async () => ({
              status: 1,
              to: tmAddr,
              from: officerWallet,
              blockNumber: 12369000,
              gasUsed: 42000n,
              logs: [{ address: tmAddr, topics: closedEvent.topics, data: closedEvent.data, index: 0 }],
            }),
          } as any,
          contractOverride: {
            interface: tmIface,
            getTender: async () => ({ status: 2n }),
          } as any,
        });
        expect(confirmedCloseCheck.isValid).toBe(true);

        verifyCloseSpy.mockResolvedValueOnce(confirmedCloseCheck);
        const apiCloseOk = await request(app)
          .post(`/api/v1/tenders/${sepoliaTenderId}/close`)
          .set('Authorization', `Bearer ${officerToken}`)
          .send({ blockchainTxHash: closeTxHash });
        expect(apiCloseOk.status).toBe(200);
        expect(tRef.status).toBe('EVALUATION');

        closureSpy.mockResolvedValue({
          available: true,
          onChainStatus: 'EVALUATION',
          bidClosingTime: Math.floor(futureClose.getTime() / 1000),
          currentBlockTimestamp: Math.floor(Date.now() / 1000),
          secondsRemaining: 0,
          deadlineReached: true,
          canCloseOnChain: false,
          canRevealOnChain: true,
          closureConfirmedOnChain: true,
          tenderAddress: tmAddr,
          rpcError: null,
        });

        // 10. Award blocked before valid revealed bid
        const preRevealAward = await request(app)
          .post(`/api/v1/tenders/${sepoliaTenderId}/award`)
          .set('Authorization', `Bearer ${officerToken}`)
          .send({
            contractorId: 'contractor-apex-001',
            awardedAmountRupees: 4750000,
            blockchainTxHash: '0x' + 'aa'.repeat(32),
          });
        expect(preRevealAward.status).toBe(400);

        // 7. Contractor cannot reveal another contractor's commitment (Bharat has no bid here -> 404)
        const bharatLogin = await request(app)
          .post('/api/v1/auth/login')
          .send({ email: 'contact@bharatinfra.com', password: 'Password@123' });
        const bharatTok = bharatLogin.body.data.tokens.accessToken;
        const bharatRevealOther = await request(app)
          .post(`/api/v1/tenders/${sepoliaTenderId}/bids/reveal`)
          .set('Authorization', `Bearer ${bharatTok}`)
          .send({
            bidAmountPaise: apexAmount.toString(),
            nonce: apexNonce,
            blockchainTxHash: '0x' + 'bb'.repeat(32),
          });
        expect(bharatRevealOther.status).toBe(404);

        // 8. Invalid amount or nonce rejected (400)
        const badReveal = await request(app)
          .post(`/api/v1/tenders/${sepoliaTenderId}/bids/reveal`)
          .set('Authorization', `Bearer ${contractorToken}`)
          .send({
            bidAmountPaise: '100',
            nonce: apexNonce,
            blockchainTxHash: '0x' + 'cc'.repeat(32),
          });
        expect(badReveal.status).toBe(400);

        // Valid reveal succeeds & enables officer bid review
        const revealTxHash = '0x' + '81'.repeat(32);
        verifyBidSpy.mockResolvedValueOnce({
          isValid: true,
          data: {
            txHash: revealTxHash,
            walletAddress: apexWallet,
            tenderId: onChainTid,
            contractAddress: bsAddr.toLowerCase(),
            blockNumber: 12369010n,
            gasUsed: 75000n,
            chainId: 11155111,
          },
        });
        const goodReveal = await request(app)
          .post(`/api/v1/tenders/${sepoliaTenderId}/bids/reveal`)
          .set('Authorization', `Bearer ${contractorToken}`)
          .send({
            bidAmountPaise: apexAmount.toString(),
            nonce: apexNonce,
            blockchainTxHash: revealTxHash,
          });
        expect(goodReveal.status).toBe(200);
        expect(goodReveal.body.data.status).toBe('REVEALED');

        // 9. Duplicate reveal rejected safely (409)
        const dupReveal = await request(app)
          .post(`/api/v1/tenders/${sepoliaTenderId}/bids/reveal`)
          .set('Authorization', `Bearer ${contractorToken}`)
          .send({
            bidAmountPaise: apexAmount.toString(),
            nonce: apexNonce,
            blockchainTxHash: '0x' + '82'.repeat(32),
          });
        expect(dupReveal.status).toBe(409);

        // 6. Now Officer can review revealed bid (and closureConfirmedOnChain=true)
        const officerReviewRes = await request(app)
          .get(`/api/v1/tenders/${sepoliaTenderId}/bids`)
          .set('Authorization', `Bearer ${officerToken}`);
        expect(officerReviewRes.status).toBe(200);
        expect(officerReviewRes.body.meta.closureConfirmedOnChain).toBe(true);
        expect(officerReviewRes.body.meta.canReviewRevealedBids).toBe(true);
        expect(officerReviewRes.body.data[0].bidAmountPaise).toBe(apexAmount.toString());
      } finally {
        closureSpy.mockRestore();
        verifyCloseSpy.mockRestore();
        verifyBidSpy.mockRestore();
        storeData.tenders = storeData.tenders.filter((x: any) => x.id !== sepoliaTenderId);
        storeData.bids = storeData.bids.filter((b: any) => b.tenderId !== sepoliaTenderId);
      }
    });
  });

  describe('14. Budget Allocation Verification, Retry Idempotency & Wallet Authorization', () => {
    it('Validates authorized ADMIN_ROLE wallet, rejects unauthorized/wrong-chain/reverted txs, and supports idempotent retry without duplicate records', async () => {
      const { blockchainSyncService } = require('../src/services/blockchainSyncService');
      const fundAddr = getDeployedContractAddress('FundManagement')!;
      const fundIface = new ethers.Interface(deploymentData.contracts.FundManagement.abi);
      const adminWallet = '0xcb6e75935B5CA6203bd1fbe7Eff2876F421a9163';
      const wrongWallet = '0x1111111111111111111111111111111111111111';
      const wrongContractAddr = '0x2222222222222222222222222222222222222222';
      const adminRoleHash = ethers.id('ADMIN_ROLE');

      const storeData = (dbStore as any).data;
      const projAId = `proj-budget-a-${Date.now()}`;
      const projBId = `proj-budget-b-${Date.now()}`;
      const onChainProjA = 900101n;
      const onChainProjB = 900102n;
      const budgetPaise = 485000000n;
      const txHashA = '0x' + 'a1'.repeat(32);
      const txHashFailed = '0x' + 'f1'.repeat(32);
      const txHashWrongChain = '0x' + 'c1'.repeat(32);
      const txHashWrongContract = '0x' + 'b1'.repeat(32);
      const txHashOther = '0x' + 'd1'.repeat(32);

      storeData.projects.push(
        {
          id: projAId,
          projectCode: 'PRJ/2026/PWD/901',
          tenderId: 'tender-budget-test-1',
          contractorId: 'ctr-001',
          onChainProjectId: onChainProjA,
          title: 'Budget Sync Primary Test Project',
          totalBudgetPaise: budgetPaise,
          budgetAllocated: false,
          budgetAllocationTxHash: null,
          status: 'ACTIVE',
        },
        {
          id: projBId,
          projectCode: 'PRJ/2026/PWD/902',
          tenderId: 'tender-budget-test-2',
          contractorId: 'ctr-001',
          onChainProjectId: onChainProjB,
          title: 'Budget Sync Secondary Test Project',
          totalBudgetPaise: budgetPaise,
          budgetAllocated: false,
          budgetAllocationTxHash: null,
          status: 'ACTIVE',
        }
      );

      const encodedAllocatedLogA = fundIface.encodeEventLog('BudgetAllocated', [
        onChainProjA,
        budgetPaise,
        BigInt(Math.floor(Date.now() / 1000)),
      ]);

      const buildMockReceipt = (overrides: Record<string, any> = {}) => ({
        status: 1,
        from: adminWallet,
        to: fundAddr,
        blockNumber: 12370001,
        gasUsed: 246682n,
        logs: [
          {
            address: fundAddr,
            topics: encodedAllocatedLogA.topics,
            data: encodedAllocatedLogA.data,
          },
        ],
        ...overrides,
      });

      const scenario: {
        chainId: bigint;
        txFrom: string;
        receipt: any;
        hasAdminRole: boolean;
        isAllocatedOnChain: boolean;
      } = {
        chainId: 11155111n,
        txFrom: adminWallet,
        receipt: buildMockReceipt(),
        hasAdminRole: true,
        isAllocatedOnChain: true,
      };

      const mockProvider: any = {
        getNetwork: async () => ({ chainId: scenario.chainId }),
        getTransaction: async (hash: string) => ({
          hash,
          from: scenario.txFrom,
          to: scenario.receipt?.to || fundAddr,
          chainId: scenario.chainId,
        }),
        getTransactionReceipt: async () => scenario.receipt,
      };

      const mockFundContract: any = {
        interface: fundIface,
        ADMIN_ROLE: async () => adminRoleHash,
        hasRole: async (_role: string, account: string) =>
          scenario.hasAdminRole && account.toLowerCase() === adminWallet.toLowerCase(),
        projectBudgets: async (projId: bigint) => ({
          projectId: projId,
          totalBudgetPaise: budgetPaise,
          releasedAmountPaise: 0n,
          lockedAmountPaise: 0n,
          isAllocated: scenario.isAllocatedOnChain,
        }),
      };

      const origVerifyBudget = blockchainSyncService.verifyBudgetAllocationTransaction.bind(blockchainSyncService);
      const verifySpy = jest
        .spyOn(blockchainSyncService, 'verifyBudgetAllocationTransaction')
        .mockImplementation((params: any) =>
          origVerifyBudget({
            ...params,
            overrides: {
              ...(params.overrides || {}),
              provider: mockProvider,
              fundContract: mockFundContract,
              fundAddress: fundAddr,
            },
          })
        );

      try {
        // 1 & 2. Unauthorized on-chain role / mismatched sender rejected by verification service
        scenario.hasAdminRole = false;
        const noRoleCheck = await blockchainSyncService.verifyBudgetAllocationTransaction({
          txHash: txHashA,
          expectedOnChainProjectId: onChainProjA,
          expectedBudgetPaise: budgetPaise,
          signerAddress: adminWallet,
        });
        expect(noRoleCheck.isValid).toBe(false);
        expect(noRoleCheck.error).toContain('lacks ADMIN_ROLE');
        scenario.hasAdminRole = true;

        // 2b. Non-admin HTTP caller rejected with 403
        const nonAdminRes = await request(app)
          .post(`/api/v1/projects/${projAId}/allocate-budget`)
          .set('Authorization', `Bearer ${officerToken}`)
          .send({ onChainProjectId: onChainProjA.toString(), blockchainTxHash: txHashA });
        expect(nonAdminRes.status).toBe(403);

        // 7a. Wrong network chainId rejected
        scenario.chainId = 31337n;
        const wrongNetRes = await request(app)
          .post(`/api/v1/projects/${projAId}/allocate-budget`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ onChainProjectId: onChainProjA.toString(), blockchainTxHash: txHashWrongChain });
        expect(wrongNetRes.status).toBe(400);
        expect(wrongNetRes.body.error).toContain('Chain ID mismatch');
        scenario.chainId = 11155111n;

        // 7b. Wrong destination contract rejected
        scenario.receipt = buildMockReceipt({ to: wrongContractAddr });
        const wrongContractRes = await request(app)
          .post(`/api/v1/projects/${projAId}/allocate-budget`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ onChainProjectId: onChainProjA.toString(), blockchainTxHash: txHashWrongContract });
        expect(wrongContractRes.status).toBe(400);
        expect(wrongContractRes.body.error).toContain('does not match FundManagement');

        // 8. Reverted / failed on-chain tx (status=0) rejected
        scenario.receipt = buildMockReceipt({ status: 0 });
        const revertedRes = await request(app)
          .post(`/api/v1/projects/${projAId}/allocate-budget`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ onChainProjectId: onChainProjA.toString(), blockchainTxHash: txHashFailed });
        expect(revertedRes.status).toBe(400);
        expect(revertedRes.body.error).toContain('failed/reverted');

        // 4. Confirmed on-chain tx where backend sync rejects due to wallet mismatch: DB must remain clean so retry succeeds
        scenario.receipt = buildMockReceipt({ status: 1, from: wrongWallet });
        scenario.txFrom = wrongWallet;
        const mismatchRes = await request(app)
          .post(`/api/v1/projects/${projAId}/allocate-budget`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ onChainProjectId: onChainProjA.toString(), blockchainTxHash: txHashA });
        expect(mismatchRes.status).toBe(400);
        expect(mismatchRes.body.error).toContain('does not match authenticated user wallet');
        expect((await dbStore.getProjectById(projAId))?.budgetAllocated).toBe(false);
        expect(await dbStore.findBlockchainTx(txHashA)).toBeFalsy();

        // 3 & 5a. Retrying sync with exact same txHash after authorized admin wallet aligns succeeds cleanly
        scenario.receipt = buildMockReceipt({ status: 1, from: adminWallet });
        scenario.txFrom = adminWallet;
        const retryOkRes = await request(app)
          .post(`/api/v1/projects/${projAId}/allocate-budget`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ onChainProjectId: onChainProjA.toString(), blockchainTxHash: txHashA });
        expect(retryOkRes.status).toBe(200);
        expect(retryOkRes.body.data.budgetAllocated).toBe(true);
        expect(retryOkRes.body.data.budgetAllocationTxHash).toBe(txHashA);
        expect(storeData.blockchainTxs.filter((t: any) => t.txHash === txHashA)).toHaveLength(1);

        // 5b. Repeating sync with the exact same txHash is idempotent and creates zero duplicate records
        const idempotentRes = await request(app)
          .post(`/api/v1/projects/${projAId}/allocate-budget`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ onChainProjectId: onChainProjA.toString(), blockchainTxHash: txHashA });
        expect(idempotentRes.status).toBe(200);
        expect(idempotentRes.body.alreadySynchronized).toBe(true);
        expect(storeData.blockchainTxs.filter((t: any) => t.txHash === txHashA)).toHaveLength(1);

        // 6a. Allocating the same already-allocated project with a different txHash fails with 409
        const diffTxRes = await request(app)
          .post(`/api/v1/projects/${projAId}/allocate-budget`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ onChainProjectId: onChainProjA.toString(), blockchainTxHash: txHashOther });
        expect(diffTxRes.status).toBe(409);

        // 6b. Replaying the consumed txHash on another project fails with 409
        const crossProjReplay = await request(app)
          .post(`/api/v1/projects/${projBId}/allocate-budget`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ onChainProjectId: onChainProjB.toString(), blockchainTxHash: txHashA });
        expect(crossProjReplay.status).toBe(409);
      } finally {
        verifySpy.mockRestore();
        storeData.projects = storeData.projects.filter((p: any) => p.id !== projAId && p.id !== projBId);
        storeData.blockchainTxs = storeData.blockchainTxs.filter(
          (t: any) => t.txHash !== txHashA
        );
        if (Array.isArray(storeData.auditLogs)) {
          storeData.auditLogs = storeData.auditLogs.filter(
            (a: any) => a.entityId !== projAId && a.entityId !== projBId
          );
        }
      }
    });
  });

  describe('15. Milestone Lifecycle, Initialization, Contractor Isolation & Synchronization', () => {
    it('Preserves milestone lifecycle invariants across tender creation, award, Sepolia verification, contractor isolation, public read-only view & idempotent retry', async () => {
      const { blockchainSyncService } = require('../src/services/blockchainSyncService');
      const mmAddr = getDeployedContractAddress('MilestoneManagement')!;
      const mmIface = new ethers.Interface(deploymentData.contracts.MilestoneManagement.abi);
      const officerWallet = '0xb3E0c4B020a07CbF73ee530363e4DdC2603d7b37';
      const apexWallet = '0xEb73E9ca8df1A555AECD8d7cF2d74E43Ba2Cda8D';
      const engineerWallet = '0x0a44862E07588fd8A0d1CA053680ba7C81b82a44';
      const storeData = (dbStore as any).data;

      // Login as second independent contractor (Bharat Infrastructure Consortium)
      const bharatLogin = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'contact@bharatinfra.com', password: 'Password@123' });
      expect(bharatLogin.status).toBe(200);
      const bharatToken = bharatLogin.body.data.tokens.accessToken;

      const createdTenderIds: string[] = [];
      const createdProjectIds: string[] = [];
      const createdMilestoneIds: string[] = [];
      const createdTxHashes: string[] = [];

      // Scenario state for isolated MilestoneManagement verification
      let activeReceipt: any = null;
      let activeSender = officerWallet;
      const mockProvider: any = {
        getNetwork: async () => ({ chainId: 11155111n }),
        getTransaction: async (hash: string) => ({
          hash,
          from: activeSender,
          to: activeReceipt?.to || mmAddr,
          chainId: 11155111n,
        }),
        getTransactionReceipt: async () => activeReceipt,
      };
      const mockMmContract: any = { interface: mmIface };

      const origCreateVerify = blockchainSyncService.verifyMilestoneCreatedTransaction.bind(blockchainSyncService);
      const origActionVerify = blockchainSyncService.verifyMilestoneActionTransaction.bind(blockchainSyncService);
      const createSpy = jest
        .spyOn(blockchainSyncService, 'verifyMilestoneCreatedTransaction')
        .mockImplementation((p: any) =>
          origCreateVerify({
            ...p,
            overrides: {
              ...(p.overrides || {}),
              provider: mockProvider,
              milestoneContract: mockMmContract,
              milestoneAddress: mmAddr,
            },
          })
        );
      const actionSpy = jest
        .spyOn(blockchainSyncService, 'verifyMilestoneActionTransaction')
        .mockImplementation((p: any) =>
          origActionVerify({
            ...p,
            overrides: {
              ...(p.overrides || {}),
              provider: mockProvider,
              milestoneContract: mockMmContract,
              milestoneAddress: mmAddr,
            },
          })
        );

      try {
        // 1. Newly published tender without award (with optional plannedMilestones preserved, NOT prematurely materialized)
        const planned = [
          { sequenceNumber: 1, title: 'Foundation & Excavation', allocatedAmountRupees: 1500000, estimatedDurationDays: 30 },
          { sequenceNumber: 2, title: 'Superstructure Deck', allocatedAmountRupees: 2500000, estimatedDurationDays: 45 },
        ];
        const tRes = await request(app)
          .post('/api/v1/tenders')
          .set('Authorization', `Bearer ${officerToken}`)
          .send({
            tenderNumber: `TN/PWD/2026/M-${Date.now()}`,
            title: 'Planned Milestone Corridor',
            description: 'Bridge corridor with pre-planned deliverables',
            estimatedBudgetRupees: 4000000,
            bidClosingDate: new Date(Date.now() + 86400000 * 5).toISOString(),
            plannedMilestones: planned,
            isSimulated: true,
          });
        expect(tRes.status).toBe(201);
        const tenderPlannedId = tRes.body.data.id;
        createdTenderIds.push(tenderPlannedId);

        await request(app)
          .post(`/api/v1/tenders/${tenderPlannedId}/publish`)
          .set('Authorization', `Bearer ${officerToken}`)
          .send({ isSimulated: true })
          .expect(200);

        const unAwardedMs = await request(app).get(`/api/v1/tenders/${tenderPlannedId}/milestones`);
        expect(unAwardedMs.status).toBe(200);
        expect(unAwardedMs.body.data.awarded).toBe(false);
        expect(unAwardedMs.body.data.milestones).toEqual([]);
        expect(unAwardedMs.body.data.plannedMilestones).toHaveLength(2);

        // 2 & 3. Awarding tender initializes Contract + preserves & initializes planned milestones
        const awardPlanned = await request(app)
          .post(`/api/v1/tenders/${tenderPlannedId}/award`)
          .set('Authorization', `Bearer ${officerToken}`)
          .send({
            contractorId: 'contractor-apex-001',
            awardedAmountRupees: 4000000,
            isSimulated: true,
          });
        expect(awardPlanned.status).toBe(201);
        const projPlanned = awardPlanned.body.data.project;
        createdProjectIds.push(projPlanned.id);
        expect(projPlanned.milestonesConfigured).toBe(true);
        expect(projPlanned.milestonesCount).toBe(2);
        for (const m of projPlanned.milestones) createdMilestoneIds.push(m.id);

        // 4, 8 & 14. Querying by contract ID, tender ID, and reloading after "page refresh"
        const byProjectRes = await request(app)
          .get(`/api/v1/projects/${projPlanned.id}/milestones`)
          .set('Authorization', `Bearer ${officerToken}`);
        expect(byProjectRes.status).toBe(200);
        expect(byProjectRes.body.data.milestonesCount).toBe(2);
        expect(byProjectRes.body.data.milestones[0].title).toBe('Foundation & Excavation');
        expect(byProjectRes.body.data.milestones[1].sequenceNumber).toBe(2);

        const byTenderAfterAward = await request(app)
          .get(`/api/v1/tenders/${tenderPlannedId}/milestones`)
          .set('Authorization', `Bearer ${officerToken}`);
        expect(byTenderAfterAward.status).toBe(200);
        expect(byTenderAfterAward.body.data.awarded).toBe(true);
        expect(byTenderAfterAward.body.data.milestones).toHaveLength(2);

        // 9 & 10. Newly awarded tender WITHOUT planned milestones starts honestly with 0 milestones
        const tNoMs = await request(app)
          .post('/api/v1/tenders')
          .set('Authorization', `Bearer ${officerToken}`)
          .send({
            tenderNumber: `TN/PWD/2026/EMPTY-${Date.now()}`,
            title: 'Unconfigured Schedule Contract',
            description: 'Tests missing milestone schedule visibility',
            estimatedBudgetRupees: 3000000,
            bidClosingDate: new Date(Date.now() + 86400000 * 5).toISOString(),
            isSimulated: true,
          });
        expect(tNoMs.status).toBe(201);
        createdTenderIds.push(tNoMs.body.data.id);
        await request(app)
          .post(`/api/v1/tenders/${tNoMs.body.data.id}/publish`)
          .set('Authorization', `Bearer ${officerToken}`)
          .send({ isSimulated: true })
          .expect(200);
        const awardEmpty = await request(app)
          .post(`/api/v1/tenders/${tNoMs.body.data.id}/award`)
          .set('Authorization', `Bearer ${officerToken}`)
          .send({
            contractorId: 'contractor-apex-001',
            awardedAmountRupees: 3000000,
            isSimulated: true,
          });
        expect(awardEmpty.status).toBe(201);
        const projEmpty = awardEmpty.body.data.project;
        createdProjectIds.push(projEmpty.id);
        expect(projEmpty.milestonesConfigured).toBe(false);
        expect(projEmpty.milestonesCount).toBe(0);
        expect(projEmpty.milestones).toEqual([]);

        // Empty milestone array rejected with 400
        const emptyCfg = await request(app)
          .post(`/api/v1/projects/${projEmpty.id}/milestones`)
          .set('Authorization', `Bearer ${officerToken}`)
          .send({ milestones: [] });
        expect(emptyCfg.status).toBe(400);

        // 11 & 12. Wrong-project MilestoneCreated txHash rejected; valid Sepolia receipt + sync retry + idempotency succeed
        const onChainProjId = BigInt(projEmpty.onChainProjectId);
        const msTxHash = '0x' + 'e1'.repeat(32);
        createdTxHashes.push(msTxHash);
        const wrongProjLog = mmIface.encodeEventLog('MilestoneCreated', [
          991n,
          onChainProjId + 99n, // mismatch!
          1n,
          'Stage 1: On-Chain Pier Cap',
          150000000n,
        ]);
        activeSender = officerWallet;
        activeReceipt = {
          status: 1,
          from: officerWallet,
          to: mmAddr,
          blockNumber: 12371001,
          gasUsed: 185000n,
          logs: [{ address: mmAddr, topics: wrongProjLog.topics, data: wrongProjLog.data }],
        };
        const wrongMapRes = await request(app)
          .post(`/api/v1/projects/${projEmpty.id}/milestones`)
          .set('Authorization', `Bearer ${officerToken}`)
          .send({
            milestones: [{ sequenceNumber: 1, title: 'Stage 1: On-Chain Pier Cap', allocatedAmountRupees: 1500000 }],
            blockchainTxHash: msTxHash,
          });
        expect(wrongMapRes.status).toBe(400);

        // Valid MilestoneCreated receipt -> DB sync via /milestones/sync + idempotent repeat
        const validCreateLog = mmIface.encodeEventLog('MilestoneCreated', [
          991n,
          onChainProjId,
          1n,
          'Stage 1: On-Chain Pier Cap',
          150000000n,
        ]);
        activeReceipt = {
          status: 1,
          from: officerWallet,
          to: mmAddr,
          blockNumber: 12371002,
          gasUsed: 185000n,
          logs: [{ address: mmAddr, topics: validCreateLog.topics, data: validCreateLog.data }],
        };
        const syncRes = await request(app)
          .post(`/api/v1/projects/${projEmpty.id}/milestones/sync`)
          .set('Authorization', `Bearer ${officerToken}`)
          .send({
            blockchainTxHash: msTxHash,
            title: 'Stage 1: On-Chain Pier Cap',
            description: 'Pier cap concrete grade M40',
          });
        expect(syncRes.status).toBe(201);
        const syncedMsId = syncRes.body.data.id;
        createdMilestoneIds.push(syncedMsId);

        const retrySameHash = await request(app)
          .post(`/api/v1/projects/${projEmpty.id}/milestones`)
          .set('Authorization', `Bearer ${officerToken}`)
          .send({
            milestones: [{ sequenceNumber: 1, title: 'Stage 1: On-Chain Pier Cap', allocatedAmountRupees: 1500000 }],
            blockchainTxHash: msTxHash,
          });
        expect(retrySameHash.status).toBe(200);
        expect(retrySameHash.body.alreadySynchronized).toBe(true);

        // 13. Duplicate sequence number with different tx prevented (409)
        const dupSeq = await request(app)
          .post(`/api/v1/projects/${projEmpty.id}/milestones`)
          .set('Authorization', `Bearer ${officerToken}`)
          .send({
            milestones: [{ sequenceNumber: 1, title: 'Duplicate Seq 1', allocatedAmountRupees: 500000 }],
            isSimulated: true,
          });
        expect(dupSeq.status).toBe(409);

        // 5. Public read-only visibility exposes milestones cleanly without private approvals
        const publicMsRes = await request(app).get(`/api/v1/public/projects/${projEmpty.id}/milestones`);
        expect(publicMsRes.status).toBe(200);
        expect(publicMsRes.body.data.milestonesConfigured).toBe(true);
        expect(publicMsRes.body.data.milestones).toHaveLength(1);
        expect(publicMsRes.body.data.milestones[0].approvals).toBeUndefined();

        // 6, 7 & 15. Contractor isolation + unauthorized access checks
        const unauthMsList = await request(app).get('/api/v1/milestones');
        expect(unauthMsList.status).toBe(401);

        const apexMyMs = await request(app)
          .get('/api/v1/milestones/my')
          .set('Authorization', `Bearer ${contractorToken}`);
        expect(apexMyMs.status).toBe(200);
        expect(apexMyMs.body.data.some((m: any) => m.id === syncedMsId)).toBe(true);

        // Bharat cannot see Apex contracts or submit evidence on Apex's milestone
        const bharatProjects = await request(app)
          .get('/api/v1/projects')
          .set('Authorization', `Bearer ${bharatToken}`);
        expect(bharatProjects.status).toBe(200);
        expect(bharatProjects.body.data.some((p: any) => p.id === projEmpty.id)).toBe(false);

        const bharatProjMilestones = await request(app)
          .get(`/api/v1/projects/${projEmpty.id}/milestones`)
          .set('Authorization', `Bearer ${bharatToken}`);
        expect(bharatProjMilestones.status).toBe(403);

        const bharatEvidenceAttempt = await request(app)
          .post(`/api/v1/milestones/${syncedMsId}/evidence`)
          .set('Authorization', `Bearer ${bharatToken}`)
          .send({ fileHash: 'b'.repeat(64), isSimulated: true });
        expect(bharatEvidenceAttempt.status).toBe(403);

        // On-chain EvidenceSubmitted + MilestoneInspected verification works for assigned contractor & engineer
        const evHash = '0x' + '6c'.repeat(32);
        const evTx = '0x' + 'e2'.repeat(32);
        createdTxHashes.push(evTx);
        const evLog = mmIface.encodeEventLog('EvidenceSubmitted', [991n, evHash, BigInt(Math.floor(Date.now() / 1000))]);
        activeSender = apexWallet;
        activeReceipt = {
          status: 1,
          from: apexWallet,
          to: mmAddr,
          blockNumber: 12371005,
          gasUsed: 90000n,
          logs: [{ address: mmAddr, topics: evLog.topics, data: evLog.data }],
        };
        const apexEvidenceOk = await request(app)
          .post(`/api/v1/milestones/${syncedMsId}/evidence`)
          .set('Authorization', `Bearer ${contractorToken}`)
          .send({ fileHash: evHash, blockchainTxHash: evTx });
        expect(apexEvidenceOk.status).toBe(201);

        const inspTx = '0x' + 'e3'.repeat(32);
        createdTxHashes.push(inspTx);
        const inspLog = mmIface.encodeEventLog('MilestoneInspected', [
          991n,
          engineerWallet,
          true,
          'Cube test passed 42 MPa',
          BigInt(Math.floor(Date.now() / 1000)),
        ]);
        activeSender = engineerWallet;
        activeReceipt = {
          status: 1,
          from: engineerWallet,
          to: mmAddr,
          blockNumber: 12371006,
          gasUsed: 88000n,
          logs: [{ address: mmAddr, topics: inspLog.topics, data: inspLog.data }],
        };
        const engInspectOk = await request(app)
          .post(`/api/v1/milestones/${syncedMsId}/inspect`)
          .set('Authorization', `Bearer ${engineerToken}`)
          .send({ passed: true, remarks: 'Cube test passed 42 MPa', blockchainTxHash: inspTx });
        expect(engInspectOk.status).toBe(200);
      } finally {
        createSpy.mockRestore();
        actionSpy.mockRestore();
        storeData.tenders = storeData.tenders.filter((x: any) => !createdTenderIds.includes(x.id));
        storeData.awards = storeData.awards.filter((a: any) => !createdTenderIds.includes(a.tenderId));
        storeData.projects = storeData.projects.filter((p: any) => !createdProjectIds.includes(p.id));
        storeData.milestones = storeData.milestones.filter((m: any) => !createdMilestoneIds.includes(m.id));
        storeData.evidence = storeData.evidence.filter((e: any) => !createdMilestoneIds.includes(e.milestoneId));
        storeData.approvals = storeData.approvals.filter((a: any) => !createdMilestoneIds.includes(a.entityId));
        storeData.blockchainTxs = storeData.blockchainTxs.filter(
          (t: any) => !createdTxHashes.includes(t.txHash)
        );
      }
    }, 15000);
  });

  describe('16. Milestone Destination Validation, Manifest Integrity & EIP-7702 Delegation Verification', () => {
    it('Rejects FundManagement/MilestoneManagement collisions, wrong destinations & spoofed delegations, while verifying genuine EIP-7702 MilestoneCreated calls', async () => {
      const { blockchainSyncService } = require('../src/services/blockchainSyncService');
      const { getDeployedContractAddress } = require('../src/config/blockchain');
      const mmAddr = getDeployedContractAddress('MilestoneManagement')!;
      const fundAddr = getDeployedContractAddress('FundManagement')!;
      expect(mmAddr).toBe('0x70d97c09F3527d9853318cD16E37E2E2e7d0C8bC');
      expect(fundAddr).toBe('0x9b051130A43850B9E9e5d239cDbCa0c01D0Bac9a');
      expect(mmAddr.toLowerCase()).not.toBe(fundAddr.toLowerCase());

      // 1. Confused FundManagement / MilestoneManagement addresses in manifest rejected
      const confusedManifest = {
        chainId: 11155111,
        deployed: true,
        contracts: {
          MilestoneManagement: { address: fundAddr, abi: [] },
          FundManagement: { address: fundAddr, abi: [] },
        },
      };
      expect(getDeployedContractAddress('MilestoneManagement', confusedManifest)).toBeNull();

      // 2. Top-level vs network-scoped drift rejected
      const driftedManifest = {
        chainId: 11155111,
        deployed: true,
        contracts: {
          MilestoneManagement: { address: '0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3', abi: [] },
        },
        networks: {
          '11155111': {
            chainId: 11155111,
            deployed: true,
            contracts: {
              MilestoneManagement: { address: mmAddr, abi: [] },
            },
          },
        },
      };
      expect(getDeployedContractAddress('MilestoneManagement', driftedManifest)).toBeNull();

      const mmIface = new ethers.Interface(deploymentData.contracts.MilestoneManagement.abi);
      const delegationMgr = '0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3';
      const delegIface = new ethers.Interface([
        'function redeemDelegations(bytes[] _permissionContexts, bytes32[] _modes, bytes[] _executionCallDatas)',
      ]);
      const officerWallet = '0xb3E0c4B020a07CbF73ee530363e4DdC2603d7b37';
      const zeroMode = ethers.ZeroHash;

      const buildSingleExec = (targetAddr: string, innerData: string) =>
        ethers.concat([
          targetAddr,
          ethers.zeroPadValue('0x00', 32),
          innerData,
        ]);

      const innerCreateData = mmIface.encodeFunctionData('createMilestone', [
        74953945037698n,
        1n,
        'Stage 1: Construction Deliverable',
        485000000n,
        '0xEb73E9ca8df1A555AECD8d7cF2d74E43Ba2Cda8D',
      ]);
      const mmEventLog = mmIface.encodeEventLog('MilestoneCreated', [
        1n,
        74953945037698n,
        1n,
        'Stage 1: Construction Deliverable',
        485000000n,
      ]);

      const simState = {
        to: fundAddr,
        data: innerCreateData,
        senderCode: '0xef010063c0c19a282a1b52b07dd5a65b58948a07dae32b',
        logs: [{ address: mmAddr, topics: mmEventLog.topics, data: mmEventLog.data }],
      };

      const provider: any = {
        getNetwork: async () => ({ chainId: 11155111n }),
        getCode: async () => simState.senderCode,
        getTransaction: async (hash: string) => ({
          hash,
          from: officerWallet,
          to: simState.to,
          chainId: 11155111n,
          data: simState.data,
        }),
        getTransactionReceipt: async () => ({
          status: 1,
          from: officerWallet,
          to: simState.to,
          blockNumber: 12369097,
          gasUsed: 1433028n,
          logs: simState.logs,
        }),
      };
      const overrides = {
        provider,
        milestoneAddress: mmAddr,
        milestoneContract: { interface: mmIface } as any,
        skipReplayCheck: true,
      };

      // 3a. Direct transaction sent to FundManagement instead of MilestoneManagement rejected
      const wrongFundRes = await blockchainSyncService.verifyMilestoneCreatedTransaction({
        txHash: '0x' + '11'.repeat(32),
        expectedOnChainProjectId: 74953945037698n,
        signerAddress: officerWallet,
        overrides,
      });
      expect(wrongFundRes.isValid).toBe(false);
      expect(wrongFundRes.error).toContain('does not match MilestoneManagement');

      // 3b. DelegationManager call whose inner target is FundManagement (not MilestoneManagement) rejected
      simState.to = delegationMgr;
      simState.data = delegIface.encodeFunctionData('redeemDelegations', [
        ['0x01'],
        [zeroMode],
        [buildSingleExec(fundAddr, innerCreateData)],
      ]);
      const spoofedTargetRes = await blockchainSyncService.verifyMilestoneCreatedTransaction({
        txHash: '0x' + '12'.repeat(32),
        expectedOnChainProjectId: 74953945037698n,
        signerAddress: officerWallet,
        overrides,
      });
      expect(spoofedTargetRes.isValid).toBe(false);
      expect(spoofedTargetRes.error).toContain('does not match MilestoneManagement');

      // 3c. Plain EOA without EIP-7702 delegation designator rejected on DelegationManager wrapper
      simState.senderCode = '0x';
      simState.data = delegIface.encodeFunctionData('redeemDelegations', [
        ['0x01'],
        [zeroMode],
        [buildSingleExec(mmAddr, innerCreateData)],
      ]);
      const nonEip7702Res = await blockchainSyncService.verifyMilestoneCreatedTransaction({
        txHash: '0x' + '13'.repeat(32),
        expectedOnChainProjectId: 74953945037698n,
        signerAddress: officerWallet,
        overrides,
      });
      expect(nonEip7702Res.isValid).toBe(false);
      expect(nonEip7702Res.error).toContain('does not match MilestoneManagement');

      // 4. Genuine EIP-7702 DelegationManager execution targeting MilestoneManagement succeeds with verified MilestoneCreated event
      simState.senderCode = '0xef010063c0c19a282a1b52b07dd5a65b58948a07dae32b';
      const validDelegatedRes = await blockchainSyncService.verifyMilestoneCreatedTransaction({
        txHash: '0xc1a754a50fcfb9e573b25b40db9ac37ebde39a3a9f765398ece9bdcfb0f027bc',
        expectedOnChainProjectId: 74953945037698n,
        expectedSequenceNumber: 1,
        expectedAllocatedAmountPaise: 485000000n,
        signerAddress: officerWallet,
        overrides,
      });
      expect(validDelegatedRes.isValid).toBe(true);
      expect(validDelegatedRes.onChainMilestoneId).toBe(1n);
      expect(validDelegatedRes.contractAddress).toBe(mmAddr.toLowerCase());

      // 5. BiddingSystem ABI exports exact submitBidCommitment(uint256,bytes32) selector 0xbdaa33cd (never submitSealedBid)
      const bsIface = new ethers.Interface(deploymentData.contracts.BiddingSystem.abi);
      const commitFn = bsIface.getFunction('submitBidCommitment(uint256,bytes32)');
      expect(commitFn).toBeTruthy();
      expect(commitFn!.selector).toBe('0xbdaa33cd');
      expect(bsIface.getFunction('submitSealedBid')).toBeNull();
    });
  });

  describe('17. Finance Dashboard Project Isolation, Payment Totals & Milestone Lifecycle', () => {
    it('Filters payments strictly by projectId, aggregates approved & settled independently, and exposes milestone finance lifecycle', async () => {
      const loginRes = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'finance@treasury.gov.in', password: 'Password@123' });
      expect(loginRes.status).toBe(200);
      const fin1Token = loginRes.body.data.tokens.accessToken;
      const storeData = (dbStore as any).data;

      // Create an isolated project simulating PRJ/2026/PWD/961 (₹30L budget, 0 payments, 2 milestones)
      const prj961Id = 'prj-iso-961';
      storeData.projects.push({
        id: prj961Id,
        projectCode: 'PRJ/2026/PWD/961',
        tenderId: 'tender-pwd-089',
        contractorId: 'contractor-apex-001',
        departmentId: 'dept-pwd-001',
        title: 'Test Isolated 30L Corridor',
        totalBudgetPaise: 300000000n,
        disbursedAmountPaise: 0n,
        budgetAllocated: false,
        status: 'INITIALIZED',
        startDate: new Date().toISOString(),
      });
      storeData.milestones.push(
        {
          id: 'ms-iso-961-1',
          projectId: prj961Id,
          sequenceNumber: 1,
          title: 'Stage 1: Construction Deliverable',
          allocatedAmountPaise: 30000000n,
          status: 'APPROVED',
        },
        {
          id: 'ms-iso-961-2',
          projectId: prj961Id,
          sequenceNumber: 2,
          title: 'Stage 2: Construction Deliverable',
          allocatedAmountPaise: 270000000n,
          status: 'SUBMITTED',
        }
      );

      // Verify /payments?projectId=... strictly isolates payments (never returns PRJ/2026/PWD/042 payments)
      const globalPayRes = await request(app)
        .get('/api/v1/payments')
        .set('Authorization', `Bearer ${fin1Token}`);
      expect(globalPayRes.status).toBe(200);
      expect(globalPayRes.body.data.length).toBeGreaterThan(0);

      const isolated961PayRes = await request(app)
        .get(`/api/v1/payments?projectId=${prj961Id}`)
        .set('Authorization', `Bearer ${fin1Token}`);
      expect(isolated961PayRes.status).toBe(200);
      expect(isolated961PayRes.body.count).toBe(0);
      expect(isolated961PayRes.body.data).toEqual([]);

      // Verify /summary for PRJ/2026/PWD/961 returns ₹0 approved, ₹0 settled, ₹30L remaining + 2 milestones
      const summary961Res = await request(app)
        .get(`/api/v1/payments/projects/${prj961Id}/summary`)
        .set('Authorization', `Bearer ${fin1Token}`);
      expect(summary961Res.status).toBe(200);
      expect(summary961Res.body.data.projectId).toBe(prj961Id);
      expect(summary961Res.body.data.approvedPaise).toBe('0');
      expect(summary961Res.body.data.settledPaise).toBe('0');
      expect(summary961Res.body.data.remainingBudgetPaise).toBe('300000000');
      expect(summary961Res.body.data.milestones).toHaveLength(2);
      expect(summary961Res.body.data.milestones[0].engineerVerified).toBe(true);
      expect(summary961Res.body.data.milestones[0].departmentApproved).toBe(true);
      expect(summary961Res.body.data.milestones[0].financeEligibilityStatus).toBe('AWAITING_BUDGET_ALLOCATION');
      expect(summary961Res.body.data.milestones[1].engineerVerified).toBe(false);

      // Verify /summary for seed PRJ/2026/PWD/042 reconciles APPROVED & SETTLED payments strictly for that project
      const summary042Res = await request(app)
        .get('/api/v1/payments/projects/prj-pwd-042/summary')
        .set('Authorization', `Bearer ${fin1Token}`);
      expect(summary042Res.status).toBe(200);
      expect(summary042Res.body.data.settledCount).toBeGreaterThanOrEqual(1);
      expect(summary042Res.body.data.milestones.length).toBeGreaterThanOrEqual(1);

      const isolated042PayRes = await request(app)
        .get('/api/v1/payments?projectId=prj-pwd-042')
        .set('Authorization', `Bearer ${fin1Token}`);
      expect(isolated042PayRes.status).toBe(200);
      expect(isolated042PayRes.body.data.every((p: any) => p.projectId === 'prj-pwd-042')).toBe(true);
    });
  });

  describe('18. Contractor Milestone Payment Request, Duplicate Prevention & Sepolia Reconciliation', () => {
    it('Prevents duplicate payment requests, reconciles existing Sepolia requests idempotently, rejects wrong milestone/contractor, and blocks settled retries', async () => {
      const storeData = (dbStore as any).data;
      const apexLogin = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'contact@apexinfra.com', password: 'Password@123' });
      expect(apexLogin.status).toBe(200);
      const apexToken = apexLogin.body.data.tokens.accessToken;

      const bharatLogin = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'contact@bharatinfra.com', password: 'Password@123' });
      expect(bharatLogin.status).toBe(200);
      const bharatToken = bharatLogin.body.data.tokens.accessToken;

      const deploymentJson = require('../src/config/contractsDeployment.json');
      const fundAddr = deploymentJson.contracts.FundManagement.address;
      const fundIface = new ethers.Interface(deploymentJson.contracts.FundManagement.abi);
      const mmAddr = deploymentJson.contracts.MilestoneManagement.address;
      const apexWallet = '0xEb73E9ca8df1A555AECD8d7cF2d74E43Ba2Cda8D';

      const prjId = 'prj-reconcile-961';
      const ms1Id = 'ms-reconcile-961-1';
      const ms2Id = 'ms-reconcile-961-2';
      const ms3Id = 'ms-reconcile-961-3';
      const onChainProjId = 74953945037699n;

      storeData.projects.push({
        id: prjId,
        projectCode: 'PRJ/2026/PWD/961-TEST',
        tenderId: 'tender-pwd-089',
        contractorId: 'contractor-apex-001',
        departmentId: 'dept-pwd-001',
        title: 'Reconciliation Test Highway',
        totalBudgetPaise: 300000000n,
        disbursedAmountPaise: 0n,
        onChainProjectId: onChainProjId,
        chainId: 11155111,
        contractAddress: mmAddr.toLowerCase(),
        budgetAllocated: true,
        status: 'INITIALIZED',
        startDate: new Date().toISOString(),
      });
      storeData.milestones.push(
        {
          id: ms1Id,
          projectId: prjId,
          sequenceNumber: 1,
          title: 'Stage 1: Existing On-Chain Payment',
          allocatedAmountPaise: 30000000n,
          status: 'APPROVED',
          onChainMilestoneId: 901n,
          chainId: 11155111,
          contractAddress: mmAddr.toLowerCase(),
        },
        {
          id: ms2Id,
          projectId: prjId,
          sequenceNumber: 2,
          title: 'Stage 2: Fresh Payment Request',
          allocatedAmountPaise: 40000000n,
          status: 'APPROVED',
          onChainMilestoneId: 902n,
          chainId: 11155111,
          contractAddress: mmAddr.toLowerCase(),
        },
        {
          id: ms3Id,
          projectId: prjId,
          sequenceNumber: 3,
          title: 'Stage 3: Rejected Retry Verification',
          allocatedAmountPaise: 50000000n,
          status: 'APPROVED',
          onChainMilestoneId: 903n,
          chainId: 11155111,
          contractAddress: mmAddr.toLowerCase(),
        }
      );

      // 3, 4, 5, 6, 7: Mock on-chain state & receipt verification for milestone 901 (onChainPaymentId = 1 colliding with legacy chainId:null id=1!)
      const reqTxHash901 = '0x' + '91'.repeat(32);
      const getStateSpy = jest.spyOn(blockchainSyncService, 'getMilestoneOnChainPaymentState');
      const findTxSpy = jest.spyOn(blockchainSyncService, 'findPaymentRequestedTxForOnChainPayment');
      const verifyReqSpy = jest.spyOn(blockchainSyncService, 'verifyPaymentRequestedTransaction');

      try {
        // Seed state where Sepolia already has payment #1 for milestone 901, but PG has no payment row yet
        getStateSpy.mockResolvedValue({
          available: true,
          exists: true,
          chainId: 11155111,
          fundAddress: fundAddr.toLowerCase(),
          onChainMilestoneId: '901',
          onChainPaymentId: '1',
          onChainProjectId: onChainProjId.toString(),
          amountPaise: '30000000',
          contractor: apexWallet,
          requestedBy: apexWallet,
          state: 'REQUESTED',
          approvalCount: 0,
          externalBankReference: null,
          requestedAt: 1797755688,
          milestoneState: 'APPROVED',
          budgetAllocatedOnChain: true,
          error: null,
        });

        // 3. Detects existing on-chain payment request & blocks new MetaMask request
        const preCheck = await request(app)
          .get(`/api/v1/payments/milestones/${ms1Id}/on-chain-status`)
          .set('Authorization', `Bearer ${apexToken}`);
        expect(preCheck.status).toBe(200);
        expect(preCheck.body.data.needsReconciliation).toBe(true);
        expect(preCheck.body.data.canRequestNewPayment).toBe(false);

        // 6. Rejects wrong milestone ID in verifyPaymentRequestedTransaction
        const wrongMsLog = fundIface.encodeEventLog('PaymentRequested', [
          1n,
          onChainProjId,
          999n, // mismatch!
          30000000n,
          apexWallet,
        ]);
        const wrongMsVerify = await blockchainSyncService.verifyPaymentRequestedTransaction({
          txHash: reqTxHash901,
          expectedOnChainProjectId: onChainProjId,
          expectedOnChainMilestoneId: 901n,
          expectedContractorWallet: apexWallet,
          expectedAmountPaise: 30000000n,
          signerAddress: apexWallet,
          overrides: {
            skipReplayCheck: true,
            provider: {
              getNetwork: async () => ({ chainId: 11155111n }),
              getCode: async () => '0x',
              getTransaction: async () => ({ hash: reqTxHash901, to: fundAddr, from: apexWallet, chainId: 11155111n }),
              getTransactionReceipt: async () => ({
                status: 1,
                from: apexWallet,
                to: fundAddr,
                blockNumber: 12375119,
                gasUsed: 210000n,
                logs: [{ address: fundAddr, topics: wrongMsLog.topics, data: wrongMsLog.data }],
              }),
            } as any,
          },
        });
        expect(wrongMsVerify.isValid).toBe(false);
        expect(wrongMsVerify.error).toContain('does not match expected milestone');

        // 7. Rejects wrong contractor wallet both on API and receipt verification
        const wrongContractorRes = await request(app)
          .post('/api/v1/payments/request')
          .set('Authorization', `Bearer ${bharatToken}`)
          .send({ projectId: prjId, milestoneId: ms2Id, isSimulated: true });
        expect(wrongContractorRes.status).toBe(403);

        // 4. Reconciles missing backend record even with onChainPaymentId = 1 (scoped to Sepolia chainId + fundAddr)
        findTxSpy.mockResolvedValue({ txHash: reqTxHash901, blockNumber: 12375119 });
        verifyReqSpy.mockResolvedValue({
          isValid: true,
          blockNumber: 12375119,
          gasUsed: '210000',
          chainId: 11155111,
          contractAddress: fundAddr.toLowerCase(),
          onChainPaymentId: 1n,
          emittedProjectId: onChainProjId,
          emittedMilestoneId: 901n,
          emittedAmountPaise: 30000000n,
          emittedContractor: apexWallet,
        });

        const rec1 = await request(app)
          .post(`/api/v1/payments/milestones/${ms1Id}/reconcile`)
          .set('Authorization', `Bearer ${apexToken}`)
          .send({});
        expect(rec1.status).toBe(200);
        expect(rec1.body.reconciled).toBe(true);
        expect(rec1.body.created).toBe(true);
        expect(rec1.body.data.onChainPaymentId).toBe('1');
        expect(rec1.body.data.status).toBe('REQUESTED');

        // 5. Idempotent repeated reconciliation does not duplicate payment record
        const recRepeat = await request(app)
          .post(`/api/v1/payments/milestones/${ms1Id}/reconcile`)
          .set('Authorization', `Bearer ${apexToken}`)
          .send({});
        expect(recRepeat.status).toBe(200);
        expect(recRepeat.body.reconciled).toBe(false);
        expect(recRepeat.body.alreadyInSync).toBe(true);
        expect(storeData.payments.filter((p: any) => p.milestoneId === ms1Id)).toHaveLength(1);

        // 2. Second requestPayment for same milestone prevented (409)
        const dupReq = await request(app)
          .post('/api/v1/payments/request')
          .set('Authorization', `Bearer ${apexToken}`)
          .send({ projectId: prjId, milestoneId: ms1Id, isSimulated: true });
        expect(dupReq.status).toBe(409);

        // 8. Synchronizes status update cleanly when Sepolia advances to SETTLED, and 10. Settled cannot be requested again
        getStateSpy.mockResolvedValue({
          available: true,
          exists: true,
          chainId: 11155111,
          fundAddress: fundAddr.toLowerCase(),
          onChainMilestoneId: '901',
          onChainPaymentId: '1',
          onChainProjectId: onChainProjId.toString(),
          amountPaise: '30000000',
          contractor: apexWallet,
          requestedBy: apexWallet,
          state: 'SETTLED',
          approvalCount: 2,
          externalBankReference: 'RBI-NEFT-SEPOLIA-01',
          requestedAt: 1797755688,
          milestoneState: 'SETTLED',
          budgetAllocatedOnChain: true,
          error: null,
        });
        const syncSettled = await request(app)
          .post(`/api/v1/payments/milestones/${ms1Id}/reconcile`)
          .set('Authorization', `Bearer ${apexToken}`)
          .send({});
        expect(syncSettled.status).toBe(200);
        expect(syncSettled.body.updated).toBe(true);
        expect(syncSettled.body.data.status).toBe('SETTLED');

        const reqAfterSettled = await request(app)
          .post('/api/v1/payments/request')
          .set('Authorization', `Bearer ${apexToken}`)
          .send({ projectId: prjId, milestoneId: ms1Id, isSimulated: true });
        expect(reqAfterSettled.status).toBe(409);

        // 1. Fresh payment request succeeds + idempotent same-txHash repeat returns 200
        const reqTxHash902 = '0x' + '92'.repeat(32);
        verifyReqSpy.mockResolvedValue({
          isValid: true,
          blockNumber: 12375130,
          gasUsed: '215000',
          chainId: 11155111,
          contractAddress: fundAddr.toLowerCase(),
          onChainPaymentId: 2n,
          emittedProjectId: onChainProjId,
          emittedMilestoneId: 902n,
          emittedAmountPaise: 40000000n,
          emittedContractor: apexWallet,
        });
        const freshReq = await request(app)
          .post('/api/v1/payments/request')
          .set('Authorization', `Bearer ${apexToken}`)
          .send({
            projectId: prjId,
            milestoneId: ms2Id,
            amountPaise: '40000000',
            blockchainTxHash: reqTxHash902,
            isSimulated: false,
          });
        expect(freshReq.status).toBe(201);
        expect(freshReq.body.data.onChainPaymentId).toBe('2');

        const sameHashSync = await request(app)
          .post('/api/v1/payments/request')
          .set('Authorization', `Bearer ${apexToken}`)
          .send({
            projectId: prjId,
            milestoneId: ms2Id,
            amountPaise: '40000000',
            blockchainTxHash: reqTxHash902,
            isSimulated: false,
          });
        expect(sameHashSync.status).toBe(200);
        expect(sameHashSync.body.idempotent).toBe(true);

        // 9. Rejected payment permits clean retry when milestoneToPayment cleared
        storeData.payments.push({
          id: 'pay-rejected-903',
          paymentReference: 'PAY/2026/PWD/90301',
          projectId: prjId,
          milestoneId: ms3Id,
          amountPaise: 50000000n,
          status: 'REJECTED',
          requestedById: 'user-contractor-001',
          approvalCount: 0,
          onChainPaymentId: 9030n,
          chainId: 11155111,
          contractAddress: fundAddr.toLowerCase(),
          isSimulated: true,
        });
        const retryRejected = await request(app)
          .post('/api/v1/payments/request')
          .set('Authorization', `Bearer ${apexToken}`)
          .send({ projectId: prjId, milestoneId: ms3Id, isSimulated: true });
        expect(retryRejected.status).toBe(201);
        expect(retryRejected.body.data.status).toBe('REQUESTED');
      } finally {
        getStateSpy.mockRestore();
        findTxSpy.mockRestore();
        verifyReqSpy.mockRestore();
      }
    });
  });

  describe('19. End-to-End Integration Audit: PRJ/2026/PWD/961 & PAY/2026/PWD/33325 Full Dual-Approval & Settlement Workflow', () => {
    it('Verifies cross-dashboard parity, Finance 1->2 dual-approval threshold, duplicate blocker, UTR settlement & FundManagement receipts', async () => {
      const storeData = (dbStore as any).data;
      const loginToken = async (email: string) => {
        const r = await request(app).post('/api/v1/auth/login').send({ email, password: 'Password@123' });
        expect(r.status).toBe(200);
        return r.body.data.tokens.accessToken as string;
      };

      const fin1Token = await loginToken('finance@treasury.gov.in');
      const fin2Token = await loginToken('finance2@treasury.gov.in');
      const apexToken = await loginToken('contact@apexinfra.com');
      const engToken = await loginToken('engineer@inspections.gov.in');
      const offToken = await loginToken('officer@pwd.gov.in');

      const fin1User = storeData.users.find((u: any) => u.email === 'finance@treasury.gov.in');
      const fin2User = storeData.users.find((u: any) => u.email === 'finance2@treasury.gov.in');
      const origFin1Wallet = fin1User.walletAddress;
      const origFin2Wallet = fin2User.walletAddress;
      const origFin1Verified = fin1User.walletVerified;
      const origFin2Verified = fin2User.walletVerified;

      const fin1Wallet = '0x4fbb330589aA40f1d3718540E4f2A33fA2A00035';
      const fin2Wallet = '0xdA7e040e30e62D1bCdb26b358404d29C246409fc';
      fin1User.walletAddress = fin1Wallet;
      fin1User.walletVerified = true;
      fin2User.walletAddress = fin2Wallet;
      fin2User.walletVerified = true;

      const mmAddr = getDeployedContractAddress('MilestoneManagement')!;
      const fundAddr = getDeployedContractAddress('FundManagement')!;
      const fundIface = new ethers.Interface(deploymentData.contracts.FundManagement.abi);

      const prjId = 'prj-audit-961';
      const ms1Id = 'ms-audit-961-1';
      const ms2Id = 'ms-audit-961-2';
      const payId = 'pay-audit-33325';
      const origTxHash = '0x8e7bfb359b66e9133b0fc972c9885ef8a81a28fef163aa230628aeb7ae22a892';

      storeData.projects.push({
        id: prjId,
        projectCode: 'PRJ/2026/PWD/961-AUDIT',
        tenderId: 'tender-pwd-089',
        contractorId: 'contractor-apex-001',
        departmentId: 'dept-pwd-001',
        title: 'Audit Corridor',
        totalBudgetPaise: 300000000n,
        disbursedAmountPaise: 0n,
        onChainProjectId: 96199n,
        chainId: 11155111,
        contractAddress: mmAddr.toLowerCase(),
        budgetAllocated: true,
        status: 'INITIALIZED',
        startDate: new Date().toISOString(),
      });
      storeData.milestones.push(
        {
          id: ms1Id,
          projectId: prjId,
          sequenceNumber: 1,
          title: 'Stage 1: Construction Deliverable',
          allocatedAmountPaise: 30000000n,
          status: 'APPROVED',
          onChainMilestoneId: 9611n,
          chainId: 11155111,
          contractAddress: mmAddr.toLowerCase(),
        },
        {
          id: ms2Id,
          projectId: prjId,
          sequenceNumber: 2,
          title: 'Stage 2: Construction Deliverable',
          allocatedAmountPaise: 270000000n,
          status: 'INSPECTED_PASSED',
          onChainMilestoneId: 9612n,
          chainId: 11155111,
          contractAddress: mmAddr.toLowerCase(),
        }
      );
      storeData.payments.push({
        id: payId,
        paymentReference: 'PAY/2026/PWD/33325-AUDIT',
        projectId: prjId,
        milestoneId: ms1Id,
        amountPaise: 30000000n,
        status: 'REQUESTED',
        requestedById: 'user-contractor-001',
        approvalCount: 0,
        firstApproverId: null,
        approvedById: null,
        onChainPaymentId: 96101n,
        chainId: 11155111,
        contractAddress: fundAddr.toLowerCase(),
        blockchainTxHash: origTxHash,
        isSimulated: false,
      });

      const origVerifyApp = blockchainSyncService.verifyPaymentApprovalTransaction.bind(blockchainSyncService);
      const origVerifyStl = blockchainSyncService.verifyPaymentSettlementTransaction.bind(blockchainSyncService);
      const appSpy = jest.spyOn(blockchainSyncService, 'verifyPaymentApprovalTransaction');
      const stlSpy = jest.spyOn(blockchainSyncService, 'verifyPaymentSettlementTransaction');
      const chainState: any = {
        id: 96101n,
        state: 0,
        approvalCount: 0,
        firstApprover: ethers.ZeroAddress,
        approvedBy: ethers.ZeroAddress,
        requestedBy: '0xEb73E9ca8df1A555AECD8d7cF2d74E43Ba2Cda8D',
        contractor: '0xEb73E9ca8df1A555AECD8d7cF2d74E43Ba2Cda8D',
        amountPaise: 30000000n,
        externalBankReference: '',
        isSimulated: false,
      };

      let activeTxFrom = fin1Wallet;
      let activeReceiptLogs: any[] = [];
      const mockProvider: any = {
        getNetwork: async () => ({ chainId: 11155111n }),
        getCode: async () => '0x',
        getTransaction: async (hash: string) => ({ hash, from: activeTxFrom, to: fundAddr, chainId: 11155111n, data: '0x' }),
        getTransactionReceipt: async () => ({ status: 1, from: activeTxFrom, to: fundAddr, blockNumber: 12375200, gasUsed: 150000n, logs: activeReceiptLogs }),
      };
      const mockFundContract: any = {
        interface: fundIface,
        payments: async () => chainState,
      };

      appSpy.mockImplementation((p: any) =>
        origVerifyApp({ ...p, overrides: { ...(p.overrides || {}), provider: mockProvider, fundContract: mockFundContract, fundAddress: fundAddr, skipReplayCheck: true } })
      );
      stlSpy.mockImplementation((p: any) =>
        origVerifyStl({ ...p, overrides: { ...(p.overrides || {}), provider: mockProvider, fundContract: mockFundContract, fundAddress: fundAddr, skipReplayCheck: true } })
      );

      try {
        // Check Finance summary returns contractor + both milestones + PAY-33325 txHash
        const finSummary = await request(app).get(`/api/v1/payments/projects/${prjId}/summary`).set('Authorization', `Bearer ${fin1Token}`);
        expect(finSummary.status).toBe(200);
        expect(finSummary.body.data.contractor?.companyName).toBe('Apex Infra Projects Pvt Ltd');
        expect(finSummary.body.data.milestones).toHaveLength(2);
        expect(finSummary.body.data.milestones[0].paymentReference).toBe('PAY/2026/PWD/33325-AUDIT');
        expect(finSummary.body.data.milestones[0].blockchainTxHash).toBe(origTxHash);

        // Premature settlement before approvalCount == 2 blocked (400)
        const earlySettle = await request(app)
          .post(`/api/v1/payments/${payId}/settle`)
          .set('Authorization', `Bearer ${fin1Token}`)
          .send({ externalBankReference: 'RBI-NEFT-EARLY', blockchainTxHash: '0x' + 'a0'.repeat(32), isSimulated: false });
        expect(earlySettle.status).toBe(400);

        // 1st Finance signature -> approvalCount = 1, PARTIALLY_APPROVED
        const tx1 = '0x' + 'a1'.repeat(32);
        activeTxFrom = fin1Wallet;
        chainState.approvalCount = 1;
        chainState.state = 4; // PARTIALLY_APPROVED
        chainState.firstApprover = fin1Wallet;
        const firstEv = fundIface.encodeEventLog('PaymentFirstApproval', [96101n, fin1Wallet, 1797758000n]);
        activeReceiptLogs = [{ address: fundAddr, topics: firstEv.topics, data: firstEv.data }];

        const app1 = await request(app)
          .post(`/api/v1/payments/${payId}/approve`)
          .set('Authorization', `Bearer ${fin1Token}`)
          .send({ blockchainTxHash: tx1, isSimulated: false });
        expect(app1.status).toBe(200);
        expect(app1.body.data.status).toBe('PARTIALLY_APPROVED');
        expect(app1.body.data.approvalCount).toBe(1);

        // Same officer 2nd attempt blocked (409)
        const dupSign = await request(app)
          .post(`/api/v1/payments/${payId}/approve`)
          .set('Authorization', `Bearer ${fin1Token}`)
          .send({ blockchainTxHash: tx1, isSimulated: false });
        expect(dupSign.status).toBe(409);

        // 2nd distinct Finance signature -> approvalCount = 2, APPROVED
        const tx2 = '0x' + 'a2'.repeat(32);
        activeTxFrom = fin2Wallet;
        chainState.approvalCount = 2;
        chainState.state = 1; // APPROVED
        chainState.approvedBy = fin2Wallet;
        const secondEv = fundIface.encodeEventLog('PaymentApproved', [96101n, fin2Wallet, 1797758100n]);
        activeReceiptLogs = [{ address: fundAddr, topics: secondEv.topics, data: secondEv.data }];

        const app2 = await request(app)
          .post(`/api/v1/payments/${payId}/approve`)
          .set('Authorization', `Bearer ${fin2Token}`)
          .send({ blockchainTxHash: tx2, isSimulated: false });
        expect(app2.status).toBe(200);
        expect(app2.body.data.status).toBe('APPROVED');
        expect(app2.body.data.approvalCount).toBe(2);

        // Verified external bank UTR settlement -> SETTLED
        const tx3 = '0x' + 'a3'.repeat(32);
        const utr = 'RBI-NEFT-20261220-33325';
        activeTxFrom = fin2Wallet;
        chainState.state = 2; // SETTLED
        chainState.externalBankReference = utr;
        const stlEv = fundIface.encodeEventLog('PaymentSettlementConfirmed', [96101n, utr, false, 1797758200n]);
        activeReceiptLogs = [{ address: fundAddr, topics: stlEv.topics, data: stlEv.data }];

        const stlRes = await request(app)
          .post(`/api/v1/payments/${payId}/settle`)
          .set('Authorization', `Bearer ${fin2Token}`)
          .send({ externalBankReference: utr, blockchainTxHash: tx3, isSimulated: false });
        expect(stlRes.status).toBe(200);
        expect(stlRes.body.data.status).toBe('SETTLED');
        expect(stlRes.body.data.externalBankReference).toBe(utr);

        // Cross-dashboard parity across Contractor, Engineer, Department Officer & Finance Officer
        for (const [tok, url] of [
          [apexToken, `/api/v1/projects/${prjId}`],
          [engToken, `/api/v1/projects/${prjId}`],
          [offToken, `/api/v1/projects/${prjId}`],
          [fin1Token, `/api/v1/payments/projects/${prjId}/summary`],
        ]) {
          const r = await request(app).get(url).set('Authorization', `Bearer ${tok}`);
          expect(r.status).toBe(200);
          const msList = r.body.data.milestones;
          expect(msList).toHaveLength(2);
          const ms1 = msList.find((x: any) => x.id === ms1Id);
          expect(ms1.paymentStatus || ms1.payment?.status).toBe('SETTLED');
        }
        expect(storeData.payments.filter((p: any) => p.milestoneId === ms1Id)).toHaveLength(1);
      } finally {
        appSpy.mockRestore();
        stlSpy.mockRestore();
        fin1User.walletAddress = origFin1Wallet;
        fin1User.walletVerified = origFin1Verified;
        fin2User.walletAddress = origFin2Wallet;
        fin2User.walletVerified = origFin2Verified;
        storeData.projects = storeData.projects.filter((p: any) => p.id !== prjId);
        storeData.milestones = storeData.milestones.filter((m: any) => m.projectId !== prjId);
        storeData.payments = storeData.payments.filter((p: any) => p.id !== payId);
      }
    });
  });
});
