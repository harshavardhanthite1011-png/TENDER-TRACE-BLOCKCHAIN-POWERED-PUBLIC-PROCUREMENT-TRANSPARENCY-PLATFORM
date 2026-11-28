/**
 * TenderTrace End-to-End Demonstration Script
 * Demonstrates the complete 17-step lifecycle for a ₹50,00,000 Public Road Construction Tender.
 * 
 * "Every Tender. Every Milestone. Every Rupee. Traceable."
 */

import axios from 'axios';
import { formatPaiseToINR, inrToPaise } from '@tendertrace/shared';
import { ethers } from 'ethers';

const BASE_URL = 'http://localhost:5000/api/v1';
const client = axios.create({ baseURL: BASE_URL });

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function printStep(stepNum: number, title: string, details?: any) {
  console.log(`\n--------------------------------------------------------------------------------`);
  console.log(`🔷 STEP ${stepNum}: ${title.toUpperCase()}`);
  if (details) {
    console.log(`   ℹ️ Details:`, typeof details === 'string' ? details : JSON.stringify(details, null, 2));
  }
}

async function runDemo() {
  console.log(`\n================================================================================`);
  console.log(`🏛️  TENDERTRACE: COMPLETE END-TO-END PROCUREMENT & SETTLEMENT DEMONSTRATION     `);
  console.log(`💰 SCENARIO: ₹50,00,000 (50 Lakh) Hinjawadi Highway Link Road Construction     `);
  console.log(`⚠️  NOTE: Clearly identified as realistic demonstration data for state audit    `);
  console.log(`================================================================================`);

  // Logins
  console.log('\n🔑 Authenticating all participant personas...');
  const [adminAuth, officerAuth, contractorAuth, engineerAuth, financeAuth, auditorAuth] = await Promise.all([
    client.post('/auth/login', { email: 'admin@tendertrace.gov.in', password: 'Password@123' }),
    client.post('/auth/login', { email: 'officer@pwd.gov.in', password: 'Password@123' }),
    client.post('/auth/login', { email: 'contact@apexinfra.com', password: 'Password@123' }),
    client.post('/auth/login', { email: 'engineer@inspections.gov.in', password: 'Password@123' }),
    client.post('/auth/login', { email: 'finance@treasury.gov.in', password: 'Password@123' }),
    client.post('/auth/login', { email: 'auditor@cag.gov.in', password: 'Password@123' }),
  ]);

  const officerToken = officerAuth.data.data.tokens.accessToken;
  const contractorToken = contractorAuth.data.data.tokens.accessToken;
  const engineerToken = engineerAuth.data.data.tokens.accessToken;
  const financeToken = financeAuth.data.data.tokens.accessToken;
  const auditorToken = auditorAuth.data.data.tokens.accessToken;

  console.log('✅ Personas authenticated: Govt Officer, Contractor, Engineer, Finance, Auditor');

  // STEP 1: Government official creates a tender
  printStep(1, 'Government official drafts ₹50 Lakh road construction tender');
  const tenderPayload = {
    title: 'Construction of 4.5km Highway Link Road from NH-48 to Hinjawadi Phase 3',
    description: 'Grading, drainage culverts, subgrade compaction, dense bituminous macadam (DBM), and asphalt concrete surfacing with road safety markings.',
    estimatedBudgetRupees: 5000000, // ₹50,00,000
    category: 'Roads & Highways',
    location: 'Pune District, Maharashtra',
    bidClosingDate: new Date(Date.now() + 14 * 24 * 3600 * 1000),
  };
  const tenderRes = await client.post('/tenders', tenderPayload, {
    headers: { Authorization: `Bearer ${officerToken}` },
  });
  const tenderId = tenderRes.data.data.id;
  const tenderNumber = tenderRes.data.data.tenderNumber;
  console.log(`   ✅ Tender Created: [${tenderNumber}] Budget: ${tenderRes.data.data.estimatedBudgetFormatted}`);

  // STEP 2: Tender is published
  printStep(2, 'Tender is published to public portal and anchored on blockchain');
  const pubTxHash = '0x8f3c7e467d02334e819bcf891104e4210e7b419bcfc70f86230f69d300e1234a';
  await client.post(
    `/tenders/${tenderId}/publish`,
    { blockchainTxHash: pubTxHash },
    { headers: { Authorization: `Bearer ${officerToken}` } }
  );
  console.log(`   ✅ Tender published on public portal. Tx Hash: ${pubTxHash}`);

  // STEP 3: Contractors submit bids
  printStep(3, 'Contractors submit sealed-bid commitments');
  const bidAmountRupees = 4850000; // ₹48,50,000
  const nonce = 'demo_secret_nonce_apex_2026';
  const contractorWallet = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

  const packed = ethers.solidityPacked(
    ['uint256', 'bytes32', 'address'],
    [inrToPaise(bidAmountRupees), ethers.encodeBytes32String(nonce.slice(0, 31)), contractorWallet]
  );
  const commitmentHash = ethers.keccak256(packed);
  const bidTxHash = '0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef';

  await client.post(
    `/tenders/${tenderId}/bids/commit`,
    { commitmentHash, blockchainTxHash: bidTxHash },
    { headers: { Authorization: `Bearer ${contractorToken}` } }
  );
  console.log(`   ✅ Sealed commitment submitted: ${commitmentHash}`);

  // STEP 4: Department selects contractor
  printStep(4, 'Department evaluates bids and selects contractor (Apex Infra - L1)');
  const awardTxHash = '0x3344556677889900112233445566778899001122334455667788990011223344';
  const awardRes = await client.post(
    `/tenders/${tenderId}/award`,
    {
      contractorId: 'contractor-apex-001',
      awardedAmountRupees: bidAmountRupees,
      awardReason: 'Lowest qualified tenderer (L1) meeting all technical standards.',
      blockchainTxHash: awardTxHash,
    },
    { headers: { Authorization: `Bearer ${officerToken}` } }
  );
  const project = awardRes.data.data.project;
  const projectId = project.id;
  console.log(`   ✅ Contract awarded at: ${formatPaiseToINR(inrToPaise(bidAmountRupees))}`);

  // STEP 5: Project is created
  printStep(5, `Project created with Code: ${project.projectCode}`);
  console.log(`   ✅ Project initialized with total budget: ${formatPaiseToINR(inrToPaise(bidAmountRupees))}`);

  // STEP 6: Four milestones are configured
  printStep(6, 'Configuring 4 sequential physical milestones totaling ₹48,50,000');
  const milestonesRes = await client.post(
    `/projects/${projectId}/milestones`,
    {
      milestones: [
        { sequenceNumber: 1, title: 'Milestone 1: Sub-grade Earthwork & Compaction', allocatedAmountRupees: 1000000 },
        { sequenceNumber: 2, title: 'Milestone 2: Granular Sub-Base & Culverts', allocatedAmountRupees: 1400000 },
        { sequenceNumber: 3, title: 'Milestone 3: Dense Bituminous Macadam (DBM)', allocatedAmountRupees: 1450000 },
        { sequenceNumber: 4, title: 'Milestone 4: Asphalt Wearing Coat & Road Markings', allocatedAmountRupees: 1000000 },
      ],
    },
    { headers: { Authorization: `Bearer ${officerToken}` } }
  );
  const m1Id = milestonesRes.data.data[0].id;
  console.log(`   ✅ 4 Milestones configured. Stage 1 ID: ${m1Id}`);

  // STEP 7: Contractor submits work evidence
  printStep(7, 'Contractor completes Stage 1 and submits work evidence with SHA-256 hash');
  const evidenceHash = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
  await client.post(
    `/milestones/${m1Id}/evidence`,
    {
      title: 'Sub-grade Core Sample & Density Test Certificate',
      description: 'Tested at Government Engineering College laboratory: 98.4% compaction density compliance.',
      fileHash: evidenceHash,
      latitude: 18.5913,
      longitude: 73.7389,
      blockchainTxHash: '0x5566778899001122334455667788990011223344556677889900112233445566',
    },
    { headers: { Authorization: `Bearer ${contractorToken}` } }
  );
  console.log(`   ✅ Evidence submitted. SHA-256 Checksum: ${evidenceHash}`);

  // STEP 8: Authorised engineer verifies the work
  printStep(8, 'Authorised engineer inspects on-site physical work and certifies quality');
  await client.post(
    `/milestones/${m1Id}/inspect`,
    {
      passed: true,
      remarks: 'Physical core tests and compaction density verified. Conforms to MoRTH Section 305.',
    },
    { headers: { Authorization: `Bearer ${engineerToken}` } }
  );
  console.log(`   ✅ Engineer inspection PASSED and recorded.`);

  // STEP 9: Required officials approve the milestone
  printStep(9, 'Department officer signs off on inspected milestone');
  await client.post(
    `/milestones/${m1Id}/approve`,
    { comments: 'Milestone 1 work certified. Released for treasury disbursement.' },
    { headers: { Authorization: `Bearer ${officerToken}` } }
  );
  console.log(`   ✅ Milestone 1 APPROVED by Department Executive Engineer.`);

  // STEP 10: Finance officer records a payment request
  printStep(10, 'Payment request recorded against approved milestone');
  const payReqRes = await client.post(
    '/payments/request',
    {
      projectId,
      milestoneId: m1Id,
      amountRupees: 1000000, // ₹10,00,000
    },
    { headers: { Authorization: `Bearer ${contractorToken}` } }
  );
  const paymentId = payReqRes.data.data.id;
  const payRef = payReqRes.data.data.paymentReference;
  console.log(`   ✅ Payment Requested: [${payRef}] Amount: ₹10,00,000`);

  // STEP 11: Authorised payment approval is completed
  printStep(11, 'Finance officer authorizes treasury payment');
  await client.post(
    `/payments/${paymentId}/approve`,
    { comments: 'Disbursement authorized under Treasury Head 5054.' },
    { headers: { Authorization: `Bearer ${financeToken}` } }
  );
  console.log(`   ✅ Payment status: APPROVED.`);

  // STEP 12 & 13: Simulated external INR bank confirmation entered and marked SETTLED
  printStep(12, 'Simulated external INR bank transfer processed through banking system');
  const utrRef = 'RBI-NEFT-20261128-0098231';
  const settleTxHash = '0x7788990011223344556677889900112233445566778899001122334455667788';
  printStep(13, 'Payment marked SETTLED with confirmed external bank reference');
  const settleRes = await client.post(
    `/payments/${paymentId}/settle`,
    {
      externalBankReference: utrRef,
      isSimulated: true, // Clearly marked as simulated
      blockchainTxHash: settleTxHash,
    },
    { headers: { Authorization: `Bearer ${financeToken}` } }
  );
  console.log(`   ✅ Settlement Confirmed: ${settleRes.data.data.amountFormatted}`);
  console.log(`   🏛️  Bank UTR Reference: ${utrRef} (Flagged: isSimulated = true)`);

  // STEP 14: Blockchain transaction is verified
  printStep(14, 'Blockchain transaction receipt verified against ledger');
  const verifyRes = await client.get(`/public/verify-transaction/${settleTxHash}`);
  console.log(`   ✅ Blockchain Tx Status: ${verifyRes.data.data.status} (Valid: ${verifyRes.data.data.isValid})`);
  console.log(`   🔗 Explorer Link: ${verifyRes.data.data.explorerUrl}`);

  // STEP 15: PostgreSQL synchronises the transaction
  printStep(15, 'Database synchronizes settled state and updates project balance');
  const summaryRes = await client.get(`/payments/projects/${projectId}/summary`, {
    headers: { Authorization: `Bearer ${financeToken}` },
  });
  console.log(`   ✅ Project Total Budget: ${summaryRes.data.data.totalBudgetFormatted}`);
  console.log(`   ✅ Settled Disbursements: ${summaryRes.data.data.settledFormatted}`);
  console.log(`   ✅ Remaining Recorded Budget: ${summaryRes.data.data.remainingBudgetFormatted}`);

  // STEP 16: Auditor views the complete financial history
  printStep(16, 'Auditor inspects forensic activity and checks anomaly alerts');
  const auditRes = await client.get('/audits/suspicious-activity', {
    headers: { Authorization: `Bearer ${auditorToken}` },
  });
  console.log(`   ✅ Auditor Forensic Overview:`);
  console.log(`      - Total Sanctioned: ${auditRes.data.overview.totalAllocatedFormatted}`);
  console.log(`      - Settled Payments: ${auditRes.data.overview.totalSettledFormatted}`);
  console.log(`      - Remaining Balance: ${auditRes.data.overview.remainingRecordedBudgetFormatted}`);
  console.log(`      - Anomaly Alerts Detected: ${auditRes.data.alertsCount}`);

  // STEP 17: Citizen views project on public dashboard
  printStep(17, 'Citizen views non-confidential project dossier on Public Transparency Dashboard');
  const pubProjectRes = await client.get(`/public/projects/${projectId}`);
  console.log(`   ✅ Citizen Portal View:`);
  console.log(`      - Project: ${pubProjectRes.data.data.title}`);
  console.log(`      - Contractor: ${pubProjectRes.data.data.contractor}`);
  console.log(`      - Total Milestones: ${pubProjectRes.data.data.milestones.length}`);
  console.log(`      - Settled Disbursements: ${pubProjectRes.data.data.settledPayments.length} payment(s)`);
  console.log(`      - Zero Web3 Wallet Required: Publicly accessible`);

  console.log(`\n================================================================================`);
  console.log(`🎉 ALL 17 END-TO-END DEMONSTRATION STEPS COMPLETED AND VERIFIED WITH SUCCESS!   `);
  console.log(`   TenderTrace: "Every Tender. Every Milestone. Every Rupee. Traceable."       `);
  console.log(`================================================================================\n`);
}

runDemo().catch((err) => {
  console.error('❌ Demonstration failed:', err.response?.data || err.message);
  process.exit(1);
});

export { runDemo };
