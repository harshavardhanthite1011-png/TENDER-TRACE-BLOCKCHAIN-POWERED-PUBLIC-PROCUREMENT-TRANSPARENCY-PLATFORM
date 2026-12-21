"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
const client_1 = require("@prisma/client");
const bcrypt = __importStar(require("bcryptjs"));
const prisma = new client_1.PrismaClient();
async function main() {
    console.log('🌱 Seeding TenderTrace Database with realistic ₹50,00,000 public road project...');
    // 1. Clean existing records in correct foreign-key order
    await prisma.notification.deleteMany();
    await prisma.auditLog.deleteMany();
    await prisma.complaint.deleteMany();
    await prisma.document.deleteMany();
    await prisma.approval.deleteMany();
    await prisma.payment.deleteMany();
    await prisma.blockchainTransaction.deleteMany();
    await prisma.milestoneEvidence.deleteMany();
    await prisma.milestone.deleteMany();
    await prisma.project.deleteMany();
    await prisma.tenderAward.deleteMany();
    await prisma.bid.deleteMany();
    await prisma.tender.deleteMany();
    await prisma.user.deleteMany();
    await prisma.contractor.deleteMany();
    await prisma.department.deleteMany();
    // Password for all seeded users: "Password@123"
    const passwordHash = await bcrypt.hash('Password@123', 10);
    // 2. Create Government Departments
    const pwdDept = await prisma.department.create({
        data: {
            code: 'PWD-MH',
            name: 'Public Works Department (Maharashtra)',
            description: 'Responsible for public infrastructure, highways, and bridge construction.',
            annualBudgetPaise: 500000000000n, // ₹5,000 Crore
        },
    });
    const irrDept = await prisma.department.create({
        data: {
            code: 'WRD-MH',
            name: 'Water Resources & Irrigation Department',
            description: 'Manages river basins, canal networks, and rural water supply.',
            annualBudgetPaise: 300000000000n, // ₹3,000 Crore
        },
    });
    // 3. Create Contractors
    const contractor1 = await prisma.contractor.create({
        data: {
            companyName: 'Apex Infra Projects Pvt Ltd',
            registrationNumber: 'CIN-U45200MH2014PTC254890',
            panNumber: 'AABCA1234F',
            gstin: '27AABCA1234F1Z5',
            walletAddress: '0xEb73E9ca8df1A555AECD8d7cF2d74E43Ba2Cda8D',
            isVerified: true,
            rating: 4.8,
        },
    });
    const contractor2 = await prisma.contractor.create({
        data: {
            companyName: 'Bharat Infrastructure Consortium',
            registrationNumber: 'CIN-U45201DL2016PTC301245',
            panNumber: 'BBBCB5678G',
            gstin: '27BBBCB5678G1Z2',
            walletAddress: '0x7cCf171C274072c592aA7442cB1e4df12BdAaE86',
            isVerified: true,
            rating: 4.5,
        },
    });
    // 4. Create Users for all 7 Roles
    const adminUser = await prisma.user.create({
        data: {
            email: 'admin@tendertrace.gov.in',
            passwordHash,
            fullName: 'Dr. Rajesh Sharma',
            phoneNumber: '+91 98201 11223',
            role: client_1.Role.GOVERNMENT_ADMIN,
            walletAddress: '0xcb6e75935B5CA6203bd1fbe7Eff2876F421a9163',
            departmentId: pwdDept.id,
        },
    });
    const officerUser = await prisma.user.create({
        data: {
            email: 'officer@pwd.gov.in',
            passwordHash,
            fullName: 'Sunil Deshmukh (Executive Engineer)',
            phoneNumber: '+91 98202 33445',
            role: client_1.Role.DEPARTMENT_OFFICER,
            walletAddress: '0xb3E0c4B020a07CbF73ee530363e4DdC2603d7b37',
            departmentId: pwdDept.id,
        },
    });
    const contractorUser1 = await prisma.user.create({
        data: {
            email: 'contact@apexinfra.com',
            passwordHash,
            fullName: 'Vikram Mehta (Apex Infra)',
            phoneNumber: '+91 98203 55667',
            role: client_1.Role.CONTRACTOR,
            walletAddress: contractor1.walletAddress,
            contractorId: contractor1.id,
        },
    });
    const contractorUser2 = await prisma.user.create({
        data: {
            email: 'contact@bharatinfra.com',
            passwordHash,
            fullName: 'Suresh Nair (Bharat Infrastructure Consortium)',
            phoneNumber: '+91 98203 55668',
            role: client_1.Role.CONTRACTOR,
            walletAddress: contractor2.walletAddress,
            walletVerified: true,
            contractorId: contractor2.id,
        },
    });
    const engineerUser = await prisma.user.create({
        data: {
            email: 'engineer@inspections.gov.in',
            passwordHash,
            fullName: 'Er. Priya Kulkarni',
            phoneNumber: '+91 98204 77889',
            role: client_1.Role.ENGINEER,
            walletAddress: '0x0a44862E07588fd8A0d1CA053680ba7C81b82a44',
            departmentId: pwdDept.id,
        },
    });
    const financeUser = await prisma.user.create({
        data: {
            email: 'finance@treasury.gov.in',
            passwordHash,
            fullName: 'Anand Verma (Chief Accounts Officer)',
            phoneNumber: '+91 98205 99001',
            role: client_1.Role.FINANCE_OFFICER,
            walletAddress: '0x4fbb330589aA40f1d3718540E4f2A33fA2A00035',
            departmentId: pwdDept.id,
        },
    });
    const auditorUser = await prisma.user.create({
        data: {
            email: 'auditor@cag.gov.in',
            passwordHash,
            fullName: 'Meenakshi Sundaram (CAG Lead Auditor)',
            phoneNumber: '+91 98206 12345',
            role: client_1.Role.AUDITOR,
            walletAddress: '0x976EA74026E726554dB657fA54763abd0C3a0aa9',
        },
    });
    const citizenUser = await prisma.user.create({
        data: {
            email: 'citizen@mumbai.org',
            passwordHash,
            fullName: 'Aarav Patel (Citizen Advocate)',
            phoneNumber: '+91 98207 67890',
            role: client_1.Role.PUBLIC,
        },
    });
    // 5. Create Sample ₹50 Lakh (₹50,00,000 = 500,000,000 paise) Road Construction Tender
    const tender = await prisma.tender.create({
        data: {
            tenderNumber: 'TN/PWD/2026/089',
            title: 'Construction of 4.5km Bituminous Road from NH-48 to Hinjawadi Phase 3',
            description: 'Grading, drainage culverts, sub-base compaction, dense bituminous macadam (DBM), and asphalt concrete surfacing with road safety markings.',
            departmentId: pwdDept.id,
            estimatedBudgetPaise: 500000000n, // ₹50,00,000
            category: 'Roads & Highways',
            location: 'Pune District, Maharashtra',
            status: client_1.TenderStatus.AWARDED,
            bidOpeningDate: new Date('2026-10-01T10:00:00+05:30'),
            bidClosingDate: new Date('2026-10-25T17:00:00+05:30'),
            onChainTenderId: 1n,
            blockchainTxHash: '0x8f3c7e467d02334e819bcf891104e4210e7b419bcfc70f86230f69d300e1234a',
        },
    });
    // 6. Record Bids
    const bid1 = await prisma.bid.create({
        data: {
            tenderId: tender.id,
            contractorId: contractor1.id,
            bidAmountPaise: 485000000n, // ₹48,50,000 (L1 Winner)
            commitmentHash: '0xa1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef0',
            nonce: 'nonce_secret_apex_2026',
            status: client_1.BidStatus.ACCEPTED,
            submittedAt: new Date('2026-10-15T11:30:00+05:30'),
            revealedAt: new Date('2026-10-26T10:15:00+05:30'),
            blockchainTxHash: '0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef',
        },
    });
    await prisma.bid.create({
        data: {
            tenderId: tender.id,
            contractorId: contractor2.id,
            bidAmountPaise: 498000000n, // ₹49,80,000 (L2)
            commitmentHash: '0xb2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef01',
            nonce: 'nonce_secret_bharat_2026',
            status: client_1.BidStatus.REJECTED,
            submittedAt: new Date('2026-10-18T14:20:00+05:30'),
            revealedAt: new Date('2026-10-26T10:45:00+05:30'),
        },
    });
    // 7. Record Tender Award
    await prisma.tenderAward.create({
        data: {
            tenderId: tender.id,
            contractorId: contractor1.id,
            awardedAmountPaise: 485000000n, // ₹48,50,000
            awardReason: 'Lowest qualified tenderer (L1) with verified technical compliance and performance guarantee.',
            awardDate: new Date('2026-10-30T15:00:00+05:30'),
            blockchainTxHash: '0x3344556677889900112233445566778899001122334455667788990011223344',
        },
    });
    // 8. Create Project (₹48.5 Lakh total budget)
    const project = await prisma.project.create({
        data: {
            projectCode: 'PRJ/2026/PWD/042',
            tenderId: tender.id,
            contractorId: contractor1.id,
            departmentId: pwdDept.id,
            title: 'Hinjawadi 4.5km Highway Link Road Development',
            description: 'Comprehensive road works divided into 4 sequential verifiable milestones.',
            totalBudgetPaise: 485000000n, // ₹48,50,000
            disbursedAmountPaise: 100000000n, // ₹10,00,000 settled so far for Milestone 1
            status: client_1.ProjectStatus.IN_PROGRESS,
            startDate: new Date('2026-11-01T09:00:00+05:30'),
            targetCompletionDate: new Date('2027-05-31T18:00:00+05:30'),
        },
    });
    // 9. Configure 4 Milestones
    // Milestone 1: Site Clearing, Earthwork & Sub-grade Compaction (₹10,00,000) - SETTLED
    const m1 = await prisma.milestone.create({
        data: {
            projectId: project.id,
            sequenceNumber: 1,
            title: 'Milestone 1: Site Excavation, Leveling & Sub-grade Compaction',
            description: 'Excavation of topsoil, leveling of 4.5km alignment, and sub-grade soil compaction test compliance.',
            estimatedDurationDays: 30,
            allocatedAmountPaise: 100000000n, // ₹10,00,000
            status: client_1.MilestoneStatus.SETTLED,
            onChainMilestoneId: 1n,
            evidenceHash: '0x7d5a99f603f231d539f34f100e19e98d21e4b973ef45c72b26984d0065d012ab',
            blockchainTxHash: '0x5566778899001122334455667788990011223344556677889900112233445566',
        },
    });
    // Milestone 2: Granular Sub-Base (GSB) & Culverts (₹14,00,000) - APPROVED (Payment requested)
    const m2 = await prisma.milestone.create({
        data: {
            projectId: project.id,
            sequenceNumber: 2,
            title: 'Milestone 2: Granular Sub-Base (GSB) & Cross Drainage Culverts',
            description: 'Spreading and compacting 150mm thick GSB material and constructing 3 RCC pipe culverts for drainage.',
            estimatedDurationDays: 45,
            allocatedAmountPaise: 140000000n, // ₹14,00,000
            status: client_1.MilestoneStatus.APPROVED,
            onChainMilestoneId: 2n,
            evidenceHash: '0x9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3a2f1e0d9c8b7a6f5e4d3c2b1a0f9e8d',
            blockchainTxHash: '0x6677889900112233445566778899001122334455667788990011223344556677',
        },
    });
    // Milestone 3: Dense Bituminous Macadam (DBM) Layer (₹14,50,000) - UNDER INSPECTION / SUBMITTED
    await prisma.milestone.create({
        data: {
            projectId: project.id,
            sequenceNumber: 3,
            title: 'Milestone 3: Dense Bituminous Macadam (DBM) Base Course',
            description: 'Laying 75mm thick Dense Bituminous Macadam using mechanical sensor paver and vibratory roller compaction.',
            estimatedDurationDays: 40,
            allocatedAmountPaise: 145000000n, // ₹14,50,000
            status: client_1.MilestoneStatus.SUBMITTED,
            onChainMilestoneId: 3n,
            evidenceHash: '0x1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b',
        },
    });
    // Milestone 4: Asphalt Concrete Surfacing, Signage & Final Handover (₹10,00,000) - PENDING
    await prisma.milestone.create({
        data: {
            projectId: project.id,
            sequenceNumber: 4,
            title: 'Milestone 4: Bituminous Concrete Wearing Coat & Road Markings',
            description: '40mm bituminous concrete wearing course, thermoplastic lane markings, cat-eyes reflectors, and safety signboards.',
            estimatedDurationDays: 30,
            allocatedAmountPaise: 100000000n, // ₹10,00,000
            status: client_1.MilestoneStatus.PENDING,
            onChainMilestoneId: 4n,
        },
    });
    // 10. Record Milestone 1 Evidence & Approvals
    const ev1 = await prisma.milestoneEvidence.create({
        data: {
            milestoneId: m1.id,
            submittedBy: contractorUser1.id,
            title: 'Geo-tagged Subgrade Compaction & Core Test Results',
            description: 'Soil test report from Government Engineering College laboratory confirming 98% Proctor compaction density across alignment chainage 0+000 to 4+500.',
            evidenceType: client_1.EvidenceType.TEST_REPORT,
            fileUrl: '/uploads/reports/soil-compaction-report-m1.pdf',
            fileHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
            latitude: 18.5913,
            longitude: 73.7389,
        },
    });
    // Engineer verification approval for Milestone 1
    await prisma.approval.create({
        data: {
            entityType: client_1.ApprovalEntityType.MILESTONE,
            entityId: m1.id,
            approverId: engineerUser.id,
            approverRole: client_1.Role.ENGINEER,
            decision: client_1.ApprovalDecision.APPROVED,
            comments: 'Site physical inspection conducted on 2026-11-15. Compaction density complies with MoRTH specifications Section 305.',
            approvedAt: new Date('2026-11-16T14:30:00+05:30'),
            milestoneId: m1.id,
        },
    });
    // Department Officer signoff for Milestone 1
    await prisma.approval.create({
        data: {
            entityType: client_1.ApprovalEntityType.MILESTONE,
            entityId: m1.id,
            approverId: officerUser.id,
            approverRole: client_1.Role.DEPARTMENT_OFFICER,
            decision: client_1.ApprovalDecision.APPROVED,
            comments: 'Milestone 1 work certified. Released for financial disbursement.',
            approvedAt: new Date('2026-11-17T11:00:00+05:30'),
            milestoneId: m1.id,
        },
    });
    // 11. Record Settled Payment for Milestone 1
    const payment1 = await prisma.payment.create({
        data: {
            paymentReference: 'PAY/2026/PWD/00101',
            projectId: project.id,
            milestoneId: m1.id,
            amountPaise: 100000000n, // ₹10,00,000
            status: client_1.PaymentStatus.SETTLED,
            requestedById: contractorUser1.id,
            approvedById: financeUser.id,
            externalBankReference: 'RBI-NEFT-20261120-0098231',
            isSimulated: true, // Clearly marked as simulated INR bank transfer
            requestedAt: new Date('2026-11-18T10:00:00+05:30'),
            approvedAt: new Date('2026-11-19T14:15:00+05:30'),
            settledAt: new Date('2026-11-20T16:45:00+05:30'),
            blockchainTxHash: '0x7788990011223344556677889900112233445566778899001122334455667788',
        },
    });
    // Finance Approval record
    await prisma.approval.create({
        data: {
            entityType: client_1.ApprovalEntityType.PAYMENT,
            entityId: payment1.id,
            approverId: financeUser.id,
            approverRole: client_1.Role.FINANCE_OFFICER,
            decision: client_1.ApprovalDecision.APPROVED,
            comments: 'Bank transfer confirmed through treasury NEFT channel. External reference RBI-NEFT-20261120-0098231 recorded.',
            approvedAt: new Date('2026-11-19T14:15:00+05:30'),
            paymentId: payment1.id,
        },
    });
    // 12. Record Requested Payment for Milestone 2 (Pending settlement)
    await prisma.payment.create({
        data: {
            paymentReference: 'PAY/2026/PWD/00102',
            projectId: project.id,
            milestoneId: m2.id,
            amountPaise: 140000000n, // ₹14,00,000
            status: client_1.PaymentStatus.APPROVED,
            requestedById: contractorUser1.id,
            approvedById: financeUser.id,
            isSimulated: false,
            requestedAt: new Date('2026-11-26T10:00:00+05:30'),
            approvedAt: new Date('2026-11-27T15:30:00+05:30'),
        },
    });
    // 13. Audit Log entries
    await prisma.auditLog.create({
        data: {
            userId: adminUser.id,
            userRole: client_1.Role.GOVERNMENT_ADMIN,
            action: 'TENDER_PUBLISHED',
            resourceType: 'Tender',
            resourceId: tender.id,
            details: { tenderNumber: tender.tenderNumber, budget: '₹50,00,000', onChainId: '1' },
            ipAddress: '103.21.124.1',
        },
    });
    await prisma.auditLog.create({
        data: {
            userId: financeUser.id,
            userRole: client_1.Role.FINANCE_OFFICER,
            action: 'PAYMENT_SETTLED',
            resourceType: 'Payment',
            resourceId: payment1.id,
            details: {
                paymentReference: payment1.paymentReference,
                amount: '₹10,00,000',
                externalRef: 'RBI-NEFT-20261120-0098231',
                isSimulated: true,
            },
            ipAddress: '103.21.124.45',
        },
    });
    // 14. Sample Citizen Complaint (Resolved)
    await prisma.complaint.create({
        data: {
            projectId: project.id,
            citizenName: 'Aarav Patel',
            contactEmail: 'aarav.patel@citizenwatch.in',
            subject: 'Dust pollution during Phase 1 excavation',
            description: 'Heavy machinery operating without water sprinkling causing dust on residential service road.',
            status: ComplaintStatus.RESOLVED,
            createdAt: new Date('2026-11-10T09:30:00+05:30'),
        },
    });
    console.log('✅ Seed completed successfully:');
    console.log('   - 2 Government Departments (PWD, WRD)');
    console.log('   - 2 Registered Contractors');
    console.log('   - 7 Role Users (Admin, Officer, Contractor, Engineer, Finance, Auditor, Public)');
    console.log('   - 1 ₹50 Lakh Road Tender (AWARDED)');
    console.log('   - 1 Active Highway Project with 4 Milestones');
    console.log('   - 1 Settled Payment (₹10 Lakh with simulated external bank UTR)');
    console.log('   - 1 Approved Payment (₹14 Lakh pending settlement)');
    console.log('   - Complete audit trail & citizen complaint records');
}
main()
    .catch((e) => {
    console.error('❌ Seed error:', e);
    process.exit(1);
})
    .finally(async () => {
    await prisma.$disconnect();
});
//# sourceMappingURL=seed.js.map