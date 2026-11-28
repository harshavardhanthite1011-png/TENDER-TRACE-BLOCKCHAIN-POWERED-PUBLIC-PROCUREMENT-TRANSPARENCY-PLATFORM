import request from 'supertest';
import { createApp } from '../src/app';

const app = createApp();

describe('TenderTrace Backend API Integration Test Suite', () => {
  let adminToken: string;
  let contractorToken: string;
  let engineerToken: string;
  let financeToken: string;

  beforeAll(async () => {
    // 1. Login as Admin
    const adminRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'admin@tendertrace.gov.in', password: 'Password@123' });
    expect(adminRes.status).toBe(200);
    adminToken = adminRes.body.data.tokens.accessToken;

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

    // 4. Login as Finance Officer
    const financeRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'finance@treasury.gov.in', password: 'Password@123' });
    expect(financeRes.status).toBe(200);
    financeToken = financeRes.body.data.tokens.accessToken;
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

    it('POST /api/v1/tenders - admin should successfully create a tender', async () => {
      const res = await request(app)
        .post('/api/v1/tenders')
        .set('Authorization', `Bearer ${adminToken}`)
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

    it('POST /api/v1/milestones/ms-002/approve - officer/admin approves milestone 2', async () => {
      const res = await request(app)
        .post('/api/v1/milestones/ms-002/approve')
        .set('Authorization', `Bearer ${adminToken}`)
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
  });

  describe('4. Document Hash Verification & Auditor Anomaly Detection', () => {
    it('POST /api/v1/documents/verify-hash - should confirm matching SHA-256 hash', async () => {
      const hash = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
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
  });
});
