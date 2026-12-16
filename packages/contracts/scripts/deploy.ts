import { ethers } from "hardhat";
import type { TransactionRequest } from "ethers";
import * as fs from "fs";
import * as path from "path";
import * as dotenv from "dotenv";
import {
  maskRpcUrl,
  delay,
  executeWithRetry,
} from "./rpcUtils";
import {
  prepareDeploymentTarget,
  executeRecoverableTransaction,
  RecoveryContext,
} from "./deploymentRecovery";

dotenv.config({ path: path.resolve(__dirname, "../../../.env") });
dotenv.config({ path: path.resolve(__dirname, "../../.env") });
dotenv.config({ path: path.resolve(__dirname, "../.env") });

async function main() {
  console.log("================================================================================");
  console.log("🚀 TENDERTRACE SMART CONTRACT DEPLOYMENT ENGINE");
  console.log("================================================================================\n");

  const rawRpcUrl = (process.env.SEPOLIA_RPC_URL || "").trim().replace(/^["']|["']$/g, "");
  const maskedRpcUrl = rawRpcUrl ? maskRpcUrl(rawRpcUrl) : "Not configured (local/hardhat)";
  console.log(`🌐 Target RPC Endpoint: ${maskedRpcUrl}`);

  const provider = ethers.provider;
  const network = await executeWithRetry(
    () => provider.getNetwork(),
    { operationName: "Fetch Network", maxRetries: 3, initialDelayMs: 2000 }
  );

  const chainId = network.chainId;
  const networkName = network.name;
  const isSepolia = chainId === 11155111n || networkName.toLowerCase().includes("sepolia");
  const isLocal = chainId === 31337n || networkName.toLowerCase().includes("local") || networkName.toLowerCase().includes("hardhat");

  console.log(`🌐 Verified Network:    ${networkName}`);
  console.log(`🔗 Target Chain ID:     ${chainId.toString()}`);

  if (isSepolia && chainId !== 11155111n) {
    throw new Error(`Fatal Network Mismatch: Attempted Sepolia deployment, but chain ID is ${chainId} (Expected 11155111).`);
  }

  const rawPrivateKey = (process.env.DEPLOYER_PRIVATE_KEY || "").trim().replace(/^["']|["']$/g, "");
  const normalizedPrivateKey = rawPrivateKey.length >= 64
    ? (rawPrivateKey.startsWith("0x") ? rawPrivateKey : `0x${rawPrivateKey}`)
    : null;

  const signers = isLocal ? await ethers.getSigners() : [];

  // On live networks require an explicit private key; only fall back to Hardhat signers in local mode
  let deployer;
  if (!isLocal) {
    if (!normalizedPrivateKey || !/^0x[0-9a-fA-F]{64}$/.test(normalizedPrivateKey)) {
      throw new Error("Fatal: Missing or invalid DEPLOYER_PRIVATE_KEY in .env for live network deployment.");
    }
    deployer = new ethers.Wallet(normalizedPrivateKey, provider);
  } else {
    if (signers.length === 0) {
      throw new Error("Fatal: No deployer account available on local Hardhat node.");
    }
    deployer = signers[0];
  }
  const deployerAddr = await deployer.getAddress();
  const rootAdmin = (process.env.ROOT_ADMIN_ADDRESS || "").trim() || deployerAddr;
  if (!ethers.isAddress(rootAdmin) || rootAdmin === ethers.ZeroAddress) {
    throw new Error(`Fatal: Invalid ROOT_ADMIN_ADDRESS configured: ${rootAdmin}`);
  }

  console.log(`👤 Deployer Account:    ${deployerAddr}`);
  console.log(`🛡️  Root Admin Arg:      ${rootAdmin}`);

  const balance = await executeWithRetry(
    () => provider.getBalance(deployerAddr),
    { operationName: "Fetch Balance", maxRetries: 3, initialDelayMs: 2000 }
  );
  const balanceEth = ethers.formatEther(balance);
  console.log(`💰 Deployer Balance:    ${balanceEth} ETH\n`);

  if (balance === 0n) {
    throw new Error(`Fatal: Deployer balance is 0.0 ETH on ${networkName}. Cannot broadcast transactions.`);
  }

  // Validate required operational wallets (strictly separated on live networks)
  const officerAddr = (process.env.DEPARTMENT_OFFICER_ADDRESS || "").trim();
  const engineerAddr = (process.env.ENGINEER_ADDRESS || "").trim();
  const finance1Addr = (process.env.FINANCE_OFFICER_ADDRESS || "").trim();
  const finance2Addr = (process.env.FINANCE_APPROVER_2_ADDRESS || "").trim();

  if (!isLocal) {
    const missing = [
      !officerAddr && "DEPARTMENT_OFFICER_ADDRESS",
      !engineerAddr && "ENGINEER_ADDRESS",
      !finance1Addr && "FINANCE_OFFICER_ADDRESS",
      !finance2Addr && "FINANCE_APPROVER_2_ADDRESS",
    ].filter(Boolean);
    if (missing.length > 0) {
      throw new Error(
        `Safety Abort: Missing required operational wallet address(es): ${missing.join(", ")}. ` +
        `Contracts follow strict least-privilege (rootAdmin gets zero operational roles), so separate operational wallets must be set before deploying.`
      );
    }

    const fiveAddrs = [
      { key: "ROOT_ADMIN", addr: rootAdmin.toLowerCase() },
      { key: "DEPARTMENT_OFFICER_ADDRESS", addr: officerAddr.toLowerCase() },
      { key: "ENGINEER_ADDRESS", addr: engineerAddr.toLowerCase() },
      { key: "FINANCE_OFFICER_ADDRESS", addr: finance1Addr.toLowerCase() },
      { key: "FINANCE_APPROVER_2_ADDRESS", addr: finance2Addr.toLowerCase() },
    ];
    const seen = new Map<string, string>();
    for (const item of fiveAddrs) {
      if (!ethers.isAddress(item.addr) || item.addr === ethers.ZeroAddress) {
        throw new Error(`Fatal: Invalid address configured for ${item.key}`);
      }
      if (seen.has(item.addr)) {
        throw new Error(`Fatal Role Conflict: ${seen.get(item.addr)} and ${item.key} cannot share address ${item.addr}.`);
      }
      seen.set(item.addr, item.key);
    }
  }

  // Overwrite protection & isolated checkpoint recovery for persistent networks (e.g., Sepolia)
  const targetSubdir = isSepolia ? "sepolia" : isLocal ? "localhost" : networkName;
  const contractsDeployDir = path.resolve(__dirname, `../deployments/${targetSubdir}`);
  const contractsDeployFile = path.join(contractsDeployDir, "contractsDeployment.json");
  const checkpointFile = path.join(contractsDeployDir, "deployment-checkpoint.json");

  const { checkpoint, backupDeployFile, backupCheckpointFile } = await prepareDeploymentTarget({
    isLocal,
    contractsDeployDir,
    contractsDeployFile,
    checkpointFile,
    forceRedeploy: process.env.FORCE_REDEPLOY === "true",
    provider,
    signerAddress: deployerAddr,
  });

  if (backupDeployFile) {
    console.log(`💾 Archived previous deployment record to: ${backupDeployFile}`);
  }
  if (backupCheckpointFile) {
    console.log(`💾 Archived previous deployment checkpoint to: ${backupCheckpointFile}`);
  }
  if (!isLocal && Object.keys(checkpoint).length > 0) {
    console.log(`🔄 Loaded existing deployment checkpoint from ${checkpointFile}`);
  }

  const confirmationsToWait = isLocal ? 1 : 2;
  console.log(`⏳ Block confirmations to wait per deployment: ${confirmationsToWait}`);
  console.log("--------------------------------------------------------------------------------\n");

  const recoveryCtx: RecoveryContext = {
    provider,
    signer: deployer,
    signerAddress: deployerAddr,
    chainId,
    checkpointFile,
    checkpoint,
    confirmationsToWait,
    isLocal,
    persistCheckpoints: !isLocal,
  };

  async function deployOrRecoverContract(stepLabel: string, contractName: string) {
    console.log(`📦 ${stepLabel} Deploying ${contractName}...`);
    const Factory = await ethers.getContractFactory(contractName);
    const res = await executeRecoverableTransaction(recoveryCtx, {
      key: contractName,
      kind: "DEPLOY",
      description: `Deploy ${contractName}`,
      buildTxRequest: () => Factory.getDeployTransaction(rootAdmin),
    });
    if (!res.address) {
      throw new Error(`Missing contract address after deployment of ${contractName}`);
    }
    return {
      instance: Factory.attach(res.address),
      address: res.address,
      txHash: res.txHash,
      blockNumber: res.blockNumber,
      gasUsed: res.gasUsed,
    };
  }

  async function executeIdempotentStep(
    stepKey: string,
    description: string,
    checkAlreadyDone: () => Promise<boolean>,
    buildPopulatedTx: () => Promise<TransactionRequest>
  ) {
    console.log(`   🔗 ${description}...`);
    await executeRecoverableTransaction(recoveryCtx, {
      key: stepKey,
      kind: "STEP",
      description,
      checkAlreadyDone,
      buildTxRequest: buildPopulatedTx,
    });
  }

  // ============================================================================
  // Step 1-4: Sequential Contract Deployments
  // ============================================================================
  const tm = await deployOrRecoverContract("[1/4]", "TenderManagement");
  const tenderMgmt: any = tm.instance;
  await delay(1200);

  const bs = await deployOrRecoverContract("[2/4]", "BiddingSystem");
  const biddingSys: any = bs.instance;
  await delay(1200);

  const mm = await deployOrRecoverContract("[3/4]", "MilestoneManagement");
  const milestoneMgmt: any = mm.instance;
  await delay(1200);

  const fm = await deployOrRecoverContract("[4/4]", "FundManagement");
  const fundMgmt: any = fm.instance;
  await delay(1200);

  const DEFAULT_ADMIN_ROLE = await tenderMgmt.DEFAULT_ADMIN_ROLE();
  const ADMIN_ROLE = await tenderMgmt.ADMIN_ROLE();
  const OFFICER_ROLE = await tenderMgmt.DEPARTMENT_OFFICER_ROLE();
  const ENGINEER_ROLE = await milestoneMgmt.ENGINEER_ROLE();
  const FINANCE_ROLE = await fundMgmt.FINANCE_OFFICER_ROLE();

  // ============================================================================
  // Step 5: Cross-Contract Authorization & Wiring (Idempotent)
  // ============================================================================
  console.log("\n🔗 [5/6] Wiring Cross-Contract Authorization...");
  if (rootAdmin.toLowerCase() !== deployerAddr.toLowerCase()) {
    throw new Error("Cross-contract wiring requires deployer == rootAdmin during automated setup.");
  }

  await executeIdempotentStep(
    "wire_BiddingSystem_TenderMgmt",
    "Link BiddingSystem -> TenderManagement",
    async () => (await biddingSys.tenderManagement()).toLowerCase() === tm.address.toLowerCase(),
    () => biddingSys.setTenderManagement.populateTransaction(tm.address)
  );
  await executeIdempotentStep(
    "wire_FundMgmt_MilestoneMgmt",
    "Link FundManagement -> MilestoneManagement",
    async () => (await fundMgmt.milestoneManagement()).toLowerCase() === mm.address.toLowerCase(),
    () => fundMgmt.setMilestoneManagement.populateTransaction(mm.address)
  );
  await executeIdempotentStep(
    "wire_MilestoneMgmt_FundMgmt",
    "Authorize FundManagement on MilestoneManagement",
    async () => (await milestoneMgmt.fundManagementContract()).toLowerCase() === fm.address.toLowerCase(),
    () => milestoneMgmt.setFundManagementContract.populateTransaction(fm.address)
  );

  // ============================================================================
  // Step 6: Assign Distinct Operational Roles & Post-Deploy Assertions
  // ============================================================================
  console.log("\n🛡️  [6/6] Assigning & Verifying Operational Roles...");
  if (officerAddr) {
    await executeIdempotentStep(
      "role_officer_tm",
      `Grant DEPARTMENT_OFFICER_ROLE to ${officerAddr} on TenderManagement`,
      () => tenderMgmt.hasRole(OFFICER_ROLE, officerAddr),
      () => tenderMgmt.grantRole.populateTransaction(OFFICER_ROLE, officerAddr)
    );
    await executeIdempotentStep(
      "role_officer_bs",
      `Grant DEPARTMENT_OFFICER_ROLE to ${officerAddr} on BiddingSystem`,
      () => biddingSys.hasRole(OFFICER_ROLE, officerAddr),
      () => biddingSys.grantRole.populateTransaction(OFFICER_ROLE, officerAddr)
    );
    await executeIdempotentStep(
      "role_officer_mm",
      `Grant DEPARTMENT_OFFICER_ROLE to ${officerAddr} on MilestoneManagement`,
      () => milestoneMgmt.hasRole(OFFICER_ROLE, officerAddr),
      () => milestoneMgmt.grantRole.populateTransaction(OFFICER_ROLE, officerAddr)
    );
    await executeIdempotentStep(
      "role_officer_fm",
      `Grant DEPARTMENT_OFFICER_ROLE to ${officerAddr} on FundManagement`,
      () => fundMgmt.hasRole(OFFICER_ROLE, officerAddr),
      () => fundMgmt.grantRole.populateTransaction(OFFICER_ROLE, officerAddr)
    );
  }
  if (engineerAddr) {
    await executeIdempotentStep(
      "role_engineer_mm",
      `Grant ENGINEER_ROLE to ${engineerAddr} on MilestoneManagement`,
      () => milestoneMgmt.hasRole(ENGINEER_ROLE, engineerAddr),
      () => milestoneMgmt.grantRole.populateTransaction(ENGINEER_ROLE, engineerAddr)
    );
  }
  if (finance1Addr) {
    await executeIdempotentStep(
      "role_finance1_fm",
      `Grant FINANCE_OFFICER_ROLE (1) to ${finance1Addr} on FundManagement`,
      () => fundMgmt.hasRole(FINANCE_ROLE, finance1Addr),
      () => fundMgmt.grantRole.populateTransaction(FINANCE_ROLE, finance1Addr)
    );
  }
  if (finance2Addr) {
    await executeIdempotentStep(
      "role_finance2_fm",
      `Grant FINANCE_OFFICER_ROLE (2) to ${finance2Addr} on FundManagement`,
      () => fundMgmt.hasRole(FINANCE_ROLE, finance2Addr),
      () => fundMgmt.grantRole.populateTransaction(FINANCE_ROLE, finance2Addr)
    );
  }

  // On local Hardhat node (chainId 31337), also authorize seeded Hardhat accounts #1-#7
  // so local MetaMask and backend accounts execute real on-chain lifecycle transactions cleanly.
  if (isLocal && chainId === 31337n && signers.length >= 8) {
    const localContractor1 = await signers[1].getAddress();
    const localContractor2 = await signers[2].getAddress();
    const localOfficer = await signers[3].getAddress();
    const localEngineer = await signers[4].getAddress();
    const localFinance1 = await signers[5].getAddress();
    const localFinance2 = await signers[7].getAddress();

    for (const [label, c, keyPrefix] of [
      ["TenderManagement", tenderMgmt, "local_tm"],
      ["BiddingSystem", biddingSys, "local_bs"],
      ["MilestoneManagement", milestoneMgmt, "local_mm"],
      ["FundManagement", fundMgmt, "local_fm"],
    ] as const) {
      await executeIdempotentStep(
        `${keyPrefix}_officer`,
        `Grant local DEPARTMENT_OFFICER_ROLE on ${label} (${localOfficer})`,
        () => c.hasRole(OFFICER_ROLE, localOfficer),
        () => c.grantRole.populateTransaction(OFFICER_ROLE, localOfficer)
      );
    }
    await executeIdempotentStep(
      "local_mm_engineer",
      `Grant local ENGINEER_ROLE on MilestoneManagement (${localEngineer})`,
      () => milestoneMgmt.hasRole(ENGINEER_ROLE, localEngineer),
      () => milestoneMgmt.grantRole.populateTransaction(ENGINEER_ROLE, localEngineer)
    );
    await executeIdempotentStep(
      "local_fm_fin1",
      `Grant local FINANCE_OFFICER_ROLE (1) on FundManagement (${localFinance1})`,
      () => fundMgmt.hasRole(FINANCE_ROLE, localFinance1),
      () => fundMgmt.grantRole.populateTransaction(FINANCE_ROLE, localFinance1)
    );
    await executeIdempotentStep(
      "local_fm_fin2",
      `Grant local FINANCE_OFFICER_ROLE (2) on FundManagement (${localFinance2})`,
      () => fundMgmt.hasRole(FINANCE_ROLE, localFinance2),
      () => fundMgmt.grantRole.populateTransaction(FINANCE_ROLE, localFinance2)
    );
    await executeIdempotentStep(
      "local_reg_c1",
      `Register local contractor 1 (${localContractor1}) on BiddingSystem`,
      async () => (await biddingSys.contractors(localContractor1)).isRegistered,
      () => biddingSys.registerContractor.populateTransaction(localContractor1, "CIN-U45200MH2014PTC254890")
    );
    await executeIdempotentStep(
      "local_reg_c2",
      `Register local contractor 2 (${localContractor2}) on BiddingSystem`,
      async () => (await biddingSys.contractors(localContractor2)).isRegistered,
      () => biddingSys.registerContractor.populateTransaction(localContractor2, "CIN-U45201DL2016PTC301245")
    );
  }

  // Final Post-Deployment Security Assertions (All 5 Roles + Cross-Contract Wiring)
  for (const [label, c] of [
    ["TenderManagement", tenderMgmt],
    ["BiddingSystem", biddingSys],
    ["MilestoneManagement", milestoneMgmt],
    ["FundManagement", fundMgmt],
  ] as const) {
    if (!(await c.hasRole(DEFAULT_ADMIN_ROLE, rootAdmin)) || !(await c.hasRole(ADMIN_ROLE, rootAdmin))) {
      throw new Error(`Post-deploy assertion failed: rootAdmin missing admin roles on ${label}`);
    }
    if (await c.hasRole(OFFICER_ROLE, rootAdmin)) {
      throw new Error(`Post-deploy security violation: rootAdmin holds DEPARTMENT_OFFICER_ROLE on ${label}`);
    }
    if (officerAddr && !(await c.hasRole(OFFICER_ROLE, officerAddr))) {
      throw new Error(`Post-deploy assertion failed: officer missing DEPARTMENT_OFFICER_ROLE on ${label}`);
    }
    if (engineerAddr && (await c.hasRole(OFFICER_ROLE, engineerAddr))) {
      throw new Error(`Post-deploy security violation: engineer holds DEPARTMENT_OFFICER_ROLE on ${label}`);
    }
    if (finance1Addr && (await c.hasRole(OFFICER_ROLE, finance1Addr))) {
      throw new Error(`Post-deploy security violation: finance1 holds DEPARTMENT_OFFICER_ROLE on ${label}`);
    }
    if (finance2Addr && (await c.hasRole(OFFICER_ROLE, finance2Addr))) {
      throw new Error(`Post-deploy security violation: finance2 holds DEPARTMENT_OFFICER_ROLE on ${label}`);
    }
  }

  if (await milestoneMgmt.hasRole(ENGINEER_ROLE, rootAdmin)) {
    throw new Error("Post-deploy security violation: rootAdmin holds ENGINEER_ROLE on MilestoneManagement");
  }
  if (engineerAddr && !(await milestoneMgmt.hasRole(ENGINEER_ROLE, engineerAddr))) {
    throw new Error("Post-deploy assertion failed: engineer missing ENGINEER_ROLE on MilestoneManagement");
  }
  if (officerAddr && (await milestoneMgmt.hasRole(ENGINEER_ROLE, officerAddr))) {
    throw new Error("Post-deploy security violation: officer holds ENGINEER_ROLE on MilestoneManagement");
  }
  if (finance1Addr && (await milestoneMgmt.hasRole(ENGINEER_ROLE, finance1Addr))) {
    throw new Error("Post-deploy security violation: finance1 holds ENGINEER_ROLE on MilestoneManagement");
  }
  if (finance2Addr && (await milestoneMgmt.hasRole(ENGINEER_ROLE, finance2Addr))) {
    throw new Error("Post-deploy security violation: finance2 holds ENGINEER_ROLE on MilestoneManagement");
  }

  if (await fundMgmt.hasRole(FINANCE_ROLE, rootAdmin)) {
    throw new Error("Post-deploy security violation: rootAdmin holds FINANCE_OFFICER_ROLE on FundManagement");
  }
  if (finance1Addr && !(await fundMgmt.hasRole(FINANCE_ROLE, finance1Addr))) {
    throw new Error("Post-deploy assertion failed: financeApprover1 missing FINANCE_OFFICER_ROLE on FundManagement");
  }
  if (finance2Addr && !(await fundMgmt.hasRole(FINANCE_ROLE, finance2Addr))) {
    throw new Error("Post-deploy assertion failed: financeApprover2 missing FINANCE_OFFICER_ROLE on FundManagement");
  }
  if (finance1Addr && finance2Addr && finance1Addr.toLowerCase() === finance2Addr.toLowerCase()) {
    throw new Error("Post-deploy security violation: both finance approvers share the same address");
  }
  if (officerAddr && (await fundMgmt.hasRole(FINANCE_ROLE, officerAddr))) {
    throw new Error("Post-deploy security violation: officer holds FINANCE_OFFICER_ROLE on FundManagement");
  }
  if (engineerAddr && (await fundMgmt.hasRole(FINANCE_ROLE, engineerAddr))) {
    throw new Error("Post-deploy security violation: engineer holds FINANCE_OFFICER_ROLE on FundManagement");
  }

  if ((await biddingSys.tenderManagement()).toLowerCase() !== tm.address.toLowerCase()) {
    throw new Error("Wiring assertion failed: BiddingSystem.tenderManagement mismatch");
  }
  if ((await fundMgmt.milestoneManagement()).toLowerCase() !== mm.address.toLowerCase()) {
    throw new Error("Wiring assertion failed: FundManagement.milestoneManagement mismatch");
  }
  if ((await milestoneMgmt.fundManagementContract()).toLowerCase() !== fm.address.toLowerCase()) {
    throw new Error("Wiring assertion failed: MilestoneManagement.fundManagementContract mismatch");
  }

  // ============================================================================
  // Construct Verified Deployment Records
  // ============================================================================
  const deploymentRecord = {
    network: isSepolia ? "sepolia" : isLocal ? "hardhat" : networkName,
    chainId: chainId.toString(),
    deployer: deployerAddr,
    rootAdmin,
    operationalRoles: {
      departmentOfficer: officerAddr || null,
      engineer: engineerAddr || null,
      financeApprover1: finance1Addr || null,
      financeApprover2: finance2Addr || null,
    },
    crossContractWiring: {
      biddingSystemToTenderManagement: tm.address,
      fundManagementToMilestoneManagement: mm.address,
      milestoneManagementAuthorizedFundManagement: fm.address,
    },
    timestamp: new Date().toISOString(),
    contracts: {
      TenderManagement: {
        address: tm.address,
        deployTxHash: tm.txHash,
        blockNumber: tm.blockNumber,
        gasUsed: tm.gasUsed,
        abi: JSON.parse(tenderMgmt.interface.formatJson()),
      },
      BiddingSystem: {
        address: bs.address,
        deployTxHash: bs.txHash,
        blockNumber: bs.blockNumber,
        gasUsed: bs.gasUsed,
        abi: JSON.parse(biddingSys.interface.formatJson()),
      },
      MilestoneManagement: {
        address: mm.address,
        deployTxHash: mm.txHash,
        blockNumber: mm.blockNumber,
        gasUsed: mm.gasUsed,
        abi: JSON.parse(milestoneMgmt.interface.formatJson()),
      },
      FundManagement: {
        address: fm.address,
        deployTxHash: fm.txHash,
        blockNumber: fm.blockNumber,
        gasUsed: fm.gasUsed,
        abi: JSON.parse(fundMgmt.interface.formatJson()),
      },
    },
  };

  fs.writeFileSync(contractsDeployFile, JSON.stringify(deploymentRecord, null, 2));
  console.log(`\n📝 Saved canonical deployment record: ${contractsDeployFile}`);

  if (!isLocal && fs.existsSync(checkpointFile)) {
    fs.unlinkSync(checkpointFile);
  }

  const syncTarget = (filePath: string, label: string) => {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const payload = {
      ...deploymentRecord,
      deployed: true,
      networks: {
        [chainId.toString()]: deploymentRecord,
      },
    };
    fs.writeFileSync(filePath, JSON.stringify(payload, null, 2));
    console.log(`📝 Synced Sepolia configuration to ${label}: ${filePath}`);
  };

  if (isSepolia) {
    syncTarget(path.resolve(__dirname, "../../../frontend/src/config/contractsDeployment.json"), "frontend");
    syncTarget(path.resolve(__dirname, "../../../backend/src/config/contractsDeployment.json"), "backend");
  } else {
    console.log("ℹ️ Local Hardhat deployment saved only under packages/contracts/deployments/localhost (Option B: application runtime targets Sepolia 11155111 exclusively).");
  }

  console.log("\n================================================================================");
  console.log("🎉 ALL 4 TENDERTRACE CONTRACTS DEPLOYED, WIRED & VERIFIED ON-CHAIN");
  console.log("================================================================================");
  if (isSepolia) {
    console.log("🔍 Sepolia Etherscan Explorers:");
    console.log(`   TenderManagement:    https://sepolia.etherscan.io/address/${tm.address}`);
    console.log(`   BiddingSystem:       https://sepolia.etherscan.io/address/${bs.address}`);
    console.log(`   MilestoneManagement: https://sepolia.etherscan.io/address/${mm.address}`);
    console.log(`   FundManagement:      https://sepolia.etherscan.io/address/${fm.address}`);
  }
  console.log("================================================================================\n");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("❌ Deployment failed:", error?.message || error);
    process.exit(1);
  });
