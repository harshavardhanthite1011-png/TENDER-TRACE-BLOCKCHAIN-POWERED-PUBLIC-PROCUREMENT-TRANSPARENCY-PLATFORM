// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";

/**
 * @title TenderManagement
 * @notice Manages public tender lifecycle on-chain for TenderTrace.
 * Values are tracked in integer paise (1 INR = 100 paise).
 */
contract TenderManagement is AccessControl, ReentrancyGuard, Pausable {
    bytes32 public constant ADMIN_ROLE = keccak256("ADMIN_ROLE");
    bytes32 public constant DEPARTMENT_OFFICER_ROLE = keccak256("DEPARTMENT_OFFICER_ROLE");

    enum TenderStatus { DRAFT, PUBLISHED, EVALUATION, AWARDED, CLOSED, CANCELLED }

    struct Tender {
        uint256 id;
        string tenderNumber;
        string title;
        uint256 estimatedBudgetPaise;
        uint256 createdAt;
        uint256 bidClosingTime;
        TenderStatus status;
        address awardedContractor;
        uint256 awardedAmountPaise;
        address creator;
    }

    uint256 private _tenderIdCounter;
    mapping(uint256 => Tender) private _tenders;
    mapping(string => uint256) private _tenderNumberToId;

    event TenderCreated(uint256 indexed tenderId, string tenderNumber, string title, uint256 estimatedBudgetPaise, uint256 bidClosingTime, address indexed creator);
    event TenderPublished(uint256 indexed tenderId, uint256 timestamp);
    event TenderClosed(uint256 indexed tenderId, uint256 timestamp);
    event TenderAwarded(uint256 indexed tenderId, address indexed contractor, uint256 awardedAmountPaise, uint256 timestamp);
    event TenderCancelled(uint256 indexed tenderId, string reason, uint256 timestamp);

    constructor(address rootAdmin) {
        require(rootAdmin != address(0), "Invalid root admin address");
        _grantRole(DEFAULT_ADMIN_ROLE, rootAdmin);
        _grantRole(ADMIN_ROLE, rootAdmin);
    }

    /**
     * @notice Enforces separation between governance admin roles and DEPARTMENT_OFFICER_ROLE.
     */
    function grantRole(bytes32 role, address account) public override onlyRole(getRoleAdmin(role)) {
        if (role == DEPARTMENT_OFFICER_ROLE) {
            require(
                !hasRole(ADMIN_ROLE, account) && !hasRole(DEFAULT_ADMIN_ROLE, account),
                "Role separation: ADMIN cannot hold DEPARTMENT_OFFICER_ROLE"
            );
        } else if (role == ADMIN_ROLE || role == DEFAULT_ADMIN_ROLE) {
            require(
                !hasRole(DEPARTMENT_OFFICER_ROLE, account),
                "Role separation: DEPARTMENT_OFFICER cannot hold ADMIN_ROLE"
            );
        }
        super.grantRole(role, account);
    }

    function createTender(
        string calldata tenderNumber,
        string calldata title,
        uint256 estimatedBudgetPaise,
        uint256 bidClosingTime
    ) external onlyRole(DEPARTMENT_OFFICER_ROLE) whenNotPaused returns (uint256) {
        require(bytes(tenderNumber).length > 0, "Tender number required");
        require(bytes(title).length > 0, "Title required");
        require(estimatedBudgetPaise > 0, "Estimated budget must be > 0");
        require(bidClosingTime > block.timestamp, "Closing time must be future");
        require(_tenderNumberToId[tenderNumber] == 0, "Tender number already exists");

        _tenderIdCounter++;
        uint256 newTenderId = _tenderIdCounter;

        _tenders[newTenderId] = Tender({
            id: newTenderId,
            tenderNumber: tenderNumber,
            title: title,
            estimatedBudgetPaise: estimatedBudgetPaise,
            createdAt: block.timestamp,
            bidClosingTime: bidClosingTime,
            status: TenderStatus.DRAFT,
            awardedContractor: address(0),
            awardedAmountPaise: 0,
            creator: msg.sender
        });

        _tenderNumberToId[tenderNumber] = newTenderId;

        emit TenderCreated(newTenderId, tenderNumber, title, estimatedBudgetPaise, bidClosingTime, msg.sender);
        return newTenderId;
    }

    function publishTender(uint256 tenderId) external onlyRole(DEPARTMENT_OFFICER_ROLE) whenNotPaused {
        Tender storage tender = _tenders[tenderId];
        require(tender.id != 0, "Tender does not exist");
        require(tender.status == TenderStatus.DRAFT, "Tender must be in DRAFT status");
        require(tender.bidClosingTime > block.timestamp, "Bid closing time has passed");

        tender.status = TenderStatus.PUBLISHED;
        emit TenderPublished(tenderId, block.timestamp);
    }

    function closeTender(uint256 tenderId) external onlyRole(DEPARTMENT_OFFICER_ROLE) whenNotPaused {
        Tender storage tender = _tenders[tenderId];
        require(tender.id != 0, "Tender does not exist");
        require(tender.status == TenderStatus.PUBLISHED, "Tender must be PUBLISHED");
        require(block.timestamp >= tender.bidClosingTime, "Bidding period still open");

        tender.status = TenderStatus.EVALUATION;
        emit TenderClosed(tenderId, block.timestamp);
    }

    function recordAward(
        uint256 tenderId,
        address contractor,
        uint256 awardedAmountPaise
    ) external onlyRole(DEPARTMENT_OFFICER_ROLE) whenNotPaused {
        Tender storage tender = _tenders[tenderId];
        require(tender.id != 0, "Tender does not exist");
        require(tender.status == TenderStatus.EVALUATION, "Tender must be in EVALUATION status");
        require(contractor != address(0), "Invalid contractor address");
        require(contractor != msg.sender, "Officer cannot award tender to self");
        require(
            !hasRole(ADMIN_ROLE, contractor) && !hasRole(DEPARTMENT_OFFICER_ROLE, contractor),
            "Officials cannot be awarded public tenders"
        );
        require(awardedAmountPaise > 0, "Awarded amount must be > 0");

        tender.status = TenderStatus.AWARDED;
        tender.awardedContractor = contractor;
        tender.awardedAmountPaise = awardedAmountPaise;

        emit TenderAwarded(tenderId, contractor, awardedAmountPaise, block.timestamp);
    }

    function cancelTender(uint256 tenderId, string calldata reason) external onlyRole(ADMIN_ROLE) whenNotPaused {
        Tender storage tender = _tenders[tenderId];
        require(tender.id != 0, "Tender does not exist");
        require(tender.status != TenderStatus.AWARDED && tender.status != TenderStatus.CANCELLED, "Cannot cancel in current state");

        tender.status = TenderStatus.CANCELLED;
        emit TenderCancelled(tenderId, reason, block.timestamp);
    }

    function getTender(uint256 tenderId) external view returns (Tender memory) {
        require(_tenders[tenderId].id != 0, "Tender does not exist");
        return _tenders[tenderId];
    }

    function getTenderCount() external view returns (uint256) {
        return _tenderIdCounter;
    }

    function pause() external onlyRole(ADMIN_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(ADMIN_ROLE) {
        _unpause();
    }
}
