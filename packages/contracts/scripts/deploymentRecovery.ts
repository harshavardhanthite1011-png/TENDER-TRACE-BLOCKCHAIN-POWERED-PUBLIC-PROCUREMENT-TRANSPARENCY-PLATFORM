import { ethers } from "hardhat";
import type {
  Provider,
  Signer,
  Transaction,
  TransactionReceipt,
  TransactionRequest,
  TransactionResponse,
} from "ethers";
import * as fs from "fs";
import * as path from "path";
import { executeWithRetry } from "./rpcUtils";

export type DeploymentTxState =
  | "PREPARED"
  | "BROADCAST"
  | "PENDING"
  | "CONFIRMED"
  | "REVERTED"
  | "UNKNOWN";

export interface RevertedTxRecord {
  txHash: string;
  nonce: number;
  blockNumber: number | null;
  gasUsed: string | null;
  recordedAt: string;
}

export interface StepCheckpoint {
  key: string;
  kind: "DEPLOY" | "STEP";
  state: DeploymentTxState;
  txHash?: string;
  /**
   * Sensitive signed transaction payload kept ONLY while PREPARED/BROADCAST/PENDING
   * so exact re-broadcast is possible without changing nonce/params. Scrubbed on terminal states.
   */
  rawSignedTx?: string;
  nonce?: number;
  chainId?: string;
  to?: string | null;
  predictedAddress?: string | null;
  address?: string | null;
  blockNumber?: number | null;
  gasUsed?: string | null;
  confirmed?: boolean;
  updatedAt: string;
  revertedHistory?: RevertedTxRecord[];
}

export type DeploymentCheckpoint = Record<string, StepCheckpoint>;

export interface RecoveryLogger {
  log: (msg: string) => void;
  warn: (msg: string) => void;
}

export interface RecoveryContext {
  provider: Provider;
  signer: Signer;
  signerAddress: string;
  chainId: bigint;
  checkpointFile: string;
  checkpoint: DeploymentCheckpoint;
  confirmationsToWait: number;
  isLocal: boolean;
  persistCheckpoints: boolean;
  receiptTimeoutMs?: number;
  logger?: RecoveryLogger;
}

const SENSITIVE_PATTERNS_NOTE = "[REDACTED_SIGNED_TX]";

function isNotImplementedError(err: unknown): boolean {
  const e = err as { name?: unknown; code?: unknown; message?: unknown } | null;
  const name = String(e?.name || "");
  const code = String(e?.code || "");
  const msg = String(e?.message || "").toLowerCase();
  return (
    name === "NotImplementedError" ||
    code === "NOT_IMPLEMENTED" ||
    msg.includes("not implemented") ||
    msg.includes("notimplementederror")
  );
}

/**
 * Strips any rawSignedTx field before rendering checkpoint objects for diagnostics.
 */
export function sanitizeCheckpointForLog(entry: StepCheckpoint): Omit<StepCheckpoint, "rawSignedTx"> & { hasRawSignedTx: boolean } {
  const { rawSignedTx, ...rest } = entry;
  return {
    ...rest,
    hasRawSignedTx: Boolean(rawSignedTx),
  };
}

/**
 * Loads and strictly validates deployment checkpoint JSON.
 * Never swallows parse errors into `{}` — corrupted files abort loudly to prevent duplicate deploys.
 */
export function loadCheckpointStrict(checkpointFile: string): DeploymentCheckpoint {
  if (!fs.existsSync(checkpointFile)) {
    return {};
  }
  const raw = fs.readFileSync(checkpointFile, "utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err: any) {
    throw new Error(
      `FATAL CHECKPOINT ERROR: Malformed or corrupted checkpoint JSON at ${checkpointFile} (${err.message}). ` +
      `Refusing to replace corrupted state with empty object.`
    );
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(
      `FATAL CHECKPOINT ERROR: Checkpoint at ${checkpointFile} must be a JSON object. Refusing to continue.`
    );
  }
  return parsed as DeploymentCheckpoint;
}

export interface AtomicFsOps {
  existsSync: typeof fs.existsSync;
  mkdirSync: typeof fs.mkdirSync;
  openSync: typeof fs.openSync;
  writeSync: typeof fs.writeSync;
  fchmodSync: typeof fs.fchmodSync;
  fsyncSync: typeof fs.fsyncSync;
  closeSync: typeof fs.closeSync;
  renameSync: typeof fs.renameSync;
  chmodSync: typeof fs.chmodSync;
  unlinkSync: typeof fs.unlinkSync;
}

const DEFAULT_ATOMIC_FS_OPS: AtomicFsOps = {
  existsSync: fs.existsSync,
  mkdirSync: fs.mkdirSync,
  openSync: fs.openSync,
  writeSync: fs.writeSync,
  fchmodSync: fs.fchmodSync,
  fsyncSync: fs.fsyncSync,
  closeSync: fs.closeSync,
  renameSync: fs.renameSync,
  chmodSync: fs.chmodSync,
  unlinkSync: fs.unlinkSync,
};

function syncParentDirectory(dir: string, fsOps: AtomicFsOps): void {
  let dirFd: number | undefined;
  try {
    dirFd = fsOps.openSync(dir, "r");
    fsOps.fsyncSync(dirFd);
  } catch (err: any) {
    const code = String(err?.code || "");
    // Tolerate platforms/filesystems that reject directory fd open/fsync while surfacing real I/O errors
    if (code !== "EISDIR" && code !== "EINVAL" && code !== "EPERM" && code !== "ENOTSUP" && code !== "EBADF") {
      throw err;
    }
  } finally {
    if (dirFd !== undefined) {
      try {
        fsOps.closeSync(dirFd);
      } catch {
        // Ignore close cleanup failure
      }
    }
  }
}

function safeUnlinkTemp(tmpFile: string, fsOps: AtomicFsOps): void {
  try {
    if (fsOps.existsSync(tmpFile)) {
      fsOps.unlinkSync(tmpFile);
    }
  } catch {
    // Best-effort cleanup of orphaned temp file
  }
}

