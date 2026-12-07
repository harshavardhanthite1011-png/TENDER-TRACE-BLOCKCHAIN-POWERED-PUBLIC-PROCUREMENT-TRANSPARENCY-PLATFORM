import { expect } from "chai";
import { ethers } from "hardhat";
import type { Provider, TransactionRequest, TransactionResponse, Wallet } from "ethers";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { execFileSync } from "child_process";
import {
  RecoveryContext,
  RecoveryLogger,
  executeRecoverableTransaction,
  loadCheckpointStrict,
  prepareDeploymentTarget,
  sanitizeCheckpointForLog,
  saveCheckpointAtomic,
} from "../scripts/deploymentRecovery";

/**
 * Wraps the local Hardhat provider so tests can observe exact broadcast counts
 * and inject realistic transient transport/RPC faults on demand.
 */
function createInstrumentedProvider(
  inner: Provider,
  options?: {
    onBroadcast?: (rawTx: string, callIndex: number) => Promise<TransactionResponse> | TransactionResponse;
    forceEstimateGas?: bigint;
  }
): { provider: Provider; broadcastCount: () => number; broadcastedRawTxs: string[] } {
  let calls = 0;
  const broadcastedRawTxs: string[] = [];

  const proxy = new Proxy(inner, {
    get(target, prop, receiver) {
      if (prop === "broadcastTransaction") {
        return async (rawTx: string) => {
          calls += 1;
          broadcastedRawTxs.push(rawTx);
          if (options?.onBroadcast) {
            return options.onBroadcast(rawTx, calls);
          }
          return target.broadcastTransaction(rawTx);
        };
      }
      if (prop === "estimateGas" && options?.forceEstimateGas !== undefined) {
        return async (_tx: TransactionRequest) => options.forceEstimateGas!;
      }
      const value = Reflect.get(target, prop, receiver);
      if (typeof value === "function") {
        return value.bind(target);
      }
      return value;
    },
  });

  return {
    provider: proxy as Provider,
    broadcastCount: () => calls,
    broadcastedRawTxs,
  };
}

function createCapturingLogger(): { logger: RecoveryLogger; messages: string[] } {
  const messages: string[] = [];
  return {
    logger: {
      log: (m: string) => messages.push(m),
      warn: (m: string) => messages.push(m),
    },
    messages,
  };
}

