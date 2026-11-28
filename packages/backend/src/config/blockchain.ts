import { ethers } from 'ethers';
import { config } from './env';
import * as fs from 'fs';
import * as path from 'path';

let deploymentData: any = null;
const deploymentPath = path.resolve(__dirname, 'contractsDeployment.json');

if (fs.existsSync(deploymentPath)) {
  try {
    deploymentData = JSON.parse(fs.readFileSync(deploymentPath, 'utf8'));
  } catch (err) {
    console.warn('⚠️ Could not load contractsDeployment.json:', err);
  }
}

export function getBlockchainProvider(): ethers.Provider {
  // If Hardhat local node or Sepolia
  try {
    return new ethers.JsonRpcProvider(config.blockchain.rpcUrl);
  } catch {
    return ethers.getDefaultProvider('sepolia');
  }
}

export function getContractInstance(contractName: string, signerOrProvider?: ethers.Signer | ethers.Provider) {
  if (!deploymentData || !deploymentData.contracts[contractName]) {
    return null;
  }
  const contractInfo = deploymentData.contracts[contractName];
  const provider = signerOrProvider || getBlockchainProvider();
  return new ethers.Contract(contractInfo.address, contractInfo.abi, provider);
}

export { deploymentData };
