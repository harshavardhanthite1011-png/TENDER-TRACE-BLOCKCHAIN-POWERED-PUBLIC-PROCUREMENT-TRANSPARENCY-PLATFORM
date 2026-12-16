import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import {
  TenderManagement,
  BiddingSystem,
  MilestoneManagement,
  FundManagement,
} from "../typechain-types";
import { SignerWithAddress } from "@nomicfoundation/hardhat-ethers/signers";

describe("TenderTrace Smart Contract Test Suite", function () {
  let tenderMgmt: TenderManagement;
  let biddingSystem: BiddingSystem;
  let milestoneMgmt: MilestoneManagement;
  let fundMgmt: FundManagement;

  let deployer: SignerWithAddress;
  let officer: SignerWithAddress;
  let engineer: SignerWithAddress;
  let financeOfficer: SignerWithAddress;
  let financeOfficer2: SignerWithAddress;
  let contractor1: SignerWithAddress;
  let contractor2: SignerWithAddress;
  let unauthorizedUser: SignerWithAddress;

  const TENDER_BUDGET_PAISE = 500000000n; // ₹50,00,000 (50 Lakhs in paise)
  const AWARD_AMOUNT_PAISE = 485000000n;  // ₹48,50,000 (48.5 Lakhs in paise)
  const M1_AMOUNT_PAISE = 100000000n;     // ₹10,00,000 (10 Lakhs in paise)
  const M2_AMOUNT_PAISE = 140000000n;     // ₹14,00,000 (14 Lakhs in paise)
  const M3_AMOUNT_PAISE = 145000000n;     // ₹14,50,000 (14.5 Lakhs in paise)
  const M4_AMOUNT_PAISE = 100000000n;     // ₹10,00,000 (10 Lakhs in paise)

  before(async function () {
    [
      deployer,
      officer,
      engineer,
      financeOfficer,
      financeOfficer2,
      contractor1,
      contractor2,
      unauthorizedUser,
    ] = await ethers.getSigners();
  });

  beforeEach(async function () {
    // 1. Deploy TenderManagement
    const TenderManagementFactory = await ethers.getContractFactory("TenderManagement");
    tenderMgmt = (await TenderManagementFactory.deploy(deployer.address)) as TenderManagement;
    await tenderMgmt.waitForDeployment();

    // 2. Deploy BiddingSystem
    const BiddingSystemFactory = await ethers.getContractFactory("BiddingSystem");
    biddingSystem = (await BiddingSystemFactory.deploy(deployer.address)) as BiddingSystem;
    await biddingSystem.waitForDeployment();

    // 3. Deploy MilestoneManagement
    const MilestoneManagementFactory = await ethers.getContractFactory("MilestoneManagement");
    milestoneMgmt = (await MilestoneManagementFactory.deploy(deployer.address)) as MilestoneManagement;
    await milestoneMgmt.waitForDeployment();

    // 4. Deploy FundManagement
    const FundManagementFactory = await ethers.getContractFactory("FundManagement");
    fundMgmt = (await FundManagementFactory.deploy(deployer.address)) as FundManagement;
    await fundMgmt.waitForDeployment();

    // Grant Operational Roles to Distinct Accounts (Least-Privilege Role Separation)
    const OFFICER_ROLE = await tenderMgmt.DEPARTMENT_OFFICER_ROLE();
    const ENGINEER_ROLE = await milestoneMgmt.ENGINEER_ROLE();
    const FINANCE_ROLE = await fundMgmt.FINANCE_OFFICER_ROLE();

    await tenderMgmt.grantRole(OFFICER_ROLE, officer.address);
    await biddingSystem.grantRole(OFFICER_ROLE, officer.address);
    await milestoneMgmt.grantRole(OFFICER_ROLE, officer.address);
    await milestoneMgmt.grantRole(ENGINEER_ROLE, engineer.address);
    await fundMgmt.grantRole(FINANCE_ROLE, financeOfficer.address);
    await fundMgmt.grantRole(FINANCE_ROLE, financeOfficer2.address);
    await fundMgmt.grantRole(OFFICER_ROLE, officer.address);

    // Wire cross-contract authorization
    await biddingSystem.setTenderManagement(await tenderMgmt.getAddress());
    await fundMgmt.setMilestoneManagement(await milestoneMgmt.getAddress());
    await milestoneMgmt.setFundManagementContract(await fundMgmt.getAddress());

    // Register contractors
    await biddingSystem.registerContractor(contractor1.address, "CIN-APEX-001");
    await biddingSystem.registerContractor(contractor2.address, "CIN-BHARAT-002");
  });

  describe("1. TenderManagement Lifecycle & Validations", function () {
    it("should allow department officer to create a tender with valid inputs", async function () {
      const closingTime = (await time.latest()) + 3600 * 24 * 7; // 7 days ahead

      const tx = await tenderMgmt.connect(officer).createTender(
        "TN/PWD/2026/089",
        "Construction of 4.5km Highway Link Road",
        TENDER_BUDGET_PAISE,
        closingTime
      );

      await expect(tx)
        .to.emit(tenderMgmt, "TenderCreated")
        .withArgs(1n, "TN/PWD/2026/089", "Construction of 4.5km Highway Link Road", TENDER_BUDGET_PAISE, closingTime, officer.address);

      const tender = await tenderMgmt.getTender(1);
      expect(tender.tenderNumber).to.equal("TN/PWD/2026/089");
      expect(tender.estimatedBudgetPaise).to.equal(TENDER_BUDGET_PAISE);
      expect(tender.status).to.equal(0); // DRAFT
    });

    it("should reject tender creation with invalid inputs or unauthorized user", async function () {
      const closingTime = (await time.latest()) + 3600;

      // Unauthorized user
      await expect(
        tenderMgmt.connect(unauthorizedUser).createTender("TN/TEST/01", "Test", TENDER_BUDGET_PAISE, closingTime)
      ).to.be.reverted;

      // Zero budget
      await expect(
        tenderMgmt.connect(officer).createTender("TN/TEST/02", "Test", 0n, closingTime)
      ).to.be.revertedWith("Estimated budget must be > 0");

      // Past closing time
      const pastTime = (await time.latest()) - 100;
      await expect(
        tenderMgmt.connect(officer).createTender("TN/TEST/03", "Test", TENDER_BUDGET_PAISE, pastTime)
      ).to.be.revertedWith("Closing time must be future");
    });

    it("should publish tender and enforce state transitions", async function () {
      const closingTime = (await time.latest()) + 3600 * 24;
      await tenderMgmt.connect(officer).createTender("TN/PWD/2026/090", "Test Tender", TENDER_BUDGET_PAISE, closingTime);

      // Publish
      await expect(tenderMgmt.connect(officer).publishTender(1))
        .to.emit(tenderMgmt, "TenderPublished");

      let tender = await tenderMgmt.getTender(1);
      expect(tender.status).to.equal(1); // PUBLISHED

      // Cannot close before closing time
      await expect(tenderMgmt.connect(officer).closeTender(1)).to.be.revertedWith("Bidding period still open");

      // Advance time past closing time
      await time.increase(3600 * 25);

      // Now close tender
      await expect(tenderMgmt.connect(officer).closeTender(1))
        .to.emit(tenderMgmt, "TenderClosed");

      tender = await tenderMgmt.getTender(1);
      expect(tender.status).to.equal(2); // EVALUATION

      // Record Award
      await expect(tenderMgmt.connect(officer).recordAward(1, contractor1.address, AWARD_AMOUNT_PAISE))
        .to.emit(tenderMgmt, "TenderAwarded")
        .withArgs(1n, contractor1.address, AWARD_AMOUNT_PAISE, (await time.latest()) + 1);

      tender = await tenderMgmt.getTender(1);
      expect(tender.status).to.equal(3); // AWARDED
      expect(tender.awardedContractor).to.equal(contractor1.address);
      expect(tender.awardedAmountPaise).to.equal(AWARD_AMOUNT_PAISE);
    });
  });

  describe("2. BiddingSystem Sealed-Bid Commit & Reveal", function () {
    const tenderId = 1n;
    const bidAmountPaise = AWARD_AMOUNT_PAISE; // ₹48,50,000
    const nonce = ethers.encodeBytes32String("secret_nonce_2026");

    beforeEach(async function () {
      const closingTime = (await time.latest()) + 3600 * 24;
      await tenderMgmt.connect(officer).createTender("TN/PWD/2026/088", "Sealed Bid Road Tender", TENDER_BUDGET_PAISE, closingTime);
      await tenderMgmt.connect(officer).publishTender(tenderId);
    });

    it("should allow registered contractor to submit domain-bound V2 sealed commitment", async function () {
      const commitmentHash = await biddingSystem.computeCommitmentV2(
        tenderId,
        contractor1.address,
        bidAmountPaise,
        nonce
      );

      await expect(biddingSystem.connect(contractor1).submitBidCommitment(tenderId, commitmentHash))
        .to.emit(biddingSystem, "BidCommitmentSubmitted")
        .withArgs(tenderId, contractor1.address, commitmentHash, await time.latest() + 1);

      const bid = await biddingSystem.bids(tenderId, contractor1.address);
      expect(bid.commitmentHash).to.equal(commitmentHash);
      expect(bid.state).to.equal(0); // COMMITTED
      expect(bid.version).to.equal(2);
      expect(bid.revealedAmountPaise).to.equal(0n); // Hidden until reveal
    });

    it("should prevent unregistered or blacklisted contractor from bidding", async function () {
      const commitment = ethers.keccak256(ethers.toUtf8Bytes("random"));
      await expect(
        biddingSystem.connect(unauthorizedUser).submitBidCommitment(tenderId, commitment)
      ).to.be.revertedWith("Contractor not registered");

      // Blacklist contractor2
      await biddingSystem.setContractorBlacklist(contractor2.address, true);
      await expect(
        biddingSystem.connect(contractor2).submitBidCommitment(tenderId, commitment)
      ).to.be.revertedWith("Contractor is blacklisted");
    });

    it("should verify correct commit-reveal after tender closes and reject premature or mismatched reveals", async function () {
      const commitmentHash = await biddingSystem.computeCommitmentV2(
        tenderId,
        contractor1.address,
        bidAmountPaise,
        nonce
      );
      await biddingSystem.connect(contractor1).submitBidCommitment(tenderId, commitmentHash);

      // Cannot reveal before bidding period closes
      await expect(
        biddingSystem.connect(contractor1).revealBid(tenderId, bidAmountPaise, nonce)
      ).to.be.revertedWith("Cannot reveal bid before bidding closes");

      // Advance time and close tender for evaluation
      await time.increase(3600 * 25);
      await tenderMgmt.connect(officer).closeTender(tenderId);

      // Attempt reveal with WRONG amount
      await expect(
        biddingSystem.connect(contractor1).revealBid(tenderId, 490000000n, nonce)
      ).to.be.revertedWith("Hash mismatch: invalid bid amount or nonce");

      // Attempt reveal with WRONG nonce
      const wrongNonce = ethers.encodeBytes32String("wrong_nonce");
      await expect(
        biddingSystem.connect(contractor1).revealBid(tenderId, bidAmountPaise, wrongNonce)
      ).to.be.revertedWith("Hash mismatch: invalid bid amount or nonce");

      // Valid reveal
      await expect(biddingSystem.connect(contractor1).revealBid(tenderId, bidAmountPaise, nonce))
        .to.emit(biddingSystem, "BidRevealed")
        .withArgs(tenderId, contractor1.address, bidAmountPaise, await time.latest() + 1);

      const bid = await biddingSystem.bids(tenderId, contractor1.address);
      expect(bid.state).to.equal(1); // REVEALED
      expect(bid.revealedAmountPaise).to.equal(bidAmountPaise);
    });
  });

  describe("3. MilestoneManagement Verification & Multi-Approval", function () {
    const projectId = 101n;
    const evidenceHash = ethers.keccak256(ethers.toUtf8Bytes("test-report-sha256-hash"));

    beforeEach(async function () {
      await milestoneMgmt.connect(officer).createMilestone(
        projectId,
        1,
        "Milestone 1: Sub-grade Compaction",
        M1_AMOUNT_PAISE,
        contractor1.address
      );
    });

    it("should follow the complete milestone lifecycle: Submit -> Inspect -> Approve", async function () {
      // 1. Contractor submits evidence hash
      await expect(milestoneMgmt.connect(contractor1).submitEvidenceHash(1, evidenceHash))
        .to.emit(milestoneMgmt, "EvidenceSubmitted")
        .withArgs(1n, evidenceHash, await time.latest() + 1);

      let m = await milestoneMgmt.getMilestone(1);
      expect(m.state).to.equal(1); // SUBMITTED

      // 2. Officer cannot approve without engineer inspection
      await expect(milestoneMgmt.connect(officer).approveMilestone(1))
        .to.be.revertedWith("Must be inspected and PASSED by engineer first");

      // 3. Engineer inspects and passes
      await expect(
        milestoneMgmt.connect(engineer).verifyMilestone(1, true, "Compaction complies with MoRTH standards")
      ).to.emit(milestoneMgmt, "MilestoneInspected")
        .withArgs(1n, engineer.address, true, "Compaction complies with MoRTH standards", await time.latest() + 1);

      m = await milestoneMgmt.getMilestone(1);
      expect(m.state).to.equal(2); // INSPECTED_PASSED

      // 4. Department officer signs off
      await expect(milestoneMgmt.connect(officer).approveMilestone(1))
        .to.emit(milestoneMgmt, "MilestoneApproved")
        .withArgs(1n, officer.address, await time.latest() + 1);

      m = await milestoneMgmt.getMilestone(1);
      expect(m.state).to.equal(4); // APPROVED
    });

    it("should handle engineer rejection with reason", async function () {
      await milestoneMgmt.connect(contractor1).submitEvidenceHash(1, evidenceHash);

      // Engineer inspects and FAILS
      await milestoneMgmt.connect(engineer).verifyMilestone(1, false, "Compaction density below 95%");

      const m = await milestoneMgmt.getMilestone(1);
      expect(m.state).to.equal(3); // INSPECTED_FAILED

      // Officer cannot approve failed inspection
      await expect(milestoneMgmt.connect(officer).approveMilestone(1))
        .to.be.revertedWith("Must be inspected and PASSED by engineer first");
    });
  });

  describe("4. FundManagement Budget Limits, Dual Approval & Settlement", function () {
    const projectId = 101n;
    const milestoneId = 1n;
    const mEvidence = ethers.keccak256(ethers.toUtf8Bytes("milestone-1-approved-proof"));

    async function setupApprovedMilestone(projId: bigint, seq: number, amount: bigint) {
      await milestoneMgmt.connect(officer).createMilestone(projId, seq, `Milestone ${seq}`, amount, contractor1.address);
      const id = BigInt(seq);
      await milestoneMgmt.connect(contractor1).submitEvidenceHash(id, mEvidence);
      await milestoneMgmt.connect(engineer).verifyMilestone(id, true, "Inspected & Verified");
      await milestoneMgmt.connect(officer).approveMilestone(id);
      return id;
    }

    beforeEach(async function () {
      // Allocate total project budget of ₹48,50,000 (485,000,000 paise)
      await fundMgmt.connect(deployer).allocateBudget(projectId, AWARD_AMOUNT_PAISE);
      await setupApprovedMilestone(projectId, 1, M1_AMOUNT_PAISE);
    });

    it("should reject payment requests for milestones that are not APPROVED", async function () {
      await milestoneMgmt.connect(officer).createMilestone(projectId, 2, "Pending Stage", M2_AMOUNT_PAISE, contractor1.address);
      await expect(
        fundMgmt.connect(contractor1).requestPayment(projectId, 2n, M2_AMOUNT_PAISE, contractor1.address)
      ).to.be.revertedWith("Milestone must be APPROVED before payment request");
    });

    it("should strictly enforce project budget boundaries and prevent overruns", async function () {
      const excessiveAmount = AWARD_AMOUNT_PAISE + 1000000n;
      await setupApprovedMilestone(projectId, 2, excessiveAmount);
      await expect(
        fundMgmt.connect(contractor1).requestPayment(projectId, 2n, excessiveAmount, contractor1.address)
      ).to.be.revertedWith("Exceeds total project budget");
    });

    it("should prevent duplicate payment requests for the same milestone", async function () {
      await fundMgmt.connect(contractor1).requestPayment(projectId, milestoneId, M1_AMOUNT_PAISE, contractor1.address);

      // Duplicate request for same milestoneId
      await expect(
        fundMgmt.connect(contractor1).requestPayment(projectId, milestoneId, M1_AMOUNT_PAISE, contractor1.address)
      ).to.be.revertedWith("Payment already requested for milestone");
    });

    it("should complete full payment workflow: Request -> Dual Finance Approve -> External Settlement Confirmed", async function () {
      // 1. Request Payment (₹10,00,000 for Milestone 1)
      const tx = await fundMgmt.connect(contractor1).requestPayment(projectId, milestoneId, M1_AMOUNT_PAISE, contractor1.address);
      await expect(tx)
        .to.emit(fundMgmt, "PaymentRequested")
        .withArgs(1n, projectId, milestoneId, M1_AMOUNT_PAISE, contractor1.address);

      let payment = await fundMgmt.payments(1);
      expect(payment.state).to.equal(0); // REQUESTED

      // 2a. First Finance Officer Approval
      await expect(fundMgmt.connect(financeOfficer).approvePayment(1))
        .to.emit(fundMgmt, "PaymentFirstApproval")
        .withArgs(1n, financeOfficer.address, await time.latest() + 1);

      payment = await fundMgmt.payments(1);
      expect(payment.state).to.equal(4); // PARTIALLY_APPROVED
      expect(payment.approvalCount).to.equal(1n);
      expect(payment.firstApprover).to.equal(financeOfficer.address);

      // 2b. Second Distinct Finance Officer Approval
      await expect(fundMgmt.connect(financeOfficer2).approvePayment(1))
        .to.emit(fundMgmt, "PaymentApproved")
        .withArgs(1n, financeOfficer2.address, await time.latest() + 1);

      payment = await fundMgmt.payments(1);
      expect(payment.state).to.equal(1); // APPROVED
      expect(payment.approvalCount).to.equal(2n);
      expect(payment.approvedBy).to.equal(financeOfficer2.address);

      // 3. Confirm External INR Bank Settlement (with UTR reference)
      const utrRef = "RBI-NEFT-20261120-0098231";
      await expect(fundMgmt.connect(financeOfficer2).confirmPaymentSettlement(1, utrRef, true))
        .to.emit(fundMgmt, "PaymentSettlementConfirmed")
        .withArgs(1n, utrRef, true, await time.latest() + 1);

      payment = await fundMgmt.payments(1);
      expect(payment.state).to.equal(2); // SETTLED
      expect(payment.externalBankReference).to.equal(utrRef);
      expect(payment.isSimulated).to.be.true;

      // 4. Verify Remaining Budget: ₹48.5L - ₹10L = ₹38.5L
      const remaining = await fundMgmt.getRemainingBudget(projectId);
      expect(remaining).to.equal(AWARD_AMOUNT_PAISE - M1_AMOUNT_PAISE);
    });

    it("should prevent unauthorized users from approving or settling payments", async function () {
      await fundMgmt.connect(contractor1).requestPayment(projectId, milestoneId, M1_AMOUNT_PAISE, contractor1.address);

      // Unauthorized user attempts approval
      await expect(fundMgmt.connect(unauthorizedUser).approvePayment(1)).to.be.reverted;

      // Unauthorized user attempts settlement confirmation
      await expect(
        fundMgmt.connect(unauthorizedUser).confirmPaymentSettlement(1, "UTR123", true)
      ).to.be.reverted;
    });
  });

  describe("5. End-to-End Multi-Contract Integration Scenario (₹50 Lakh Road Tender)", function () {
    it("should execute the full lifecycle across all 4 contracts seamlessly", async function () {
      // 1. PWD Creates Tender for ₹50,00,000
      const closingTime = (await time.latest()) + 3600 * 24 * 10;
      await tenderMgmt.connect(officer).createTender(
        "TN/PWD/2026/089",
        "4.5km Highway Link Road Construction",
        TENDER_BUDGET_PAISE,
        closingTime
      );
      await tenderMgmt.connect(officer).publishTender(1);

      // 2. Contractors submit domain-bound V2 bids
      const nonce1 = ethers.encodeBytes32String("apex_nonce_99");
      const commit1 = await biddingSystem.computeCommitmentV2(1, contractor1.address, AWARD_AMOUNT_PAISE, nonce1);
      await biddingSystem.connect(contractor1).submitBidCommitment(1, commit1);

      // 3. Time advances past closing
      await time.increase(3600 * 24 * 11);
      await tenderMgmt.connect(officer).closeTender(1);

      // 4. Reveal bids
      await biddingSystem.connect(contractor1).revealBid(1, AWARD_AMOUNT_PAISE, nonce1);
      await biddingSystem.connect(officer).evaluateBid(1, contractor1.address, 2); // ACCEPTED

      // 5. Award Tender to Contractor 1 (₹48,50,000)
      await tenderMgmt.connect(officer).recordAward(1, contractor1.address, AWARD_AMOUNT_PAISE);

      // 6. Allocate Project Budget in FundManagement
      const projectId = 101n;
      await fundMgmt.connect(deployer).allocateBudget(projectId, AWARD_AMOUNT_PAISE);

      // 7. Create 4 Milestones
      await milestoneMgmt.connect(officer).createMilestone(projectId, 1, "Milestone 1: Sub-grade Earthwork", M1_AMOUNT_PAISE, contractor1.address);
      await milestoneMgmt.connect(officer).createMilestone(projectId, 2, "Milestone 2: GSB & Culverts", M2_AMOUNT_PAISE, contractor1.address);
      await milestoneMgmt.connect(officer).createMilestone(projectId, 3, "Milestone 3: DBM Layer", M3_AMOUNT_PAISE, contractor1.address);
      await milestoneMgmt.connect(officer).createMilestone(projectId, 4, "Milestone 4: Bituminous Wearing Coat", M4_AMOUNT_PAISE, contractor1.address);

      // 8. Contractor completes Milestone 1 and submits SHA-256 evidence
      const m1Evidence = ethers.keccak256(ethers.toUtf8Bytes("compaction-density-certified"));
      await milestoneMgmt.connect(contractor1).submitEvidenceHash(1, m1Evidence);

      // 9. Engineer inspects on-site & verifies
      await milestoneMgmt.connect(engineer).verifyMilestone(1, true, "Site inspection PASSED");

      // 10. Department Officer approves Milestone 1
      await milestoneMgmt.connect(officer).approveMilestone(1);

      // 11. Payment requested for Milestone 1
      await fundMgmt.connect(contractor1).requestPayment(projectId, 1, M1_AMOUNT_PAISE, contractor1.address);

      // 12. Dual Finance Officer Approvals
      await fundMgmt.connect(financeOfficer).approvePayment(1);
      await fundMgmt.connect(financeOfficer2).approvePayment(1);

      // 13. External INR settlement recorded (atomically settles milestone 1 on MilestoneManagement)
      await fundMgmt.connect(financeOfficer2).confirmPaymentSettlement(1, "RBI-NEFT-20261120-0098231", true);

      // 14. Verify Milestone settled state updated via cross-contract authorization
      const m1 = await milestoneMgmt.getMilestone(1);
      expect(m1.state).to.equal(6); // SETTLED

      // 15. Verify financial invariants
      const remainingBudget = await fundMgmt.getRemainingBudget(projectId);
      expect(remainingBudget).to.equal(AWARD_AMOUNT_PAISE - M1_AMOUNT_PAISE);
    });
  });

  describe("6. Pre-Deployment Security, Role Separation & Dual Approval Controls", function () {
    const projectId = 202n;
    const evidenceHash = ethers.keccak256(ethers.toUtf8Bytes("security-audit-evidence-doc"));

    it("should enforce rootAdmin least privilege (no operational roles auto-granted in constructors)", async function () {
      const OFFICER_ROLE = await tenderMgmt.DEPARTMENT_OFFICER_ROLE();
      const ENGINEER_ROLE = await milestoneMgmt.ENGINEER_ROLE();
      const FINANCE_ROLE = await fundMgmt.FINANCE_OFFICER_ROLE();
      const ADMIN_ROLE = await tenderMgmt.ADMIN_ROLE();

      // rootAdmin holds ADMIN_ROLE only
      expect(await tenderMgmt.hasRole(ADMIN_ROLE, deployer.address)).to.be.true;
      expect(await biddingSystem.hasRole(ADMIN_ROLE, deployer.address)).to.be.true;
      expect(await milestoneMgmt.hasRole(ADMIN_ROLE, deployer.address)).to.be.true;
      expect(await fundMgmt.hasRole(ADMIN_ROLE, deployer.address)).to.be.true;

      // rootAdmin does NOT hold operational roles
      expect(await tenderMgmt.hasRole(OFFICER_ROLE, deployer.address)).to.be.false;
      expect(await biddingSystem.hasRole(OFFICER_ROLE, deployer.address)).to.be.false;
      expect(await milestoneMgmt.hasRole(OFFICER_ROLE, deployer.address)).to.be.false;
      expect(await milestoneMgmt.hasRole(ENGINEER_ROLE, deployer.address)).to.be.false;
      expect(await fundMgmt.hasRole(OFFICER_ROLE, deployer.address)).to.be.false;
      expect(await fundMgmt.hasRole(FINANCE_ROLE, deployer.address)).to.be.false;

      // rootAdmin cannot bypass role separation to execute operational actions directly
      const closingTime = (await time.latest()) + 3600 * 24;
      await expect(
        tenderMgmt.connect(deployer).createTender("TN/SEC/01", "Direct Admin Attempt", TENDER_BUDGET_PAISE, closingTime)
      ).to.be.reverted;

      await expect(
        milestoneMgmt.connect(deployer).verifyMilestone(1, true, "Self inspection")
      ).to.be.reverted;

      await expect(
        fundMgmt.connect(deployer).approvePayment(1)
      ).to.be.reverted;
    });

    it("should enforce strict role separation between Engineer, Department Officer, and Finance roles", async function () {
      const OFFICER_ROLE = await milestoneMgmt.DEPARTMENT_OFFICER_ROLE();
      const ENGINEER_ROLE = await milestoneMgmt.ENGINEER_ROLE();
      const FINANCE_ROLE = await fundMgmt.FINANCE_OFFICER_ROLE();

      // Cannot grant DEPARTMENT_OFFICER_ROLE to an existing engineer on MilestoneManagement
      await expect(
        milestoneMgmt.connect(deployer).grantRole(OFFICER_ROLE, engineer.address)
      ).to.be.revertedWith("Role separation: account holds ENGINEER_ROLE");

      // Cannot grant ENGINEER_ROLE to an existing department officer on MilestoneManagement
      await expect(
        milestoneMgmt.connect(deployer).grantRole(ENGINEER_ROLE, officer.address)
      ).to.be.revertedWith("Role separation: account holds DEPARTMENT_OFFICER_ROLE");

      // Cannot combine FINANCE_OFFICER_ROLE and DEPARTMENT_OFFICER_ROLE on FundManagement
      await expect(
        fundMgmt.connect(deployer).grantRole(FINANCE_ROLE, officer.address)
      ).to.be.revertedWith("Role separation: account holds DEPARTMENT_OFFICER_ROLE");
      await expect(
        fundMgmt.connect(deployer).grantRole(OFFICER_ROLE, financeOfficer.address)
      ).to.be.revertedWith("Role separation: account holds FINANCE_OFFICER_ROLE");

      // Create milestone and verify unauthorized cross-role actions fail
      await milestoneMgmt.connect(officer).createMilestone(projectId, 1, "Sec Stage", M1_AMOUNT_PAISE, contractor1.address);

      // Admin cannot forge contractor evidence submission
      await expect(
        milestoneMgmt.connect(deployer).submitEvidenceHash(1, evidenceHash)
      ).to.be.revertedWith("Only assigned contractor can submit evidence");

      await milestoneMgmt.connect(contractor1).submitEvidenceHash(1, evidenceHash);

      // Officer cannot inspect milestone; Engineer cannot approve milestone
      await expect(
        milestoneMgmt.connect(officer).verifyMilestone(1, true, "Officer trying to inspect")
      ).to.be.reverted;

      await milestoneMgmt.connect(engineer).verifyMilestone(1, true, "Valid inspection");

      await expect(
        milestoneMgmt.connect(engineer).approveMilestone(1)
      ).to.be.reverted;

      // Contractor cannot verify or approve own milestone
      await expect(
        milestoneMgmt.connect(contractor1).approveMilestone(1)
      ).to.be.reverted;
    });

    async function createAndApproveMilestone(projId: bigint, seq: number, amount: bigint) {
      await milestoneMgmt.connect(officer).createMilestone(projId, seq, `Security Stage ${seq}`, amount, contractor1.address);
      const all = await milestoneMgmt.getProjectMilestones(projId);
      const mId = all[all.length - 1];
      await milestoneMgmt.connect(contractor1).submitEvidenceHash(mId, evidenceHash);
      await milestoneMgmt.connect(engineer).verifyMilestone(mId, true, "Verified on site");
      await milestoneMgmt.connect(officer).approveMilestone(mId);
      return mId;
    }

    it("should prevent duplicate payment approvals and same-wallet dual approval attempts", async function () {
      await fundMgmt.connect(deployer).allocateBudget(projectId, AWARD_AMOUNT_PAISE);
      const m1 = await createAndApproveMilestone(projectId, 1, M1_AMOUNT_PAISE);
      const m2 = await createAndApproveMilestone(projectId, 2, M1_AMOUNT_PAISE);

      await fundMgmt.connect(contractor1).requestPayment(projectId, m1, M1_AMOUNT_PAISE, contractor1.address);

      // 1st approval puts payment in PARTIALLY_APPROVED (cannot settle yet)
      await fundMgmt.connect(financeOfficer).approvePayment(1);
      let payment = await fundMgmt.payments(1);
      expect(payment.state).to.equal(4); // PARTIALLY_APPROVED
      expect(payment.approvalCount).to.equal(1n);

      // Cannot settle with only 1 approval
      await expect(
        fundMgmt.connect(financeOfficer2).confirmPaymentSettlement(1, "RBI-UTR-PREMATURE", true)
      ).to.be.revertedWith("Payment must have dual approval before settlement");

      // Same finance officer attempting 2nd approval must fail
      await expect(
        fundMgmt.connect(financeOfficer).approvePayment(1)
      ).to.be.revertedWith("Duplicate approval: address already approved");

      // 2nd distinct finance officer completes dual approval
      await fundMgmt.connect(financeOfficer2).approvePayment(1);
      payment = await fundMgmt.payments(1);
      expect(payment.state).to.equal(1); // APPROVED
      expect(payment.approvalCount).to.equal(2n);

      // Third approval attempt on already-approved payment must fail
      await expect(
        fundMgmt.connect(financeOfficer).approvePayment(1)
      ).to.be.revertedWith("Payment must be in REQUESTED or PARTIALLY_APPROVED state");

      // Requester / contractor cannot approve own payment even if granted finance role
      const FINANCE_ROLE = await fundMgmt.FINANCE_OFFICER_ROLE();
      await fundMgmt.connect(officer).requestPayment(projectId, m2, M1_AMOUNT_PAISE, contractor1.address);
      await fundMgmt.connect(deployer).grantRole(FINANCE_ROLE, contractor1.address);
      await expect(
        fundMgmt.connect(contractor1).approvePayment(2)
      ).to.be.revertedWith("Contractor cannot approve own payment");
    });

    it("should prevent budget overflow across concurrent requests and restore capacity on rejection", async function () {
      await fundMgmt.connect(deployer).allocateBudget(projectId, AWARD_AMOUNT_PAISE); // ₹48.5L
      const m1 = await createAndApproveMilestone(projectId, 1, M1_AMOUNT_PAISE);
      const m2 = await createAndApproveMilestone(projectId, 2, M2_AMOUNT_PAISE);
      const m3 = await createAndApproveMilestone(projectId, 3, M3_AMOUNT_PAISE);
      const oversizedM4 = M4_AMOUNT_PAISE + 5000000n;
      const m4 = await createAndApproveMilestone(projectId, 4, oversizedM4);

      // Concurrent unapproved requests M1 (10L), M2 (14L), M3 (14.5L) => 38.5L
      await fundMgmt.connect(contractor1).requestPayment(projectId, m1, M1_AMOUNT_PAISE, contractor1.address);
      await fundMgmt.connect(contractor1).requestPayment(projectId, m2, M2_AMOUNT_PAISE, contractor1.address);
      await fundMgmt.connect(contractor1).requestPayment(projectId, m3, M3_AMOUNT_PAISE, contractor1.address);

      // M4 = 10.5L would push totalRequestedPaise to 49.0L > 48.5L budget cap
      await expect(
        fundMgmt.connect(contractor1).requestPayment(projectId, m4, oversizedM4, contractor1.address)
      ).to.be.revertedWith("Exceeds total project budget");

      // Reject payment 3 (14.5L) -> frees budget capacity
      await fundMgmt.connect(financeOfficer).rejectPayment(3, "Resubmission needed");

      // Now oversized M4 (10.5L) fits comfortably within remaining cap
      await expect(
        fundMgmt.connect(contractor1).requestPayment(projectId, m4, oversizedM4, contractor1.address)
      ).to.emit(fundMgmt, "PaymentRequested");
    });

    it("should block unauthorized fund release, unlinked settlement bypass, and empty UTR references", async function () {
      await fundMgmt.connect(deployer).allocateBudget(projectId, AWARD_AMOUNT_PAISE);
      const m1 = await createAndApproveMilestone(projectId, 1, M1_AMOUNT_PAISE);

      // Direct markMilestoneSettled call bypassing FundManagement must fail
      await expect(
        milestoneMgmt.connect(deployer).markMilestoneSettled(m1)
      ).to.be.revertedWith("Only authorized FundManagement contract can settle");

      await fundMgmt.connect(contractor1).requestPayment(projectId, m1, M1_AMOUNT_PAISE, contractor1.address);

      await fundMgmt.connect(financeOfficer).approvePayment(1);
      await fundMgmt.connect(financeOfficer2).approvePayment(1);

      // Unauthorized accounts cannot release / settle funds
      await expect(
        fundMgmt.connect(unauthorizedUser).confirmPaymentSettlement(1, "RBI-UTR-001", true)
      ).to.be.reverted;
      await expect(
        fundMgmt.connect(officer).confirmPaymentSettlement(1, "RBI-UTR-001", true)
      ).to.be.reverted;
      await expect(
        fundMgmt.connect(engineer).confirmPaymentSettlement(1, "RBI-UTR-001", true)
      ).to.be.reverted;
      await expect(
        fundMgmt.connect(contractor1).confirmPaymentSettlement(1, "RBI-UTR-001", true)
      ).to.be.reverted;
      await expect(
        fundMgmt.connect(deployer).confirmPaymentSettlement(1, "RBI-UTR-001", true)
      ).to.be.reverted;

      // Empty UTR rejected
      await expect(
        fundMgmt.connect(financeOfficer).confirmPaymentSettlement(1, "", true)
      ).to.be.revertedWith("Bank settlement reference required");

      // Legitimate finance settlement succeeds and settles milestone atomically
      await fundMgmt.connect(financeOfficer).confirmPaymentSettlement(1, "RBI-UTR-VERIFIED-01", true);
      expect((await milestoneMgmt.getMilestone(m1)).state).to.equal(6); // SETTLED

      // Cannot re-settle or reject after settlement
      await expect(
        fundMgmt.connect(financeOfficer2).confirmPaymentSettlement(1, "RBI-UTR-DUP", true)
      ).to.be.revertedWith("Payment must have dual approval before settlement");
      await expect(
        fundMgmt.connect(financeOfficer2).rejectPayment(1, "Too late")
      ).to.be.revertedWith("Cannot reject settled or already rejected payment");
    });

    it("should enforce ADMIN vs operational role separation, prevent role-reassignment escalation, and block contractor role grants", async function () {
      const ADMIN_ROLE = await tenderMgmt.ADMIN_ROLE();
      const OFFICER_ROLE = await tenderMgmt.DEPARTMENT_OFFICER_ROLE();
      const ENGINEER_ROLE = await milestoneMgmt.ENGINEER_ROLE();
      const FINANCE_ROLE = await fundMgmt.FINANCE_OFFICER_ROLE();

      // ADMIN cannot be granted operational roles on any of the 4 contracts
      await expect(
        tenderMgmt.connect(deployer).grantRole(OFFICER_ROLE, deployer.address)
      ).to.be.revertedWith("Role separation: ADMIN cannot hold DEPARTMENT_OFFICER_ROLE");
      await expect(
        biddingSystem.connect(deployer).grantRole(OFFICER_ROLE, deployer.address)
      ).to.be.revertedWith("Role separation: ADMIN cannot hold DEPARTMENT_OFFICER_ROLE");
      await expect(
        milestoneMgmt.connect(deployer).grantRole(ENGINEER_ROLE, deployer.address)
      ).to.be.revertedWith("Role separation: ADMIN cannot hold ENGINEER_ROLE");
      await expect(
        milestoneMgmt.connect(deployer).grantRole(OFFICER_ROLE, deployer.address)
      ).to.be.revertedWith("Role separation: ADMIN cannot hold DEPARTMENT_OFFICER_ROLE");
      await expect(
        fundMgmt.connect(deployer).grantRole(FINANCE_ROLE, deployer.address)
      ).to.be.revertedWith("Role separation: ADMIN cannot hold FINANCE_OFFICER_ROLE");

      // Operational accounts cannot be escalated to ADMIN_ROLE
      await expect(
        tenderMgmt.connect(deployer).grantRole(ADMIN_ROLE, officer.address)
      ).to.be.revertedWith("Role separation: DEPARTMENT_OFFICER cannot hold ADMIN_ROLE");
      await expect(
        milestoneMgmt.connect(deployer).grantRole(ADMIN_ROLE, engineer.address)
      ).to.be.revertedWith("Role separation: operational role cannot hold ADMIN_ROLE");
      await expect(
        fundMgmt.connect(deployer).grantRole(ADMIN_ROLE, financeOfficer.address)
      ).to.be.revertedWith("Role separation: operational role cannot hold ADMIN_ROLE");

      // Registered contractor cannot be granted official role on BiddingSystem
      await expect(
        biddingSystem.connect(deployer).grantRole(OFFICER_ROLE, contractor1.address)
      ).to.be.revertedWith("Role separation: registered contractor cannot hold official role");
      await expect(
        biddingSystem.connect(deployer).grantRole(ADMIN_ROLE, contractor1.address)
      ).to.be.revertedWith("Role separation: registered contractor cannot hold official role");

      // Role revocation + reassignment still cannot let inspecting engineer approve their own verified milestone
      await milestoneMgmt.connect(officer).createMilestone(projectId, 1, "Reassign Check", M1_AMOUNT_PAISE, contractor1.address);
      const all = await milestoneMgmt.getProjectMilestones(projectId);
      const mId = all[all.length - 1];
      await milestoneMgmt.connect(contractor1).submitEvidenceHash(mId, evidenceHash);
      await milestoneMgmt.connect(engineer).verifyMilestone(mId, true, "Inspected by eng");

      await milestoneMgmt.connect(deployer).revokeRole(ENGINEER_ROLE, engineer.address);
      await milestoneMgmt.connect(deployer).grantRole(OFFICER_ROLE, engineer.address);
      await expect(
        milestoneMgmt.connect(engineer).approveMilestone(mId)
      ).to.be.revertedWith("Inspecting engineer cannot approve same milestone");

      // ADMIN_ROLE bypass removed on FundManagement.requestPayment
      await fundMgmt.connect(deployer).allocateBudget(projectId, AWARD_AMOUNT_PAISE);
      await expect(
        fundMgmt.connect(deployer).requestPayment(projectId, mId, M1_AMOUNT_PAISE, contractor1.address)
      ).to.be.revertedWith("Unauthorized requester");
    });

    it("should reject duplicate tender awards, awarding to officials, premature evaluations, and reveals on cancelled tenders", async function () {
      const closingTime = (await time.latest()) + 3600 * 24;
      await tenderMgmt.connect(officer).createTender("TN/SEC/02", "Lifecycle Security", TENDER_BUDGET_PAISE, closingTime);
      await tenderMgmt.connect(officer).publishTender(1);

      const nonce = ethers.encodeBytes32String("nonce_sec_2");
      const commitment = await biddingSystem.computeCommitmentV2(1, contractor1.address, AWARD_AMOUNT_PAISE, nonce);
      await biddingSystem.connect(contractor1).submitBidCommitment(1, commitment);

      // Cannot close before bidClosingTime
      await expect(tenderMgmt.connect(officer).closeTender(1)).to.be.revertedWith("Bidding period still open");

      // Advance time and close tender 1
      await time.increase(3600 * 25);
      await tenderMgmt.connect(officer).closeTender(1);

      // Reveal & evaluate
      await biddingSystem.connect(contractor1).revealBid(1, AWARD_AMOUNT_PAISE, nonce);
      await biddingSystem.connect(officer).evaluateBid(1, contractor1.address, 2);

      // Cannot award tender to officer or admin
      await expect(
        tenderMgmt.connect(officer).recordAward(1, officer.address, AWARD_AMOUNT_PAISE)
      ).to.be.revertedWith("Officer cannot award tender to self");
      await expect(
        tenderMgmt.connect(officer).recordAward(1, deployer.address, AWARD_AMOUNT_PAISE)
      ).to.be.revertedWith("Officials cannot be awarded public tenders");

      // Award once succeeds
      await tenderMgmt.connect(officer).recordAward(1, contractor1.address, AWARD_AMOUNT_PAISE);

      // Duplicate tender award fails
      await expect(
        tenderMgmt.connect(officer).recordAward(1, contractor2.address, AWARD_AMOUNT_PAISE)
      ).to.be.revertedWith("Tender must be in EVALUATION status");

      // Cancelled tender rejects late reveal even after closingTime
      const closingTime2 = (await time.latest()) + 3600 * 24;
      await tenderMgmt.connect(officer).createTender("TN/SEC/03", "Cancel Check", TENDER_BUDGET_PAISE, closingTime2);
      await tenderMgmt.connect(officer).publishTender(2);
      await biddingSystem.connect(contractor1).submitBidCommitment(2, commitment);
      await time.increase(3600 * 25);
      await tenderMgmt.connect(deployer).cancelTender(2, "Cancelled before evaluation");
      await expect(
        biddingSystem.connect(contractor1).revealBid(2, AWARD_AMOUNT_PAISE, nonce)
      ).to.be.revertedWith("Cannot reveal bid before bidding closes");
    });

    it("should reject invalid milestone states at payment request and enforce immutable idempotent cross-contract wiring", async function () {
      await fundMgmt.connect(deployer).allocateBudget(projectId, AWARD_AMOUNT_PAISE);

      // Create milestone in PENDING, SUBMITTED, INSPECTED_FAILED, REJECTED -> all rejected by requestPayment
      await milestoneMgmt.connect(officer).createMilestone(projectId, 1, "Bad State Check", M1_AMOUNT_PAISE, contractor1.address);
      await expect(
        fundMgmt.connect(contractor1).requestPayment(projectId, 1, M1_AMOUNT_PAISE, contractor1.address)
      ).to.be.revertedWith("Milestone must be APPROVED before payment request");

      await milestoneMgmt.connect(contractor1).submitEvidenceHash(1, evidenceHash);
      await expect(
        fundMgmt.connect(contractor1).requestPayment(projectId, 1, M1_AMOUNT_PAISE, contractor1.address)
      ).to.be.revertedWith("Milestone must be APPROVED before payment request");

      await milestoneMgmt.connect(engineer).verifyMilestone(1, false, "Failed core test");
      await expect(
        fundMgmt.connect(contractor1).requestPayment(projectId, 1, M1_AMOUNT_PAISE, contractor1.address)
      ).to.be.revertedWith("Milestone must be APPROVED before payment request");

      await milestoneMgmt.connect(contractor1).submitEvidenceHash(1, evidenceHash);
      await milestoneMgmt.connect(officer).rejectMilestone(1, "Cancelled milestone");
      await expect(
        fundMgmt.connect(contractor1).requestPayment(projectId, 1, M1_AMOUNT_PAISE, contractor1.address)
      ).to.be.revertedWith("Milestone must be APPROVED before payment request");

      // Cross-contract wiring security: non-admin rejected, zero/EOA rejected, same address idempotent, re-wiring different contract locked
      await expect(
        fundMgmt.connect(unauthorizedUser).setMilestoneManagement(await milestoneMgmt.getAddress())
      ).to.be.reverted;
      await expect(
        fundMgmt.connect(deployer).setMilestoneManagement(ethers.ZeroAddress)
      ).to.be.revertedWith("Invalid MilestoneManagement address");
      await expect(
        fundMgmt.connect(deployer).setMilestoneManagement(unauthorizedUser.address)
      ).to.be.revertedWith("MilestoneManagement target must be a contract");

      // Repeated identical wiring succeeds idempotently
      await fundMgmt.connect(deployer).setMilestoneManagement(await milestoneMgmt.getAddress());
      await biddingSystem.connect(deployer).setTenderManagement(await tenderMgmt.getAddress());
      await milestoneMgmt.connect(deployer).setFundManagementContract(await fundMgmt.getAddress());

      // Attempting to maliciously swap to another contract address is blocked once locked
      await expect(
        fundMgmt.connect(deployer).setMilestoneManagement(await tenderMgmt.getAddress())
      ).to.be.revertedWith("MilestoneManagement link is locked once configured");
      await expect(
        biddingSystem.connect(deployer).setTenderManagement(await fundMgmt.getAddress())
      ).to.be.revertedWith("TenderManagement link is locked once configured");
      await expect(
        milestoneMgmt.connect(deployer).setFundManagementContract(await tenderMgmt.getAddress())
      ).to.be.revertedWith("FundManagement link is locked once configured");
    });

    it("should verify idempotent receipt recovery from pending deployment txHash without duplicate deployments", async function () {
      const Factory = await ethers.getContractFactory("TenderManagement");
      const deployed = await Factory.deploy(deployer.address);
      const tx = deployed.deploymentTransaction();
      expect(tx).to.not.be.null;

      // Simulate crash recovery reading saved txHash from checkpoint
      const receipt = await ethers.provider.getTransactionReceipt(tx!.hash);
      expect(receipt).to.not.be.null;
      expect(receipt!.status).to.equal(1);
      expect(receipt!.contractAddress).to.equal(await deployed.getAddress());

      // Attaching recovered contract address confirms identical bytecode and preserves single instance
      const code = await ethers.provider.getCode(receipt!.contractAddress!);
      expect(code).to.not.equal("0x");
      const recovered = Factory.attach(receipt!.contractAddress!);
      expect(await recovered.getAddress()).to.equal(await deployed.getAddress());
    });
  });

  describe("7. Bid Commitment V2 Replay Protection & Migration Compatibility", function () {
    const bidAmountPaise = AWARD_AMOUNT_PAISE;
    const nonce = ethers.encodeBytes32String("replay_guard_nonce_2026");

    it("should prevent cross-tender replay and unauthorized bidder copy on V2 commitments", async function () {
      const closingTime = (await time.latest()) + 3600 * 24;
      await tenderMgmt.connect(officer).createTender("TN/PWD/2026/R1", "Tender One", TENDER_BUDGET_PAISE, closingTime);
      await tenderMgmt.connect(officer).publishTender(1);
      await tenderMgmt.connect(officer).createTender("TN/PWD/2026/R2", "Tender Two", TENDER_BUDGET_PAISE, closingTime);
      await tenderMgmt.connect(officer).publishTender(2);

      // Commitment valid for Tender 1 and contractor1
      const tender1Commitment = await biddingSystem.computeCommitmentV2(1, contractor1.address, bidAmountPaise, nonce);
      expect(tender1Commitment).to.not.equal(
        await biddingSystem.computeCommitmentV2(2, contractor1.address, bidAmountPaise, nonce)
      );

      // Replaying Tender 1 commitment onto Tender 2 (same bidder) or copying to contractor2 fails at reveal
      await biddingSystem.connect(contractor1).submitBidCommitment(2, tender1Commitment);
      await biddingSystem.connect(contractor2).submitBidCommitment(1, tender1Commitment);

      await time.increase(3600 * 25);
      await tenderMgmt.connect(officer).closeTender(1);
      await tenderMgmt.connect(officer).closeTender(2);

      await expect(
        biddingSystem.connect(contractor1).revealBid(2, bidAmountPaise, nonce)
      ).to.be.revertedWith("Hash mismatch: invalid bid amount or nonce");

      await expect(
        biddingSystem.connect(contractor2).revealBid(1, bidAmountPaise, nonce)
      ).to.be.revertedWith("Hash mismatch: invalid bid amount or nonce");
    });

    it("should reject V1 legacy commitments by default and support migration opt-in by ADMIN_ROLE", async function () {
      const closingTime = (await time.latest()) + 3600 * 24;
      await tenderMgmt.connect(officer).createTender("TN/PWD/2026/LEG", "Legacy Compat Tender", TENDER_BUDGET_PAISE, closingTime);
      await tenderMgmt.connect(officer).publishTender(1);

      const legacyPacked = ethers.solidityPacked(
        ["uint256", "bytes32", "address"],
        [bidAmountPaise, nonce, contractor1.address]
      );
      const legacyHash = ethers.keccak256(legacyPacked);

      // Disabled by default
      await expect(
        biddingSystem.connect(contractor1).submitBidCommitmentWithVersion(1, legacyHash, 1)
      ).to.be.revertedWith("Unsupported or disabled commitment version");

      // Only ADMIN_ROLE can toggle migration mode
      await expect(
        biddingSystem.connect(officer).setLegacyCommitmentsEnabled(true)
      ).to.be.reverted;

      await biddingSystem.connect(deployer).setLegacyCommitmentsEnabled(true);
      await biddingSystem.connect(contractor1).submitBidCommitmentWithVersion(1, legacyHash, 1);

      await time.increase(3600 * 25);
      await tenderMgmt.connect(officer).closeTender(1);

      await expect(biddingSystem.connect(contractor1).revealBid(1, bidAmountPaise, nonce))
        .to.emit(biddingSystem, "BidRevealed")
        .withArgs(1n, contractor1.address, bidAmountPaise, await time.latest() + 1);
    });

    it("should prevent cross-contract and cross-chain V2 bid commitment replay", async function () {
      const closingTime = (await time.latest()) + 3600 * 24;
      await tenderMgmt.connect(officer).createTender("TN/PWD/2026/XC", "Cross-Domain Guard", TENDER_BUDGET_PAISE, closingTime);
      await tenderMgmt.connect(officer).publishTender(1);

      // Deploy a second independent BiddingSystem contract wired to the same TenderManagement
      const BiddingSystemFactory = await ethers.getContractFactory("BiddingSystem");
      const biddingSystem2 = (await BiddingSystemFactory.deploy(deployer.address)) as BiddingSystem;
      await biddingSystem2.waitForDeployment();
      await biddingSystem2.setTenderManagement(await tenderMgmt.getAddress());
      await biddingSystem2.registerContractor(contractor1.address, "CIN-APEX-001");

      const commitmentContractA = await biddingSystem.computeCommitmentV2(1, contractor1.address, bidAmountPaise, nonce);
      const commitmentContractB = await biddingSystem2.computeCommitmentV2(1, contractor1.address, bidAmountPaise, nonce);
      expect(commitmentContractA).to.not.equal(commitmentContractB);

      // Submitting contract A commitment to contract B fails reveal due to address(this) binding
      await biddingSystem2.connect(contractor1).submitBidCommitment(1, commitmentContractA);

      // Also verify cross-chain domain binding (e.g., Sepolia chainId 11155111 vs Hardhat 31337)
      const domainTag = await biddingSystem.DOMAIN_TAG_V2();
      const sepoliaPacked = ethers.solidityPacked(
        ["bytes32", "uint256", "address", "uint256", "address", "uint256", "bytes32"],
        [domainTag, 11155111n, await biddingSystem.getAddress(), 1n, contractor1.address, bidAmountPaise, nonce]
      );
      const sepoliaCommitment = ethers.keccak256(sepoliaPacked);
      expect(sepoliaCommitment).to.not.equal(commitmentContractA);
      await biddingSystem.connect(contractor1).submitBidCommitment(1, sepoliaCommitment);

      await time.increase(3600 * 25);
      await tenderMgmt.connect(officer).closeTender(1);

      await expect(
        biddingSystem2.connect(contractor1).revealBid(1, bidAmountPaise, nonce)
      ).to.be.revertedWith("Hash mismatch: invalid bid amount or nonce");

      await expect(
        biddingSystem.connect(contractor1).revealBid(1, bidAmountPaise, nonce)
      ).to.be.revertedWith("Hash mismatch: invalid bid amount or nonce");
    });
  });

  describe("8. Real-Receipt Backend Verification Integration (FundManagement)", function () {
    it("should verify actual EVM receipts through BlockchainSyncService (1st/2nd approval, settlement, and attack rejections)", async function () {
      const prevNodeEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = "test";
      try {
        // Load actual backend verifier with isolated test store against Hardhat live EVM provider
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const { BlockchainSyncService } = require("../../../backend/src/services/blockchainSyncService");
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const { dbStore } = require("../../../backend/src/db/prisma");

      const verifier = new BlockchainSyncService(ethers.provider);
      const fundAddr = await fundMgmt.getAddress();
      const network = await ethers.provider.getNetwork();
      const overrides = {
        provider: ethers.provider,
        fundAddress: fundAddr,
        fundContract: fundMgmt,
        expectedChainId: network.chainId,
      };

      const projectId = 901n;
      const evidenceHash = ethers.keccak256(ethers.toUtf8Bytes("real-receipt-proof"));
      await fundMgmt.connect(deployer).allocateBudget(projectId, AWARD_AMOUNT_PAISE);
      await milestoneMgmt.connect(officer).createMilestone(projectId, 1, "Milestone Real Sync", M1_AMOUNT_PAISE, contractor1.address);
      await milestoneMgmt.connect(contractor1).submitEvidenceHash(1, evidenceHash);
      await milestoneMgmt.connect(engineer).verifyMilestone(1, true, "Passed core test");
      await milestoneMgmt.connect(officer).approveMilestone(1);

      // Request payment on-chain (emits PaymentRequested paymentId = 1)
      const reqTx = await fundMgmt.connect(contractor1).requestPayment(projectId, 1, M1_AMOUNT_PAISE, contractor1.address);
      const reqReceipt = await reqTx.wait();
      expect(reqReceipt!.status).to.equal(1);

      const emittedPayId = await verifier.extractEmittedEntityId({
        txHash: reqTx.hash,
        contractName: "FundManagement",
        eventName: "PaymentRequested",
        argName: "paymentId",
        providerOverride: ethers.provider,
        contractAddressOverride: fundAddr,
        contractOverride: fundMgmt,
      });
      expect(emittedPayId).to.equal(1n);

      // 1. Finance Officer 1 approves -> PARTIALLY_APPROVED (1/2), struct field approvalCount == 1
      const tx1 = await fundMgmt.connect(financeOfficer).approvePayment(1);
      const receipt1 = await tx1.wait();
      expect(receipt1!.status).to.equal(1);

      // Wrong payment ID rejected
      const wrongIdCheck = await verifier.verifyPaymentApprovalTransaction({
        txHash: tx1.hash,
        expectedOnChainPaymentId: 999n,
        signerAddress: financeOfficer.address,
        overrides,
      });
      expect(wrongIdCheck.isValid).to.equal(false);

      // Wrong authenticated signer (impersonating financeOfficer2 for financeOfficer's tx) rejected
      const wrongSenderCheck = await verifier.verifyPaymentApprovalTransaction({
        txHash: tx1.hash,
        expectedOnChainPaymentId: 1n,
        signerAddress: financeOfficer2.address,
        overrides,
      });
      expect(wrongSenderCheck.isValid).to.equal(false);
      expect(wrongSenderCheck.error).to.include("does not match authenticated user wallet");

      // Valid 1st receipt passes with approvalCount=1 & PARTIALLY_APPROVED
      const valid1 = await verifier.verifyPaymentApprovalTransaction({
        txHash: tx1.hash,
        expectedOnChainPaymentId: 1n,
        signerAddress: financeOfficer.address,
        overrides,
      });
      expect(valid1.isValid).to.equal(true);
      expect(valid1.onChainApprovalCount).to.equal(1);
      expect(valid1.onChainState).to.equal("PARTIALLY_APPROVED");
      expect(valid1.firstApprover!.toLowerCase()).to.equal(financeOfficer.address.toLowerCase());

      // Record consumed tx1 hash -> replay must now be rejected
      dbStore.createBlockchainTx({
        txHash: tx1.hash,
        contractAddress: fundAddr,
        contractName: "FundManagement",
        methodName: "approvePayment",
        isSimulated: false,
      });
      const replayCheck = await verifier.verifyPaymentApprovalTransaction({
        txHash: tx1.hash,
        expectedOnChainPaymentId: 1n,
        signerAddress: financeOfficer.address,
        overrides,
      });
      expect(replayCheck.isValid).to.equal(false);
      expect(replayCheck.error).to.include("replay rejected");

      // Same signer duplicate 2nd approval reverts on-chain
      await expect(
        fundMgmt.connect(financeOfficer).approvePayment(1)
      ).to.be.revertedWith("Duplicate approval: address already approved");

      // Requester/contractor attempt reverts on-chain
      await expect(
        fundMgmt.connect(contractor1).approvePayment(1)
      ).to.be.reverted;

      // 2. Finance Officer 2 co-signs -> APPROVED (2/2)
      const tx2 = await fundMgmt.connect(financeOfficer2).approvePayment(1);
      await tx2.wait();
      const valid2 = await verifier.verifyPaymentApprovalTransaction({
        txHash: tx2.hash,
        expectedOnChainPaymentId: 1n,
        signerAddress: financeOfficer2.address,
        overrides,
      });
      expect(valid2.isValid).to.equal(true);
      expect(valid2.onChainApprovalCount).to.equal(2);
      expect(valid2.onChainState).to.equal("APPROVED");

      // 3. Transaction sent to wrong target contract rejected even if sender matches
      const wrongTargetTx = await tenderMgmt.connect(officer).createTender(
        "TN/TARGET/01",
        "Wrong Target Tx",
        TENDER_BUDGET_PAISE,
        (await time.latest()) + 3600
      );
      await wrongTargetTx.wait();
      const wrongTargetCheck = await verifier.verifyPaymentApprovalTransaction({
        txHash: wrongTargetTx.hash,
        expectedOnChainPaymentId: 1n,
        signerAddress: officer.address,
        overrides,
      });
      expect(wrongTargetCheck.isValid).to.equal(false);
      expect(wrongTargetCheck.error).to.include("does not match FundManagement");

      // 4. Settlement verification with real non-simulated receipt
      const settleTx = await fundMgmt.connect(financeOfficer2).confirmPaymentSettlement(
        1,
        "RBI-UTR-REAL-2026-0042",
        false
      );
      await settleTx.wait();

      const validSettle = await verifier.verifyPaymentSettlementTransaction({
        txHash: settleTx.hash,
        expectedOnChainPaymentId: 1n,
        signerAddress: financeOfficer2.address,
        expectedExternalBankReference: "RBI-UTR-REAL-2026-0042",
        expectedAmountPaise: M1_AMOUNT_PAISE,
        overrides,
      });
      expect(validSettle.isValid).to.equal(true);

      // Mismatched UTR rejected by verifier
      const badUtrSettle = await verifier.verifyPaymentSettlementTransaction({
        txHash: settleTx.hash,
        expectedOnChainPaymentId: 1n,
        signerAddress: financeOfficer2.address,
        expectedExternalBankReference: "WRONG-UTR",
        expectedAmountPaise: M1_AMOUNT_PAISE,
        overrides,
      });
      expect(badUtrSettle.isValid).to.equal(false);
      } finally {
        process.env.NODE_ENV = prevNodeEnv;
      }
    });
  });
});
