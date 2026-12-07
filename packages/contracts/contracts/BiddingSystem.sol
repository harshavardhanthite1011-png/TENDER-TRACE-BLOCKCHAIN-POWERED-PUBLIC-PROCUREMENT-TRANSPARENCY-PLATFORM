// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface ITenderManagement {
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
    function getTender(uint256 tenderId) external view returns (Tender memory);
}

/**
 * @title BiddingSystem
 * @notice Sealed-bid commit-and-reveal bidding system for TenderTrace.
 * Protects bid confidentiality until the bidding window closes.
 */
contract BiddingSystem is AccessControl, ReentrancyGuard {
    bytes32 public constant ADMIN_ROLE = keccak256("ADMIN_ROLE");
    bytes32 public constant DEPARTMENT_OFFICER_ROLE = keccak256("DEPARTMENT_OFFICER_ROLE");
    bytes32 public constant DOMAIN_TAG_V2 = keccak256("TENDERTRACE_BID_V2");
    uint8 public constant COMMITMENT_VERSION_V1 = 1;
    uint8 public constant COMMITMENT_VERSION_V2 = 2;

    ITenderManagement public tenderManagement;
    bool public legacyCommitmentsEnabled;

    enum BidState { COMMITTED, REVEALED, ACCEPTED, REJECTED, DISQUALIFIED }

    struct Contractor {
        string registrationNumber;
        bool isRegistered;
        bool isBlacklisted;
    }

    struct SealedBid {
        bytes32 commitmentHash;
        uint256 submittedAt;
        uint256 revealedAmountPaise;
        uint256 revealedAt;
        BidState state;
        uint8 version;
    }

    mapping(address => Contractor) public contractors;
    // tenderId => contractor address => SealedBid
    mapping(uint256 => mapping(address => SealedBid)) public bids;
    // tenderId => array of bidder addresses
    mapping(uint256 => address[]) private _tenderBidders;

    event ContractorRegistered(address indexed contractor, string registrationNumber);
    event ContractorBlacklisted(address indexed contractor, bool status);
    event TenderManagementUpdated(address indexed oldContract, address indexed newContract);
    event LegacyCommitmentsModeUpdated(bool enabled);
    event BidCommitmentSubmitted(uint256 indexed tenderId, address indexed contractor, bytes32 commitmentHash, uint256 timestamp);
    event BidCommitmentVersionRecorded(uint256 indexed tenderId, address indexed contractor, uint8 version);
    event BidRevealed(uint256 indexed tenderId, address indexed contractor, uint256 amountPaise, uint256 timestamp);
    event BidStatusUpdated(uint256 indexed tenderId, address indexed contractor, BidState state);

    constructor(address rootAdmin) {
        require(rootAdmin != address(0), "Invalid admin");
        _grantRole(DEFAULT_ADMIN_ROLE, rootAdmin);
        _grantRole(ADMIN_ROLE, rootAdmin);
    }

    function setTenderManagement(address _tenderManagement) external onlyRole(ADMIN_ROLE) {
        require(_tenderManagement != address(0), "Invalid TenderManagement address");
        require(_tenderManagement.code.length > 0, "TenderManagement target must be a contract");
        if (address(tenderManagement) == _tenderManagement) {
            return; // Idempotent for repeated identical wiring
        }
        require(address(tenderManagement) == address(0), "TenderManagement link is locked once configured");
        emit TenderManagementUpdated(address(tenderManagement), _tenderManagement);
        tenderManagement = ITenderManagement(_tenderManagement);
    }

    /**
     * @notice Prevents role escalation between contractors, admins, and department officers.
     */
    function grantRole(bytes32 role, address account) public override onlyRole(getRoleAdmin(role)) {
        if (role == DEPARTMENT_OFFICER_ROLE || role == ADMIN_ROLE || role == DEFAULT_ADMIN_ROLE) {
            require(!contractors[account].isRegistered, "Role separation: registered contractor cannot hold official role");
        }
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

    function registerContractor(address contractor, string calldata registrationNumber) external onlyRole(ADMIN_ROLE) {
        require(contractor != address(0), "Invalid address");
        require(bytes(registrationNumber).length > 0, "Registration number required");
        require(
            !hasRole(ADMIN_ROLE, contractor) && !hasRole(DEPARTMENT_OFFICER_ROLE, contractor),
            "Officials cannot be registered as contractors"
        );

        contractors[contractor] = Contractor({
            registrationNumber: registrationNumber,
            isRegistered: true,
            isBlacklisted: false
        });

        emit ContractorRegistered(contractor, registrationNumber);
    }

    function setContractorBlacklist(address contractor, bool blacklisted) external onlyRole(ADMIN_ROLE) {
        require(contractors[contractor].isRegistered, "Contractor not registered");
        contractors[contractor].isBlacklisted = blacklisted;
        emit ContractorBlacklisted(contractor, blacklisted);
    }

    /**
     * @notice Enables or disables legacy V1 bid commitments (disabled by default to prevent cross-tender replay).
     */
    function setLegacyCommitmentsEnabled(bool enabled) external onlyRole(ADMIN_ROLE) {
        legacyCommitmentsEnabled = enabled;
        emit LegacyCommitmentsModeUpdated(enabled);
    }

    /**
     * @notice Computes domain-bound V2 commitment hash binding chain, contract, tender, bidder, amount, and nonce.
     */
    function computeCommitmentV2(
        uint256 tenderId,
        address bidder,
        uint256 bidAmountPaise,
        bytes32 nonce
    ) public view returns (bytes32) {
        return keccak256(
            abi.encodePacked(
                DOMAIN_TAG_V2,
                block.chainid,
                address(this),
                tenderId,
                bidder,
                bidAmountPaise,
                nonce
            )
        );
    }

    /**
     * @notice Submit a domain-bound V2 sealed commitment (defaults to COMMITMENT_VERSION_V2).
     */
    function submitBidCommitment(
        uint256 tenderId,
        bytes32 commitmentHash
    ) external nonReentrant {
        _submitBidCommitment(tenderId, commitmentHash, COMMITMENT_VERSION_V2);
    }

    /**
     * @notice Submit a sealed commitment with explicit version (V1 allowed only when legacyCommitmentsEnabled).
     */
    function submitBidCommitmentWithVersion(
        uint256 tenderId,
        bytes32 commitmentHash,
        uint8 version
    ) external nonReentrant {
        _submitBidCommitment(tenderId, commitmentHash, version);
    }

    function _submitBidCommitment(
        uint256 tenderId,
        bytes32 commitmentHash,
        uint8 version
    ) internal {
        require(
            version == COMMITMENT_VERSION_V2 ||
            (version == COMMITMENT_VERSION_V1 && legacyCommitmentsEnabled),
            "Unsupported or disabled commitment version"
        );
        require(address(tenderManagement) != address(0), "TenderManagement not configured");
        ITenderManagement.Tender memory t = tenderManagement.getTender(tenderId);
        require(t.status == ITenderManagement.TenderStatus.PUBLISHED, "Tender is not PUBLISHED");
        require(block.timestamp < t.bidClosingTime, "Bidding period has closed");
        require(contractors[msg.sender].isRegistered, "Contractor not registered");
        require(!contractors[msg.sender].isBlacklisted, "Contractor is blacklisted");
        require(commitmentHash != bytes32(0), "Invalid commitment hash");
        require(bids[tenderId][msg.sender].commitmentHash == bytes32(0), "Bid commitment already submitted");

        bids[tenderId][msg.sender] = SealedBid({
            commitmentHash: commitmentHash,
            submittedAt: block.timestamp,
            revealedAmountPaise: 0,
            revealedAt: 0,
            state: BidState.COMMITTED,
            version: version
        });

        _tenderBidders[tenderId].push(msg.sender);
        emit BidCommitmentSubmitted(tenderId, msg.sender, commitmentHash, block.timestamp);
        emit BidCommitmentVersionRecorded(tenderId, msg.sender, version);
    }

    /**
     * @notice Reveal bid by providing actual amount in paise and secret nonce
     */
    function revealBid(
        uint256 tenderId,
        uint256 bidAmountPaise,
        bytes32 nonce
    ) external nonReentrant {
        require(address(tenderManagement) != address(0), "TenderManagement not configured");
        ITenderManagement.Tender memory t = tenderManagement.getTender(tenderId);
        require(
            t.status == ITenderManagement.TenderStatus.EVALUATION ||
            (t.status == ITenderManagement.TenderStatus.PUBLISHED && block.timestamp >= t.bidClosingTime),
            "Cannot reveal bid before bidding closes"
        );
        SealedBid storage bid = bids[tenderId][msg.sender];
        require(bid.commitmentHash != bytes32(0), "No commitment found");
        require(bid.state == BidState.COMMITTED, "Bid not in COMMITTED state");
        require(bidAmountPaise > 0, "Bid amount must be > 0");

        bytes32 computedHash;
        if (bid.version == COMMITMENT_VERSION_V2) {
            computedHash = computeCommitmentV2(tenderId, msg.sender, bidAmountPaise, nonce);
        } else if (bid.version == COMMITMENT_VERSION_V1) {
            computedHash = keccak256(abi.encodePacked(bidAmountPaise, nonce, msg.sender));
        } else {
            revert("Unsupported commitment version");
        }
        require(computedHash == bid.commitmentHash, "Hash mismatch: invalid bid amount or nonce");

        bid.revealedAmountPaise = bidAmountPaise;
        bid.revealedAt = block.timestamp;
        bid.state = BidState.REVEALED;

        emit BidRevealed(tenderId, msg.sender, bidAmountPaise, block.timestamp);
    }

    function evaluateBid(
        uint256 tenderId,
        address contractor,
        BidState newState
    ) external onlyRole(DEPARTMENT_OFFICER_ROLE) {
        require(address(tenderManagement) != address(0), "TenderManagement not configured");
        ITenderManagement.Tender memory t = tenderManagement.getTender(tenderId);
        require(t.status == ITenderManagement.TenderStatus.EVALUATION, "Tender must be in EVALUATION phase");
        require(msg.sender != contractor, "Officer cannot evaluate own bid");
        SealedBid storage bid = bids[tenderId][contractor];
        require(bid.state == BidState.REVEALED, "Bid must be REVEALED first");
        require(newState == BidState.ACCEPTED || newState == BidState.REJECTED || newState == BidState.DISQUALIFIED, "Invalid bid state");

        bid.state = newState;
        emit BidStatusUpdated(tenderId, contractor, newState);
    }

    function getBidders(uint256 tenderId) external view returns (address[] memory) {
        return _tenderBidders[tenderId];
    }

    function getBidCount(uint256 tenderId) external view returns (uint256) {
        return _tenderBidders[tenderId].length;
    }
}
