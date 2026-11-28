import { ethers } from "hardhat";
import * as fs from "fs";
import * as path from "path";

async function main() {
  console.log("🚀 Starting TenderTrace Smart Contracts Deployment...");

  const [deployer] = await ethers.getSigners();
  console.log(`Deploying contracts with account: ${deployer.address}`);
  const balance = await ethers.provider.getBalance(deployer.address);
  console.log(`Account balance: ${ethers.formatEther(balance)} ETH`);

  // 1. Deploy TenderManagement
  const TenderManagementFactory = await ethers.getContractFactory("TenderManagement");
  const tenderManagement = await TenderManagementFactory.deploy(deployer.address);
  await tenderManagement.waitForDeployment();
  const tenderManagementAddress = await tenderManagement.getAddress();
  console.log(`✅ TenderManagement deployed to: ${tenderManagementAddress}`);

  // 2. Deploy BiddingSystem
  const BiddingSystemFactory = await ethers.getContractFactory("BiddingSystem");
  const biddingSystem = await BiddingSystemFactory.deploy(deployer.address);
  await biddingSystem.waitForDeployment();
  const biddingSystemAddress = await biddingSystem.getAddress();
  console.log(`✅ BiddingSystem deployed to: ${biddingSystemAddress}`);

  // 3. Deploy MilestoneManagement
  const MilestoneManagementFactory = await ethers.getContractFactory("MilestoneManagement");
  const milestoneManagement = await MilestoneManagementFactory.deploy(deployer.address);
  await milestoneManagement.waitForDeployment();
  const milestoneManagementAddress = await milestoneManagement.getAddress();
  console.log(`✅ MilestoneManagement deployed to: ${milestoneManagementAddress}`);

  // 4. Deploy FundManagement
  const FundManagementFactory = await ethers.getContractFactory("FundManagement");
  const fundManagement = await FundManagementFactory.deploy(deployer.address);
  await fundManagement.waitForDeployment();
  const fundManagementAddress = await fundManagement.getAddress();
  console.log(`✅ FundManagement deployed to: ${fundManagementAddress}`);

  // Export contract deployment info for frontend and backend
  const deploymentData = {
    network: (await ethers.provider.getNetwork()).name,
    chainId: (await ethers.provider.getNetwork()).chainId.toString(),
    deployer: deployer.address,
    timestamp: new Date().toISOString(),
    contracts: {
      TenderManagement: {
        address: tenderManagementAddress,
        abi: JSON.parse(tenderManagement.interface.formatJson()),
      },
      BiddingSystem: {
        address: biddingSystemAddress,
        abi: JSON.parse(biddingSystem.interface.formatJson()),
      },
      MilestoneManagement: {
        address: milestoneManagementAddress,
        abi: JSON.parse(milestoneManagement.interface.formatJson()),
      },
      FundManagement: {
        address: fundManagementAddress,
        abi: JSON.parse(fundManagement.interface.formatJson()),
      },
    },
  };

  const contractsConfigDir = path.resolve(__dirname, "../../frontend/src/config");
  if (!fs.existsSync(contractsConfigDir)) {
    fs.mkdirSync(contractsConfigDir, { recursive: true });
  }

  const exportPath = path.join(contractsConfigDir, "contractsDeployment.json");
  fs.writeFileSync(exportPath, JSON.stringify(deploymentData, null, 2));
  console.log(`📝 Exported contract artifacts to: ${exportPath}`);

  // Also write into backend config
  const backendConfigDir = path.resolve(__dirname, "../../backend/src/config");
  if (!fs.existsSync(backendConfigDir)) {
    fs.mkdirSync(backendConfigDir, { recursive: true });
  }
  fs.writeFileSync(path.join(backendConfigDir, "contractsDeployment.json"), JSON.stringify(deploymentData, null, 2));

  console.log("🎉 All 4 TenderTrace contracts successfully deployed and configured!");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("❌ Deployment failed:", error);
    process.exit(1);
  });
