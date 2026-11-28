// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/**
 * @title BiddingSystem
 * @notice Sealed-bid commit-and-reveal bidding system for TenderTrace.
 * Protects bid confidentiality until the bidding window closes.
 */
contract BiddingSystem is AccessControl, ReentrancyGuard {
    bytes32 public constant ADMIN_ROLE = keccak256("ADMIN_ROLE");
    bytes32 public constant DEPARTMENT_OFFICER_ROLE = keccak256("DEPARTMENT_OFFICER_ROLE");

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
    }

    mapping(address => Contractor) public contractors;
    // tenderId => contractor address => SealedBid
    mapping(uint256 => mapping(address => SealedBid)) public bids;
    // tenderId => array of bidder addresses
    mapping(uint256 => address[]) private _tenderBidders;

    event ContractorRegistered(address indexed contractor, string registrationNumber);
    event ContractorBlacklisted(address indexed contractor, bool status);
    event BidCommitmentSubmitted(uint256 indexed tenderId, address indexed contractor, bytes32 commitmentHash, uint256 timestamp);
    event BidRevealed(uint256 indexed tenderId, address indexed contractor, uint256 amountPaise, uint256 timestamp);
    event BidStatusUpdated(uint256 indexed tenderId, address indexed contractor, BidState state);

    constructor(address rootAdmin) {
        require(rootAdmin != address(0), "Invalid admin");
        _grantRole(DEFAULT_ADMIN_ROLE, rootAdmin);
        _grantRole(ADMIN_ROLE, rootAdmin);
        _grantRole(DEPARTMENT_OFFICER_ROLE, rootAdmin);
    }

    function registerContractor(address contractor, string calldata registrationNumber) external onlyRole(ADMIN_ROLE) {
        require(contractor != address(0), "Invalid address");
        require(bytes(registrationNumber).length > 0, "Registration number required");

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
     * @notice Submit a sealed commitment: keccak256(abi.encodePacked(bidAmountPaise, nonce, msg.sender))
     */
    function submitBidCommitment(
        uint256 tenderId,
        bytes32 commitmentHash
    ) external nonReentrant {
        require(contractors[msg.sender].isRegistered, "Contractor not registered");
        require(!contractors[msg.sender].isBlacklisted, "Contractor is blacklisted");
        require(commitmentHash != bytes32(0), "Invalid commitment hash");
        require(bids[tenderId][msg.sender].commitmentHash == bytes32(0), "Bid commitment already submitted");

        bids[tenderId][msg.sender] = SealedBid({
            commitmentHash: commitmentHash,
            submittedAt: block.timestamp,
            revealedAmountPaise: 0,
            revealedAt: 0,
            state: BidState.COMMITTED
        });

        _tenderBidders[tenderId].push(msg.sender);
        emit BidCommitmentSubmitted(tenderId, msg.sender, commitmentHash, block.timestamp);
    }

    /**
     * @notice Reveal bid by providing actual amount in paise and secret nonce
     */
    function revealBid(
        uint256 tenderId,
        uint256 bidAmountPaise,
        bytes32 nonce
    ) external nonReentrant {
        SealedBid storage bid = bids[tenderId][msg.sender];
        require(bid.commitmentHash != bytes32(0), "No commitment found");
        require(bid.state == BidState.COMMITTED, "Bid not in COMMITTED state");
        require(bidAmountPaise > 0, "Bid amount must be > 0");

        bytes32 computedHash = keccak256(abi.encodePacked(bidAmountPaise, nonce, msg.sender));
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
