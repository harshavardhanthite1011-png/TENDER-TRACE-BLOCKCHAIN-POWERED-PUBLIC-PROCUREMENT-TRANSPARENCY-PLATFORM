import * as bcrypt from 'bcryptjs';

// Pre-hashed "Password@123" for instantaneous startup
const PASSWORD_HASH = bcrypt.hashSync('Password@123', 10);

export interface InitialData {
  departments: any[];
  contractors: any[];
  users: any[];
  tenders: any[];
  bids: any[];
  awards: any[];
  projects: any[];
  milestones: any[];
  evidence: any[];
  approvals: any[];
  payments: any[];
  auditLogs: any[];
  complaints: any[];
  blockchainTxs: any[];
  notifications: any[];
  tenderReviews: any[];
}

export function getInitialSeedData(): InitialData {
  const pwdDept = {
    id: 'dept-pwd-001',
    code: 'PWD-MH',
    name: 'Public Works Department (Maharashtra)',
    description: 'Responsible for public infrastructure, highways, and bridge construction.',
    annualBudgetPaise: 500000000000n, // ₹5,000 Crore
    createdAt: new Date('2026-01-01T00:00:00Z'),
  };

  const wrdDept = {
    id: 'dept-wrd-002',
    code: 'WRD-MH',
    name: 'Water Resources & Irrigation Department',
    description: 'Manages river basins, canal networks, and rural water supply.',
    annualBudgetPaise: 300000000000n, // ₹3,000 Crore
    createdAt: new Date('2026-01-01T00:00:00Z'),
  };

  const contractor1 = {
    id: 'contractor-apex-001',
    companyName: 'Apex Infra Projects Pvt Ltd',
    registrationNumber: 'CIN-U45200MH2014PTC254890',
    panNumber: 'AABCA1234F',
    gstin: '27AABCA1234F1Z5',
    walletAddress: '0xEb73E9ca8df1A555AECD8d7cF2d74E43Ba2Cda8D',
    isVerified: true,
    rating: 4.8,
    createdAt: new Date('2026-02-01T00:00:00Z'),
  };

  const contractor2 = {
    id: 'contractor-bharat-002',
    companyName: 'Bharat Infrastructure Consortium',
    registrationNumber: 'CIN-U45201DL2016PTC301245',
    panNumber: 'BBBCB5678G',
    gstin: '27BBBCB5678G1Z2',
    walletAddress: '0x7cCf171C274072c592aA7442cB1e4df12BdAaE86',
    isVerified: true,
    rating: 4.5,
    createdAt: new Date('2026-02-15T00:00:00Z'),
  };

  const users = [
    {
      id: 'user-admin-001',
      email: 'admin@tendertrace.gov.in',
      passwordHash: PASSWORD_HASH,
      fullName: 'Dr. Rajesh Sharma',
      phoneNumber: '+91 98201 11223',
      role: 'GOVERNMENT_ADMIN',
      walletAddress: '0xcb6e75935B5CA6203bd1fbe7Eff2876F421a9163',
      walletVerified: true,
      departmentId: pwdDept.id,
      isActive: true,
    },
    {
      id: 'user-officer-002',
      email: 'officer@pwd.gov.in',
      passwordHash: PASSWORD_HASH,
      fullName: 'Sunil Deshmukh (Executive Engineer)',
      phoneNumber: '+91 98202 33445',
      role: 'DEPARTMENT_OFFICER',
      walletAddress: '0xb3E0c4B020a07CbF73ee530363e4DdC2603d7b37',
      walletVerified: true,
      departmentId: pwdDept.id,
      isActive: true,
    },
    {
      id: 'user-contractor-003',
      email: 'contact@apexinfra.com',
      passwordHash: PASSWORD_HASH,
      fullName: 'Vikram Mehta (Apex Infra)',
      phoneNumber: '+91 98203 55667',
      role: 'CONTRACTOR',
      walletAddress: contractor1.walletAddress,
      walletVerified: true,
      contractorId: contractor1.id,
      isActive: true,
    },
    {
      id: 'user-contractor-009',
      email: 'contact@bharatinfra.com',
      passwordHash: PASSWORD_HASH,
      fullName: 'Suresh Nair (Bharat Infrastructure Consortium)',
      phoneNumber: '+91 98203 55668',
      role: 'CONTRACTOR',
      walletAddress: contractor2.walletAddress,
      walletVerified: true,
      contractorId: contractor2.id,
      isActive: true,
    },
    {
      id: 'user-engineer-004',
      email: 'engineer@inspections.gov.in',
      passwordHash: PASSWORD_HASH,
      fullName: 'Er. Priya Kulkarni',
      phoneNumber: '+91 98204 77889',
      role: 'ENGINEER',
      walletAddress: '0x0a44862E07588fd8A0d1CA053680ba7C81b82a44',
      walletVerified: true,
      departmentId: pwdDept.id,
      isActive: true,
    },
    {
      id: 'user-finance-005',
      email: 'finance@treasury.gov.in',
      passwordHash: PASSWORD_HASH,
      fullName: 'Anand Verma (Chief Accounts Officer)',
      phoneNumber: '+91 98205 99001',
      role: 'FINANCE_OFFICER',
      walletAddress: '0x4fbb330589aA40f1d3718540E4f2A33fA2A00035',
      walletVerified: true,
      departmentId: pwdDept.id,
      isActive: true,
    },
    {
      id: 'user-finance-008',
      email: 'finance2@treasury.gov.in',
      passwordHash: PASSWORD_HASH,
      fullName: 'Kavita Iyer (Deputy Finance Director)',
      phoneNumber: '+91 98205 99002',
      role: 'FINANCE_OFFICER',
      walletAddress: '0xdA7e040e30e62D1bCdb26b358404d29C246409fc',
      walletVerified: true,
      departmentId: pwdDept.id,
      isActive: true,
    },
    {
      id: 'user-auditor-006',
      email: 'auditor@cag.gov.in',
      passwordHash: PASSWORD_HASH,
      fullName: 'Meenakshi Sundaram (CAG Lead Auditor)',
      phoneNumber: '+91 98206 12345',
      role: 'AUDITOR',
      walletAddress: '0x976EA74026E726554dB657fA54763abd0C3a0aa9',
      walletVerified: true,
      isActive: true,
    },
    {
      id: 'user-citizen-007',
      email: 'citizen@mumbai.org',
      passwordHash: PASSWORD_HASH,
      fullName: 'Aarav Patel (Citizen Advocate)',
      phoneNumber: '+91 98207 67890',
      role: 'PUBLIC',
      isActive: true,
    },
  ];

  // 1. ₹50 Lakh Road Construction Tender (AWARDED)
  const tender1 = {
    id: 'tender-pwd-089',
    tenderNumber: 'TN/PWD/2026/089',
    title: 'Construction of 4.5km Bituminous Road from NH-48 to Hinjawadi Phase 3',
    description: 'Grading, drainage culverts, sub-base compaction, dense bituminous macadam (DBM), and asphalt concrete surfacing with road safety markings.',
    departmentId: pwdDept.id,
    estimatedBudgetPaise: 500000000n, // ₹50,00,000 (50 Lakhs)
    category: 'Roads & Highways',
    location: 'Pune District, Maharashtra',
    status: 'AWARDED',
    bidOpeningDate: new Date('2026-10-01T10:00:00+05:30'),
    bidClosingDate: new Date('2026-10-25T17:00:00+05:30'),
    onChainTenderId: 1n,
    blockchainTxHash: '0x8f3c7e467d02334e819bcf891104e4210e7b419bcfc70f86230f69d300e1234a',
    createdAt: new Date('2026-09-28T09:00:00+05:30'),
  };

  // 2. Active Published Tender (Bidding Open)
  const tender2 = {
    id: 'tender-wrd-045',
    tenderNumber: 'TN/WRD/2026/045',
    title: 'Rehabilitation of Dimbhe Dam Left Bank Canal (Chainage 12km to 20km)',
    description: 'Concrete lining, desiltation, replacement of 4 flow regulation gates, and automated water discharge telemetry sensors.',
    departmentId: wrdDept.id,
    estimatedBudgetPaise: 350000000n, // ₹35,00,000 (35 Lakhs)
    category: 'Water Resources',
    location: 'Ambegaon, Pune District',
    status: 'PUBLISHED',
    bidOpeningDate: new Date('2026-11-15T10:00:00+05:30'),
    bidClosingDate: new Date('2026-12-15T17:00:00+05:30'),
    onChainTenderId: 2n,
    blockchainTxHash: '0x2233445566778899001122334455667788990011223344556677889900112233',
    verificationStatus: 'VERIFIED',
    isSuspicious: false,
    isArchived: false,
    createdAt: new Date('2026-11-10T11:00:00+05:30'),
  };

  const bids = [
    {
      id: 'bid-apex-001',
      tenderId: tender1.id,
      contractorId: contractor1.id,
      bidAmountPaise: 485000000n, // ₹48,50,000
      commitmentHash: '0xa1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef0',
      nonce: 'nonce_secret_apex_2026',
      status: 'ACCEPTED',
      submittedAt: new Date('2026-10-15T11:30:00+05:30'),
      revealedAt: new Date('2026-10-26T10:15:00+05:30'),
      blockchainTxHash: '0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef',
    },
    {
      id: 'bid-bharat-002',
      tenderId: tender1.id,
      contractorId: contractor2.id,
      bidAmountPaise: 498000000n, // ₹49,80,000
      commitmentHash: '0xb2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef01',
      nonce: 'nonce_secret_bharat_2026',
      status: 'REJECTED',
      submittedAt: new Date('2026-10-18T14:20:00+05:30'),
      revealedAt: new Date('2026-10-26T10:45:00+05:30'),
    },
  ];

  const awards = [
    {
      id: 'award-001',
      tenderId: tender1.id,
      contractorId: contractor1.id,
      awardedAmountPaise: 485000000n, // ₹48,50,000
      awardReason: 'Lowest qualified tenderer (L1) with verified technical compliance and performance guarantee.',
      awardDate: new Date('2026-10-30T15:00:00+05:30'),
      blockchainTxHash: '0x3344556677889900112233445566778899001122334455667788990011223344',
    },
  ];

  const project1 = {
    id: 'prj-pwd-042',
    projectCode: 'PRJ/2026/PWD/042',
    tenderId: tender1.id,
    contractorId: contractor1.id,
    departmentId: pwdDept.id,
    title: 'Hinjawadi 4.5km Highway Link Road Development',
    description: 'Comprehensive road works divided into 4 sequential verifiable milestones.',
    totalBudgetPaise: 485000000n, // ₹48,50,000
    disbursedAmountPaise: 100000000n, // ₹10,00,000 settled so far for Milestone 1
    onChainProjectId: 1n,
    budgetAllocated: true,
    status: 'IN_PROGRESS',
    startDate: new Date('2026-11-01T09:00:00+05:30'),
    targetCompletionDate: new Date('2027-05-31T18:00:00+05:30'),
    createdAt: new Date('2026-11-01T09:00:00+05:30'),
  };

  const milestones = [
    {
      id: 'ms-001',
      projectId: project1.id,
      sequenceNumber: 1,
      title: 'Milestone 1: Site Excavation, Leveling & Sub-grade Compaction',
      description: 'Excavation of topsoil, leveling of 4.5km alignment, and sub-grade soil compaction test compliance.',
      estimatedDurationDays: 30,
      allocatedAmountPaise: 100000000n, // ₹10,00,000
      status: 'SETTLED',
      onChainMilestoneId: 1n,
      evidenceHash: '0x7d5a99f603f231d539f34f100e19e98d21e4b973ef45c72b26984d0065d012ab',
      blockchainTxHash: '0x5566778899001122334455667788990011223344556677889900112233445566',
    },
    {
      id: 'ms-002',
      projectId: project1.id,
      sequenceNumber: 2,
      title: 'Milestone 2: Granular Sub-Base (GSB) & Cross Drainage Culverts',
      description: 'Spreading and compacting 150mm thick GSB material and constructing 3 RCC pipe culverts for drainage.',
      estimatedDurationDays: 45,
      allocatedAmountPaise: 140000000n, // ₹14,00,000
      status: 'APPROVED',
      onChainMilestoneId: 2n,
      evidenceHash: '0x9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3a2f1e0d9c8b7a6f5e4d3c2b1a0f9e8d',
      blockchainTxHash: '0x6677889900112233445566778899001122334455667788990011223344556677',
    },
    {
      id: 'ms-003',
      projectId: project1.id,
      sequenceNumber: 3,
      title: 'Milestone 3: Dense Bituminous Macadam (DBM) Base Course',
      description: 'Laying 75mm thick Dense Bituminous Macadam using mechanical sensor paver and vibratory roller compaction.',
      estimatedDurationDays: 40,
      allocatedAmountPaise: 145000000n, // ₹14,50,000
      status: 'SUBMITTED',
      onChainMilestoneId: 3n,
      evidenceHash: '0x1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b',
    },
    {
      id: 'ms-004',
      projectId: project1.id,
      sequenceNumber: 4,
      title: 'Milestone 4: Bituminous Concrete Wearing Coat & Road Markings',
      description: '40mm bituminous concrete wearing course, thermoplastic lane markings, cat-eyes reflectors, and safety signboards.',
      estimatedDurationDays: 30,
      allocatedAmountPaise: 100000000n, // ₹10,00,000
      status: 'PENDING',
      onChainMilestoneId: 4n,
    },
  ];

  const evidence = [
    {
      id: 'ev-001',
      milestoneId: 'ms-001',
      submittedBy: 'user-contractor-003',
      title: 'Geo-tagged Subgrade Compaction & Core Test Results',
      description: 'Soil test report from Government Engineering College laboratory confirming 98% Proctor compaction density across alignment chainage 0+000 to 4+500.',
      evidenceType: 'TEST_REPORT',
      fileUrl: '/uploads/reports/soil-compaction-report-m1.pdf',
      fileHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      latitude: 18.5913,
      longitude: 73.7389,
      timestamp: new Date('2026-11-14T11:00:00+05:30'),
    },
    {
      id: 'ev-002',
      milestoneId: 'ms-002',
      submittedBy: 'user-contractor-003',
      title: 'GSB Thickness & Culvert Construction Photographic Audit',
      description: 'Cross-sectional measurement photographs and cube crushing test certificates for 3 RCC drainage culverts.',
      evidenceType: 'GEO_TAGGED_IMAGE',
      fileUrl: '/uploads/reports/gsb-culvert-m2.pdf',
      fileHash: 'a591a6d40bf420404a011733cfb7b190d62c65bf0bcda32b57b277d9ad9f146e',
      latitude: 18.5925,
      longitude: 73.7412,
      timestamp: new Date('2026-11-24T16:30:00+05:30'),
    },
  ];

  const approvals = [
    {
      id: 'app-001',
      entityType: 'MILESTONE',
      entityId: 'ms-001',
      approverId: 'user-engineer-004',
      approverRole: 'ENGINEER',
      decision: 'APPROVED',
      comments: 'Site physical inspection conducted on 2026-11-15. Compaction density complies with MoRTH specifications Section 305.',
      approvedAt: new Date('2026-11-16T14:30:00+05:30'),
    },
    {
      id: 'app-002',
      entityType: 'MILESTONE',
      entityId: 'ms-001',
      approverId: 'user-officer-002',
      approverRole: 'DEPARTMENT_OFFICER',
      decision: 'APPROVED',
      comments: 'Milestone 1 work certified. Released for financial disbursement.',
      approvedAt: new Date('2026-11-17T11:00:00+05:30'),
    },
    {
      id: 'app-003',
      entityType: 'MILESTONE',
      entityId: 'ms-002',
      approverId: 'user-engineer-004',
      approverRole: 'ENGINEER',
      decision: 'APPROVED',
      comments: 'Culverts and GSB thickness verified on site. Structural integrity confirmed.',
      approvedAt: new Date('2026-11-25T11:00:00+05:30'),
    },
    {
      id: 'app-004',
      entityType: 'MILESTONE',
      entityId: 'ms-002',
      approverId: 'user-officer-002',
      approverRole: 'DEPARTMENT_OFFICER',
      decision: 'APPROVED',
      comments: 'Milestone 2 certified. Payment forwarded to Finance Treasury.',
      approvedAt: new Date('2026-11-26T09:30:00+05:30'),
    },
  ];

  const payments = [
    {
      id: 'pay-001',
      onChainPaymentId: 1n,
      paymentReference: 'PAY/2026/PWD/00101',
      projectId: project1.id,
      milestoneId: 'ms-001',
      amountPaise: 100000000n, // ₹10,00,000
      status: 'SETTLED',
      requestedById: 'user-contractor-003',
      firstApproverId: 'user-finance-008',
      approvedById: 'user-finance-005',
      approvalCount: 2,
      approvers: ['user-finance-008', 'user-finance-005'],
      externalBankReference: 'RBI-NEFT-20261120-0098231',
      isSimulated: true, // Clearly marked as simulated INR bank transfer
      requestedAt: new Date('2026-11-18T10:00:00+05:30'),
      firstApprovedAt: new Date('2026-11-19T11:30:00+05:30'),
      approvedAt: new Date('2026-11-19T14:15:00+05:30'),
      settledAt: new Date('2026-11-20T16:45:00+05:30'),
      blockchainTxHash: '0x7788990011223344556677889900112233445566778899001122334455667788',
    },
    {
      id: 'pay-002',
      onChainPaymentId: 2n,
      paymentReference: 'PAY/2026/PWD/00102',
      projectId: project1.id,
      milestoneId: 'ms-002',
      amountPaise: 140000000n, // ₹14,00,000
      status: 'APPROVED',
      requestedById: 'user-contractor-003',
      firstApproverId: 'user-finance-008',
      approvedById: 'user-finance-005',
      approvalCount: 2,
      approvers: ['user-finance-008', 'user-finance-005'],
      externalBankReference: null,
      isSimulated: false,
      requestedAt: new Date('2026-11-26T10:00:00+05:30'),
      firstApprovedAt: new Date('2026-11-27T11:00:00+05:30'),
      approvedAt: new Date('2026-11-27T15:30:00+05:30'),
      settledAt: null,
    },
  ];

  const auditLogs = [
    {
      id: 'log-001',
      userId: 'user-admin-001',
      userRole: 'GOVERNMENT_ADMIN',
      action: 'TENDER_PUBLISHED',
      resourceType: 'Tender',
      resourceId: tender1.id,
      details: { tenderNumber: tender1.tenderNumber, budget: '₹50,00,000', onChainId: '1' },
      ipAddress: '103.21.124.1',
      createdAt: new Date('2026-09-28T09:05:00+05:30'),
    },
    {
      id: 'log-002',
      userId: 'user-finance-005',
      userRole: 'FINANCE_OFFICER',
      action: 'PAYMENT_SETTLED',
      resourceType: 'Payment',
      resourceId: 'pay-001',
      details: {
        paymentReference: 'PAY/2026/PWD/00101',
        amount: '₹10,00,000',
        externalRef: 'RBI-NEFT-20261120-0098231',
        isSimulated: true,
      },
      ipAddress: '103.21.124.45',
      createdAt: new Date('2026-11-20T16:46:00+05:30'),
    },
  ];

  const complaints = [
    {
      id: 'comp-001',
      projectId: project1.id,
      citizenName: 'Aarav Patel',
      contactEmail: 'aarav.patel@citizenwatch.in',
      subject: 'Dust pollution during Phase 1 excavation',
      description: 'Heavy machinery operating without water sprinkling causing dust on residential service road.',
      status: 'RESOLVED',
      evidenceUrl: '/uploads/complaints/dust_inspection.jpg',
      createdAt: new Date('2026-11-10T09:30:00+05:30'),
    },
  ];

  const blockchainTxs = [
    {
      id: 'tx-001',
      txHash: '0x8f3c7e467d02334e819bcf891104e4210e7b419bcfc70f86230f69d300e1234a',
      contractAddress: '0x0000000000000000000000000000000000000000',
      contractName: 'TenderManagement',
      methodName: 'createTender',
      blockNumber: 1542100n,
      status: 'SIMULATED',
      isSimulated: true,
      gasUsed: 145020n,
      createdAt: new Date('2026-09-28T09:00:00+05:30'),
    },
    {
      id: 'tx-002',
      txHash: '0x7788990011223344556677889900112233445566778899001122334455667788',
      contractAddress: '0x0000000000000000000000000000000000000000',
      contractName: 'FundManagement',
      methodName: 'confirmPaymentSettlement',
      blockNumber: 1548900n,
      status: 'SIMULATED',
      isSimulated: true,
      gasUsed: 89400n,
      createdAt: new Date('2026-11-20T16:45:00+05:30'),
    },
  ];

  return {
    departments: [pwdDept, wrdDept],
    contractors: [contractor1, contractor2],
    users,
    tenders: [tender1, tender2],
    bids,
    awards,
    projects: [project1],
    milestones,
    evidence,
    approvals,
    payments,
    auditLogs,
    complaints,
    blockchainTxs,
    notifications: [],
    tenderReviews: [],
  };
}
