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

    // Grant Roles
    const OFFICER_ROLE = await tenderMgmt.DEPARTMENT_OFFICER_ROLE();
    const ENGINEER_ROLE = await milestoneMgmt.ENGINEER_ROLE();
    const FINANCE_ROLE = await fundMgmt.FINANCE_OFFICER_ROLE();

    await tenderMgmt.grantRole(OFFICER_ROLE, officer.address);
    await biddingSystem.grantRole(OFFICER_ROLE, officer.address);
    await milestoneMgmt.grantRole(OFFICER_ROLE, officer.address);
    await milestoneMgmt.grantRole(ENGINEER_ROLE, engineer.address);
    await fundMgmt.grantRole(FINANCE_ROLE, financeOfficer.address);
    await fundMgmt.grantRole(OFFICER_ROLE, officer.address);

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

    it("should allow registered contractor to submit sealed commitment", async function () {
      // commitment = keccak256(abi.encodePacked(amount, nonce, sender))
      const packed = ethers.solidityPacked(
        ["uint256", "bytes32", "address"],
        [bidAmountPaise, nonce, contractor1.address]
      );
      const commitmentHash = ethers.keccak256(packed);

      await expect(biddingSystem.connect(contractor1).submitBidCommitment(tenderId, commitmentHash))
        .to.emit(biddingSystem, "BidCommitmentSubmitted")
        .withArgs(tenderId, contractor1.address, commitmentHash, await time.latest() + 1);

      const bid = await biddingSystem.bids(tenderId, contractor1.address);
      expect(bid.commitmentHash).to.equal(commitmentHash);
      expect(bid.state).to.equal(0); // COMMITTED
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

    it("should verify correct commit-reveal and reject mismatched reveals", async function () {
      const packed = ethers.solidityPacked(
        ["uint256", "bytes32", "address"],
        [bidAmountPaise, nonce, contractor1.address]
      );
      const commitmentHash = ethers.keccak256(packed);
      await biddingSystem.connect(contractor1).submitBidCommitment(tenderId, commitmentHash);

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

    beforeEach(async function () {
      // Allocate total project budget of ₹48,50,000 (485,000,000 paise)
      await fundMgmt.connect(deployer).allocateBudget(projectId, AWARD_AMOUNT_PAISE);
    });

    it("should strictly enforce project budget boundaries and prevent overruns", async function () {
      // Attempt to request payment greater than total project budget
      const excessiveAmount = AWARD_AMOUNT_PAISE + 1000000n;
      await expect(
        fundMgmt.connect(contractor1).requestPayment(projectId, milestoneId, excessiveAmount, contractor1.address)
      ).to.be.revertedWith("Exceeds total project budget");
    });

    it("should prevent duplicate payment requests for the same milestone", async function () {
      await fundMgmt.connect(contractor1).requestPayment(projectId, milestoneId, M1_AMOUNT_PAISE, contractor1.address);

      // Duplicate request for same milestoneId
      await expect(
        fundMgmt.connect(contractor1).requestPayment(projectId, milestoneId, M1_AMOUNT_PAISE, contractor1.address)
      ).to.be.revertedWith("Payment already requested for milestone");
    });

    it("should complete full payment workflow: Request -> Finance Approve -> External Settlement Confirmed", async function () {
      // 1. Request Payment (₹10,00,000 for Milestone 1)
      const tx = await fundMgmt.connect(contractor1).requestPayment(projectId, milestoneId, M1_AMOUNT_PAISE, contractor1.address);
      await expect(tx)
        .to.emit(fundMgmt, "PaymentRequested")
        .withArgs(1n, projectId, milestoneId, M1_AMOUNT_PAISE, contractor1.address);

      let payment = await fundMgmt.payments(1);
      expect(payment.state).to.equal(0); // REQUESTED

      // 2. Finance Officer Approves Payment
      await expect(fundMgmt.connect(financeOfficer).approvePayment(1))
        .to.emit(fundMgmt, "PaymentApproved")
        .withArgs(1n, financeOfficer.address, await time.latest() + 1);

      payment = await fundMgmt.payments(1);
      expect(payment.state).to.equal(1); // APPROVED

      // 3. Confirm External INR Bank Settlement (with UTR reference)
      const utrRef = "RBI-NEFT-20261120-0098231";
      await expect(fundMgmt.connect(financeOfficer).confirmPaymentSettlement(1, utrRef, true))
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

      // 2. Contractors submit bids
      const nonce1 = ethers.encodeBytes32String("apex_nonce_99");
      const packed1 = ethers.solidityPacked(
        ["uint256", "bytes32", "address"],
        [AWARD_AMOUNT_PAISE, nonce1, contractor1.address]
      );
      const commit1 = ethers.keccak256(packed1);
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

      // 12. Finance Officer approves payment
      await fundMgmt.connect(financeOfficer).approvePayment(1);

      // 13. External INR settlement recorded
      await fundMgmt.connect(financeOfficer).confirmPaymentSettlement(1, "RBI-NEFT-20261120-0098231", true);

      // 14. Verify Milestone settled state
      await milestoneMgmt.connect(deployer).markMilestoneSettled(1);
      const m1 = await milestoneMgmt.getMilestone(1);
      expect(m1.state).to.equal(6); // SETTLED

      // 15. Verify financial invariants
      const remainingBudget = await fundMgmt.getRemainingBudget(projectId);
      expect(remainingBudget).to.equal(AWARD_AMOUNT_PAISE - M1_AMOUNT_PAISE);
    });
  });
});
