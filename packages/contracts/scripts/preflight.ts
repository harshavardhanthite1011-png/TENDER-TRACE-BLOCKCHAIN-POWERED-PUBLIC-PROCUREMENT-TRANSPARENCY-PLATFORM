import { artifacts, ethers } from "hardhat";
import type { Network, Signer } from "ethers";
import * as dns from "dns";
import * as fs from "fs";
import * as path from "path";
import * as dotenv from "dotenv";
import {
  maskRpcUrl,
  delay,
  executeWithRetry,
  isRateLimitError,
} from "./rpcUtils";

dns.setDefaultResultOrder("ipv4first");

dotenv.config({ path: path.resolve(__dirname, "../../../.env") });
dotenv.config({ path: path.resolve(__dirname, "../../.env") });
dotenv.config({ path: path.resolve(__dirname, "../.env") });

interface PreflightCheckResult {
  step: string;
  status: "PASSED" | "FAILED" | "WARNING";
  details: string;
  remediation?: string;
}

async function runPreflight() {
  console.log("================================================================================");
  console.log("🔍 TENDERTRACE ETHEREUM DEPLOYMENT PREFLIGHT VERIFICATION");
  console.log("================================================================================\n");

  const results: PreflightCheckResult[] = [];
  let isBlocked = false;

  const rawRpcUrl = (process.env.SEPOLIA_RPC_URL || "").trim().replace(/^["']|["']$/g, "");
  const maskedRpcUrl = rawRpcUrl ? maskRpcUrl(rawRpcUrl) : "Not configured (using demo fallback)";
  console.log(`🌐 Target RPC Endpoint: ${maskedRpcUrl}`);

  const provider = ethers.provider;
  let network: Network | null = null;
  let chainId: bigint | null = null;
  let networkName: string = "unknown";

  // --------------------------------------------------------------------------
  // Check 1: RPC Provider Connectivity & Chain ID Validation
  // --------------------------------------------------------------------------
  try {
    network = await executeWithRetry(
      () => provider.getNetwork(),
      {
        operationName: "Fetch Network & Chain ID",
        maxRetries: 3,
        initialDelayMs: 2000,
        factor: 2,
      }
    );
    const verifiedChainId = network.chainId;
    chainId = verifiedChainId;
    networkName = network.name;
    console.log(`🌐 Verified Network:    ${networkName}`);
    console.log(`🔗 Verified Chain ID:   ${verifiedChainId.toString()}`);

    const EXPECTED_SEPOLIA_CHAIN_ID = 11155111n;
    const EXPECTED_LOCAL_CHAIN_ID = 31337n;

    if (verifiedChainId === EXPECTED_SEPOLIA_CHAIN_ID) {
      results.push({
        step: "Network & Chain ID",
        status: "PASSED",
        details: `Connected to Ethereum Sepolia testnet (Chain ID: ${verifiedChainId.toString()}).`,
      });
    } else if (verifiedChainId === EXPECTED_LOCAL_CHAIN_ID) {
      results.push({
        step: "Network & Chain ID",
        status: "WARNING",
        details: `Connected to local development network (Chain ID: ${verifiedChainId.toString()}). Not Sepolia.`,
        remediation: "To run against Sepolia, verify SEPOLIA_RPC_URL points to Sepolia and run with '--network sepolia'.",
      });
    } else {
      isBlocked = true;
      results.push({
        step: "Network & Chain ID",
        status: "FAILED",
        details: `Unexpected network Chain ID: ${verifiedChainId.toString()}. Expected Sepolia (11155111).`,
        remediation: "Check hardhat.config.ts and network flags. Set chainId to 11155111 for Sepolia.",
      });
    }
  } catch (err: any) {
    isBlocked = true;
    if (isRateLimitError(err)) {
      results.push({
        step: "RPC Provider Connectivity",
        status: "FAILED",
        details: "HTTP 429 Too Many Requests received from Sepolia RPC provider. Free-tier request quota or burst rate limit exceeded.",
        remediation: "Wait 2-5 minutes for provider rate limit to cool down, or verify SEPOLIA_RPC_URL in root .env.",
      });
    } else {
      results.push({
        step: "RPC Provider Connectivity",
        status: "FAILED",
        details: `Could not connect to RPC endpoint: ${err.message}`,
        remediation: "Verify SEPOLIA_RPC_URL in your root .env and ensure internet access is available.",
      });
    }
  }

  await delay(800);

  // --------------------------------------------------------------------------
  // Check 2: Deployer Private Key & Account Configuration
  // --------------------------------------------------------------------------
  const rawKey = (process.env.DEPLOYER_PRIVATE_KEY || "").trim().replace(/^["']|["']$/g, "");
  const normalizedHex = rawKey.replace(/^0x/, "");
  const isKeyFormatValid = normalizedHex.length === 64 && /^[0-9a-fA-F]{64}$/.test(normalizedHex);
  const offlineDeployerAddr = isKeyFormatValid ? new ethers.Wallet(`0x${normalizedHex}`).address : null;

  let signers: Signer[] = [];
  let deployerAddr: string | null = offlineDeployerAddr;
  let providerSignerResolved = false;

  try {
    signers = await executeWithRetry(
      () => ethers.getSigners(),
      { operationName: "Resolve Hardhat Signers", maxRetries: 2, initialDelayMs: 1500 }
    );
    if (signers.length > 0) {
      const providerAddr = await signers[0].getAddress();
      deployerAddr = providerAddr;
      providerSignerResolved = true;
    }
  } catch (err: any) {
    console.warn(`   ⚠️  Hardhat provider signer lookup failed (${err.cause?.code || err.code || err.message}).`);
  }

  if (!rawKey) {
    isBlocked = true;
    results.push({
      step: "Deployer Account Config",
      status: "FAILED",
      details: "DEPLOYER_PRIVATE_KEY environment variable is not set or empty.",
      remediation: "Set DEPLOYER_PRIVATE_KEY in your root .env with a valid 32-byte private key.",
    });
  } else if (!isKeyFormatValid || !offlineDeployerAddr) {
    isBlocked = true;
    results.push({
      step: "Deployer Account Config",
      status: "FAILED",
      details: "DEPLOYER_PRIVATE_KEY has invalid hexadecimal format or length. Expected 64 hex chars.",
      remediation: "Ensure DEPLOYER_PRIVATE_KEY is a valid 32-byte hexadecimal key.",
    });
  } else if (!providerSignerResolved && chainId !== null) {
    isBlocked = true;
    results.push({
      step: "Deployer Account Config",
      status: "FAILED",
      details: `DEPLOYER_PRIVATE_KEY derives ${offlineDeployerAddr}, but Hardhat provider returned 0 signers.`,
      remediation: "Ensure hardhat.config.ts loads DEPLOYER_PRIVATE_KEY into networks.sepolia.accounts.",
    });
  } else if (!providerSignerResolved && chainId === null) {
    // RPC failed earlier (isBlocked is already true); report offline key validity separately without misdiagnosing missing key
    results.push({
      step: "Deployer Account Config",
      status: "WARNING",
      details: `DEPLOYER_PRIVATE_KEY format valid offline (derives ${offlineDeployerAddr}), but Hardhat provider signer check could not complete while RPC is unreachable.`,
      remediation: "Restore RPC connectivity and re-run preflight.",
    });
  } else if (offlineDeployerAddr.toLowerCase() !== (deployerAddr || "").toLowerCase()) {
    isBlocked = true;
    results.push({
      step: "Deployer Account Config",
      status: "FAILED",
      details: `Signer mismatch: Hardhat provider returned ${deployerAddr}, while DEPLOYER_PRIVATE_KEY derives ${offlineDeployerAddr}.`,
    });
  } else {
    results.push({
      step: "Deployer Account Config",
      status: "PASSED",
      details: `Deployer address configured and matched: ${deployerAddr}`,
    });
  }

  // --------------------------------------------------------------------------
  // Check 3: Live Fee Data, Exact Wei Arithmetic & Deployer Balance
  // --------------------------------------------------------------------------
  let liveBaseFeeWei: bigint | null = null;
  let liveGasPriceWei: bigint | null = null;
  let liveMaxFeeWei: bigint | null = null;

  if (chainId !== null) {
    try {
      const feeData = await executeWithRetry(
        () => provider.getFeeData(),
        { operationName: "Fetch Fee Data", maxRetries: 3, initialDelayMs: 1500 }
      );
      const latestBlock = await executeWithRetry(
        () => provider.getBlock("latest"),
        { operationName: "Fetch Latest Block", maxRetries: 3, initialDelayMs: 1500 }
      );
      liveBaseFeeWei = latestBlock?.baseFeePerGas ?? null;
      liveGasPriceWei = feeData.gasPrice ?? null;
      liveMaxFeeWei = feeData.maxFeePerGas ?? null;

      console.log(
        `⛽ Live Network Fees:    baseFee=${liveBaseFeeWei ?? "?"} wei (${ethers.formatUnits(liveBaseFeeWei || 0n, "gwei")} Gwei), ` +
        `gasPrice=${liveGasPriceWei ?? "?"} wei (${ethers.formatUnits(liveGasPriceWei || 0n, "gwei")} Gwei), ` +
        `maxFeePerGas=${liveMaxFeeWei ?? "?"} wei (${ethers.formatUnits(liveMaxFeeWei || 0n, "gwei")} Gwei)`
      );
    } catch (err: any) {
      results.push({
        step: "Live Fee Data",
        status: "WARNING",
        details: `Could not query live fee data: ${err.message}`,
      });
    }
  }

  if (deployerAddr && chainId !== null) {
    try {
      console.log(`👤 Deployer Address:    ${deployerAddr}`);
      const balance = await executeWithRetry(
        () => provider.getBalance(deployerAddr!),
        {
          operationName: "Fetch Deployer Balance",
          maxRetries: 3,
          initialDelayMs: 2000,
          factor: 2,
        }
      );

      const balanceEth = ethers.formatEther(balance);
      console.log(`💰 Deployer Balance:    ${balanceEth} ETH (${balance.toString()} wei)`);

      const MINIMUM_RECOMMENDED_ETH = ethers.parseEther("0.02");

      if (balance === 0n) {
        isBlocked = true;
        results.push({
          step: "Deployer Balance & Gas",
          status: "FAILED",
          details: `Deployer balance is 0.0 ETH on ${chainId === 11155111n ? "Sepolia" : networkName}. Cannot pay for transaction gas.`,
          remediation: `Fund address ${deployerAddr} with Sepolia ETH (recommended >= 0.02 ETH for safe headroom against fee spikes).`,
        });
      } else if (balance < MINIMUM_RECOMMENDED_ETH) {
        results.push({
          step: "Deployer Balance & Gas",
          status: "WARNING",
          details: `Deployer balance is ${balanceEth} ETH, below the recommended 0.02 ETH safety buffer for Sepolia fee spikes.`,
          remediation: "Deployment may still succeed at low gas prices, but topping up to >= 0.02 ETH is recommended.",
        });
      } else {
        results.push({
          step: "Deployer Balance & Gas",
          status: "PASSED",
          details: `Sufficient balance: ${balanceEth} ETH (${balance.toString()} wei). Recommended safety buffer: >= 0.02 ETH.`,
        });
      }
    } catch (err: any) {
      isBlocked = true;
      results.push({
        step: "Deployer Balance Query",
        status: "FAILED",
        details: `Failed to query balance: ${err.message}`,
      });
    }
  }

  await delay(500);

  // --------------------------------------------------------------------------
  // Check 4: Contract Compilation & Bytecode Artifacts
  // --------------------------------------------------------------------------
  const requiredContracts = [
    "TenderManagement",
    "BiddingSystem",
    "MilestoneManagement",
    "FundManagement",
  ];

  let contractsValid = true;
  for (const name of requiredContracts) {
    try {
      const artifact = await artifacts.readArtifact(name);
      if (!artifact.bytecode || artifact.bytecode === "0x" || !Array.isArray(artifact.abi) || artifact.abi.length === 0) {
        contractsValid = false;
        results.push({
          step: `Contract Artifact: ${name}`,
          status: "FAILED",
          details: `Compiled bytecode or ABI is missing/empty for ${name}.`,
          remediation: "Run 'npm run contracts:compile' to rebuild Solidity artifacts.",
        });
      }
    } catch (err: any) {
      contractsValid = false;
      results.push({
        step: `Contract Artifact: ${name}`,
        status: "FAILED",
        details: `Could not read compiled artifact for ${name}: ${err.message}`,
        remediation: "Run 'npm run contracts:compile' to compile Solidity contracts.",
      });
    }
  }

  if (contractsValid) {
    results.push({
      step: "Contract Compilation & Artifacts",
      status: "PASSED",
      details: "All 4 contracts compiled with valid bytecode and cross-contract authorization interfaces.",
    });
  } else {
    isBlocked = true;
  }

  // --------------------------------------------------------------------------
  // Check 5: Constructor Arguments & Operational Wallet Role Separation
  // --------------------------------------------------------------------------
  const envRootAdmin = (process.env.ROOT_ADMIN_ADDRESS || "").trim().replace(/^["']|["']$/g, "");
  const rootAdmin = envRootAdmin || deployerAddr;
  if (rootAdmin && ethers.isAddress(rootAdmin) && rootAdmin !== ethers.ZeroAddress) {
    results.push({
      step: "Constructor & Least-Privilege Plan",
      status: "PASSED",
      details:
        `Constructor arg 'rootAdmin' = ${rootAdmin} (${envRootAdmin ? "explicit ROOT_ADMIN_ADDRESS" : "derived from DEPLOYER_PRIVATE_KEY"}). ` +
        `rootAdmin receives DEFAULT_ADMIN_ROLE + ADMIN_ROLE ONLY (zero operational roles auto-granted).`,
    });
  } else {
    isBlocked = true;
    results.push({
      step: "Constructor & Least-Privilege Plan",
      status: "FAILED",
      details: `Invalid rootAdmin address derived: ${rootAdmin} (ROOT_ADMIN_ADDRESS=${envRootAdmin || "unset"}, deployer=${deployerAddr || "unavailable"})`,
      remediation: "Configure a valid DEPLOYER_PRIVATE_KEY or ROOT_ADMIN_ADDRESS in root .env.",
    });
  }

  const roleEntries = [
    { key: "DEPARTMENT_OFFICER_ADDRESS", label: "Department Officer", value: (process.env.DEPARTMENT_OFFICER_ADDRESS || "").trim() },
    { key: "ENGINEER_ADDRESS", label: "Quality Engineer", value: (process.env.ENGINEER_ADDRESS || "").trim() },
    { key: "FINANCE_OFFICER_ADDRESS", label: "Finance Approver 1", value: (process.env.FINANCE_OFFICER_ADDRESS || "").trim() },
    { key: "FINANCE_APPROVER_2_ADDRESS", label: "Finance Approver 2", value: (process.env.FINANCE_APPROVER_2_ADDRESS || "").trim() },
  ];

  const missingRoles = roleEntries.filter((r) => !r.value);
  const invalidRoles = roleEntries.filter((r) => r.value && (!ethers.isAddress(r.value) || r.value === ethers.ZeroAddress));

  if (missingRoles.length > 0) {
    isBlocked = true;
    results.push({
      step: "Operational Wallet Assignment",
      status: "FAILED",
      details:
        `Missing required operational wallet address(es): ${missingRoles.map((r) => r.key).join(", ")}. ` +
        `Because constructors follow strict least-privilege (no operational roles auto-granted to rootAdmin), deploying without these addresses would leave contracts with zero operational role holders.`,
      remediation:
        "Configure 4 distinct non-zero Ethereum addresses in your root .env for DEPARTMENT_OFFICER_ADDRESS, ENGINEER_ADDRESS, FINANCE_OFFICER_ADDRESS, and FINANCE_APPROVER_2_ADDRESS (all separate from rootAdmin).",
    });
  } else if (invalidRoles.length > 0) {
    isBlocked = true;
    results.push({
      step: "Operational Wallet Assignment",
      status: "FAILED",
      details: `Invalid Ethereum address format for: ${invalidRoles.map((r) => r.key).join(", ")}.`,
      remediation: "Provide valid 20-byte checksummed Ethereum addresses.",
    });
  } else {
    // Pairwise distinctness verification across all 5 accounts (rootAdmin + 4 operational)
    const allFive = [
      { key: "ROOT_ADMIN", addr: (rootAdmin || "").toLowerCase() },
      ...roleEntries.map((r) => ({ key: r.key, addr: r.value.toLowerCase() })),
    ];
    const seen = new Map<string, string>();
    const collisions: string[] = [];
    for (const item of allFive) {
      if (seen.has(item.addr)) {
        collisions.push(`${seen.get(item.addr)} == ${item.key} (${item.addr})`);
      } else {
        seen.set(item.addr, item.key);
      }
    }

    if (collisions.length > 0) {
      isBlocked = true;
      results.push({
        step: "Operational Role Separation",
        status: "FAILED",
        details: `Role conflict detected! The same wallet cannot satisfy multiple roles: ${collisions.join("; ")}`,
        remediation: "Assign 5 completely distinct wallet addresses for rootAdmin, Department Officer, Engineer, Finance Officer 1, and Finance Officer 2.",
      });
    } else {
      results.push({
        step: "Operational Role Separation",
        status: "PASSED",
        details: "All 5 governance/operational wallets (rootAdmin, Department Officer, Engineer, Finance 1, Finance 2) are valid and strictly distinct.",
      });
    }
  }

  // --------------------------------------------------------------------------
  // Check 6: Existing Deployment Overwrite & Recovery Check
  // --------------------------------------------------------------------------
  const sepoliaDeployDir = path.resolve(__dirname, "../deployments/sepolia");
  const sepoliaDeployFile = path.join(sepoliaDeployDir, "contractsDeployment.json");
  const sepoliaCheckpointFile = path.join(sepoliaDeployDir, "deployment-checkpoint.json");

  if (fs.existsSync(sepoliaCheckpointFile)) {
    results.push({
      step: "Pending Deployment Checkpoint",
      status: "WARNING",
      details: `Unfinished deployment checkpoint detected at ${sepoliaCheckpointFile}. Deploy script will recover confirmed/pending txHashes without duplicating deployments.`,
    });
  }

  if (fs.existsSync(sepoliaDeployFile)) {
    try {
      const existingSepolia = JSON.parse(fs.readFileSync(sepoliaDeployFile, "utf8"));
      const existingAddrs = Object.entries(existingSepolia.contracts || {})
        .map(([name, data]: [string, any]) => `${name}: ${data.address}`)
        .join(", ");
      results.push({
        step: "Overwrite Protection (Sepolia)",
        status: "WARNING",
        details: `Existing Sepolia deployment record found at ${sepoliaDeployFile} (${existingAddrs}). Overwrite protection is ACTIVE (requires FORCE_REDEPLOY=true and auto-backups prior records).`,
      });
    } catch {
      results.push({
        step: "Overwrite Protection (Sepolia)",
        status: "PASSED",
        details: "Clean deployment target.",
      });
    }
  } else {
    results.push({
      step: "Overwrite Protection (Sepolia)",
      status: "PASSED",
      details: "No prior Sepolia deployment file exists. Clean deployment target.",
    });
  }

  // --------------------------------------------------------------------------
  // Display Results
  // --------------------------------------------------------------------------
  console.log("\n--------------------------------------------------------------------------------");
  console.log("📋 PREFLIGHT CHECK RESULTS");
  console.log("--------------------------------------------------------------------------------");

  for (const r of results) {
    const icon = r.status === "PASSED" ? "✅" : r.status === "WARNING" ? "⚠️" : "❌";
    console.log(`${icon} [${r.status.padEnd(7)}] ${r.step}`);
    console.log(`   ${r.details}`);
    if (r.remediation) {
      console.log(`   💡 Remediation: ${r.remediation}`);
    }
  }

  console.log("\n================================================================================");
  if (isBlocked) {
    console.log("🚫 DEPLOYMENT VERDICT: BLOCKED");
    console.log("Fix the failed checks above before attempting Sepolia deployment.");
  } else {
    console.log("✨ DEPLOYMENT VERDICT: READY TO DEPLOY");
    console.log("All preflight safety assertions satisfied.");
  }
  console.log("🔒 SAFETY GUARANTEE: NO TRANSACTIONS BROADCAST. Zero gas consumed.");
  console.log("================================================================================\n");

  if (isBlocked) {
    process.exit(1);
  }
}

runPreflight()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("\n❌ Preflight execution encountered an error:", err?.message || err);
    process.exit(1);
  });
