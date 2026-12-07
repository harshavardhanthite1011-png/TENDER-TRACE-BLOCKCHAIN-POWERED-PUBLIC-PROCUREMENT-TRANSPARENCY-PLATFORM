// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface IMilestoneManagement {
    enum MilestoneState {
        PENDING,
        SUBMITTED,
        INSPECTED_PASSED,
        INSPECTED_FAILED,
        APPROVED,
        REJECTED,
        SETTLED
    }
    struct Milestone {
        uint256 id;
        uint256 projectId;
        uint256 sequenceNumber;
        string title;
        uint256 allocatedAmountPaise;
        MilestoneState state;
        bytes32 evidenceHash;
        address contractor;
        address verifiedEngineer;
        address approvedOfficer;
        uint256 submittedAt;
        uint256 inspectedAt;
        uint256 approvedAt;
        string inspectionRemarks;
    }
    function getMilestone(uint256 milestoneId) external view returns (Milestone memory);
    function markMilestoneSettled(uint256 milestoneId) external;
}

/**
 * @title FundManagement
 * @notice Manages budget allocations, payment requests, multi-level approvals, and confirmed external settlement records.
 * STRICT FINANCIAL RULES ENFORCED:
 * 1. Values are represented in integer paise (1 INR = 100 paise).
 * 2. No native crypto minting or arbitrary transfers.
 * 3. External bank settlement references (UTR/NEFT) are recorded immutably.
 * 4. Total disbursed payments can NEVER exceed allocated project budget.
 */