function writeFileAtomicWithMode(
  targetFile: string,
  payload: string,
  customFsOps: Partial<AtomicFsOps> = {}
): void {
  const fsOps: AtomicFsOps = { ...DEFAULT_ATOMIC_FS_OPS, ...customFsOps };
  const dir = path.dirname(targetFile);
  if (!fsOps.existsSync(dir)) {
    fsOps.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  const tmpFile = `${targetFile}.${process.pid}.${Date.now()}.${Math.floor(Math.random() * 100000)}.tmp`;
  let fd: number | undefined;
  try {
    fd = fsOps.openSync(tmpFile, "w", 0o600);
    fsOps.writeSync(fd, payload, 0, "utf8");
    fsOps.fchmodSync(fd, 0o600);
    fsOps.fsyncSync(fd);
    fsOps.closeSync(fd);
    fd = undefined;

    fsOps.renameSync(tmpFile, targetFile);
    fsOps.chmodSync(targetFile, 0o600);
    syncParentDirectory(dir, fsOps);
  } catch (err) {
    if (fd !== undefined) {
      try {
        fsOps.closeSync(fd);
      } catch {
        // Ignore close error on unwind
      }
    }
    safeUnlinkTemp(tmpFile, fsOps);
    throw err;
  }
}

/**
 * Durably and atomically writes checkpoint JSON with owner-only permissions (0o600),
 * flushing both temporary file contents and parent directory entry to disk,
 * and safely cleaning up orphaned temp files on failure.
 */
export function saveCheckpointAtomic(
  checkpointFile: string,
  checkpoint: DeploymentCheckpoint,
  fsOps?: Partial<AtomicFsOps>
): void {
  const payload = JSON.stringify(checkpoint, null, 2);
  writeFileAtomicWithMode(checkpointFile, payload, fsOps);
}

const VALID_CHECKPOINT_STATES = new Set<DeploymentTxState>([
  "PREPARED",
  "BROADCAST",
  "PENDING",
  "CONFIRMED",
  "REVERTED",
  "UNKNOWN",
]);

function normalizeAddrOrNull(addr: string | null | undefined): string | null {
  if (addr === null || addr === undefined || addr === "") return null;
  if (!ethers.isAddress(addr)) return String(addr).toLowerCase();
  return ethers.getAddress(addr).toLowerCase();
}

function assertTxReceiptIntegrity(params: {
  key: string;
  kind: "DEPLOY" | "STEP";
  txHash: string;
  signerAddress: string;
  expectedTo: string | null;
  predictedAddress: string | null;
  receipt: TransactionReceipt;
}): void {
  const { key, kind, txHash, signerAddress, expectedTo, predictedAddress, receipt } = params;
  if (!receipt.hash || receipt.hash.toLowerCase() !== txHash.toLowerCase()) {
    throw new Error(
      `FATAL CHECKPOINT INTEGRITY ERROR: Receipt hash (${receipt.hash}) does not match checkpoint txHash (${txHash}) for '${key}'.`
    );
  }
  if (receipt.from && receipt.from.toLowerCase() !== signerAddress.toLowerCase()) {
    throw new Error(
      `FATAL CHECKPOINT INTEGRITY ERROR: Receipt sender (${receipt.from}) does not match deployer (${signerAddress}) for '${key}'.`
    );
  }
  const receiptTo = normalizeAddrOrNull(receipt.to);
  const targetTo = normalizeAddrOrNull(expectedTo);
  if (kind === "DEPLOY") {
    if (receiptTo !== null) {
      throw new Error(
        `FATAL CHECKPOINT INTEGRITY ERROR: Deployment receipt for '${key}' has unexpected destination '${receipt.to}'.`
      );
    }
    if (receipt.status === 1) {
      if (!receipt.contractAddress || !ethers.isAddress(receipt.contractAddress) || receipt.contractAddress === ethers.ZeroAddress) {
        throw new Error(
          `FATAL CHECKPOINT INTEGRITY ERROR: Confirmed deployment receipt for '${key}' is missing a valid contractAddress.`
        );
      }
      if (!predictedAddress || receipt.contractAddress.toLowerCase() !== predictedAddress.toLowerCase()) {
        throw new Error(
          `FATAL CHECKPOINT INTEGRITY ERROR: Receipt contractAddress (${receipt.contractAddress}) does not match predictedAddress (${predictedAddress}) for '${key}'.`
        );
      }
    }
  } else if (receipt.to !== undefined && targetTo && receiptTo !== targetTo) {
    throw new Error(
      `FATAL CHECKPOINT INTEGRITY ERROR: Step receipt destination (${receipt.to}) does not match expected target (${expectedTo}) for '${key}'.`
    );
  }
}

function assertCheckpointEntryIntegrity(params: {
  ctx: RecoveryContext;
  key: string;
  kind: "DEPLOY" | "STEP";
  entry: StepCheckpoint;
  expectedTo: string | null;
}): void {
  const { ctx, key, kind, entry, expectedTo } = params;
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    throw new Error(`FATAL CHECKPOINT INTEGRITY ERROR: Malformed checkpoint entry for '${key}'.`);
  }
  if (entry.key !== key) {
    throw new Error(
      `FATAL CHECKPOINT INTEGRITY ERROR: Checkpoint key mismatch (expected='${key}', actual='${entry.key}').`
    );
  }
  if (entry.kind !== kind) {
    throw new Error(
      `FATAL CHECKPOINT INTEGRITY ERROR: Checkpoint kind mismatch for '${key}' (expected='${kind}', actual='${entry.kind}').`
    );
  }
  if (!VALID_CHECKPOINT_STATES.has(entry.state)) {
    throw new Error(
      `FATAL CHECKPOINT INTEGRITY ERROR: Invalid checkpoint state '${String(entry.state)}' for '${key}'.`
    );
  }
  if (!entry.chainId || entry.chainId !== ctx.chainId.toString()) {
    throw new Error(
      `FATAL CHECKPOINT INTEGRITY ERROR: Checkpoint chain ID mismatch for '${key}' (checkpoint='${entry.chainId ?? "missing"}', network='${ctx.chainId.toString()}').`
    );
  }
  if (!entry.txHash || !/^0x[0-9a-fA-F]{64}$/.test(entry.txHash)) {
    throw new Error(
      `FATAL CHECKPOINT INTEGRITY ERROR: Missing or malformed txHash '${String(entry.txHash)}' for '${key}'.`
    );
  }
  if (typeof entry.nonce !== "number" || !Number.isInteger(entry.nonce) || entry.nonce < 0) {
    throw new Error(
      `FATAL CHECKPOINT INTEGRITY ERROR: Missing or invalid nonce '${String(entry.nonce)}' for '${key}'.`
    );
  }

  const expectedCreateAddr = kind === "DEPLOY"
    ? ethers.getCreateAddress({ from: ctx.signerAddress, nonce: entry.nonce })
    : null;

  if (kind === "DEPLOY") {
    if (normalizeAddrOrNull(entry.to) !== null) {
      throw new Error(
        `FATAL CHECKPOINT INTEGRITY ERROR: DEPLOY entry '${key}' has non-null destination '${entry.to}'.`
      );
    }
    if (!entry.predictedAddress || !ethers.isAddress(entry.predictedAddress) || entry.predictedAddress === ethers.ZeroAddress) {
      throw new Error(
        `FATAL CHECKPOINT INTEGRITY ERROR: DEPLOY entry '${key}' is missing a valid predictedAddress.`
      );
    }
    if (entry.predictedAddress.toLowerCase() !== expectedCreateAddr!.toLowerCase()) {
      throw new Error(
        `FATAL CHECKPOINT INTEGRITY ERROR: Predicted CREATE address mismatch for '${key}' ` +
        `(checkpoint=${entry.predictedAddress}, expected=${expectedCreateAddr} from deployer=${ctx.signerAddress} nonce=${entry.nonce}).`
      );
    }
    if (entry.state === "CONFIRMED" && entry.address && entry.address.toLowerCase() !== entry.predictedAddress.toLowerCase()) {
      throw new Error(
        `FATAL CHECKPOINT INTEGRITY ERROR: Confirmed address (${entry.address}) conflicts with predictedAddress (${entry.predictedAddress}) for '${key}'.`
      );
    }
  } else {
    if (entry.predictedAddress !== undefined && entry.predictedAddress !== null) {
      throw new Error(
        `FATAL CHECKPOINT INTEGRITY ERROR: STEP entry '${key}' must not specify predictedAddress.`
      );
    }
    if (!entry.to || !ethers.isAddress(entry.to) || entry.to === ethers.ZeroAddress) {
      throw new Error(
        `FATAL CHECKPOINT INTEGRITY ERROR: STEP entry '${key}' is missing a valid target destination address.`
      );
    }
    if (expectedTo && entry.to.toLowerCase() !== expectedTo.toLowerCase()) {
      throw new Error(
        `FATAL CHECKPOINT INTEGRITY ERROR: Destination mismatch for '${key}' (checkpoint=${entry.to}, expected=${expectedTo}).`
      );
    }
  }

  if (entry.rawSignedTx !== undefined) {
    if (
      typeof entry.rawSignedTx !== "string" ||
      entry.rawSignedTx === SENSITIVE_PATTERNS_NOTE ||
      !/^0x[0-9a-fA-F]+$/.test(entry.rawSignedTx)
    ) {
      throw new Error(
        `FATAL CHECKPOINT INTEGRITY ERROR: Malformed rawSignedTx payload for '${key}'.`
      );
    }

    const hashedRaw = ethers.keccak256(entry.rawSignedTx);
    if (hashedRaw.toLowerCase() !== entry.txHash.toLowerCase()) {
      throw new Error(
        `FATAL CHECKPOINT INTEGRITY ERROR: keccak256(rawSignedTx) (${hashedRaw}) does not match txHash (${entry.txHash}) for '${key}'.`
      );
    }

    let parsedTx: Transaction;
    try {
      parsedTx = ethers.Transaction.from(entry.rawSignedTx);
    } catch (parseErr: any) {
      throw new Error(
        `FATAL CHECKPOINT INTEGRITY ERROR: Unable to decode rawSignedTx for '${key}': ${parseErr?.message || parseErr}`
      );
    }

    if (!parsedTx.hash || parsedTx.hash.toLowerCase() !== entry.txHash.toLowerCase()) {
      throw new Error(
        `FATAL CHECKPOINT INTEGRITY ERROR: Decoded tx hash mismatch for '${key}'.`
      );
    }
    if (!parsedTx.from || parsedTx.from.toLowerCase() !== ctx.signerAddress.toLowerCase()) {
      throw new Error(
        `FATAL CHECKPOINT INTEGRITY ERROR: Recovered signer (${parsedTx.from ?? "unknown"}) does not match configured deployer (${ctx.signerAddress}) for '${key}'.`
      );
    }
    if (parsedTx.chainId !== ctx.chainId) {
      throw new Error(
        `FATAL CHECKPOINT INTEGRITY ERROR: Signed transaction chainId (${parsedTx.chainId.toString()}) does not match target network (${ctx.chainId.toString()}) for '${key}'.`
      );
    }
    if (parsedTx.nonce !== entry.nonce) {
      throw new Error(
        `FATAL CHECKPOINT INTEGRITY ERROR: Signed transaction nonce (${parsedTx.nonce}) does not match checkpoint nonce (${entry.nonce}) for '${key}'.`
      );
    }
    const signedTo = normalizeAddrOrNull(parsedTx.to);
    const cpTo = normalizeAddrOrNull(entry.to);
    if (signedTo !== cpTo) {
      throw new Error(
        `FATAL CHECKPOINT INTEGRITY ERROR: Signed transaction destination (${parsedTx.to ?? "null"}) does not match checkpoint target (${entry.to ?? "null"}) for '${key}'.`
      );
    }
    if (kind === "STEP" && expectedTo && signedTo !== expectedTo.toLowerCase()) {
      throw new Error(
        `FATAL CHECKPOINT INTEGRITY ERROR: Signed transaction destination (${parsedTx.to ?? "null"}) does not match expected operation target (${expectedTo}) for '${key}'.`
      );
    }
    if (kind === "DEPLOY") {
      const signedCreateAddr = ethers.getCreateAddress({ from: parsedTx.from, nonce: parsedTx.nonce });
      if (signedCreateAddr.toLowerCase() !== entry.predictedAddress!.toLowerCase()) {
        throw new Error(
          `FATAL CHECKPOINT INTEGRITY ERROR: Derived CREATE address (${signedCreateAddr}) from signed transaction does not match predictedAddress (${entry.predictedAddress}) for '${key}'.`
        );
      }
    }
  }
}