describe("Deployment Recovery & Resilience (Hardhat Local 31337)", function () {
  const tempDirs: string[] = [];

  function makeTempDir(prefix: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `tt-recovery-${prefix}-`));
    tempDirs.push(dir);
    return dir;
  }

  async function createFundedLocalWallet(ethAmount = "10"): Promise<Wallet> {
    const [funder] = await ethers.getSigners();
    const wallet = new ethers.Wallet(ethers.Wallet.createRandom().privateKey, ethers.provider);
    const tx = await funder.sendTransaction({
      to: wallet.address,
      value: ethers.parseEther(ethAmount),
    });
    await tx.wait();
    return wallet;
  }

  async function expectRejectsWith(fn: () => Promise<unknown>, expectedSubstring: string): Promise<string> {
    let caught: any = null;
    try {
      await fn();
    } catch (err) {
      caught = err;
    }
    expect(caught, `Expected promise rejection containing "${expectedSubstring}"`).to.not.equal(null);
    const msg = String(caught?.message || caught);
    expect(msg).to.include(expectedSubstring);
    return msg;
  }

  afterEach(async function () {
    // Always restore automine just in case a test left it disabled
    try {
      await ethers.provider.send("evm_setAutomine", [true]);
    } catch {
      // Ignore cleanup errors on shutdown
    }
  });

  after(function () {
    for (const dir of tempDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("1. Recovers from process crash right after PREPARED checkpoint persistence without duplicate deployment", async function () {
    const dir = makeTempDir("crash-prepared");
    const checkpointFile = path.join(dir, "deployment-checkpoint.json");
    const wallet = await createFundedLocalWallet();
    const network = await ethers.provider.getNetwork();
    const Factory = await ethers.getContractFactory("TenderManagement", wallet);

    const run1Provider = createInstrumentedProvider(ethers.provider);
    const { logger, messages } = createCapturingLogger();
    const ctx1: RecoveryContext = {
      provider: run1Provider.provider,
      signer: wallet,
      signerAddress: wallet.address,
      chainId: network.chainId,
      checkpointFile,
      checkpoint: {},
      confirmationsToWait: 1,
      isLocal: false, // Enable persistent durable checkpoints against local EVM 31337
      persistCheckpoints: true,
      logger,
    };

    let crashed = false;
    try {
      await executeRecoverableTransaction(ctx1, {
        key: "TenderManagement",
        kind: "DEPLOY",
        description: "Deploy TenderManagement",
        buildTxRequest: () => Factory.getDeployTransaction(wallet.address),
        afterPreparePersistHook: () => {
          throw new Error("SIMULATED_PROCESS_CRASH_BEFORE_BROADCAST");
        },
      });
    } catch (err: any) {
      crashed = String(err.message).includes("SIMULATED_PROCESS_CRASH_BEFORE_BROADCAST");
    }
    expect(crashed).to.equal(true);
    expect(run1Provider.broadcastCount()).to.equal(0);

    // Inspect durable checkpoint before retry
    const savedBeforeRetry = loadCheckpointStrict(checkpointFile);
    const entryBefore = savedBeforeRetry.TenderManagement;
    expect(entryBefore).to.exist;
    expect(entryBefore.state).to.equal("PREPARED");
    expect(entryBefore.rawSignedTx).to.be.a("string").and.not.be.empty;
    expect(entryBefore.txHash).to.equal(ethers.keccak256(entryBefore.rawSignedTx!));
    expect(entryBefore.predictedAddress).to.equal(
      ethers.getCreateAddress({ from: wallet.address, nonce: entryBefore.nonce! })
    );
    expect(fs.statSync(checkpointFile).mode & 0o777).to.equal(0o600);

    // Retry with reloaded checkpoint
    const run2Provider = createInstrumentedProvider(ethers.provider);
    const reloadedCheckpoint = loadCheckpointStrict(checkpointFile);
    const ctx2: RecoveryContext = {
      ...ctx1,
      provider: run2Provider.provider,
      checkpoint: reloadedCheckpoint,
    };

    const res2 = await executeRecoverableTransaction(ctx2, {
      key: "TenderManagement",
      kind: "DEPLOY",
      description: "Deploy TenderManagement",
      buildTxRequest: () => Factory.getDeployTransaction(wallet.address),
    });

    expect(res2.recovered).to.equal(true);
    expect(res2.txHash).to.equal(entryBefore.txHash);
    expect(res2.address).to.equal(entryBefore.predictedAddress);
    expect(run2Provider.broadcastCount()).to.equal(1);
    expect(run2Provider.broadcastedRawTxs[0]).to.equal(entryBefore.rawSignedTx);
    expect(await ethers.provider.getCode(res2.address!)).to.not.equal("0x");
    expect(await ethers.provider.getTransactionCount(wallet.address)).to.equal(1);

    const savedAfterConfirm = loadCheckpointStrict(checkpointFile);
    expect(savedAfterConfirm.TenderManagement.state).to.equal("CONFIRMED");
    expect(savedAfterConfirm.TenderManagement.rawSignedTx).to.equal(undefined);
    expect(messages.join("\n")).to.not.include(wallet.privateKey);
  });

  it("2. Recovers cleanly from RPC connection drop (ECONNRESET) immediately after broadcast with zero replacement txs", async function () {
    const dir = makeTempDir("rpc-drop");
    const checkpointFile = path.join(dir, "deployment-checkpoint.json");
    const wallet = await createFundedLocalWallet();
    const network = await ethers.provider.getNetwork();
    const Factory = await ethers.getContractFactory("TenderManagement", wallet);

    // Provider accepts rawTx on chain then drops socket immediately
    const run1Provider = createInstrumentedProvider(ethers.provider, {
      onBroadcast: async (rawTx) => {
        await ethers.provider.broadcastTransaction(rawTx);
        throw new Error("ECONNRESET: socket hang up after RPC accepted transaction");
      },
    });

    const ctx1: RecoveryContext = {
      provider: run1Provider.provider,
      signer: wallet,
      signerAddress: wallet.address,
      chainId: network.chainId,
      checkpointFile,
      checkpoint: {},
      confirmationsToWait: 1,
      isLocal: false,
      persistCheckpoints: true,
    };

    let dropped = false;
    try {
      await executeRecoverableTransaction(ctx1, {
        key: "TenderManagement",
        kind: "DEPLOY",
        description: "Deploy TenderManagement",
        buildTxRequest: () => Factory.getDeployTransaction(wallet.address),
      });
    } catch (err: any) {
      dropped = String(err.message).includes("ECONNRESET");
    }
    expect(dropped).to.equal(true);
    expect(run1Provider.broadcastCount()).to.equal(1);

    const afterDrop = loadCheckpointStrict(checkpointFile);
    expect(afterDrop.TenderManagement.state).to.equal("BROADCAST");
    const persistedTxHash = afterDrop.TenderManagement.txHash!;

    // Retry cleanly finds mined receipt without broadcasting anything
    const run2Provider = createInstrumentedProvider(ethers.provider);
    const ctx2: RecoveryContext = {
      ...ctx1,
      provider: run2Provider.provider,
      checkpoint: loadCheckpointStrict(checkpointFile),
    };

    const res2 = await executeRecoverableTransaction(ctx2, {
      key: "TenderManagement",
      kind: "DEPLOY",
      description: "Deploy TenderManagement",
      buildTxRequest: () => Factory.getDeployTransaction(wallet.address),
    });

    expect(res2.recovered).to.equal(true);
    expect(res2.txHash).to.equal(persistedTxHash);
    expect(run2Provider.broadcastCount()).to.equal(0);
    expect(await ethers.provider.getTransactionCount(wallet.address)).to.equal(1);
    expect(loadCheckpointStrict(checkpointFile).TenderManagement.state).to.equal("CONFIRMED");
    expect(loadCheckpointStrict(checkpointFile).TenderManagement.rawSignedTx).to.equal(undefined);
  });

  it("3. Fast-paths already-confirmed contract deployment by verifying bytecode without new broadcasts", async function () {
    const dir = makeTempDir("already-confirmed");
    const checkpointFile = path.join(dir, "deployment-checkpoint.json");
    const wallet = await createFundedLocalWallet();
    const network = await ethers.provider.getNetwork();
    const Factory = await ethers.getContractFactory("TenderManagement", wallet);

    const p1 = createInstrumentedProvider(ethers.provider);
    const ctx1: RecoveryContext = {
      provider: p1.provider,
      signer: wallet,
      signerAddress: wallet.address,
      chainId: network.chainId,
      checkpointFile,
      checkpoint: {},
      confirmationsToWait: 1,
      isLocal: false,
      persistCheckpoints: true,
    };

    const res1 = await executeRecoverableTransaction(ctx1, {
      key: "TenderManagement",
      kind: "DEPLOY",
      description: "Deploy TenderManagement",
      buildTxRequest: () => Factory.getDeployTransaction(wallet.address),
    });
    expect(res1.recovered).to.equal(false);
    expect(p1.broadcastCount()).to.equal(1);

    const p2 = createInstrumentedProvider(ethers.provider);
    const ctx2: RecoveryContext = {
      ...ctx1,
      provider: p2.provider,
      checkpoint: loadCheckpointStrict(checkpointFile),
    };
    const res2 = await executeRecoverableTransaction(ctx2, {
      key: "TenderManagement",
      kind: "DEPLOY",
      description: "Deploy TenderManagement",
      buildTxRequest: () => Factory.getDeployTransaction(wallet.address),
    });
    expect(res2.recovered).to.equal(true);
    expect(res2.address).to.equal(res1.address);
    expect(res2.txHash).to.equal(res1.txHash);
    expect(p2.broadcastCount()).to.equal(0);
    expect(await ethers.provider.getTransactionCount(wallet.address)).to.equal(1);
  });

  it("4. Resumes multi-contract deployment after interrupting mid-sequence at [3/4]", async function () {
    const dir = makeTempDir("partial-multi");
    const checkpointFile = path.join(dir, "deployment-checkpoint.json");
    const wallet = await createFundedLocalWallet();
    const network = await ethers.provider.getNetwork();
    const names = ["TenderManagement", "BiddingSystem", "MilestoneManagement", "FundManagement"] as const;

    async function runSequence(crashOnKey?: string) {
      const inst = createInstrumentedProvider(ethers.provider);
      const ctx: RecoveryContext = {
        provider: inst.provider,
        signer: wallet,
        signerAddress: wallet.address,
        chainId: network.chainId,
        checkpointFile,
        checkpoint: loadCheckpointStrict(checkpointFile),
        confirmationsToWait: 1,
        isLocal: false,
        persistCheckpoints: true,
      };
      const deployed: Record<string, string> = {};
      for (const name of names) {
        const Factory = await ethers.getContractFactory(name, wallet);
        const res = await executeRecoverableTransaction(ctx, {
          key: name,
          kind: "DEPLOY",
          description: `Deploy ${name}`,
          buildTxRequest: () => Factory.getDeployTransaction(wallet.address),
          afterPreparePersistHook:
            crashOnKey === name
              ? () => {
                  throw new Error(`CRASH_AT_${name}`);
                }
              : undefined,
        });
        deployed[name] = res.address!;
      }
      return { deployed, broadcasts: inst.broadcastCount() };
    }

    let failedAt3 = false;
    try {
      await runSequence("MilestoneManagement");
    } catch (err: any) {
      failedAt3 = String(err.message).includes("CRASH_AT_MilestoneManagement");
    }
    expect(failedAt3).to.equal(true);
    const partialCp = loadCheckpointStrict(checkpointFile);
    expect(partialCp.TenderManagement.state).to.equal("CONFIRMED");
    expect(partialCp.BiddingSystem.state).to.equal("CONFIRMED");
    expect(partialCp.MilestoneManagement.state).to.equal("PREPARED");
    expect(partialCp.FundManagement).to.equal(undefined);

    const resumed = await runSequence();
    expect(resumed.broadcasts).to.equal(2); // Only MilestoneManagement (persisted rawSignedTx) + FundManagement
    expect(resumed.deployed.TenderManagement).to.equal(partialCp.TenderManagement.address);
    expect(resumed.deployed.BiddingSystem).to.equal(partialCp.BiddingSystem.address);
    expect(resumed.deployed.MilestoneManagement).to.equal(partialCp.MilestoneManagement.predictedAddress);
    expect(await ethers.provider.getCode(resumed.deployed.FundManagement)).to.not.equal("0x");
    expect(await ethers.provider.getTransactionCount(wallet.address)).to.equal(4);
  });

  it("5. Refuses corrupted or non-object checkpoint JSON loudly without overwriting with {}", async function () {
    const dir = makeTempDir("corrupt");
    const truncatedFile = path.join(dir, "truncated.json");
    const arrayFile = path.join(dir, "array.json");
    fs.writeFileSync(truncatedFile, '{"TenderManagement": {"state": "PREPARED"', "utf8");
    fs.writeFileSync(arrayFile, '["invalid"]', "utf8");

    expect(() => loadCheckpointStrict(truncatedFile)).to.throw("FATAL CHECKPOINT ERROR");
    expect(() => loadCheckpointStrict(arrayFile)).to.throw("FATAL CHECKPOINT ERROR");
    await expectRejectsWith(
      () =>
        prepareDeploymentTarget({
          isLocal: false,
          contractsDeployDir: dir,
          contractsDeployFile: path.join(dir, "contractsDeployment.json"),
          checkpointFile: truncatedFile,
          forceRedeploy: false,
        }),
      "FATAL CHECKPOINT ERROR"
    );

    // Corrupted files remain intact on disk for operator inspection
    expect(fs.readFileSync(truncatedFile, "utf8")).to.equal('{"TenderManagement": {"state": "PREPARED"');
    expect(fs.readFileSync(arrayFile, "utf8")).to.equal('["invalid"]');
  });

  it("6. Records on-chain REVERTED tx (status === 0), preserves revertedHistory, and allows clean retry", async function () {
    const dir = makeTempDir("reverted");
    const checkpointFile = path.join(dir, "deployment-checkpoint.json");
    const wallet = await createFundedLocalWallet();
    const network = await ethers.provider.getNetwork();

    // Deploy real TenderManagement & BiddingSystem cleanly first
    const tmFactory = await ethers.getContractFactory("TenderManagement", wallet);
    const bsFactory = await ethers.getContractFactory("BiddingSystem", wallet);
    const pInit = createInstrumentedProvider(ethers.provider);
    const ctxInit: RecoveryContext = {
      provider: pInit.provider,
      signer: wallet,
      signerAddress: wallet.address,
      chainId: network.chainId,
      checkpointFile,
      checkpoint: {},
      confirmationsToWait: 1,
      isLocal: false,
      persistCheckpoints: true,
    };
    const tmRes = await executeRecoverableTransaction(ctxInit, {
      key: "TenderManagement",
      kind: "DEPLOY",
      description: "Deploy TenderManagement",
      buildTxRequest: () => tmFactory.getDeployTransaction(wallet.address),
    });
    const bsRes = await executeRecoverableTransaction(ctxInit, {
      key: "BiddingSystem",
      kind: "DEPLOY",
      description: "Deploy BiddingSystem",
      buildTxRequest: () => bsFactory.getDeployTransaction(wallet.address),
    });
    const biddingSys = bsFactory.attach(bsRes.address!);

    // Run 1: Execute a wiring step whose tx enters a real Hardhat block and reverts (status === 0)
    // Temporarily disable automine so eth_sendRawTransaction accepts into mempool like real Sepolia RPC,
    // then evm_mine mines the reverting tx in a real block with receipt.status === 0.
    const pRevert = createInstrumentedProvider(ethers.provider, {
      forceEstimateGas: 120000n,
      onBroadcast: async (rawTx) => {
        const resp = await ethers.provider.broadcastTransaction(rawTx);
        await ethers.provider.send("evm_mine", []);
        return resp;
      },
    });
    const ctxRevert: RecoveryContext = {
      ...ctxInit,
      provider: pRevert.provider,
      checkpoint: loadCheckpointStrict(checkpointFile),
    };

    let revertedThrown = false;
    await ethers.provider.send("evm_setAutomine", [false]);
    try {
      await executeRecoverableTransaction(ctxRevert, {
        key: "wire_BiddingSystem_TenderMgmt",
        kind: "STEP",
        description: "Link BiddingSystem -> TenderManagement",
        // Unknown 4-byte selector reverts unconditionally on BiddingSystem
        buildTxRequest: async () => ({ to: bsRes.address!, data: "0xdeadbeef", gasLimit: 120000n }),
      });
    } catch (err: any) {
      revertedThrown = String(err.message).includes("State marked REVERTED");
    } finally {
      await ethers.provider.send("evm_setAutomine", [true]);
    }
    expect(revertedThrown).to.equal(true);

    const cpAfterRevert = loadCheckpointStrict(checkpointFile);
    const revEntry = cpAfterRevert.wire_BiddingSystem_TenderMgmt;
    expect(revEntry.state).to.equal("REVERTED");
    expect(revEntry.rawSignedTx).to.equal(undefined);
    expect(revEntry.revertedHistory).to.have.lengthOf(1);
    const failedTxHash = revEntry.txHash!;
    expect(revEntry.revertedHistory![0].txHash).to.equal(failedTxHash);

    // Run 2: Retry with valid populated wiring tx; prior contracts must NOT be re-deployed
    const pRetry = createInstrumentedProvider(ethers.provider);
    const ctxRetry: RecoveryContext = {
      ...ctxInit,
      provider: pRetry.provider,
      checkpoint: loadCheckpointStrict(checkpointFile),
    };
    const tmRetry = await executeRecoverableTransaction(ctxRetry, {
      key: "TenderManagement",
      kind: "DEPLOY",
      description: "Deploy TenderManagement",
      buildTxRequest: () => tmFactory.getDeployTransaction(wallet.address),
    });
    expect(tmRetry.recovered).to.equal(true);
    expect(pRetry.broadcastCount()).to.equal(0);

    const wireRetry = await executeRecoverableTransaction(ctxRetry, {
      key: "wire_BiddingSystem_TenderMgmt",
      kind: "STEP",
      description: "Link BiddingSystem -> TenderManagement",
      checkAlreadyDone: async () => (await (biddingSys as any).tenderManagement()).toLowerCase() === tmRes.address!.toLowerCase(),
      buildTxRequest: () => (biddingSys as any).setTenderManagement.populateTransaction(tmRes.address!),
    });
    expect(wireRetry.recovered).to.equal(false);
    expect(wireRetry.txHash).to.not.equal(failedTxHash);
    expect(pRetry.broadcastCount()).to.equal(1);

    const cpAfterFix = loadCheckpointStrict(checkpointFile);
    expect(cpAfterFix.wire_BiddingSystem_TenderMgmt.state).to.equal("CONFIRMED");
    expect(cpAfterFix.wire_BiddingSystem_TenderMgmt.rawSignedTx).to.equal(undefined);
    expect(cpAfterFix.wire_BiddingSystem_TenderMgmt.revertedHistory).to.have.lengthOf(1);
    expect(cpAfterFix.wire_BiddingSystem_TenderMgmt.revertedHistory![0].txHash).to.equal(failedTxHash);
  });

  it("7. Handles PENDING unmined transaction safely: blocks duplicate replacement txs, then confirms once mined", async function () {
    const dir = makeTempDir("pending-tx");
    const checkpointFile = path.join(dir, "deployment-checkpoint.json");
    const wallet = await createFundedLocalWallet();
    const network = await ethers.provider.getNetwork();
    const Factory = await ethers.getContractFactory("TenderManagement", wallet);

    await ethers.provider.send("evm_setAutomine", [false]);
    try {
      // Run 1: Broadcast into mempool while automine is off -> receipt times out -> state = PENDING
      const p1 = createInstrumentedProvider(ethers.provider);
      const ctx1: RecoveryContext = {
        provider: p1.provider,
        signer: wallet,
        signerAddress: wallet.address,
        chainId: network.chainId,
        checkpointFile,
        checkpoint: {},
        confirmationsToWait: 1,
        isLocal: false,
        persistCheckpoints: true,
        receiptTimeoutMs: 120,
      };

      let pendingErr1 = false;
      try {
        await executeRecoverableTransaction(ctx1, {
          key: "TenderManagement",
          kind: "DEPLOY",
          description: "Deploy TenderManagement",
          buildTxRequest: () => Factory.getDeployTransaction(wallet.address),
        });
      } catch (err: any) {
        pendingErr1 = String(err.message).includes("still PENDING");
      }
      expect(pendingErr1).to.equal(true);
      expect(p1.broadcastCount()).to.equal(1);
      const cpPending = loadCheckpointStrict(checkpointFile);
      expect(cpPending.TenderManagement.state).to.equal("PENDING");
      const pendingHash = cpPending.TenderManagement.txHash!;

      // Run 2 while STILL unmined: detects tx in mempool, sends 0 replacements, stays PENDING
      const p2 = createInstrumentedProvider(ethers.provider);
      const ctx2: RecoveryContext = {
        ...ctx1,
        provider: p2.provider,
        checkpoint: loadCheckpointStrict(checkpointFile),
      };
      let pendingErr2 = false;
      try {
        await executeRecoverableTransaction(ctx2, {
          key: "TenderManagement",
          kind: "DEPLOY",
          description: "Deploy TenderManagement",
          buildTxRequest: () => Factory.getDeployTransaction(wallet.address),
        });
      } catch (err: any) {
        pendingErr2 = String(err.message).includes("still PENDING");
      }
      expect(pendingErr2).to.equal(true);
      expect(p2.broadcastCount()).to.equal(0);

      // Mine the pending mempool block and retry -> confirms same txHash with 0 new broadcasts
      await ethers.provider.send("evm_mine", []);
      const p3 = createInstrumentedProvider(ethers.provider);
      const ctx3: RecoveryContext = {
        ...ctx1,
        provider: p3.provider,
        checkpoint: loadCheckpointStrict(checkpointFile),
      };
      const res3 = await executeRecoverableTransaction(ctx3, {
        key: "TenderManagement",
        kind: "DEPLOY",
        description: "Deploy TenderManagement",
        buildTxRequest: () => Factory.getDeployTransaction(wallet.address),
      });
      expect(res3.recovered).to.equal(true);
      expect(res3.txHash).to.equal(pendingHash);
      expect(p3.broadcastCount()).to.equal(0);
      expect(loadCheckpointStrict(checkpointFile).TenderManagement.state).to.equal("CONFIRMED");
    } finally {
      await ethers.provider.send("evm_setAutomine", [true]);
    }
  });

  it("8. Detects UNKNOWN state & NONCE CONFLICT when nonce is consumed externally with missing receipt", async function () {
    const dir = makeTempDir("nonce-conflict");
    const checkpointFile = path.join(dir, "deployment-checkpoint.json");
    const wallet = await createFundedLocalWallet();
    const network = await ethers.provider.getNetwork();
    const Factory = await ethers.getContractFactory("TenderManagement", wallet);

    // Run 1: Persist tx A at nonce=0 then simulate crash before it ever hits mempool
    const p1 = createInstrumentedProvider(ethers.provider);
    const ctx1: RecoveryContext = {
      provider: p1.provider,
      signer: wallet,
      signerAddress: wallet.address,
      chainId: network.chainId,
      checkpointFile,
      checkpoint: {},
      confirmationsToWait: 1,
      isLocal: false,
      persistCheckpoints: true,
    };

    try {
      await executeRecoverableTransaction(ctx1, {
        key: "TenderManagement",
        kind: "DEPLOY",
        description: "Deploy TenderManagement",
        buildTxRequest: () => Factory.getDeployTransaction(wallet.address),
        afterPreparePersistHook: () => {
          throw new Error("CRASH_BEFORE_BROADCAST");
        },
      });
    } catch {
      // expected
    }

    // Consume nonce=0 independently with an unrelated 0-value transfer
    const conflictTx = await wallet.sendTransaction({ to: wallet.address, value: 0n, nonce: 0 });
    await conflictTx.wait();

    // Run 2: Recovery sees latestNonce(1) > saved.nonce(0), no receipt for saved txHash, no code at predictedAddress
    const p2 = createInstrumentedProvider(ethers.provider);
    const ctx2: RecoveryContext = {
      ...ctx1,
      provider: p2.provider,
      checkpoint: loadCheckpointStrict(checkpointFile),
    };

    let conflictDetected = false;
    try {
      await executeRecoverableTransaction(ctx2, {
        key: "TenderManagement",
        kind: "DEPLOY",
        description: "Deploy TenderManagement",
        buildTxRequest: () => Factory.getDeployTransaction(wallet.address),
      });
    } catch (err: any) {
      conflictDetected = String(err.message).includes("NONCE CONFLICT");
    }
    expect(conflictDetected).to.equal(true);
    expect(p2.broadcastCount()).to.equal(0);
    expect(loadCheckpointStrict(checkpointFile).TenderManagement.state).to.equal("UNKNOWN");
  });

  it("9. Resumes cross-contract wiring safely after 2/3 wiring transactions completed", async function () {
    const dir = makeTempDir("wiring-resume");
    const checkpointFile = path.join(dir, "deployment-checkpoint.json");
    const wallet = await createFundedLocalWallet();
    const network = await ethers.provider.getNetwork();

    const setupProv = createInstrumentedProvider(ethers.provider);
    const ctx1: RecoveryContext = {
      provider: setupProv.provider,
      signer: wallet,
      signerAddress: wallet.address,
      chainId: network.chainId,
      checkpointFile,
      checkpoint: {},
      confirmationsToWait: 1,
      isLocal: false,
      persistCheckpoints: true,
    };

    const tmRes = await executeRecoverableTransaction(ctx1, {
      key: "TenderManagement",
      kind: "DEPLOY",
      description: "Deploy TenderManagement",
      buildTxRequest: async () => (await ethers.getContractFactory("TenderManagement", wallet)).getDeployTransaction(wallet.address),
    });
    const bsRes = await executeRecoverableTransaction(ctx1, {
      key: "BiddingSystem",
      kind: "DEPLOY",
      description: "Deploy BiddingSystem",
      buildTxRequest: async () => (await ethers.getContractFactory("BiddingSystem", wallet)).getDeployTransaction(wallet.address),
    });
    const mmRes = await executeRecoverableTransaction(ctx1, {
      key: "MilestoneManagement",
      kind: "DEPLOY",
      description: "Deploy MilestoneManagement",
      buildTxRequest: async () => (await ethers.getContractFactory("MilestoneManagement", wallet)).getDeployTransaction(wallet.address),
    });
    const fmRes = await executeRecoverableTransaction(ctx1, {
      key: "FundManagement",
      kind: "DEPLOY",
      description: "Deploy FundManagement",
      buildTxRequest: async () => (await ethers.getContractFactory("FundManagement", wallet)).getDeployTransaction(wallet.address),
    });

    const biddingSys = (await ethers.getContractFactory("BiddingSystem", wallet)).attach(bsRes.address!) as any;
    const fundMgmt = (await ethers.getContractFactory("FundManagement", wallet)).attach(fmRes.address!) as any;
    const milestoneMgmt = (await ethers.getContractFactory("MilestoneManagement", wallet)).attach(mmRes.address!) as any;

    const runWiring = async (crashThird: boolean) => {
      const inst = createInstrumentedProvider(ethers.provider);
      const ctx: RecoveryContext = {
        ...ctx1,
        provider: inst.provider,
        checkpoint: loadCheckpointStrict(checkpointFile),
      };
      await executeRecoverableTransaction(ctx, {
        key: "wire_BiddingSystem_TenderMgmt",
        kind: "STEP",
        description: "Link BiddingSystem -> TenderManagement",
        checkAlreadyDone: async () => (await biddingSys.tenderManagement()).toLowerCase() === tmRes.address!.toLowerCase(),
        buildTxRequest: () => biddingSys.setTenderManagement.populateTransaction(tmRes.address!),
      });
      await executeRecoverableTransaction(ctx, {
        key: "wire_FundMgmt_MilestoneMgmt",
        kind: "STEP",
        description: "Link FundManagement -> MilestoneManagement",
        checkAlreadyDone: async () => (await fundMgmt.milestoneManagement()).toLowerCase() === mmRes.address!.toLowerCase(),
        buildTxRequest: () => fundMgmt.setMilestoneManagement.populateTransaction(mmRes.address!),
      });
      await executeRecoverableTransaction(ctx, {
        key: "wire_MilestoneMgmt_FundMgmt",
        kind: "STEP",
        description: "Authorize FundManagement on MilestoneManagement",
        checkAlreadyDone: async () => (await milestoneMgmt.fundManagementContract()).toLowerCase() === fmRes.address!.toLowerCase(),
        buildTxRequest: () => milestoneMgmt.setFundManagementContract.populateTransaction(fmRes.address!),
        afterPreparePersistHook: crashThird
          ? () => {
              throw new Error("CRASH_ON_WIRING_3");
            }
          : undefined,
      });
      return inst.broadcastCount();
    };

    let crashed = false;
    try {
      await runWiring(true);
    } catch (err: any) {
      crashed = String(err.message).includes("CRASH_ON_WIRING_3");
    }
    expect(crashed).to.equal(true);
    expect(loadCheckpointStrict(checkpointFile).wire_BiddingSystem_TenderMgmt.state).to.equal("CONFIRMED");
    expect(loadCheckpointStrict(checkpointFile).wire_FundMgmt_MilestoneMgmt.state).to.equal("CONFIRMED");
    expect(loadCheckpointStrict(checkpointFile).wire_MilestoneMgmt_FundMgmt.state).to.equal("PREPARED");

    const broadcastsOnResume = await runWiring(false);
    expect(broadcastsOnResume).to.equal(1); // Skips 2 completed wiring txs, runs only 3rd
    expect((await biddingSys.tenderManagement()).toLowerCase()).to.equal(tmRes.address!.toLowerCase());
    expect((await fundMgmt.milestoneManagement()).toLowerCase()).to.equal(mmRes.address!.toLowerCase());
    expect((await milestoneMgmt.fundManagementContract()).toLowerCase()).to.equal(fmRes.address!.toLowerCase());
  });

  it("10. Resumes role assignments safely after 4/7 grantRole transactions completed", async function () {
    const dir = makeTempDir("roles-resume");
    const checkpointFile = path.join(dir, "deployment-checkpoint.json");
    const wallet = await createFundedLocalWallet();
    const officer = ethers.Wallet.createRandom().address;
    const engineer = ethers.Wallet.createRandom().address;
    const finance1 = ethers.Wallet.createRandom().address;
    const finance2 = ethers.Wallet.createRandom().address;
    const network = await ethers.provider.getNetwork();

    const pInit = createInstrumentedProvider(ethers.provider);
    const ctxInit: RecoveryContext = {
      provider: pInit.provider,
      signer: wallet,
      signerAddress: wallet.address,
      chainId: network.chainId,
      checkpointFile,
      checkpoint: {},
      confirmationsToWait: 1,
      isLocal: false,
      persistCheckpoints: true,
    };

    const tmRes = await executeRecoverableTransaction(ctxInit, {
      key: "TenderManagement",
      kind: "DEPLOY",
      description: "Deploy TenderManagement",
      buildTxRequest: async () => (await ethers.getContractFactory("TenderManagement", wallet)).getDeployTransaction(wallet.address),
    });
    const bsRes = await executeRecoverableTransaction(ctxInit, {
      key: "BiddingSystem",
      kind: "DEPLOY",
      description: "Deploy BiddingSystem",
      buildTxRequest: async () => (await ethers.getContractFactory("BiddingSystem", wallet)).getDeployTransaction(wallet.address),
    });
    const mmRes = await executeRecoverableTransaction(ctxInit, {
      key: "MilestoneManagement",
      kind: "DEPLOY",
      description: "Deploy MilestoneManagement",
      buildTxRequest: async () => (await ethers.getContractFactory("MilestoneManagement", wallet)).getDeployTransaction(wallet.address),
    });
    const fmRes = await executeRecoverableTransaction(ctxInit, {
      key: "FundManagement",
      kind: "DEPLOY",
      description: "Deploy FundManagement",
      buildTxRequest: async () => (await ethers.getContractFactory("FundManagement", wallet)).getDeployTransaction(wallet.address),
    });

    const tm = (await ethers.getContractFactory("TenderManagement", wallet)).attach(tmRes.address!) as any;
    const bs = (await ethers.getContractFactory("BiddingSystem", wallet)).attach(bsRes.address!) as any;
    const mm = (await ethers.getContractFactory("MilestoneManagement", wallet)).attach(mmRes.address!) as any;
    const fm = (await ethers.getContractFactory("FundManagement", wallet)).attach(fmRes.address!) as any;

    const OFFICER_ROLE = await tm.DEPARTMENT_OFFICER_ROLE();
    const ENGINEER_ROLE = await mm.ENGINEER_ROLE();
    const FINANCE_ROLE = await fm.FINANCE_OFFICER_ROLE();

    const roleSteps = [
      { key: "role_officer_tm", contract: tm, role: OFFICER_ROLE, account: officer },
      { key: "role_officer_bs", contract: bs, role: OFFICER_ROLE, account: officer },
      { key: "role_officer_mm", contract: mm, role: OFFICER_ROLE, account: officer },
      { key: "role_officer_fm", contract: fm, role: OFFICER_ROLE, account: officer },
      { key: "role_engineer_mm", contract: mm, role: ENGINEER_ROLE, account: engineer },
      { key: "role_finance1_fm", contract: fm, role: FINANCE_ROLE, account: finance1 },
      { key: "role_finance2_fm", contract: fm, role: FINANCE_ROLE, account: finance2 },
    ];

    const runRoles = async (crashAtKey?: string) => {
      const inst = createInstrumentedProvider(ethers.provider);
      const ctx: RecoveryContext = {
        ...ctxInit,
        provider: inst.provider,
        checkpoint: loadCheckpointStrict(checkpointFile),
      };
      for (const s of roleSteps) {
        await executeRecoverableTransaction(ctx, {
          key: s.key,
          kind: "STEP",
          description: `Grant ${s.key}`,
          checkAlreadyDone: () => s.contract.hasRole(s.role, s.account),
          buildTxRequest: () => s.contract.grantRole.populateTransaction(s.role, s.account),
          afterPreparePersistHook:
            crashAtKey === s.key
              ? () => {
                  throw new Error(`CRASH_AT_${s.key}`);
                }
              : undefined,
        });
      }
      return inst.broadcastCount();
    };

    let crashedAt5 = false;
    try {
      await runRoles("role_engineer_mm");
    } catch (err: any) {
      crashedAt5 = String(err.message).includes("CRASH_AT_role_engineer_mm");
    }
    expect(crashedAt5).to.equal(true);

    const resumedBroadcasts = await runRoles();
    expect(resumedBroadcasts).to.equal(3); // Skipped 4 completed roles, sent only remaining 3
    expect(await tm.hasRole(OFFICER_ROLE, officer)).to.equal(true);
    expect(await bs.hasRole(OFFICER_ROLE, officer)).to.equal(true);
    expect(await mm.hasRole(OFFICER_ROLE, officer)).to.equal(true);
    expect(await fm.hasRole(OFFICER_ROLE, officer)).to.equal(true);
    expect(await mm.hasRole(ENGINEER_ROLE, engineer)).to.equal(true);
    expect(await fm.hasRole(FINANCE_ROLE, finance1)).to.equal(true);
    expect(await fm.hasRole(FINANCE_ROLE, finance2)).to.equal(true);
  });

  it("11. Refuses overwrite without FORCE_REDEPLOY and isolates confirmed deployment & checkpoint backups on FORCE_REDEPLOY", async function () {
    const dir = makeTempDir("force-redeploy");
    const contractsDeployFile = path.join(dir, "contractsDeployment.json");
    const checkpointFile = path.join(dir, "deployment-checkpoint.json");
    const wallet = await createFundedLocalWallet();
    const network = await ethers.provider.getNetwork();
    const Factory = await ethers.getContractFactory("TenderManagement", wallet);

    // Perform an actual confirmed local deploy so bytecode + confirmed state exist on Hardhat 31337
    const res1 = await executeRecoverableTransaction(
      {
        provider: ethers.provider,
        signer: wallet,
        signerAddress: wallet.address,
        chainId: network.chainId,
        checkpointFile,
        checkpoint: {},
        confirmationsToWait: 1,
        isLocal: false,
        persistCheckpoints: true,
      },
      {
        key: "TenderManagement",
        kind: "DEPLOY",
        description: "Deploy TenderManagement",
        buildTxRequest: () => Factory.getDeployTransaction(wallet.address),
      }
    );

    fs.writeFileSync(
      contractsDeployFile,
      JSON.stringify({
        network: "hardhat",
        contracts: { TenderManagement: { address: res1.address, deployTxHash: res1.txHash } },
      }),
      "utf8"
    );

    // Without FORCE_REDEPLOY=true, must abort cleanly without deleting checkpoint
    await expectRejectsWith(
      () =>
        prepareDeploymentTarget({
          isLocal: false,
          contractsDeployDir: dir,
          contractsDeployFile,
          checkpointFile,
          forceRedeploy: false,
          provider: ethers.provider,
          signerAddress: wallet.address,
        }),
      "Safety Abort"
    );
    expect(fs.existsSync(checkpointFile)).to.equal(true);

    // With FORCE_REDEPLOY=true on confirmed deployment, backs up both files cleanly and initializes empty checkpoint
    const prep = await prepareDeploymentTarget({
      isLocal: false,
      contractsDeployDir: dir,
      contractsDeployFile,
      checkpointFile,
      forceRedeploy: true,
      provider: ethers.provider,
      signerAddress: wallet.address,
    });

    expect(prep.checkpoint).to.deep.equal({});
    expect(fs.existsSync(checkpointFile)).to.equal(false);
    expect(prep.backupDeployFile).to.be.a("string");
    expect(prep.backupCheckpointFile).to.be.a("string");
    expect(fs.existsSync(prep.backupDeployFile!)).to.equal(true);
    expect(fs.existsSync(prep.backupCheckpointFile!)).to.equal(true);
    expect(fs.statSync(prep.backupDeployFile!).mode & 0o777).to.equal(0o600);
    expect(fs.statSync(prep.backupCheckpointFile!).mode & 0o777).to.equal(0o600);

    const backedUpCheckpoint = loadCheckpointStrict(prep.backupCheckpointFile!);
    expect(backedUpCheckpoint.TenderManagement.state).to.equal("CONFIRMED");
    expect(backedUpCheckpoint.TenderManagement.address).to.equal(res1.address);
    expect(backedUpCheckpoint.TenderManagement.txHash).to.equal(res1.txHash);
  });

  it("12. Enforces 0o600 checkpoint permissions, scrubs rawSignedTx, excludes logs/secrets, and verifies .gitignore", async function () {
    const dir = makeTempDir("security-perms");
    const checkpointFile = path.join(dir, "deployment-checkpoint.json");
    const wallet = await createFundedLocalWallet();
    const network = await ethers.provider.getNetwork();
    const Factory = await ethers.getContractFactory("TenderManagement", wallet);
    const { logger, messages } = createCapturingLogger();

    const p1 = createInstrumentedProvider(ethers.provider);
    const ctx: RecoveryContext = {
      provider: p1.provider,
      signer: wallet,
      signerAddress: wallet.address,
      chainId: network.chainId,
      checkpointFile,
      checkpoint: {},
      confirmationsToWait: 1,
      isLocal: false,
      persistCheckpoints: true,
      logger,
    };

    let signedHexCaptured = "";
    try {
      await executeRecoverableTransaction(ctx, {
        key: "TenderManagement",
        kind: "DEPLOY",
        description: "Deploy TenderManagement",
        buildTxRequest: () => Factory.getDeployTransaction(wallet.address),
        afterPreparePersistHook: () => {
          const mid = loadCheckpointStrict(checkpointFile).TenderManagement;
          signedHexCaptured = mid.rawSignedTx || "";
          const sanitized = sanitizeCheckpointForLog(mid);
          expect((sanitized as any).rawSignedTx).to.equal(undefined);
          expect(sanitized.hasRawSignedTx).to.equal(true);
          throw new Error("PAUSE_MID_WAY");
        },
      });
    } catch {
      // expected
    }
    expect(signedHexCaptured).to.match(/^0x/);
    expect(fs.statSync(checkpointFile).mode & 0o777).to.equal(0o600);

    // Complete recovery and verify rawSignedTx is scrubbed & absent from logs
    const res = await executeRecoverableTransaction(
      { ...ctx, checkpoint: loadCheckpointStrict(checkpointFile) },
      {
        key: "TenderManagement",
        kind: "DEPLOY",
        description: "Deploy TenderManagement",
        buildTxRequest: () => Factory.getDeployTransaction(wallet.address),
      }
    );
    expect(res.recovered).to.equal(true);
    expect(fs.statSync(checkpointFile).mode & 0o777).to.equal(0o600);
    expect(loadCheckpointStrict(checkpointFile).TenderManagement.rawSignedTx).to.equal(undefined);

    const allLogs = messages.join("\n");
    expect(allLogs).to.not.include(signedHexCaptured);
    expect(allLogs).to.not.include(wallet.privateKey);
    expect(allLogs).to.not.include(wallet.privateKey.slice(2));

    // Verify Git ignores deployment checkpoints & temp files cleanly
    const repoRoot = path.resolve(__dirname, "../../..");
    const ignoredCheckpoint = execFileSync(
      "git",
      ["check-ignore", "packages/contracts/deployments/sepolia/deployment-checkpoint.json"],
      { cwd: repoRoot, encoding: "utf8" }
    ).trim();
    const ignoredTmp = execFileSync(
      "git",
      ["check-ignore", "packages/contracts/deployments/sepolia/deployment-checkpoint.json.123.tmp"],
      { cwd: repoRoot, encoding: "utf8" }
    ).trim();
    expect(ignoredCheckpoint).to.equal("packages/contracts/deployments/sepolia/deployment-checkpoint.json");
    expect(ignoredTmp).to.equal("packages/contracts/deployments/sepolia/deployment-checkpoint.json.123.tmp");
  });

  it("13. Rejects modified rawSignedTx with unchanged txHash without broadcasting or modifying checkpoint", async function () {
    const dir = makeTempDir("tampered-rawtx");
    const checkpointFile = path.join(dir, "deployment-checkpoint.json");
    const wallet = await createFundedLocalWallet();
    const network = await ethers.provider.getNetwork();
    const Factory = await ethers.getContractFactory("TenderManagement", wallet);

    // Produce a genuinely signed PREPARED checkpoint first (without broadcasting)
    const p1 = createInstrumentedProvider(ethers.provider);
    try {
      await executeRecoverableTransaction(
        {
          provider: p1.provider,
          signer: wallet,
          signerAddress: wallet.address,
          chainId: network.chainId,
          checkpointFile,
          checkpoint: {},
          confirmationsToWait: 1,
          isLocal: false,
          persistCheckpoints: true,
        },
        {
          key: "TenderManagement",
          kind: "DEPLOY",
          description: "Deploy TenderManagement",
          buildTxRequest: () => Factory.getDeployTransaction(wallet.address),
          afterPreparePersistHook: () => {
            throw new Error("PAUSE_AT_PREPARED");
          },
        }
      );
    } catch {
      // expected
    }

    // Tamper rawSignedTx with another valid signed tx while keeping original txHash
    const altSigned = await wallet.signTransaction({
      type: 2,
      to: null,
      data: "0x60006000",
      value: 0n,
      nonce: 0,
      chainId: network.chainId,
      gasLimit: 200000n,
      maxFeePerGas: ethers.parseUnits("2", "gwei"),
      maxPriorityFeePerGas: ethers.parseUnits("1", "gwei"),
    });
    const cp = loadCheckpointStrict(checkpointFile);
    const originalTxHash = cp.TenderManagement.txHash!;
    cp.TenderManagement.rawSignedTx = altSigned;
    saveCheckpointAtomic(checkpointFile, cp);
    const rawBefore = fs.readFileSync(checkpointFile, "utf8");

    const p2 = createInstrumentedProvider(ethers.provider);
    await expectRejectsWith(
      () =>
        executeRecoverableTransaction(
          {
            provider: p2.provider,
            signer: wallet,
            signerAddress: wallet.address,
            chainId: network.chainId,
            checkpointFile,
            checkpoint: loadCheckpointStrict(checkpointFile),
            confirmationsToWait: 1,
            isLocal: false,
            persistCheckpoints: true,
          },
          {
            key: "TenderManagement",
            kind: "DEPLOY",
            description: "Deploy TenderManagement",
            buildTxRequest: () => Factory.getDeployTransaction(wallet.address),
          }
        ),
      "does not match txHash"
    );
    expect(p2.broadcastCount()).to.equal(0);
    expect(loadCheckpointStrict(checkpointFile).TenderManagement.txHash).to.equal(originalTxHash);
    expect(fs.readFileSync(checkpointFile, "utf8")).to.equal(rawBefore);
  });

  it("14. Rejects recovered transaction signed by wrong signer without broadcasting", async function () {
    const dir = makeTempDir("wrong-signer");
    const checkpointFile = path.join(dir, "deployment-checkpoint.json");
    const deployer = await createFundedLocalWallet();
    const attacker = await createFundedLocalWallet();
    const network = await ethers.provider.getNetwork();
    const Factory = await ethers.getContractFactory("TenderManagement", deployer);

    const deployReq = await Factory.getDeployTransaction(deployer.address);
    const signedByAttacker = await attacker.signTransaction({
      type: 2,
      to: null,
      data: deployReq.data,
      value: 0n,
      nonce: 0,
      chainId: network.chainId,
      gasLimit: 2000000n,
      maxFeePerGas: ethers.parseUnits("2", "gwei"),
      maxPriorityFeePerGas: ethers.parseUnits("1", "gwei"),
    });
    saveCheckpointAtomic(checkpointFile, {
      TenderManagement: {
        key: "TenderManagement",
        kind: "DEPLOY",
        state: "PREPARED",
        txHash: ethers.keccak256(signedByAttacker),
        rawSignedTx: signedByAttacker,
        nonce: 0,
        chainId: network.chainId.toString(),
        to: null,
        predictedAddress: ethers.getCreateAddress({ from: deployer.address, nonce: 0 }),
        confirmed: false,
        updatedAt: new Date().toISOString(),
      },
    });
    const rawBefore = fs.readFileSync(checkpointFile, "utf8");

    const p2 = createInstrumentedProvider(ethers.provider);
    await expectRejectsWith(
      () =>
        executeRecoverableTransaction(
          {
            provider: p2.provider,
            signer: deployer,
            signerAddress: deployer.address,
            chainId: network.chainId,
            checkpointFile,
            checkpoint: loadCheckpointStrict(checkpointFile),
            confirmationsToWait: 1,
            isLocal: false,
            persistCheckpoints: true,
          },
          {
            key: "TenderManagement",
            kind: "DEPLOY",
            description: "Deploy TenderManagement",
            buildTxRequest: () => Factory.getDeployTransaction(deployer.address),
          }
        ),
      "does not match configured deployer"
    );
    expect(p2.broadcastCount()).to.equal(0);
    expect(fs.readFileSync(checkpointFile, "utf8")).to.equal(rawBefore);
  });

  it("15. Rejects wrong chain ID in checkpoint or signed transaction without broadcasting", async function () {
    const dir = makeTempDir("wrong-chainid");
    const checkpointFile = path.join(dir, "deployment-checkpoint.json");
    const wallet = await createFundedLocalWallet();
    const network = await ethers.provider.getNetwork();
    const Factory = await ethers.getContractFactory("TenderManagement", wallet);
    const deployReq = await Factory.getDeployTransaction(wallet.address);

    // Case A: Signed for Sepolia (11155111) while checkpoint/network runs on Hardhat (31337)
    const wrongChainSigned = await wallet.signTransaction({
      type: 2,
      to: null,
      data: deployReq.data,
      value: 0n,
      nonce: 0,
      chainId: 11155111n,
      gasLimit: 2000000n,
      maxFeePerGas: ethers.parseUnits("2", "gwei"),
      maxPriorityFeePerGas: ethers.parseUnits("1", "gwei"),
    });
    saveCheckpointAtomic(checkpointFile, {
      TenderManagement: {
        key: "TenderManagement",
        kind: "DEPLOY",
        state: "PREPARED",
        txHash: ethers.keccak256(wrongChainSigned),
        rawSignedTx: wrongChainSigned,
        nonce: 0,
        chainId: network.chainId.toString(),
        to: null,
        predictedAddress: ethers.getCreateAddress({ from: wallet.address, nonce: 0 }),
        confirmed: false,
        updatedAt: new Date().toISOString(),
      },
    });
    const p1 = createInstrumentedProvider(ethers.provider);
    await expectRejectsWith(
      () =>
        executeRecoverableTransaction(
          {
            provider: p1.provider,
            signer: wallet,
            signerAddress: wallet.address,
            chainId: network.chainId,
            checkpointFile,
            checkpoint: loadCheckpointStrict(checkpointFile),
            confirmationsToWait: 1,
            isLocal: false,
            persistCheckpoints: true,
          },
          {
            key: "TenderManagement",
            kind: "DEPLOY",
            description: "Deploy TenderManagement",
            buildTxRequest: () => Factory.getDeployTransaction(wallet.address),
          }
        ),
      "chainId (11155111) does not match target network"
    );
    expect(p1.broadcastCount()).to.equal(0);

    // Case B: Checkpoint JSON chainId mismatch
    const rightChainSigned = await wallet.signTransaction({
      type: 2,
      to: null,
      data: deployReq.data,
      value: 0n,
      nonce: 0,
      chainId: network.chainId,
      gasLimit: 2000000n,
      maxFeePerGas: ethers.parseUnits("2", "gwei"),
      maxPriorityFeePerGas: ethers.parseUnits("1", "gwei"),
    });
    saveCheckpointAtomic(checkpointFile, {
      TenderManagement: {
        key: "TenderManagement",
        kind: "DEPLOY",
        state: "PREPARED",
        txHash: ethers.keccak256(rightChainSigned),
        rawSignedTx: rightChainSigned,
        nonce: 0,
        chainId: "11155111",
        to: null,
        predictedAddress: ethers.getCreateAddress({ from: wallet.address, nonce: 0 }),
        confirmed: false,
        updatedAt: new Date().toISOString(),
      },
    });
    const p2 = createInstrumentedProvider(ethers.provider);
    await expectRejectsWith(
      () =>
        executeRecoverableTransaction(
          {
            provider: p2.provider,
            signer: wallet,
            signerAddress: wallet.address,
            chainId: network.chainId,
            checkpointFile,
            checkpoint: loadCheckpointStrict(checkpointFile),
            confirmationsToWait: 1,
            isLocal: false,
            persistCheckpoints: true,
          },
          {
            key: "TenderManagement",
            kind: "DEPLOY",
            description: "Deploy TenderManagement",
            buildTxRequest: () => Factory.getDeployTransaction(wallet.address),
          }
        ),
      "Checkpoint chain ID mismatch"
    );
    expect(p2.broadcastCount()).to.equal(0);
  });

  it("16. Rejects wrong nonce, sender, or destination mismatch against expected operation", async function () {
    const dir = makeTempDir("wrong-nonce-dest");
    const checkpointFile = path.join(dir, "deployment-checkpoint.json");
    const wallet = await createFundedLocalWallet();
    const otherTarget = ethers.Wallet.createRandom().address;
    const expectedTarget = ethers.Wallet.createRandom().address;
    const network = await ethers.provider.getNetwork();
    const Factory = await ethers.getContractFactory("TenderManagement", wallet);
    const deployReq = await Factory.getDeployTransaction(wallet.address);

    // Wrong nonce inside rawSignedTx (nonce 1 vs checkpoint nonce 0)
    const signedNonce1 = await wallet.signTransaction({
      type: 2,
      to: null,
      data: deployReq.data,
      value: 0n,
      nonce: 1,
      chainId: network.chainId,
      gasLimit: 2000000n,
      maxFeePerGas: ethers.parseUnits("2", "gwei"),
      maxPriorityFeePerGas: ethers.parseUnits("1", "gwei"),
    });
    saveCheckpointAtomic(checkpointFile, {
      TenderManagement: {
        key: "TenderManagement",
        kind: "DEPLOY",
        state: "PREPARED",
        txHash: ethers.keccak256(signedNonce1),
        rawSignedTx: signedNonce1,
        nonce: 0,
        chainId: network.chainId.toString(),
        to: null,
        predictedAddress: ethers.getCreateAddress({ from: wallet.address, nonce: 0 }),
        confirmed: false,
        updatedAt: new Date().toISOString(),
      },
    });
    const p1 = createInstrumentedProvider(ethers.provider);
    await expectRejectsWith(
      () =>
        executeRecoverableTransaction(
          {
            provider: p1.provider,
            signer: wallet,
            signerAddress: wallet.address,
            chainId: network.chainId,
            checkpointFile,
            checkpoint: loadCheckpointStrict(checkpointFile),
            confirmationsToWait: 1,
            isLocal: false,
            persistCheckpoints: true,
          },
          {
            key: "TenderManagement",
            kind: "DEPLOY",
            description: "Deploy TenderManagement",
            buildTxRequest: () => Factory.getDeployTransaction(wallet.address),
          }
        ),
      "Signed transaction nonce (1) does not match checkpoint nonce (0)"
    );
    expect(p1.broadcastCount()).to.equal(0);

    // Wrong STEP destination against expected operation target
    const signedWrongTo = await wallet.signTransaction({
      type: 2,
      to: otherTarget,
      data: "0x12345678",
      value: 0n,
      nonce: 0,
      chainId: network.chainId,
      gasLimit: 100000n,
      maxFeePerGas: ethers.parseUnits("2", "gwei"),
      maxPriorityFeePerGas: ethers.parseUnits("1", "gwei"),
    });
    saveCheckpointAtomic(checkpointFile, {
      wire_BiddingSystem_TenderMgmt: {
        key: "wire_BiddingSystem_TenderMgmt",
        kind: "STEP",
        state: "PREPARED",
        txHash: ethers.keccak256(signedWrongTo),
        rawSignedTx: signedWrongTo,
        nonce: 0,
        chainId: network.chainId.toString(),
        to: otherTarget,
        confirmed: false,
        updatedAt: new Date().toISOString(),
      },
    });
    const p2 = createInstrumentedProvider(ethers.provider);
    await expectRejectsWith(
      () =>
        executeRecoverableTransaction(
          {
            provider: p2.provider,
            signer: wallet,
            signerAddress: wallet.address,
            chainId: network.chainId,
            checkpointFile,
            checkpoint: loadCheckpointStrict(checkpointFile),
            confirmationsToWait: 1,
            isLocal: false,
            persistCheckpoints: true,
          },
          {
            key: "wire_BiddingSystem_TenderMgmt",
            kind: "STEP",
            description: "Link BiddingSystem -> TenderManagement",
            expectedTo: expectedTarget,
            buildTxRequest: async () => ({ to: expectedTarget, data: "0x12345678" }),
          }
        ),
      "Destination mismatch"
    );
    expect(p2.broadcastCount()).to.equal(0);
  });

  it("17. Rejects predicted contract address mismatch before broadcast or acceptance", async function () {
    const dir = makeTempDir("wrong-predicted");
    const checkpointFile = path.join(dir, "deployment-checkpoint.json");
    const wallet = await createFundedLocalWallet();
    const network = await ethers.provider.getNetwork();
    const Factory = await ethers.getContractFactory("TenderManagement", wallet);
    const deployReq = await Factory.getDeployTransaction(wallet.address);

    const signed = await wallet.signTransaction({
      type: 2,
      to: null,
      data: deployReq.data,
      value: 0n,
      nonce: 0,
      chainId: network.chainId,
      gasLimit: 2000000n,
      maxFeePerGas: ethers.parseUnits("2", "gwei"),
      maxPriorityFeePerGas: ethers.parseUnits("1", "gwei"),
    });
    saveCheckpointAtomic(checkpointFile, {
      TenderManagement: {
        key: "TenderManagement",
        kind: "DEPLOY",
        state: "PREPARED",
        txHash: ethers.keccak256(signed),
        rawSignedTx: signed,
        nonce: 0,
        chainId: network.chainId.toString(),
        to: null,
        predictedAddress: ethers.Wallet.createRandom().address, // Deliberately wrong predicted CREATE address
        confirmed: false,
        updatedAt: new Date().toISOString(),
      },
    });
    const rawBefore = fs.readFileSync(checkpointFile, "utf8");

    const p1 = createInstrumentedProvider(ethers.provider);
    await expectRejectsWith(
      () =>
        executeRecoverableTransaction(
          {
            provider: p1.provider,
            signer: wallet,
            signerAddress: wallet.address,
            chainId: network.chainId,
            checkpointFile,
            checkpoint: loadCheckpointStrict(checkpointFile),
            confirmationsToWait: 1,
            isLocal: false,
            persistCheckpoints: true,
          },
          {
            key: "TenderManagement",
            kind: "DEPLOY",
            description: "Deploy TenderManagement",
            buildTxRequest: () => Factory.getDeployTransaction(wallet.address),
          }
        ),
      "Predicted CREATE address mismatch"
    );
    expect(p1.broadcastCount()).to.equal(0);
    expect(fs.readFileSync(checkpointFile, "utf8")).to.equal(rawBefore);
  });

  it("18. Rejects confirmed receipt whose contractAddress does not match saved.predictedAddress without overwriting checkpoint", async function () {
    const dir = makeTempDir("receipt-addr-mismatch");
    const checkpointFile = path.join(dir, "deployment-checkpoint.json");
    const wallet = await createFundedLocalWallet();
    const network = await ethers.provider.getNetwork();
    const Factory = await ethers.getContractFactory("TenderManagement", wallet);

    // Perform a real local deploy first so receipt exists on-chain, then intercept receipt contractAddress via provider wrapper
    const res = await executeRecoverableTransaction(
      {
        provider: ethers.provider,
        signer: wallet,
        signerAddress: wallet.address,
        chainId: network.chainId,
        checkpointFile,
        checkpoint: {},
        confirmationsToWait: 1,
        isLocal: false,
        persistCheckpoints: true,
      },
      {
        key: "TenderManagement",
        kind: "DEPLOY",
        description: "Deploy TenderManagement",
        buildTxRequest: () => Factory.getDeployTransaction(wallet.address),
      }
    );

    // Reset checkpoint to BROADCAST so recovery queries receipt from RPC
    const cp = loadCheckpointStrict(checkpointFile);
    cp.TenderManagement.state = "BROADCAST";
    cp.TenderManagement.confirmed = false;
    delete cp.TenderManagement.address;
    saveCheckpointAtomic(checkpointFile, cp);
    const rawBefore = fs.readFileSync(checkpointFile, "utf8");

    const spoofedContractAddr = ethers.Wallet.createRandom().address;
    const spoofedProvider = new Proxy(ethers.provider, {
      get(target, prop) {
        if (prop === "getTransactionReceipt") {
          return async (hash: string) => {
            const realRc = await target.getTransactionReceipt(hash);
            if (!realRc) return null;
            return {
              hash: realRc.hash,
              from: realRc.from,
              to: realRc.to,
              status: realRc.status,
              blockNumber: realRc.blockNumber,
              gasUsed: realRc.gasUsed,
              contractAddress: spoofedContractAddr,
            };
          };
        }
        const v = Reflect.get(target, prop);
        return typeof v === "function" ? v.bind(target) : v;
      },
    }) as Provider;

    await expectRejectsWith(
      () =>
        executeRecoverableTransaction(
          {
            provider: spoofedProvider,
            signer: wallet,
            signerAddress: wallet.address,
            chainId: network.chainId,
            checkpointFile,
            checkpoint: loadCheckpointStrict(checkpointFile),
            confirmationsToWait: 1,
            isLocal: false,
            persistCheckpoints: true,
          },
          {
            key: "TenderManagement",
            kind: "DEPLOY",
            description: "Deploy TenderManagement",
            buildTxRequest: () => Factory.getDeployTransaction(wallet.address),
          }
        ),
      `Receipt contractAddress (${spoofedContractAddr}) does not match predictedAddress (${res.address})`
    );
    expect(fs.readFileSync(checkpointFile, "utf8")).to.equal(rawBefore);
  });

  it("19. Blocks FORCE_REDEPLOY when checkpoint or mempool contains a PENDING transaction", async function () {
    const dir = makeTempDir("force-pending");
    const contractsDeployFile = path.join(dir, "contractsDeployment.json");
    const checkpointFile = path.join(dir, "deployment-checkpoint.json");
    const wallet = await createFundedLocalWallet();
    const network = await ethers.provider.getNetwork();
    const Factory = await ethers.getContractFactory("TenderManagement", wallet);

    fs.writeFileSync(
      contractsDeployFile,
      JSON.stringify({ contracts: { TenderManagement: { address: "0x1111111111111111111111111111111111111111" } } }),
      "utf8"
    );

    await ethers.provider.send("evm_setAutomine", [false]);
    try {
      await expectRejectsWith(
        () =>
          executeRecoverableTransaction(
            {
              provider: ethers.provider,
              signer: wallet,
              signerAddress: wallet.address,
              chainId: network.chainId,
              checkpointFile,
              checkpoint: {},
              confirmationsToWait: 1,
              isLocal: false,
              persistCheckpoints: true,
              receiptTimeoutMs: 100,
            },
            {
              key: "TenderManagement",
              kind: "DEPLOY",
              description: "Deploy TenderManagement",
              buildTxRequest: () => Factory.getDeployTransaction(wallet.address),
            }
          ),
        "still PENDING"
      );

      const cpBefore = loadCheckpointStrict(checkpointFile);
      const preservedRawSignedTx = cpBefore.TenderManagement.rawSignedTx;
      expect(cpBefore.TenderManagement.state).to.equal("PENDING");
      expect(preservedRawSignedTx).to.be.a("string").and.not.be.empty;

      await expectRejectsWith(
        () =>
          prepareDeploymentTarget({
            isLocal: false,
            contractsDeployDir: dir,
            contractsDeployFile,
            checkpointFile,
            forceRedeploy: true,
            provider: ethers.provider,
            signerAddress: wallet.address,
          }),
        "FORCE_REDEPLOY ABORTED"
      );

      // Checkpoint, active rawSignedTx, and contractsDeployment.json remain completely intact; no backups created
      expect(fs.existsSync(checkpointFile)).to.equal(true);
      expect(loadCheckpointStrict(checkpointFile).TenderManagement.rawSignedTx).to.equal(preservedRawSignedTx);
      expect(fs.readdirSync(dir).some((f) => f.includes(".backup."))).to.equal(false);
    } finally {
      await ethers.provider.send("evm_mine", []);
      await ethers.provider.send("evm_setAutomine", [true]);
    }
  });

  it("20. Blocks FORCE_REDEPLOY when checkpoint contains an UNKNOWN (or PREPARED/BROADCAST) transaction", async function () {
    const dir = makeTempDir("force-unknown");
    const contractsDeployFile = path.join(dir, "contractsDeployment.json");
    const checkpointFile = path.join(dir, "deployment-checkpoint.json");
    const wallet = await createFundedLocalWallet();
    const network = await ethers.provider.getNetwork();

    fs.writeFileSync(
      contractsDeployFile,
      JSON.stringify({ contracts: { TenderManagement: { address: "0x1111111111111111111111111111111111111111" } } }),
      "utf8"
    );

    const signed = await wallet.signTransaction({
      type: 2,
      to: null,
      data: "0x60006000",
      value: 0n,
      nonce: 0,
      chainId: network.chainId,
      gasLimit: 200000n,
      maxFeePerGas: ethers.parseUnits("2", "gwei"),
      maxPriorityFeePerGas: ethers.parseUnits("1", "gwei"),
    });

    for (const badState of ["UNKNOWN", "PREPARED", "BROADCAST"] as const) {
      saveCheckpointAtomic(checkpointFile, {
        TenderManagement: {
          key: "TenderManagement",
          kind: "DEPLOY",
          state: badState,
          txHash: ethers.keccak256(signed),
          rawSignedTx: signed,
          nonce: 0,
          chainId: network.chainId.toString(),
          to: null,
          predictedAddress: ethers.getCreateAddress({ from: wallet.address, nonce: 0 }),
          confirmed: false,
          updatedAt: new Date().toISOString(),
        },
      });

      await expectRejectsWith(
        () =>
          prepareDeploymentTarget({
            isLocal: false,
            contractsDeployDir: dir,
            contractsDeployFile,
            checkpointFile,
            forceRedeploy: true,
            provider: ethers.provider,
            signerAddress: wallet.address,
          }),
        `unresolved state '${badState}'`
      );
      expect(fs.existsSync(checkpointFile)).to.equal(true);
      expect(loadCheckpointStrict(checkpointFile).TenderManagement.rawSignedTx).to.equal(signed);
      expect(fs.readdirSync(dir).some((f) => f.includes(".backup."))).to.equal(false);
    }
  });

  it("21. Permits FORCE_REDEPLOY when all transactions are CONFIRMED and preserves confirmed addresses & history in backup", async function () {
    const dir = makeTempDir("force-confirmed-only");
    const contractsDeployFile = path.join(dir, "contractsDeployment.json");
    const checkpointFile = path.join(dir, "deployment-checkpoint.json");
    const wallet = await createFundedLocalWallet();
    const network = await ethers.provider.getNetwork();
    const tmFactory = await ethers.getContractFactory("TenderManagement", wallet);
    const bsFactory = await ethers.getContractFactory("BiddingSystem", wallet);

    const ctx: RecoveryContext = {
      provider: ethers.provider,
      signer: wallet,
      signerAddress: wallet.address,
      chainId: network.chainId,
      checkpointFile,
      checkpoint: {},
      confirmationsToWait: 1,
      isLocal: false,
      persistCheckpoints: true,
    };
    const tm = await executeRecoverableTransaction(ctx, {
      key: "TenderManagement",
      kind: "DEPLOY",
      description: "Deploy TenderManagement",
      buildTxRequest: () => tmFactory.getDeployTransaction(wallet.address),
    });
    const bs = await executeRecoverableTransaction(ctx, {
      key: "BiddingSystem",
      kind: "DEPLOY",
      description: "Deploy BiddingSystem",
      buildTxRequest: () => bsFactory.getDeployTransaction(wallet.address),
    });

    // Attach prior revertedHistory to verify it survives FORCE_REDEPLOY archival
    const cp = loadCheckpointStrict(checkpointFile);
    cp.BiddingSystem.revertedHistory = [
      {
        txHash: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        nonce: 1,
        blockNumber: 10,
        gasUsed: "50000",
        recordedAt: new Date().toISOString(),
      },
    ];
    saveCheckpointAtomic(checkpointFile, cp);

    fs.writeFileSync(
      contractsDeployFile,
      JSON.stringify({
        contracts: {
          TenderManagement: { address: tm.address, deployTxHash: tm.txHash },
          BiddingSystem: { address: bs.address, deployTxHash: bs.txHash },
        },
      }),
      "utf8"
    );

    const prep = await prepareDeploymentTarget({
      isLocal: false,
      contractsDeployDir: dir,
      contractsDeployFile,
      checkpointFile,
      forceRedeploy: true,
      provider: ethers.provider,
      signerAddress: wallet.address,
    });

    expect(prep.checkpoint).to.deep.equal({});
    expect(fs.existsSync(checkpointFile)).to.equal(false);
    expect(fs.existsSync(prep.backupDeployFile!)).to.equal(true);
    expect(fs.existsSync(prep.backupCheckpointFile!)).to.equal(true);
    const archivedCp = loadCheckpointStrict(prep.backupCheckpointFile!);
    expect(archivedCp.TenderManagement.address).to.equal(tm.address);
    expect(archivedCp.BiddingSystem.address).to.equal(bs.address);
    expect(archivedCp.BiddingSystem.revertedHistory).to.have.lengthOf(1);
    const archivedDeploy = JSON.parse(fs.readFileSync(prep.backupDeployFile!, "utf8"));
    expect(archivedDeploy.contracts.TenderManagement.address).to.equal(tm.address);
  });

  it("22. Syncs parent directory after rename and cleans up temp files on failure without corrupting valid checkpoint", async function () {
    const dir = makeTempDir("atomic-durability");
    const checkpointFile = path.join(dir, "deployment-checkpoint.json");
    const initialCp = {
      TenderManagement: {
        key: "TenderManagement",
        kind: "DEPLOY" as const,
        state: "CONFIRMED" as const,
        txHash: "0x1111111111111111111111111111111111111111111111111111111111111111",
        nonce: 0,
        chainId: "31337",
        address: "0x2222222222222222222222222222222222222222",
        confirmed: true,
        updatedAt: new Date().toISOString(),
      },
    };
    saveCheckpointAtomic(checkpointFile, initialCp);
    const validRawBefore = fs.readFileSync(checkpointFile, "utf8");
    expect(fs.statSync(checkpointFile).mode & 0o777).to.equal(0o600);

    // Track fsync calls on both temp file and parent directory descriptor
    const syncedPaths: string[] = [];
    const fdToPath = new Map<number, string>();
    saveCheckpointAtomic(
      checkpointFile,
      initialCp,
      {
        openSync: ((p: fs.PathLike, flags: fs.OpenMode, mode?: fs.Mode) => {
          const fd = fs.openSync(p, flags, mode);
          fdToPath.set(fd, String(p));
          return fd;
        }) as typeof fs.openSync,
        fsyncSync: ((fd: number) => {
          syncedPaths.push(fdToPath.get(fd) || "unknown");
          return fs.fsyncSync(fd);
        }) as typeof fs.fsyncSync,
        closeSync: ((fd: number) => {
          fdToPath.delete(fd);
          return fs.closeSync(fd);
        }) as typeof fs.closeSync,
      }
    );
    expect(syncedPaths.some((p) => p.endsWith(".tmp"))).to.equal(true);
    expect(syncedPaths.includes(dir)).to.equal(true);

    // Simulated failure mid-write: must throw, clean up .tmp file, and keep original valid checkpoint intact
    expect(() =>
      saveCheckpointAtomic(
        checkpointFile,
        {
          ...initialCp,
          BiddingSystem: { ...initialCp.TenderManagement, key: "BiddingSystem", nonce: 1 },
        },
        {
          writeSync: (() => {
            throw new Error("ENOSPC_SIMULATED_WRITE_ERROR");
          }) as typeof fs.writeSync,
        }
      )
    ).to.throw("ENOSPC_SIMULATED_WRITE_ERROR");
    expect(fs.readFileSync(checkpointFile, "utf8")).to.equal(validRawBefore);
    expect(fs.readdirSync(dir).filter((f) => f.endsWith(".tmp"))).to.have.lengthOf(0);

    // Simulated failure on renameSync: must throw, clean up .tmp file, and keep original valid checkpoint intact
    expect(() =>
      saveCheckpointAtomic(
        checkpointFile,
        {
          ...initialCp,
          BiddingSystem: { ...initialCp.TenderManagement, key: "BiddingSystem", nonce: 1 },
        },
        {
          renameSync: (() => {
            throw new Error("EIO_SIMULATED_RENAME_ERROR");
          }) as typeof fs.renameSync,
        }
      )
    ).to.throw("EIO_SIMULATED_RENAME_ERROR");
    expect(fs.readFileSync(checkpointFile, "utf8")).to.equal(validRawBefore);
    expect(fs.readdirSync(dir).filter((f) => f.endsWith(".tmp"))).to.have.lengthOf(0);
    expect(fs.statSync(checkpointFile).mode & 0o777).to.equal(0o600);
  });
});
