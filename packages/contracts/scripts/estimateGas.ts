import { ethers } from "hardhat";
import * as dotenv from "dotenv";
import * as path from "path";

dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

async function main() {
  const [deployer] = await ethers.getSigners();
  const dummyAdmin = deployer?.address || "0xcb6e75935B5CA6203bd1fbe7Eff2876F421a9163";
  const contracts = [
    "TenderManagement",
    "BiddingSystem",
    "MilestoneManagement",
    "FundManagement",
  ];

  console.log("=== Hardhat EVM Exact Deployment Gas Estimation ===");
  let totalGas = 0n;
  for (const name of contracts) {
    const factory = await ethers.getContractFactory(name);
    const deployTx = await factory.getDeployTransaction(dummyAdmin);
    const gas = await ethers.provider.estimateGas({
      from: dummyAdmin,
      data: deployTx.data,
    });
    const artifact = await (await import("hardhat")).artifacts.readArtifact(name);
    const runtimeSize = (artifact.deployedBytecode.length - 2) / 2;
    console.log(`${name}: ${gas.toString()} gas (deployed bytecode: ${runtimeSize} bytes)`);
    totalGas += gas;
  }
  console.log(`TOTAL DEPLOYMENT GAS (4 contracts): ${totalGas.toString()}`);

  // Recommended 20% gas limit buffer for execution safety
  const bufferedGas = (totalGas * 120n) / 100n;
  console.log(`TOTAL WITH 20% GAS BUFFER: ${bufferedGas.toString()}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