/**
 * Prepares deployment target with strict overwrite protection, unresolved transaction guards,
 * and isolated FORCE_REDEPLOY backups.
 * Never deletes or redacts the sole recoverable copy of any unresolved transaction.
 */
export async function prepareDeploymentTarget(params: {
  isLocal: boolean;
  contractsDeployDir: string;
  contractsDeployFile: string;
  checkpointFile: string;
  forceRedeploy: boolean;
  provider?: Provider;
  signerAddress?: string;
}): Promise<{ checkpoint: DeploymentCheckpoint; backupDeployFile?: string; backupCheckpointFile?: string }> {
  const {
    isLocal,
    contractsDeployDir,
    contractsDeployFile,
    checkpointFile,
    forceRedeploy,
    provider,
    signerAddress,
  } = params;

  if (!fs.existsSync(contractsDeployDir)) {
    fs.mkdirSync(contractsDeployDir, { recursive: true });
  }

  let backupDeployFile: string | undefined;
  let backupCheckpointFile: string | undefined;
  let existingDeployRaw: string | null = null;

  if (!isLocal && fs.existsSync(contractsDeployFile)) {
    existingDeployRaw = fs.readFileSync(contractsDeployFile, "utf8");
    const existingData = JSON.parse(existingDeployRaw);
    const hasExistingContracts = Boolean(
      existingData?.contracts?.TenderManagement?.address ||
      existingData?.contracts?.BiddingSystem?.address ||
      existingData?.contracts?.MilestoneManagement?.address ||
      existingData?.contracts?.FundManagement?.address
    );

    if (hasExistingContracts && !forceRedeploy) {
      throw new Error(
        `Safety Abort: Existing deployment found at ${contractsDeployFile}. ` +
        `Set FORCE_REDEPLOY=true explicitly if you intend to deploy fresh instances (all existing records and checkpoints will be backed up cleanly).`
      );
    }
  }

  if (!isLocal && forceRedeploy) {
    let priorCheckpoint: DeploymentCheckpoint | null = null;
    if (fs.existsSync(checkpointFile)) {
      priorCheckpoint = loadCheckpointStrict(checkpointFile);

      // Guard: Inspect every checkpoint entry before creating backups or clearing active state
      for (const [entryKey, entry] of Object.entries(priorCheckpoint)) {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
          throw new Error(
            `FORCE_REDEPLOY ABORTED: Malformed checkpoint entry '${entryKey}' in ${checkpointFile}.`
          );
        }

        const isUnresolvedState =
          entry.state === "PREPARED" ||
          entry.state === "BROADCAST" ||
          entry.state === "PENDING" ||
          entry.state === "UNKNOWN" ||
          !VALID_CHECKPOINT_STATES.has(entry.state);

        if (isUnresolvedState) {
          let onChainNote = "outcome unresolved";
          if (provider && entry.txHash && /^0x[0-9a-fA-F]{64}$/.test(entry.txHash)) {
            const [rc, pendingTx] = await Promise.all([
              executeWithRetry(() => provider.getTransactionReceipt(entry.txHash!), {
                operationName: `Inspect receipt for ${entryKey}`,
              }),
              executeWithRetry(() => provider.getTransaction(entry.txHash!), {
                operationName: `Inspect mempool tx for ${entryKey}`,
              }),
            ]);
            if (pendingTx && !rc) {
              onChainNote = "transaction still PENDING in mempool";
            } else if (rc) {
              onChainNote = `transaction mined at block ${rc.blockNumber} with status=${rc.status} — resume normal deploy to reconcile before FORCE_REDEPLOY`;
            } else {
              onChainNote = "no confirmed receipt found";
            }
          }
          throw new Error(
            `FORCE_REDEPLOY ABORTED: Checkpoint entry '${entryKey}' is in unresolved state '${entry.state}' ` +
            `(txHash=${entry.txHash ?? "none"}; ${onChainNote}). Refusing to discard active/unresolved recovery state.`
          );
        }

        if (entry.state === "REVERTED") {
          if (provider) {
            if (!entry.txHash || !/^0x[0-9a-fA-F]{64}$/.test(entry.txHash)) {
              throw new Error(
                `FORCE_REDEPLOY ABORTED: REVERTED entry '${entryKey}' lacks a valid txHash to verify failure on-chain.`
              );
            }
            const revRc = await executeWithRetry(() => provider.getTransactionReceipt(entry.txHash!), {
              operationName: `Verify reverted receipt for ${entryKey}`,
            });
            if (!revRc || revRc.status !== 0) {
              throw new Error(
                `FORCE_REDEPLOY ABORTED: REVERTED entry '${entryKey}' (${entry.txHash}) could not be verified with status=0 on-chain.`
              );
            }
          }
        } else if (entry.state === "CONFIRMED" && entry.kind === "DEPLOY" && provider && entry.address) {
          const code = await executeWithRetry(() => provider.getCode(entry.address!), {
            operationName: `Verify confirmed bytecode for ${entryKey}`,
          });
          if (!code || code === "0x") {
            throw new Error(
              `FORCE_REDEPLOY ABORTED: CONFIRMED deployment '${entryKey}' at ${entry.address} has empty bytecode on-chain.`
            );
          }
        }
      }
    }

    if (provider && signerAddress) {
      const [latestNonce, pendingNonce] = await Promise.all([
        executeWithRetry(() => provider.getTransactionCount(signerAddress, "latest"), {
          operationName: "Preflight FORCE_REDEPLOY latest nonce",
        }),
        executeWithRetry(() => provider.getTransactionCount(signerAddress, "pending"), {
          operationName: "Preflight FORCE_REDEPLOY pending nonce",
        }),
      ]);
      if (pendingNonce > latestNonce) {
        throw new Error(
          `FORCE_REDEPLOY ABORTED: Pending mempool transaction(s) detected for deployer ${signerAddress} ` +
          `(latestNonce=${latestNonce}, pendingNonce=${pendingNonce}). Wait for settlement before FORCE_REDEPLOY.`
        );
      }
    }

    const ts = Date.now();
    if (existingDeployRaw !== null) {
      backupDeployFile = path.join(contractsDeployDir, `contractsDeployment.backup.${ts}.json`);
      writeFileAtomicWithMode(backupDeployFile, existingDeployRaw);
    }

    if (priorCheckpoint !== null) {
      const backupCheckpoint: DeploymentCheckpoint = {};
      for (const [k, entry] of Object.entries(priorCheckpoint)) {
        backupCheckpoint[k] = { ...entry };
        if (backupCheckpoint[k].rawSignedTx) {
          backupCheckpoint[k].rawSignedTx = SENSITIVE_PATTERNS_NOTE;
        }
      }
      backupCheckpointFile = path.join(contractsDeployDir, `deployment-checkpoint.backup.${ts}.json`);
      saveCheckpointAtomic(backupCheckpointFile, backupCheckpoint);
      fs.unlinkSync(checkpointFile);
    }
    return { checkpoint: {}, backupDeployFile, backupCheckpointFile };
  }

  const checkpoint = isLocal ? {} : loadCheckpointStrict(checkpointFile);
  return { checkpoint, backupDeployFile, backupCheckpointFile };
}

