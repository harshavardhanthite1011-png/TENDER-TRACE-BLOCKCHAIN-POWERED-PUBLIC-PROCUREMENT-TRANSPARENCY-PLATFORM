import { ethers } from 'ethers';
import { config } from './env';
import { SEPOLIA_CHAIN_ID } from '@tendertrace/shared';
import * as fs from 'fs';
import * as path from 'path';

const HARDHAT_LOCAL_DEFAULT_ADDRESSES = new Set([
  '0x5fbdb2315678afecb367f032d93f642f64180aa3',
  '0xe7f1725e7734ce288f8367e1bb143e90bb3f0512',
  '0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0',
  '0xcf7ed3acca5a467e9e704c703e8d87f634fb0fc9',
]);

let deploymentData: any = null;
const candidateDeploymentPaths = [
  path.resolve(__dirname, 'contractsDeployment.json'),
  path.resolve(__dirname, '../../src/config/contractsDeployment.json'),
];
const deploymentPath = candidateDeploymentPaths.find((p) => fs.existsSync(p)) || candidateDeploymentPaths[0];

if (fs.existsSync(deploymentPath)) {
  try {
    deploymentData = JSON.parse(fs.readFileSync(deploymentPath, 'utf8'));
  } catch (err) {
    console.warn('⚠️ Could not load contractsDeployment.json:', err);
  }
}

export function resolveSepoliaDeploymentRecord(data: any): any {
  if (!data) return null;
  const targetChainId = String(SEPOLIA_CHAIN_ID);

  if (data.networks && data.networks[targetChainId]) {
    const netEntry = data.networks[targetChainId];
    if (
      String(netEntry?.chainId) === targetChainId &&
      data.deployed !== false &&
      netEntry?.deployed !== false &&
      netEntry?.contracts &&
      Object.keys(netEntry.contracts).length > 0
    ) {
      return netEntry;
    }
  }

  if (
    String(data.chainId) === targetChainId &&
    data.deployed !== false &&
    data.contracts &&
    Object.keys(data.contracts).length > 0
  ) {
    return data;
  }

  return null;
}

export function getBlockchainProvider(): ethers.Provider {
  try {
    return new ethers.JsonRpcProvider(config.blockchain.rpcUrl, SEPOLIA_CHAIN_ID, {
      staticNetwork: ethers.Network.from(SEPOLIA_CHAIN_ID),
    });
  } catch {
    return ethers.getDefaultProvider('sepolia');
  }
}

export function getDeployedContractAddress(contractName: string, overrideData?: any): string | null {
  const source = overrideData !== undefined ? overrideData : deploymentData;
  const networkDeployment = resolveSepoliaDeploymentRecord(source);
  if (!networkDeployment) {
    return null;
  }

  const address = networkDeployment?.contracts?.[contractName]?.address;
  if (!address || !ethers.isAddress(address)) {
    return null;
  }
  if (HARDHAT_LOCAL_DEFAULT_ADDRESSES.has(address.toLowerCase())) {
    return null;
  }

  const normalized = ethers.getAddress(address);

  // Reject inconsistent top-level vs network-scoped addresses when both exist
  const topAddr = source?.contracts?.[contractName]?.address;
  if (topAddr && ethers.isAddress(topAddr) && topAddr.toLowerCase() !== normalized.toLowerCase()) {
    return null;
  }

  // Reject accidental contract confusion (e.g., FundManagement === MilestoneManagement)
  for (const [otherName, otherMeta] of Object.entries<any>(networkDeployment.contracts || {})) {
    if (
      otherName !== contractName &&
      otherMeta?.address &&
      ethers.isAddress(otherMeta.address) &&
      otherMeta.address.toLowerCase() === normalized.toLowerCase()
    ) {
      return null;
    }
  }

  return normalized;
}

export function getContractInstance(
  contractName: string,
  signerOrProvider?: ethers.Signer | ethers.Provider,
  overrideData?: any
) {
  const source = overrideData !== undefined ? overrideData : deploymentData;
  const networkDeployment = resolveSepoliaDeploymentRecord(source);
  if (!networkDeployment) {
    return null;
  }

  const validatedAddress = getDeployedContractAddress(contractName, overrideData);
  const contractInfo = networkDeployment?.contracts?.[contractName];
  if (!validatedAddress || !contractInfo) {
    return null;
  }
  const provider = signerOrProvider || getBlockchainProvider();
  return new ethers.Contract(validatedAddress, contractInfo.abi, provider);
}

export { deploymentData, HARDHAT_LOCAL_DEFAULT_ADDRESSES };
