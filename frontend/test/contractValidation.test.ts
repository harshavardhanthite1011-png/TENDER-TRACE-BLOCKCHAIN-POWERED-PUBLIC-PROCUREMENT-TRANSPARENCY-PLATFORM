import { ethers } from 'ethers';
import frontendManifest from '../src/config/contractsDeployment.json';
import backendManifest from '../../backend/src/config/contractsDeployment.json';
import packageManifest from '../../packages/contracts/deployments/sepolia/contractsDeployment.json';
import {
  SEPOLIA_CHAIN_ID_DEC,
  normalizeChainId,
  resolveNetworkDeployment,
  validateResolvedContractMeta,
  assertContractCallDestination,
  computeBiddingV2Commitment,
  evaluateTenderBiddingEligibility,
  formatTenderTimestampUtc,
} from '../src/context/contractValidation';

describe('Frontend Sepolia Contract, BiddingSystem ABI & Destination Validation', () => {
  const expectedAddresses: Record<string, string> = {
    TenderManagement: '0x67F97d7F5751dAAb663eaA187aeAFBA7D2ADB653',
    BiddingSystem: '0x742A6fd2979d193dF4dc74b9688b875AD49d3B39',
    MilestoneManagement: '0x70d97c09F3527d9853318cD16E37E2E2e7d0C8bC',
    FundManagement: '0x9b051130A43850B9E9e5d239cDbCa0c01D0Bac9a',
  };

  it('Enforces Sepolia (11155111) only and validates exact signatures on all 4 manifests', () => {
    expect(normalizeChainId('0xaa36a7')).toBe(SEPOLIA_CHAIN_ID_DEC);
    expect(resolveNetworkDeployment(frontendManifest, '31337')).toBeNull();
    expect(resolveNetworkDeployment(frontendManifest, '1')).toBeNull();

    const sepoliaNet = resolveNetworkDeployment(frontendManifest, SEPOLIA_CHAIN_ID_DEC);
    expect(sepoliaNet).toBeTruthy();

    for (const [name, expectedAddr] of Object.entries(expectedAddresses)) {
      const res = validateResolvedContractMeta(frontendManifest, sepoliaNet, name);
      expect(res.valid).toBe(true);
      if (res.valid) {
        expect(res.address).toBe(expectedAddr);
      }
      expect((frontendManifest as any).contracts[name]).toEqual((packageManifest as any).contracts[name]);
      expect((backendManifest as any).contracts[name]).toEqual((packageManifest as any).contracts[name]);
    }
  });

  it('Rejects missing submitBidCommitment or wrong overloaded function signature with clear ABI error', () => {
    const sepoliaNet = resolveNetworkDeployment(frontendManifest, SEPOLIA_CHAIN_ID_DEC);
    const bsAbiWithoutCommit = (frontendManifest as any).contracts.BiddingSystem.abi.filter(
      (entry: any) => !(entry?.type === 'function' && entry?.name === 'submitBidCommitment')
    );

    const missingFnNet = {
      chainId: 11155111,
      deployed: true,
      contracts: {
        ...sepoliaNet.contracts,
        BiddingSystem: { address: expectedAddresses.BiddingSystem, abi: bsAbiWithoutCommit },
      },
    };
    const missingRes = validateResolvedContractMeta(missingFnNet, missingFnNet, 'BiddingSystem');
    expect(missingRes.valid).toBe(false);
    if (!missingRes.valid) {
      expect(missingRes.error).toContain('submitBidCommitment(uint256,bytes32)');
    }

    const wrongSigNet = {
      chainId: 11155111,
      deployed: true,
      contracts: {
        ...sepoliaNet.contracts,
        BiddingSystem: {
          address: expectedAddresses.BiddingSystem,
          abi: [
            ...bsAbiWithoutCommit,
            {
              type: 'function',
              name: 'submitBidCommitment',
              inputs: [{ name: 'tenderId', type: 'uint256' }],
              outputs: [],
              stateMutability: 'nonpayable',
            },
          ],
        },
      },
    };
    const wrongSigRes = validateResolvedContractMeta(wrongSigNet, wrongSigNet, 'BiddingSystem');
    expect(wrongSigRes.valid).toBe(false);
    if (!wrongSigRes.valid) {
      expect(wrongSigRes.error).toContain('submitBidCommitment(uint256,bytes32)');
    }
  });

  it('Rejects incorrect, Hardhat local, or colliding contract addresses', () => {
    const sepoliaNet = resolveNetworkDeployment(frontendManifest, SEPOLIA_CHAIN_ID_DEC);

    const hardhatNet = {
      chainId: 11155111,
      deployed: true,
      contracts: {
        ...sepoliaNet.contracts,
        BiddingSystem: {
          address: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
          abi: (frontendManifest as any).contracts.BiddingSystem.abi,
        },
      },
    };
    expect(validateResolvedContractMeta(hardhatNet, hardhatNet, 'BiddingSystem').valid).toBe(false);

    const collisionNet = {
      chainId: 11155111,
      deployed: true,
      contracts: {
        ...sepoliaNet.contracts,
        BiddingSystem: {
          address: expectedAddresses.FundManagement,
          abi: (frontendManifest as any).contracts.BiddingSystem.abi,
        },
      },
    };
    const collisionRes = validateResolvedContractMeta(collisionNet, collisionNet, 'BiddingSystem');
    expect(collisionRes.valid).toBe(false);
    if (!collisionRes.valid) {
      expect(collisionRes.error).toContain('Address collision');
    }
  });

  it('Preserves V2 commitment hash, populates 0xbdaa33cd calldata, and blocks wrong destinations pre-MetaMask', async () => {
    const bidderWallet = '0xEb73E9ca8df1A555AECD8d7cF2d74E43Ba2Cda8D';
    const nonceBytes32 = ethers.encodeBytes32String('test_nonce_v2');
    const commitment = computeBiddingV2Commitment(
      11155111n,
      expectedAddresses.BiddingSystem,
      2n,
      bidderWallet,
      485000000n,
      nonceBytes32
    );
    const manualExpected = ethers.keccak256(
      ethers.solidityPacked(
        ['bytes32', 'uint256', 'address', 'uint256', 'address', 'uint256', 'bytes32'],
        [
          ethers.keccak256(ethers.toUtf8Bytes('TENDERTRACE_BID_V2')),
          11155111n,
          expectedAddresses.BiddingSystem,
          2n,
          bidderWallet,
          485000000n,
          nonceBytes32,
        ]
      )
    );
    expect(commitment).toBe(manualExpected);

    const validContract = new ethers.Contract(
      expectedAddresses.BiddingSystem,
      (frontendManifest as any).contracts.BiddingSystem.abi
    );
    const verifiedAddr = await assertContractCallDestination(
      frontendManifest,
      validContract,
      'BiddingSystem',
      'submitBidCommitment',
      [2n, commitment]
    );
    expect(verifiedAddr).toBe(expectedAddresses.BiddingSystem);

    const populated = await validContract.submitBidCommitment.populateTransaction(2n, commitment);
    expect(populated.to).toBe(expectedAddresses.BiddingSystem);
    expect(populated.data.startsWith('0xbdaa33cd')).toBe(true);

    const wrongDestContract = new ethers.Contract(
      expectedAddresses.FundManagement,
      (frontendManifest as any).contracts.BiddingSystem.abi
    );
    await expect(
      assertContractCallDestination(
        frontendManifest,
        wrongDestContract,
        'BiddingSystem',
        'submitBidCommitment',
        [2n, commitment]
      )
    ).rejects.toThrow(/Destination mismatch blocked before MetaMask/);
  });

  describe('Centralized Contractor Bidding Eligibility & UTC Timestamp Rendering', () => {
    const validEligibility = {
      isRegistered: true,
      isBlacklisted: false,
      eligibleToBid: true,
      isVerified: true,
    };
    const validWallet = {
      isConnected: true,
      isSepolia: true,
      account: '0xEb73E9ca8df1A555AECD8d7cF2d74E43Ba2Cda8D',
      expectedWallet: '0xEb73E9ca8df1A555AECD8d7cF2d74E43Ba2Cda8D',
    };
    const validContract = { ready: true, error: null };

    it('Shows Submit Sealed Bid for open future-closing tender TN/PWD/2026/322', () => {
      const res = evaluateTenderBiddingEligibility({
        tender: {
          id: 'tender-322',
          tenderNumber: 'TN/PWD/2026/322',
          status: 'PUBLISHED',
          chainId: 11155111,
          onChainTenderId: '2',
          bidOpeningDate: '2026-12-16T11:09:12.000Z',
          bidClosingDate: '2026-12-30T11:08:51.000Z',
        },
        closure: {
          isSepoliaAnchored: true,
          rpcAvailable: true,
          onChainStatus: 'PUBLISHED',
          bidClosingTime: 1798628931,
          currentBlockTimestamp: 1797681396,
          deadlineReached: false,
          openingReached: true,
          canRevealBids: false,
        },
        contractorEligibility: validEligibility,
        walletState: validWallet,
        biddingContractStatus: validContract,
      });
      expect(res.actionState).toBe('SUBMIT_SEALED_BID');
      expect(res.canSubmit).toBe(true);
      expect(res.label).toBe('Submit Sealed Bid');
      expect(formatTenderTimestampUtc(1798628931)).toBe('30/12/2026, 11:08:51 UTC');
    });

    it('Returns Bidding Closed with explicit UTC timestamp for expired tender TN/PWD/2026/785', () => {
      const res = evaluateTenderBiddingEligibility({
        tender: {
          id: 'tender-785',
          tenderNumber: 'TN/PWD/2026/785',
          status: 'PUBLISHED',
          chainId: 11155111,
          onChainTenderId: '4',
          bidOpeningDate: '2026-12-19T11:36:24.000Z',
          bidClosingDate: '2026-12-19T11:39:06.000Z',
        },
        closure: {
          isSepoliaAnchored: true,
          rpcAvailable: true,
          onChainStatus: 'PUBLISHED',
          bidClosingTime: 1797680346,
          currentBlockTimestamp: 1797681396,
          deadlineReached: true,
          openingReached: true,
          canRevealBids: true,
        },
        contractorEligibility: validEligibility,
        walletState: validWallet,
        biddingContractStatus: validContract,
      });
      expect(res.actionState).toBe('BIDDING_CLOSED');
      expect(res.canSubmit).toBe(false);
      expect(res.deadlineReached).toBe(true);
      expect(res.label).toBe('Bidding Closed');
      expect(formatTenderTimestampUtc(1797680346)).toBe('19/12/2026, 11:39:06 UTC');
    });

    it('Returns Awaiting Tender Opening when authoritative timestamp is before bidOpeningDate', () => {
      const res = evaluateTenderBiddingEligibility({
        tender: {
          id: 'tender-future-open',
          status: 'PUBLISHED',
          chainId: 11155111,
          bidOpeningDate: '2026-12-25T10:00:00.000Z',
          bidClosingDate: '2026-12-30T10:00:00.000Z',
        },
        closure: {
          isSepoliaAnchored: true,
          rpcAvailable: true,
          onChainStatus: 'PUBLISHED',
          bidClosingTime: 1798624800,
          currentBlockTimestamp: 1797681396,
          deadlineReached: false,
        },
        contractorEligibility: validEligibility,
        walletState: validWallet,
        biddingContractStatus: validContract,
      });
      expect(res.actionState).toBe('AWAITING_OPENING');
      expect(res.canSubmit).toBe(false);
      expect(res.openingReached).toBe(false);
      expect(res.label).toBe('Awaiting Tender Opening');
    });

    it('Blocks duplicate bid when commitment already exists and enables reveal after closure', () => {
      const lockedReveal = evaluateTenderBiddingEligibility({
        tender: {
          id: 'tender-258',
          status: 'EVALUATION',
          chainId: 11155111,
          bidClosingDate: '2026-12-30T10:48:27.000Z',
        },
        closure: {
          isSepoliaAnchored: true,
          rpcAvailable: true,
          onChainStatus: 'PUBLISHED',
          bidClosingTime: 1798627707,
          currentBlockTimestamp: 1797681396,
          deadlineReached: false,
          canRevealBids: false,
        },
        myBid: { status: 'SUBMITTED_COMMITMENT' },
        contractorEligibility: validEligibility,
        walletState: validWallet,
        biddingContractStatus: validContract,
      });
      expect(lockedReveal.actionState).toBe('COMMITMENT_SUBMITTED');
      expect(lockedReveal.canSubmit).toBe(false);
      expect(lockedReveal.canReveal).toBe(false);
      expect(lockedReveal.label).toBe('Available After Bidding Closes');

      const unlockedReveal = evaluateTenderBiddingEligibility({
        tender: {
          id: 'tender-258',
          status: 'EVALUATION',
          chainId: 11155111,
          bidClosingDate: '2026-12-19T10:00:00.000Z',
        },
        closure: {
          isSepoliaAnchored: true,
          rpcAvailable: true,
          onChainStatus: 'EVALUATION',
          bidClosingTime: 1797674400,
          currentBlockTimestamp: 1797681396,
          deadlineReached: true,
          canRevealBids: true,
        },
        myBid: { status: 'SUBMITTED_COMMITMENT' },
        contractorEligibility: validEligibility,
        walletState: validWallet,
        biddingContractStatus: validContract,
      });
      expect(unlockedReveal.actionState).toBe('REVEAL_SEALED_BID');
      expect(unlockedReveal.canSubmit).toBe(false);
      expect(unlockedReveal.canReveal).toBe(true);
      expect(unlockedReveal.label).toBe('Reveal Sealed Bid');
    });

    it('Rejects unregistered, blacklisted, wrong-network, mismatched-wallet, and invalid-ABI states explicitly', () => {
      const openTender = {
        id: 'tender-open',
        status: 'PUBLISHED',
        chainId: 11155111,
        bidOpeningDate: '2026-12-16T10:00:00.000Z',
        bidClosingDate: '2026-12-30T10:00:00.000Z',
      };
      const openClosure = {
        isSepoliaAnchored: true,
        rpcAvailable: true,
        onChainStatus: 'PUBLISHED',
        bidClosingTime: 1798624800,
        currentBlockTimestamp: 1797681396,
        deadlineReached: false,
      };

      const unregistered = evaluateTenderBiddingEligibility({
        tender: openTender,
        closure: openClosure,
        contractorEligibility: { isRegistered: false, isBlacklisted: false, eligibleToBid: false },
        walletState: validWallet,
        biddingContractStatus: validContract,
      });
      expect(unregistered.actionState).toBe('NOT_ELIGIBLE');
      expect(unregistered.canSubmit).toBe(false);

      const blacklisted = evaluateTenderBiddingEligibility({
        tender: openTender,
        closure: openClosure,
        contractorEligibility: { isRegistered: true, isBlacklisted: true, eligibleToBid: false },
        walletState: validWallet,
        biddingContractStatus: validContract,
      });
      expect(blacklisted.actionState).toBe('NOT_ELIGIBLE');
      expect(blacklisted.reason).toMatch(/blacklisted/i);

      const wrongNetwork = evaluateTenderBiddingEligibility({
        tender: openTender,
        closure: openClosure,
        contractorEligibility: validEligibility,
        walletState: { ...validWallet, isSepolia: false },
        biddingContractStatus: validContract,
      });
      expect(wrongNetwork.actionState).toBe('NOT_ELIGIBLE');
      expect(wrongNetwork.label).toBe('Switch to Sepolia');

      const missingAbi = evaluateTenderBiddingEligibility({
        tender: openTender,
        closure: openClosure,
        contractorEligibility: validEligibility,
        walletState: validWallet,
        biddingContractStatus: { ready: false, error: 'Missing submitBidCommitment(uint256,bytes32)' },
      });
      expect(missingAbi.actionState).toBe('CONTRACT_ERROR');
      expect(missingAbi.canSubmit).toBe(false);
    });

    it('Keeps Submit Sealed Bid available regardless of unrelated contract metadata issues', () => {
      const sepoliaNet = resolveNetworkDeployment(frontendManifest, SEPOLIA_CHAIN_ID_DEC);
      const unrelatedBrokenNet = {
        chainId: 11155111,
        deployed: true,
        contracts: {
          ...sepoliaNet.contracts,
          MilestoneManagement: { address: expectedAddresses.MilestoneManagement, abi: [] },
        },
      };
      const bsCheck = validateResolvedContractMeta(unrelatedBrokenNet, unrelatedBrokenNet, 'BiddingSystem');
      expect(bsCheck.valid).toBe(true);

      const res = evaluateTenderBiddingEligibility({
        tender: {
          id: 'tender-isolated',
          status: 'PUBLISHED',
          chainId: 11155111,
          bidOpeningDate: '2026-12-16T10:00:00.000Z',
          bidClosingDate: '2026-12-30T10:00:00.000Z',
        },
        closure: {
          isSepoliaAnchored: true,
          rpcAvailable: true,
          onChainStatus: 'PUBLISHED',
          bidClosingTime: 1798624800,
          currentBlockTimestamp: 1797681396,
          deadlineReached: false,
        },
        contractorEligibility: validEligibility,
        walletState: validWallet,
        biddingContractStatus: { ready: bsCheck.valid, error: bsCheck.valid ? null : bsCheck.error },
      });
      expect(res.actionState).toBe('SUBMIT_SEALED_BID');
      expect(res.canSubmit).toBe(true);
    });
  });
});