function persistIfEnabled(ctx: RecoveryContext): void {
  if (ctx.persistCheckpoints) {
    saveCheckpointAtomic(ctx.checkpointFile, ctx.checkpoint);
  }
}

function recordRevertIntoEntry(
  entry: StepCheckpoint,
  receipt: TransactionReceipt
): void {
  const history = Array.isArray(entry.revertedHistory) ? [...entry.revertedHistory] : [];
  const txHash = receipt.hash || entry.txHash || "";
  if (txHash && !history.some((h) => h.txHash.toLowerCase() === txHash.toLowerCase())) {
    history.push({
      txHash,
      nonce: entry.nonce ?? -1,
      blockNumber: receipt.blockNumber ?? null,
      gasUsed: receipt.gasUsed ? receipt.gasUsed.toString() : null,
      recordedAt: new Date().toISOString(),
    });
  }
  entry.state = "REVERTED";
  entry.confirmed = false;
  entry.blockNumber = receipt.blockNumber ?? null;
  entry.gasUsed = receipt.gasUsed ? receipt.gasUsed.toString() : null;
  entry.revertedHistory = history;
  delete entry.rawSignedTx;
  entry.updatedAt = new Date().toISOString();
}

export async function waitForReceiptSafely(
  ctx: RecoveryContext,
  entry: StepCheckpoint,
  label: string
): Promise<TransactionReceipt> {
  const logger = ctx.logger || console;
  const txHash = entry.txHash;
  if (!txHash) {
    throw new Error(`Missing transaction hash for '${label}'.`);
  }
  const timeoutMs = ctx.receiptTimeoutMs ?? 120000;
  logger.log(`      Tx Hash:    ${txHash} (Awaiting ${ctx.confirmationsToWait} block confirmation(s)...)`);

  const tryDirectReceipt = async (): Promise<TransactionReceipt | null> => {
    const directReceipt = await executeWithRetry(
      () => ctx.provider.getTransactionReceipt(txHash),
      { operationName: `Lookup receipt for ${label}` }
    );
    if (directReceipt) {
      const latestBlock = await executeWithRetry(
        () => ctx.provider.getBlockNumber(),
        { operationName: `Lookup blockNumber for ${label}` }
      );
      if (latestBlock - directReceipt.blockNumber + 1 >= ctx.confirmationsToWait) {
        return directReceipt;
      }
    }
    return null;
  };

  let receipt = await tryDirectReceipt();

  if (!receipt) {
    try {
      receipt = await ctx.provider.waitForTransaction(txHash, ctx.confirmationsToWait, timeoutMs);
    } catch (waitErr: any) {
      const msg = String(waitErr?.message || "");
      const code = String(waitErr?.code || "");
      if (code === "TIMEOUT" || msg.toLowerCase().includes("timeout")) {
        receipt = null;
      } else if (isNotImplementedError(waitErr)) {
        // HardhatEthersProvider does not implement waitForTransaction; poll deterministically up to timeoutMs
        const deadline = Date.now() + timeoutMs;
        while (!receipt && Date.now() < deadline) {
          receipt = await tryDirectReceipt();
          if (receipt) break;
          await new Promise((r) => setTimeout(r, Math.min(40, Math.max(5, deadline - Date.now()))));
        }
      } else {
        throw waitErr;
      }
    }
  }

  if (!receipt) {
    entry.state = "PENDING";
    entry.updatedAt = new Date().toISOString();
    persistIfEnabled(ctx);
    throw new Error(
      `Transaction ${txHash} for '${label}' is still PENDING (no receipt within ${timeoutMs}ms). ` +
      `Preserving checkpoint without sending a replacement transaction.`
    );
  }

  if (receipt.status === 0) {
    recordRevertIntoEntry(entry, receipt);
    persistIfEnabled(ctx);
    throw new Error(`${label} transaction ${txHash} reverted on-chain in block ${receipt.blockNumber}. State marked REVERTED.`);
  }

  return receipt;
}

