// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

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

    enum PaymentState { REQUESTED, APPROVED, SETTLED, REJECTED }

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
        address approvedBy;
        uint256 requestedAt;
        uint256 approvedAt;
        uint256 settledAt;
        string externalBankReference;
        bool isSimulated;
    }

    uint256 private _paymentIdCounter;
    mapping(uint256 => ProjectBudget) public projectBudgets;
    mapping(uint256 => PaymentRecord) public payments;
    // projectId => array of payment IDs
    mapping(uint256 => uint256[]) private _projectPayments;
    // milestoneId => paymentId (prevents duplicate payment requests for the same milestone)
    mapping(uint256 => uint256) public milestoneToPayment;

    event BudgetAllocated(uint256 indexed projectId, uint256 totalBudgetPaise, uint256 timestamp);
    event PaymentRequested(uint256 indexed paymentId, uint256 indexed projectId, uint256 indexed milestoneId, uint256 amountPaise, address contractor);
    event PaymentApproved(uint256 indexed paymentId, address indexed financeOfficer, uint256 timestamp);
    event PaymentSettlementConfirmed(uint256 indexed paymentId, string externalBankReference, bool isSimulated, uint256 timestamp);
    event PaymentRejected(uint256 indexed paymentId, string reason, uint256 timestamp);

    constructor(address rootAdmin) {
        require(rootAdmin != address(0), "Invalid admin");
        _grantRole(DEFAULT_ADMIN_ROLE, rootAdmin);
        _grantRole(ADMIN_ROLE, rootAdmin);
        _grantRole(FINANCE_OFFICER_ROLE, rootAdmin);
        _grantRole(DEPARTMENT_OFFICER_ROLE, rootAdmin);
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
        require(hasRole(DEPARTMENT_OFFICER_ROLE, msg.sender) || hasRole(ADMIN_ROLE, msg.sender) || msg.sender == contractor, "Unauthorized requester");
        require(projectBudgets[projectId].isAllocated, "Project budget not allocated");
        require(milestoneToPayment[milestoneId] == 0, "Payment already requested for milestone");
        require(amountPaise > 0, "Payment amount must be > 0");
        require(contractor != address(0), "Invalid contractor address");

        ProjectBudget storage budget = projectBudgets[projectId];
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
            approvedBy: address(0),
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

    function approvePayment(uint256 paymentId) external onlyRole(FINANCE_OFFICER_ROLE) nonReentrant {
        PaymentRecord storage payment = payments[paymentId];
        require(payment.id != 0, "Payment record not found");
        require(payment.state == PaymentState.REQUESTED, "Payment must be in REQUESTED state");

        ProjectBudget storage budget = projectBudgets[payment.projectId];
        require(budget.totalSettledPaise + budget.totalApprovedPaise + payment.amountPaise <= budget.totalBudgetPaise, "Budget overrun violation");

        payment.state = PaymentState.APPROVED;
        payment.approvedBy = msg.sender;
        payment.approvedAt = block.timestamp;

        budget.totalApprovedPaise += payment.amountPaise;

        emit PaymentApproved(paymentId, msg.sender, block.timestamp);
    }

    function confirmPaymentSettlement(
        uint256 paymentId,
        string calldata externalBankReference,
        bool isSimulated
    ) external onlyRole(FINANCE_OFFICER_ROLE) nonReentrant {
        PaymentRecord storage payment = payments[paymentId];
        require(payment.id != 0, "Payment not found");
        require(payment.state == PaymentState.APPROVED, "Payment must be APPROVED before settlement");
        require(bytes(externalBankReference).length > 0, "Bank settlement reference required");

        payment.state = PaymentState.SETTLED;
        payment.settledAt = block.timestamp;
        payment.externalBankReference = externalBankReference;
        payment.isSimulated = isSimulated;

        ProjectBudget storage budget = projectBudgets[payment.projectId];
        budget.totalApprovedPaise -= payment.amountPaise;
        budget.totalSettledPaise += payment.amountPaise;

        emit PaymentSettlementConfirmed(paymentId, externalBankReference, isSimulated, block.timestamp);
    }

    function rejectPayment(uint256 paymentId, string calldata reason) external onlyRole(FINANCE_OFFICER_ROLE) nonReentrant {
        PaymentRecord storage payment = payments[paymentId];
        require(payment.id != 0, "Payment not found");
        require(payment.state == PaymentState.REQUESTED || payment.state == PaymentState.APPROVED, "Cannot reject settled payment");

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