contract FundManagement is AccessControl, ReentrancyGuard {
    bytes32 public constant ADMIN_ROLE = keccak256("ADMIN_ROLE");
    bytes32 public constant FINANCE_OFFICER_ROLE = keccak256("FINANCE_OFFICER_ROLE");
    bytes32 public constant DEPARTMENT_OFFICER_ROLE = keccak256("DEPARTMENT_OFFICER_ROLE");

    enum PaymentState { REQUESTED, APPROVED, SETTLED, REJECTED, PARTIALLY_APPROVED }

    struct ProjectBudget {
        uint256 totalBudgetPaise;
        uint256 totalRequestedPaise;
        uint256 totalApprovedPaise;
        uint256 totalSettledPaise;
        bool isAllocated;
    }

    struct PaymentRecord {
        uint256 id;
        uint256 projectId;
        uint256 milestoneId;
        uint256 amountPaise;
        address contractor;
        PaymentState state;
        address requestedBy;
        address firstApprover;
        address approvedBy;
        uint8 approvalCount;
        uint256 requestedAt;
        uint256 approvedAt;
        uint256 settledAt;
        string externalBankReference;
        bool isSimulated;
    }

    uint256 private _paymentIdCounter;
    IMilestoneManagement public milestoneManagement;
    mapping(uint256 => ProjectBudget) public projectBudgets;
    mapping(uint256 => PaymentRecord) public payments;
    // projectId => array of payment IDs
    mapping(uint256 => uint256[]) private _projectPayments;
    // milestoneId => paymentId (prevents duplicate payment requests for the same milestone)
    mapping(uint256 => uint256) public milestoneToPayment;
    // paymentId => approver => approved flag (prevents duplicate approvals from same wallet)
    mapping(uint256 => mapping(address => bool)) public hasApprovedPayment;

    event BudgetAllocated(uint256 indexed projectId, uint256 totalBudgetPaise, uint256 timestamp);
    event MilestoneManagementUpdated(address indexed oldContract, address indexed newContract);
    event PaymentRequested(uint256 indexed paymentId, uint256 indexed projectId, uint256 indexed milestoneId, uint256 amountPaise, address contractor);
    event PaymentFirstApproval(uint256 indexed paymentId, address indexed financeOfficer, uint256 timestamp);
    event PaymentApproved(uint256 indexed paymentId, address indexed financeOfficer, uint256 timestamp);
    event PaymentSettlementConfirmed(uint256 indexed paymentId, string externalBankReference, bool isSimulated, uint256 timestamp);
    event PaymentRejected(uint256 indexed paymentId, string reason, uint256 timestamp);

    constructor(address rootAdmin) {
        require(rootAdmin != address(0), "Invalid admin");
        _grantRole(DEFAULT_ADMIN_ROLE, rootAdmin);
        _grantRole(ADMIN_ROLE, rootAdmin);
    }

    function setMilestoneManagement(address _milestoneManagement) external onlyRole(ADMIN_ROLE) {
        require(_milestoneManagement != address(0), "Invalid MilestoneManagement address");
        require(_milestoneManagement.code.length > 0, "MilestoneManagement target must be a contract");
        if (address(milestoneManagement) == _milestoneManagement) {
            return; // Idempotent for repeated identical wiring
        }
        require(address(milestoneManagement) == address(0), "MilestoneManagement link is locked once configured");
        emit MilestoneManagementUpdated(address(milestoneManagement), _milestoneManagement);
        milestoneManagement = IMilestoneManagement(_milestoneManagement);
    }

    /**
     * @notice Enforces strict separation between ADMIN, DEPARTMENT_OFFICER, and FINANCE_OFFICER roles.
     */
    function grantRole(bytes32 role, address account) public override onlyRole(getRoleAdmin(role)) {
        if (role == FINANCE_OFFICER_ROLE) {
            require(!hasRole(DEPARTMENT_OFFICER_ROLE, account), "Role separation: account holds DEPARTMENT_OFFICER_ROLE");
            require(!hasRole(ADMIN_ROLE, account) && !hasRole(DEFAULT_ADMIN_ROLE, account), "Role separation: ADMIN cannot hold FINANCE_OFFICER_ROLE");
        } else if (role == DEPARTMENT_OFFICER_ROLE) {
            require(!hasRole(FINANCE_OFFICER_ROLE, account), "Role separation: account holds FINANCE_OFFICER_ROLE");
            require(!hasRole(ADMIN_ROLE, account) && !hasRole(DEFAULT_ADMIN_ROLE, account), "Role separation: ADMIN cannot hold DEPARTMENT_OFFICER_ROLE");
        } else if (role == ADMIN_ROLE || role == DEFAULT_ADMIN_ROLE) {
            require(!hasRole(FINANCE_OFFICER_ROLE, account) && !hasRole(DEPARTMENT_OFFICER_ROLE, account), "Role separation: operational role cannot hold ADMIN_ROLE");
        }
        super.grantRole(role, account);
    }

    function allocateBudget(uint256 projectId, uint256 totalBudgetPaise) external onlyRole(ADMIN_ROLE) {
        require(projectId > 0, "Invalid project ID");
        require(totalBudgetPaise > 0, "Budget must be > 0");
        require(!projectBudgets[projectId].isAllocated, "Budget already allocated");

        projectBudgets[projectId] = ProjectBudget({
            totalBudgetPaise: totalBudgetPaise,
            totalRequestedPaise: 0,
            totalApprovedPaise: 0,
            totalSettledPaise: 0,
            isAllocated: true
        });

        emit BudgetAllocated(projectId, totalBudgetPaise, block.timestamp);
    }

    function requestPayment(
        uint256 projectId,
        uint256 milestoneId,
        uint256 amountPaise,
        address contractor
    ) external nonReentrant returns (uint256) {
        require(hasRole(DEPARTMENT_OFFICER_ROLE, msg.sender) || msg.sender == contractor, "Unauthorized requester");
        require(address(milestoneManagement) != address(0), "MilestoneManagement not configured");
        require(projectBudgets[projectId].isAllocated, "Project budget not allocated");
        require(milestoneToPayment[milestoneId] == 0, "Payment already requested for milestone");
        require(amountPaise > 0, "Payment amount must be > 0");
        require(contractor != address(0), "Invalid contractor address");

        IMilestoneManagement.Milestone memory ms = milestoneManagement.getMilestone(milestoneId);
        require(ms.state == IMilestoneManagement.MilestoneState.APPROVED, "Milestone must be APPROVED before payment request");
        require(ms.projectId == projectId, "Milestone project ID mismatch");
        require(ms.contractor == contractor, "Contractor does not match milestone");
        require(ms.allocatedAmountPaise == amountPaise, "Payment amount must match milestone allocation");

        ProjectBudget storage budget = projectBudgets[projectId];
        require(budget.totalRequestedPaise + amountPaise <= budget.totalBudgetPaise, "Exceeds total project budget");
        require(budget.totalSettledPaise + budget.totalApprovedPaise + amountPaise <= budget.totalBudgetPaise, "Exceeds total project budget");

        _paymentIdCounter++;
        uint256 paymentId = _paymentIdCounter;

        payments[paymentId] = PaymentRecord({
            id: paymentId,
            projectId: projectId,
            milestoneId: milestoneId,
            amountPaise: amountPaise,
            contractor: contractor,
            state: PaymentState.REQUESTED,
            requestedBy: msg.sender,
            firstApprover: address(0),
            approvedBy: address(0),
            approvalCount: 0,
            requestedAt: block.timestamp,
            approvedAt: 0,
            settledAt: 0,
            externalBankReference: "",
            isSimulated: false
        });

        budget.totalRequestedPaise += amountPaise;
        _projectPayments[projectId].push(paymentId);
        milestoneToPayment[milestoneId] = paymentId;

        emit PaymentRequested(paymentId, projectId, milestoneId, amountPaise, contractor);
        return paymentId;
    }

    /**
     * @notice Enforces dual-control finance authorization: requires 2 distinct FINANCE_OFFICER_ROLE wallets.
     */
    function approvePayment(uint256 paymentId) external onlyRole(FINANCE_OFFICER_ROLE) nonReentrant {
        require(address(milestoneManagement) != address(0), "MilestoneManagement not configured");
        PaymentRecord storage payment = payments[paymentId];
        require(payment.id != 0, "Payment record not found");
        require(
            payment.state == PaymentState.REQUESTED || payment.state == PaymentState.PARTIALLY_APPROVED,
            "Payment must be in REQUESTED or PARTIALLY_APPROVED state"
        );
        IMilestoneManagement.Milestone memory ms = milestoneManagement.getMilestone(payment.milestoneId);
        require(ms.state == IMilestoneManagement.MilestoneState.APPROVED, "Milestone must be APPROVED");
        require(msg.sender != payment.contractor, "Contractor cannot approve own payment");
        require(msg.sender != payment.requestedBy, "Requester cannot approve own payment");
        require(!hasApprovedPayment[paymentId][msg.sender], "Duplicate approval: address already approved");

        hasApprovedPayment[paymentId][msg.sender] = true;
        payment.approvalCount += 1;

        if (payment.approvalCount == 1) {
            payment.firstApprover = msg.sender;
            payment.state = PaymentState.PARTIALLY_APPROVED;
            emit PaymentFirstApproval(paymentId, msg.sender, block.timestamp);
        } else {
            require(msg.sender != payment.firstApprover, "Dual approval requires a different finance officer");

            ProjectBudget storage budget = projectBudgets[payment.projectId];
            require(budget.totalSettledPaise + budget.totalApprovedPaise + payment.amountPaise <= budget.totalBudgetPaise, "Budget overrun violation");

            payment.state = PaymentState.APPROVED;
            payment.approvedBy = msg.sender;
            payment.approvedAt = block.timestamp;

            budget.totalApprovedPaise += payment.amountPaise;

            emit PaymentApproved(paymentId, msg.sender, block.timestamp);
        }
    }

    function confirmPaymentSettlement(
        uint256 paymentId,
        string calldata externalBankReference,
        bool isSimulated
    ) external onlyRole(FINANCE_OFFICER_ROLE) nonReentrant {
        require(address(milestoneManagement) != address(0), "MilestoneManagement not configured");
        PaymentRecord storage payment = payments[paymentId];
        require(payment.id != 0, "Payment not found");
        require(payment.state == PaymentState.APPROVED && payment.approvalCount == 2, "Payment must have dual approval before settlement");
        require(msg.sender != payment.contractor && msg.sender != payment.requestedBy, "Conflict of interest: requester or contractor cannot confirm settlement");
        require(bytes(externalBankReference).length > 0, "Bank settlement reference required");

        ProjectBudget storage budget = projectBudgets[payment.projectId];
        require(budget.totalApprovedPaise >= payment.amountPaise, "Approved balance underflow");

        payment.state = PaymentState.SETTLED;
        payment.settledAt = block.timestamp;
        payment.externalBankReference = externalBankReference;
        payment.isSimulated = isSimulated;

        budget.totalApprovedPaise -= payment.amountPaise;
        budget.totalSettledPaise += payment.amountPaise;

        milestoneManagement.markMilestoneSettled(payment.milestoneId);

        emit PaymentSettlementConfirmed(paymentId, externalBankReference, isSimulated, block.timestamp);
    }

    function rejectPayment(uint256 paymentId, string calldata reason) external onlyRole(FINANCE_OFFICER_ROLE) nonReentrant {
        PaymentRecord storage payment = payments[paymentId];
        require(payment.id != 0, "Payment not found");
        require(
            payment.state == PaymentState.REQUESTED ||
            payment.state == PaymentState.PARTIALLY_APPROVED ||
            payment.state == PaymentState.APPROVED,
            "Cannot reject settled or already rejected payment"
        );

        ProjectBudget storage budget = projectBudgets[payment.projectId];
        if (payment.state == PaymentState.APPROVED) {
            budget.totalApprovedPaise -= payment.amountPaise;
        }
        budget.totalRequestedPaise -= payment.amountPaise;

        payment.state = PaymentState.REJECTED;
        delete milestoneToPayment[payment.milestoneId];

        emit PaymentRejected(paymentId, reason, block.timestamp);
    }

    function getRemainingBudget(uint256 projectId) external view returns (uint256) {
        ProjectBudget memory budget = projectBudgets[projectId];
        require(budget.isAllocated, "Budget not allocated");
        uint256 committed = budget.totalSettledPaise + budget.totalApprovedPaise;
        if (committed >= budget.totalBudgetPaise) return 0;
        return budget.totalBudgetPaise - committed;
    }

    function getPaymentHistory(uint256 projectId) external view returns (uint256[] memory) {
        return _projectPayments[projectId];
    }
}