/**
 * Marks a confirmed entry cleanly and scrubs sensitive rawSignedTx bytes.
 */
function finalizeConfirmedEntry(
  ctx: RecoveryContext,
  entry: StepCheckpoint,
  receipt: TransactionReceipt | null,
  deployedAddress: string | null
): void {
  entry.state = "CONFIRMED";
  entry.confirmed = true;
  if (deployedAddress) entry.address = deployedAddress;
  if (receipt) {
    entry.blockNumber = receipt.blockNumber ?? entry.blockNumber ?? null;
    entry.gasUsed = receipt.gasUsed ? receipt.gasUsed.toString() : entry.gasUsed ?? null;
  }
  delete entry.rawSignedTx;
  entry.updatedAt = new Date().toISOString();
  persistIfEnabled(ctx);
}

/**
 * Full prepare-sign-persist-broadcast-recover lifecycle for contract deployments
 * and operational wiring/role steps.
 */
export async function executeRecoverableTransaction(
  ctx: RecoveryContext,
  spec: {
    key: string;
    kind: "DEPLOY" | "STEP";
    description: string;
    buildTxRequest: () => Promise<TransactionRequest>;
    expectedTo?: string | null;
    checkAlreadyDone?: () => Promise<boolean>;
    afterPreparePersistHook?: () => void;
    afterBroadcastHook?: () => void;
  }
): Promise<{
  address: string | null;
  txHash: string | null;
  blockNumber: number | null;
  gasUsed: string | null;
  recovered: boolean;
}> {
  const logger = ctx.logger || console;
  const saved = ctx.checkpoint[spec.key];

  // Validate existing checkpoint integrity BEFORE any fast-path, receipt acceptance, or rebroadcast.
  // Never mutate or overwrite an invalid checkpoint.
  let expectedTo: string | null = spec.kind === "DEPLOY" ? null : null;
  if (saved) {
    if (spec.kind === "STEP") {
      if (spec.expectedTo !== undefined) {
        expectedTo = spec.expectedTo ? ethers.getAddress(spec.expectedTo) : null;
      } else {
        const expectedReq = await spec.buildTxRequest();
        expectedTo = expectedReq.to ? ethers.getAddress(String(expectedReq.to)) : null;
      }
    }
    assertCheckpointEntryIntegrity({
      ctx,
      key: spec.key,
      kind: spec.kind,
      entry: saved,
      expectedTo,
    });
  }

  // 1. Fast path: already CONFIRMED
  if (spec.kind === "DEPLOY" && saved?.state === "CONFIRMED" && saved.confirmed && saved.address) {
    const code = await executeWithRetry(
      () => ctx.provider.getCode(saved.address!),
      { operationName: `Verify bytecode for ${spec.key}` }
    );
    if (!code || code === "0x") {
      throw new Error(`Checkpoint integrity failure: ${spec.key} marked CONFIRMED at ${saved.address} but bytecode is empty.`);
    }
    logger.log(`   ♻️  Recovered confirmed ${spec.key} at ${saved.address}`);
    return {
      address: saved.address,
      txHash: saved.txHash ?? null,
      blockNumber: saved.blockNumber ?? null,
      gasUsed: saved.gasUsed ?? null,
      recovered: true,
    };
  }

  if (spec.kind === "STEP" && spec.checkAlreadyDone && (await spec.checkAlreadyDone())) {
    if (saved && saved.state !== "CONFIRMED") {
      saved.state = "CONFIRMED";
      saved.confirmed = true;
      delete saved.rawSignedTx;
      saved.updatedAt = new Date().toISOString();
      persistIfEnabled(ctx);
    }
    logger.log(`   ✓ ${spec.description} (already configured on-chain)`);
    return {
      address: null,
      txHash: saved?.txHash ?? null,
      blockNumber: saved?.blockNumber ?? null,
      gasUsed: saved?.gasUsed ?? null,
      recovered: true,
    };
  }

  // 2. Active non-terminal checkpoint recovery (PREPARED, BROADCAST, PENDING, UNKNOWN)
  if (saved && saved.state !== "CONFIRMED" && saved.state !== "REVERTED") {
    const receipt = await executeWithRetry(
      () => ctx.provider.getTransactionReceipt(saved.txHash!),
      { operationName: `Lookup receipt for ${spec.key}` }
    );

    if (receipt) {
      assertTxReceiptIntegrity({
        key: spec.key,
        kind: spec.kind,
        txHash: saved.txHash!,
        signerAddress: ctx.signerAddress,
        expectedTo,
        predictedAddress: saved.predictedAddress ?? null,
        receipt,
      });

      if (receipt.status === 1) {
        const deployedAddr = spec.kind === "DEPLOY" ? receipt.contractAddress! : null;
        if (spec.kind === "DEPLOY") {
          const code = await ctx.provider.getCode(deployedAddr!);
          if (!code || code === "0x") {
            throw new Error(`Bytecode missing at recovered address ${deployedAddr} for ${spec.key}`);
          }
        }
        finalizeConfirmedEntry(ctx, saved, receipt, deployedAddr);
        logger.log(`   🔄 Recovered confirmed tx ${saved.txHash} for '${spec.description}'`);
        return {
          address: deployedAddr,
          txHash: saved.txHash!,
          blockNumber: receipt.blockNumber,
          gasUsed: receipt.gasUsed.toString(),
          recovered: true,
        };
      } else {
        // Confirmed reverted transaction: record failure & allow explicit retry only after failure verified
        recordRevertIntoEntry(saved, receipt);
        persistIfEnabled(ctx);
        logger.log(`   ⚠️  Verified prior reverted tx ${saved.txHash} for '${spec.description}'; preserving history and retrying cleanly.`);
      }
    } else {
      // Receipt is null: inspect mempool tx and account nonces carefully
      const [existingTx, latestNonce, pendingNonce] = await Promise.all([
        executeWithRetry(() => ctx.provider.getTransaction(saved.txHash!), { operationName: `Lookup tx ${spec.key}` }),
        executeWithRetry(() => ctx.provider.getTransactionCount(ctx.signerAddress, "latest"), { operationName: "Fetch latest nonce" }),
        executeWithRetry(() => ctx.provider.getTransactionCount(ctx.signerAddress, "pending"), { operationName: "Fetch pending nonce" }),
      ]);

      if (existingTx) {
        if (
          !existingTx.from ||
          existingTx.from.toLowerCase() !== ctx.signerAddress.toLowerCase() ||
          existingTx.nonce !== saved.nonce ||
          normalizeAddrOrNull(existingTx.to) !== normalizeAddrOrNull(saved.to) ||
          (existingTx.chainId && existingTx.chainId !== ctx.chainId)
        ) {
          throw new Error(
            `FATAL CHECKPOINT INTEGRITY ERROR: Mempool transaction ${saved.txHash} for '${spec.key}' does not match checkpoint sender/nonce/chain/destination.`
          );
        }
        saved.state = "PENDING";
        saved.updatedAt = new Date().toISOString();
        persistIfEnabled(ctx);
        const confirmedReceipt = await waitForReceiptSafely(ctx, saved, spec.description);
        assertTxReceiptIntegrity({
          key: spec.key,
          kind: spec.kind,
          txHash: saved.txHash!,
          signerAddress: ctx.signerAddress,
          expectedTo,
          predictedAddress: saved.predictedAddress ?? null,
          receipt: confirmedReceipt,
        });
        const deployedAddr = spec.kind === "DEPLOY" ? confirmedReceipt.contractAddress! : null;
        finalizeConfirmedEntry(ctx, saved, confirmedReceipt, deployedAddr);
        return {
          address: deployedAddr,
          txHash: saved.txHash!,
          blockNumber: confirmedReceipt.blockNumber,
          gasUsed: confirmedReceipt.gasUsed.toString(),
          recovered: true,
        };
      }

      // Check deterministic CREATE deployment if nonce already mined
      if (latestNonce > saved.nonce!) {
        if (spec.kind === "DEPLOY" && saved.predictedAddress) {
          const codeAtPredicted = await ctx.provider.getCode(saved.predictedAddress);
          if (codeAtPredicted && codeAtPredicted !== "0x") {
            finalizeConfirmedEntry(ctx, saved, null, saved.predictedAddress);
            logger.log(`   ♻️  Recovered CREATE deployment at predicted address ${saved.predictedAddress} (nonce ${saved.nonce})`);
            return {
              address: saved.predictedAddress,
              txHash: saved.txHash!,
              blockNumber: saved.blockNumber ?? null,
              gasUsed: saved.gasUsed ?? null,
              recovered: true,
            };
          }
        }
        saved.state = "UNKNOWN";
        saved.updatedAt = new Date().toISOString();
        persistIfEnabled(ctx);
        throw new Error(
          `NONCE CONFLICT: Deployer nonce ${saved.nonce} was already consumed (latestNonce=${latestNonce}), ` +
          `but receipt for '${spec.key}' (${saved.txHash}) is missing and outcome cannot be verified. Stopping safely.`
        );
      }

      if (latestNonce < saved.nonce!) {
        saved.state = "UNKNOWN";
        saved.updatedAt = new Date().toISOString();
        persistIfEnabled(ctx);
        throw new Error(
          `NONCE GAP CONFLICT: Checkpoint expects nonce=${saved.nonce} for '${spec.key}', ` +
          `but chain latestNonce=${latestNonce}. Manual investigation required.`
        );
      }

      // Here latestNonce === saved.nonce and receipt === null and tx not returned by getTransaction
      if ((saved.state === "PREPARED" || saved.state === "BROADCAST") && saved.rawSignedTx && pendingNonce === saved.nonce) {
        logger.log(`   🔄 Re-broadcasting exact persisted signed tx ${saved.txHash} for '${spec.description}' (no replacement signed)...`);
        saved.state = "BROADCAST";
        saved.updatedAt = new Date().toISOString();
        persistIfEnabled(ctx);
        try {
          await ctx.provider.broadcastTransaction(saved.rawSignedTx);
        } catch (bErr: any) {
          const msg = (bErr?.message || "").toLowerCase();
          if (!msg.includes("already known") && !msg.includes("nonce too low")) {
            saved.state = "UNKNOWN";
            saved.updatedAt = new Date().toISOString();
            persistIfEnabled(ctx);
            throw bErr;
          }
        }
        if (spec.afterBroadcastHook) spec.afterBroadcastHook();
        const confirmedReceipt = await waitForReceiptSafely(ctx, saved, spec.description);
        assertTxReceiptIntegrity({
          key: spec.key,
          kind: spec.kind,
          txHash: saved.txHash!,
          signerAddress: ctx.signerAddress,
          expectedTo,
          predictedAddress: saved.predictedAddress ?? null,
          receipt: confirmedReceipt,
        });
        const deployedAddr = spec.kind === "DEPLOY" ? confirmedReceipt.contractAddress! : null;
        if (spec.kind === "DEPLOY") {
          const code = await ctx.provider.getCode(deployedAddr!);
          if (!code || code === "0x") {
            throw new Error(`Bytecode missing at deployed address ${deployedAddr} for ${spec.key}`);
          }
        }
        finalizeConfirmedEntry(ctx, saved, confirmedReceipt, deployedAddr);
        return {
          address: deployedAddr,
          txHash: saved.txHash!,
          blockNumber: confirmedReceipt.blockNumber,
          gasUsed: confirmedReceipt.gasUsed.toString(),
          recovered: true,
        };
      }

      // Ambiguous: missing receipt & either no rawSignedTx or pendingNonce > saved.nonce (pending elsewhere)
      saved.state = pendingNonce > saved.nonce! ? "PENDING" : "UNKNOWN";
      saved.updatedAt = new Date().toISOString();
      persistIfEnabled(ctx);
      throw new Error(
        `Uncertain outcome for '${spec.key}' (${saved.txHash}, state=${saved.state}): receipt missing. ` +
        `Refusing automatic replacement transaction.`
      );
    }
  }

  // 3. Reverted entry retry check: confirm prior failure before allowing fresh tx, preserve revertedHistory
  let priorRevertedHistory: RevertedTxRecord[] = saved?.revertedHistory ? [...saved.revertedHistory] : [];
  if (saved?.state === "REVERTED" && saved.txHash) {
    const verifyPrev = await ctx.provider.getTransactionReceipt(saved.txHash);
    if (!verifyPrev) {
      throw new Error(
        `Checkpoint lists '${spec.key}' as REVERTED (${saved.txHash}), but receipt was not returned by RPC. Stopping safely.`
      );
    }
    assertTxReceiptIntegrity({
      key: spec.key,
      kind: spec.kind,
      txHash: saved.txHash,
      signerAddress: ctx.signerAddress,
      expectedTo,
      predictedAddress: saved.predictedAddress ?? null,
      receipt: verifyPrev,
    });
    if (verifyPrev.status === 1) {
      const deployedAddr = spec.kind === "DEPLOY" ? verifyPrev.contractAddress! : null;
      finalizeConfirmedEntry(ctx, saved, verifyPrev, deployedAddr);
      return {
        address: deployedAddr,
        txHash: saved.txHash,
        blockNumber: verifyPrev.blockNumber,
        gasUsed: verifyPrev.gasUsed.toString(),
        recovered: true,
      };
    }
    if (!priorRevertedHistory.some((h) => h.txHash.toLowerCase() === saved.txHash!.toLowerCase())) {
      priorRevertedHistory.push({
        txHash: saved.txHash,
        nonce: saved.nonce ?? -1,
        blockNumber: verifyPrev.blockNumber ?? null,
        gasUsed: verifyPrev.gasUsed ? verifyPrev.gasUsed.toString() : null,
        recordedAt: new Date().toISOString(),
      });
    }
  }

  // 4. PREPARE -> SIGN -> PERSIST -> BROADCAST -> CONFIRM fresh transaction
  const rawTxReq = await spec.buildTxRequest();
  const [latestNonce, pendingNonce, feeData, liveBalance] = await Promise.all([
    executeWithRetry(() => ctx.provider.getTransactionCount(ctx.signerAddress, "latest"), { operationName: "Fetch latest nonce" }),
    executeWithRetry(() => ctx.provider.getTransactionCount(ctx.signerAddress, "pending"), { operationName: "Fetch pending nonce" }),
    executeWithRetry(() => ctx.provider.getFeeData(), { operationName: `Fetch feeData for ${spec.key}` }),
    executeWithRetry(() => ctx.provider.getBalance(ctx.signerAddress), { operationName: `Check balance before ${spec.key}` }),
  ]);

  if (pendingNonce > latestNonce) {
    throw new Error(
      `NONCE CONFLICT GUARD: Pending transaction(s) occupy deployer nonces ${latestNonce}..${pendingNonce - 1}. ` +
      `Resolve pending mempool transactions before preparing '${spec.key}'.`
    );
  }

  const estGas = await executeWithRetry(
    () => ctx.provider.estimateGas({ from: ctx.signerAddress, to: rawTxReq.to, data: rawTxReq.data, value: rawTxReq.value ?? 0n }),
    { operationName: `Estimate gas for ${spec.key}` }
  );
  const gasLimit = BigInt(rawTxReq.gasLimit ?? (estGas * 120n) / 100n);
  const maxFeePerGas = feeData.maxFeePerGas ?? feeData.gasPrice ?? ethers.parseUnits("2", "gwei");
  const maxPriorityFeePerGas = feeData.maxPriorityFeePerGas ?? (maxFeePerGas / 2n);
  const feeRate = maxFeePerGas;
  const estimatedCostWei = gasLimit * feeRate;

  logger.log(
    `   ⛽ Gas limit: ${gasLimit.toString()} (est ${estGas.toString()}) | Max est. cost: ${ethers.formatEther(estimatedCostWei)} ETH | Balance: ${ethers.formatEther(liveBalance)} ETH`
  );
  if (liveBalance <= estimatedCostWei) {
    throw new Error(
      `Insufficient ETH for '${spec.key}': balance=${ethers.formatEther(liveBalance)} ETH, required>=${ethers.formatEther(estimatedCostWei)} ETH`
    );
  }

  const preparedTx: TransactionRequest = {
    type: feeData.maxFeePerGas ? 2 : 0,
    to: rawTxReq.to ?? null,
    data: rawTxReq.data,
    value: rawTxReq.value ?? 0n,
    nonce: latestNonce,
    chainId: ctx.chainId,
    gasLimit,
    ...(feeData.maxFeePerGas
      ? { maxFeePerGas, maxPriorityFeePerGas }
      : { gasPrice: feeData.gasPrice ?? maxFeePerGas }),
  };

  const predictedAddress = spec.kind === "DEPLOY"
    ? ethers.getCreateAddress({ from: ctx.signerAddress, nonce: latestNonce })
    : null;

  // Attempt local offline signing first (real Wallet / Sepolia / local Wallet tests)
  let rawSignedTx: string | undefined;
  let txHash: string | undefined;
  let usedUnlockedFallback = false;

  try {
    rawSignedTx = await ctx.signer.signTransaction(preparedTx);
    txHash = ethers.keccak256(rawSignedTx);
  } catch (signErr: any) {
    // HardhatEthersSigner (unlocked local test node account without raw private key) does not expose signTransaction
    if (ctx.isLocal && isNotImplementedError(signErr)) {
      usedUnlockedFallback = true;
    } else {
      throw signErr;
    }
  }

  const entry: StepCheckpoint = {
    key: spec.key,
    kind: spec.kind,
    state: "PREPARED",
    txHash,
    rawSignedTx,
    nonce: latestNonce,
    chainId: ctx.chainId.toString(),
    to: preparedTx.to ? String(preparedTx.to) : null,
    predictedAddress,
    confirmed: false,
    updatedAt: new Date().toISOString(),
    ...(priorRevertedHistory.length > 0 ? { revertedHistory: priorRevertedHistory } : {}),
  };

  // PERSIST BEFORE BROADCAST (durable fsync + atomic rename + 0o600)
  ctx.checkpoint[spec.key] = entry;
  persistIfEnabled(ctx);
  if (spec.afterPreparePersistHook) {
    spec.afterPreparePersistHook();
  }

  // BROADCAST exact prepared transaction
  let broadcastResp: TransactionResponse;
  if (!usedUnlockedFallback && rawSignedTx) {
    entry.state = "BROADCAST";
    entry.updatedAt = new Date().toISOString();
    persistIfEnabled(ctx);
    broadcastResp = await ctx.provider.broadcastTransaction(rawSignedTx);
  } else {
    broadcastResp = await ctx.signer.sendTransaction(preparedTx);
    entry.txHash = broadcastResp.hash;
    entry.state = "BROADCAST";
    entry.updatedAt = new Date().toISOString();
    persistIfEnabled(ctx);
  }

  if (spec.afterBroadcastHook) {
    spec.afterBroadcastHook();
  }

  // CONFIRM
  const receipt = await waitForReceiptSafely(ctx, entry, spec.description);
  assertTxReceiptIntegrity({
    key: spec.key,
    kind: spec.kind,
    txHash: entry.txHash!,
    signerAddress: ctx.signerAddress,
    expectedTo: preparedTx.to ? String(preparedTx.to) : null,
    predictedAddress,
    receipt,
  });
  const deployedAddress = spec.kind === "DEPLOY"
    ? receipt.contractAddress!
    : null;

  if (spec.kind === "DEPLOY") {
    const code = await executeWithRetry(
      () => ctx.provider.getCode(deployedAddress!),
      { operationName: `Verify bytecode for ${spec.key}` }
    );
    if (!code || code === "0x") {
      throw new Error(`Bytecode verification failed for ${spec.key} at ${deployedAddress}`);
    }
  }

  finalizeConfirmedEntry(ctx, entry, receipt, deployedAddress);

  return {
    address: deployedAddress,
    txHash: entry.txHash ?? null,
    blockNumber: receipt.blockNumber,
    gasUsed: receipt.gasUsed.toString(),
    recovered: false,
  };
}
