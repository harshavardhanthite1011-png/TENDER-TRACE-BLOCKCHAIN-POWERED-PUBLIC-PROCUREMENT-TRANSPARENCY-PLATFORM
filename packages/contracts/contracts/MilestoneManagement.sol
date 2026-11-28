// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/**
 * @title MilestoneManagement
 * @notice Manages project milestones, off-chain evidence hashes, engineer inspections, and dual approvals.
 */
contract MilestoneManagement is AccessControl, ReentrancyGuard {
    bytes32 public constant ADMIN_ROLE = keccak256("ADMIN_ROLE");
    bytes32 public constant DEPARTMENT_OFFICER_ROLE = keccak256("DEPARTMENT_OFFICER_ROLE");
    bytes32 public constant ENGINEER_ROLE = keccak256("ENGINEER_ROLE");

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

    uint256 private _milestoneIdCounter;
    mapping(uint256 => Milestone) private _milestones;
    // projectId => array of milestone IDs
    mapping(uint256 => uint256[]) private _projectMilestones;

    event MilestoneCreated(uint256 indexed milestoneId, uint256 indexed projectId, uint256 sequenceNumber, string title, uint256 allocatedAmountPaise);
    event EvidenceSubmitted(uint256 indexed milestoneId, bytes32 evidenceHash, uint256 timestamp);
    event MilestoneInspected(uint256 indexed milestoneId, address indexed engineer, bool passed, string remarks, uint256 timestamp);
    event MilestoneApproved(uint256 indexed milestoneId, address indexed officer, uint256 timestamp);
    event MilestoneRejected(uint256 indexed milestoneId, address indexed officer, string reason, uint256 timestamp);
    event MilestoneSettled(uint256 indexed milestoneId, uint256 timestamp);

    constructor(address rootAdmin) {
        require(rootAdmin != address(0), "Invalid admin");
        _grantRole(DEFAULT_ADMIN_ROLE, rootAdmin);
        _grantRole(ADMIN_ROLE, rootAdmin);
        _grantRole(DEPARTMENT_OFFICER_ROLE, rootAdmin);
        _grantRole(ENGINEER_ROLE, rootAdmin);
    }

    function createMilestone(
        uint256 projectId,
        uint256 sequenceNumber,
        string calldata title,
        uint256 allocatedAmountPaise,
        address contractor
    ) external onlyRole(DEPARTMENT_OFFICER_ROLE) returns (uint256) {
        require(projectId > 0, "Invalid project ID");
        require(bytes(title).length > 0, "Title required");
        require(allocatedAmountPaise > 0, "Allocated amount must be > 0");
        require(contractor != address(0), "Invalid contractor");

        _milestoneIdCounter++;
        uint256 milestoneId = _milestoneIdCounter;

        _milestones[milestoneId] = Milestone({
            id: milestoneId,
            projectId: projectId,
            sequenceNumber: sequenceNumber,
            title: title,
            allocatedAmountPaise: allocatedAmountPaise,
            state: MilestoneState.PENDING,
            evidenceHash: bytes32(0),
            contractor: contractor,
            verifiedEngineer: address(0),
            approvedOfficer: address(0),
            submittedAt: 0,
            inspectedAt: 0,
            approvedAt: 0,
            inspectionRemarks: ""
        });

        _projectMilestones[projectId].push(milestoneId);

        emit MilestoneCreated(milestoneId, projectId, sequenceNumber, title, allocatedAmountPaise);
        return milestoneId;
    }

    function submitEvidenceHash(
        uint256 milestoneId,
        bytes32 evidenceHash
    ) external nonReentrant {
        Milestone storage m = _milestones[milestoneId];
        require(m.id != 0, "Milestone does not exist");
        require(msg.sender == m.contractor || hasRole(ADMIN_ROLE, msg.sender), "Only assigned contractor can submit evidence");
        require(m.state == MilestoneState.PENDING || m.state == MilestoneState.INSPECTED_FAILED, "Invalid state for submission");
        require(evidenceHash != bytes32(0), "Invalid evidence hash");

        m.evidenceHash = evidenceHash;
        m.submittedAt = block.timestamp;
        m.state = MilestoneState.SUBMITTED;

        emit EvidenceSubmitted(milestoneId, evidenceHash, block.timestamp);
    }

    function verifyMilestone(
        uint256 milestoneId,
        bool passed,
        string calldata remarks
    ) external onlyRole(ENGINEER_ROLE) nonReentrant {
        Milestone storage m = _milestones[milestoneId];
        require(m.id != 0, "Milestone does not exist");
        require(m.state == MilestoneState.SUBMITTED, "Milestone must be SUBMITTED for inspection");

        m.verifiedEngineer = msg.sender;
        m.inspectedAt = block.timestamp;
        m.inspectionRemarks = remarks;

        if (passed) {
            m.state = MilestoneState.INSPECTED_PASSED;
        } else {
            m.state = MilestoneState.INSPECTED_FAILED;
        }

        emit MilestoneInspected(milestoneId, msg.sender, passed, remarks, block.timestamp);
    }

    function approveMilestone(uint256 milestoneId) external onlyRole(DEPARTMENT_OFFICER_ROLE) nonReentrant {
        Milestone storage m = _milestones[milestoneId];
        require(m.id != 0, "Milestone does not exist");
        require(m.state == MilestoneState.INSPECTED_PASSED, "Must be inspected and PASSED by engineer first");

        m.approvedOfficer = msg.sender;
        m.approvedAt = block.timestamp;
        m.state = MilestoneState.APPROVED;

        emit MilestoneApproved(milestoneId, msg.sender, block.timestamp);
    }

    function rejectMilestone(uint256 milestoneId, string calldata reason) external onlyRole(DEPARTMENT_OFFICER_ROLE) nonReentrant {
        Milestone storage m = _milestones[milestoneId];
        require(m.id != 0, "Milestone does not exist");
        require(m.state == MilestoneState.SUBMITTED || m.state == MilestoneState.INSPECTED_PASSED, "Invalid state for rejection");

        m.state = MilestoneState.REJECTED;
        m.inspectionRemarks = reason;

        emit MilestoneRejected(milestoneId, msg.sender, reason, block.timestamp);
    }

    function markMilestoneSettled(uint256 milestoneId) external onlyRole(ADMIN_ROLE) {
        Milestone storage m = _milestones[milestoneId];
        require(m.id != 0, "Milestone does not exist");
        require(m.state == MilestoneState.APPROVED, "Milestone must be APPROVED first");

        m.state = MilestoneState.SETTLED;
        emit MilestoneSettled(milestoneId, block.timestamp);
    }

    function getMilestone(uint256 milestoneId) external view returns (Milestone memory) {
        require(_milestones[milestoneId].id != 0, "Milestone does not exist");
        return _milestones[milestoneId];
    }

    function getProjectMilestones(uint256 projectId) external view returns (uint256[] memory) {
        return _projectMilestones[projectId];
    }
}
