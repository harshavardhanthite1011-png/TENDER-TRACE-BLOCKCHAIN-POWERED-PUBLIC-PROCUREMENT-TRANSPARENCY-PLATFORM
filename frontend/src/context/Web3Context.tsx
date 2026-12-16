import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { ethers } from 'ethers';
import deploymentArtifacts from '../config/contractsDeployment.json';

export interface Web3ContextType {
  account: string | null;
  chainId: string | null;
  chainName: string;
  isConnecting: boolean;
  isConnected: boolean;
  isSepolia: boolean;
  isSupportedNetwork: boolean;
  connectWallet: () => Promise<string | null>;
  disconnectWallet: () => void;
  switchToSepolia: () => Promise<boolean>;
  signMessage: (message: string) => Promise<string>;
  getContract: (name: string, withSigner?: boolean) => Promise<ethers.Contract | null>;
  checkContractDeployed: (name: string) => Promise<{ deployed: boolean; address: string | null; error?: string }>;
}

const Web3Context = createContext<Web3ContextType | undefined>(undefined);

// Ethereum Sepolia Testnet is the sole supported application network (Option B)
const SEPOLIA_CHAIN_ID_DEC = '11155111';
const SEPOLIA_CHAIN_ID_HEX = '0xaa36a7';
const HARDHAT_LOCAL_ADDRESSES = new Set([
  '0x5fbdb2315678afecb367f032d93f642f64180aa3',
  '0xe7f1725e7734ce288f8367e1bb143e90bb3f0512',
  '0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0',
  '0xcf7ed3acca5a467e9e704c703e8d87f634fb0fc9',
]);

function normalizeChainId(cid: string | null): string | null {
  if (!cid) return null;
  if (cid.startsWith('0x')) {
    return parseInt(cid, 16).toString();
  }
  return cid;
}

function resolveNetworkDeployment(artifacts: any, currentChainId: string): any {
  if (!artifacts || currentChainId !== SEPOLIA_CHAIN_ID_DEC) {
    return null;
  }
  if (artifacts.networks && artifacts.networks[SEPOLIA_CHAIN_ID_DEC]) {
    const net = artifacts.networks[SEPOLIA_CHAIN_ID_DEC];
    if (String(net?.chainId) === SEPOLIA_CHAIN_ID_DEC && net?.contracts && Object.keys(net.contracts).length > 0) {
      return net;
    }
  }
  if (
    String(artifacts.chainId) === SEPOLIA_CHAIN_ID_DEC &&
    artifacts.deployed !== false &&
    artifacts.contracts &&
    Object.keys(artifacts.contracts).length > 0
  ) {
    return artifacts;
  }
  return null;
}

export const Web3Provider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [account, setAccount] = useState<string | null>(null);
  const [chainId, setChainId] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState<boolean>(false);

  const normalizedChainId = normalizeChainId(chainId);
  const isSepolia = normalizedChainId === SEPOLIA_CHAIN_ID_DEC;
  const isSupportedNetwork = isSepolia;

  let chainName = 'Wrong Network (Switch to Sepolia)';
  if (isSepolia) chainName = 'Ethereum Sepolia (11155111)';
  else if (chainId) chainName = `Unsupported Chain (${normalizedChainId || chainId})`;

  useEffect(() => {
    if (typeof window !== 'undefined' && (window as any).ethereum) {
      const eth = (window as any).ethereum;

      eth.request({ method: 'eth_accounts' }).then((accounts: string[]) => {
        if (accounts.length > 0) {
          setAccount(ethers.getAddress(accounts[0]));
        }
      }).catch(console.error);

      eth.request({ method: 'eth_chainId' }).then((cid: string) => {
        setChainId(cid);
      }).catch(console.error);

      const handleAccountsChanged = (accounts: string[]) => {
        if (accounts.length > 0) {
          setAccount(ethers.getAddress(accounts[0]));
        } else {
          setAccount(null);
        }
      };

      const handleChainChanged = (cid: string) => {
        setChainId(cid);
      };

      eth.on('accountsChanged', handleAccountsChanged);
      eth.on('chainChanged', handleChainChanged);

      return () => {
        if (eth.removeListener) {
          eth.removeListener('accountsChanged', handleAccountsChanged);
          eth.removeListener('chainChanged', handleChainChanged);
        }
      };
    }
  }, []);

  const connectWallet = async (): Promise<string | null> => {
    if (typeof window === 'undefined' || !(window as any).ethereum) {
      alert('MetaMask is not detected. Please install the MetaMask extension to interact with on-chain contracts.');
      return null;
    }

    setIsConnecting(true);
    try {
      const eth = (window as any).ethereum;
      const accounts = await eth.request({ method: 'eth_requestAccounts' });
      const address = ethers.getAddress(accounts[0]);
      setAccount(address);
      const cid = await eth.request({ method: 'eth_chainId' });
      setChainId(cid);
      return address;
    } catch (err: any) {
      if (err.code === 4001) {
        console.warn('Wallet connection request rejected by user.');
      } else {
        console.error('Wallet connection error:', err);
        alert(err.message || 'Failed to connect MetaMask wallet.');
      }
      return null;
    } finally {
      setIsConnecting(false);
    }
  };

  const disconnectWallet = () => {
    setAccount(null);
  };

  const switchToSepolia = async (): Promise<boolean> => {
    if (typeof window === 'undefined' || !(window as any).ethereum) {
      alert('MetaMask is not detected.');
      return false;
    }

    const eth = (window as any).ethereum;
    try {
      await eth.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: SEPOLIA_CHAIN_ID_HEX }],
      });
      return true;
    } catch (switchError: any) {
      // Error code 4902 indicates that the chain has not been added to MetaMask
      if (switchError.code === 4902 || switchError?.data?.originalError?.code === 4902) {
        try {
          await eth.request({
            method: 'wallet_addEthereumChain',
            params: [
              {
                chainId: SEPOLIA_CHAIN_ID_HEX,
                chainName: 'Ethereum Sepolia Testnet',
                nativeCurrency: {
                  name: 'Sepolia ETH',
                  symbol: 'ETH',
                  decimals: 18,
                },
                rpcUrls: ['https://rpc.sepolia.org', 'https://sepolia.drpc.org'],
                blockExplorerUrls: ['https://sepolia.etherscan.io'],
              },
            ],
          });
          return true;
        } catch (addError: any) {
          console.error('Failed to add Sepolia network:', addError);
          alert('Failed to add Sepolia network to MetaMask: ' + addError.message);
          return false;
        }
      }
      if (switchError.code === 4001) {
        console.warn('Network switch rejected by user.');
      } else {
        console.error('Failed to switch to Sepolia:', switchError);
        alert('Could not switch to Sepolia: ' + switchError.message);
      }
      return false;
    }
  };

  const signMessage = async (message: string): Promise<string> => {
    if (!account) throw new Error('Wallet not connected');
    const provider = new ethers.BrowserProvider((window as any).ethereum);
    const signer = await provider.getSigner();
    return await signer.signMessage(message);
  };

  const checkContractDeployed = useCallback(async (
    name: string
  ): Promise<{ deployed: boolean; address: string | null; error?: string }> => {
    if (typeof window === 'undefined' || !(window as any).ethereum) {
      return { deployed: false, address: null, error: 'MetaMask is not detected' };
    }

    try {
      const provider = new ethers.BrowserProvider((window as any).ethereum);
      const network = await provider.getNetwork();
      const currentChainId = network.chainId.toString();

      if (currentChainId !== SEPOLIA_CHAIN_ID_DEC) {
        return {
          deployed: false,
          address: null,
          error: `Wrong network connected (Chain ID ${currentChainId}). TenderTrace operates exclusively on Ethereum Sepolia (Chain ID ${SEPOLIA_CHAIN_ID_DEC}).`,
        };
      }

      const networkDeployment = resolveNetworkDeployment(deploymentArtifacts, currentChainId);
      if (!networkDeployment || !networkDeployment.contracts?.[name]) {
        return {
          deployed: false,
          address: null,
          error: `Contract '${name}' is not deployed on Ethereum Sepolia (Chain ID ${SEPOLIA_CHAIN_ID_DEC}) yet.`,
        };
      }

      const contractMeta = networkDeployment.contracts[name];
      if (
        !contractMeta ||
        !contractMeta.address ||
        !ethers.isAddress(contractMeta.address) ||
        HARDHAT_LOCAL_ADDRESSES.has(contractMeta.address.toLowerCase())
      ) {
        return {
          deployed: false,
          address: null,
          error: `Verified Sepolia deployment address missing or invalid for '${name}'.`,
        };
      }

      const code = await provider.getCode(contractMeta.address);
      const isDeployed = !!code && code !== '0x' && code !== '0x0';
      if (!isDeployed) {
        return {
          deployed: false,
          address: contractMeta.address,
          error: `No contract bytecode found at ${contractMeta.address} on Ethereum Sepolia (${SEPOLIA_CHAIN_ID_DEC}).`,
        };
      }

      return { deployed: true, address: contractMeta.address };
    } catch (err: any) {
      return { deployed: false, address: null, error: err.message };
    }
  }, []);

  const getContract = useCallback(async (
    name: string,
    withSigner: boolean = true
  ): Promise<ethers.Contract | null> => {
    if (typeof window === 'undefined' || !(window as any).ethereum) {
      throw new Error('MetaMask is not detected. Please install MetaMask to interact with contracts.');
    }

    const provider = new ethers.BrowserProvider((window as any).ethereum);
    const network = await provider.getNetwork();
    const currentChainId = network.chainId.toString();

    if (currentChainId !== SEPOLIA_CHAIN_ID_DEC) {
      throw new Error(
        `Wrong network connected (Chain ID ${currentChainId}). Please switch MetaMask to Ethereum Sepolia (Chain ID ${SEPOLIA_CHAIN_ID_DEC}).`
      );
    }

    const networkDeployment = resolveNetworkDeployment(deploymentArtifacts, currentChainId);
    if (!networkDeployment || !networkDeployment.contracts?.[name]) {
      throw new Error(`Contract '${name}' is not deployed on Ethereum Sepolia (Chain ID ${SEPOLIA_CHAIN_ID_DEC}).`);
    }

    const contractMeta = networkDeployment.contracts[name];
    if (
      !contractMeta ||
      !contractMeta.address ||
      !ethers.isAddress(contractMeta.address) ||
      HARDHAT_LOCAL_ADDRESSES.has(contractMeta.address.toLowerCase())
    ) {
      throw new Error(`Verified Sepolia address not found for '${name}' in deployment artifacts.`);
    }

    // Verify contract has deployed bytecode at this address on Sepolia
    const code = await provider.getCode(contractMeta.address);
    if (!code || code === '0x' || code === '0x0') {
      throw new Error(
        `No contract bytecode found at address ${contractMeta.address} on Ethereum Sepolia (${SEPOLIA_CHAIN_ID_DEC}).`
      );
    }

    if (withSigner) {
      const signer = await provider.getSigner();
      return new ethers.Contract(contractMeta.address, contractMeta.abi, signer);
    } else {
      return new ethers.Contract(contractMeta.address, contractMeta.abi, provider);
    }
  }, []);

  return (
    <Web3Context.Provider
      value={{
        account,
        chainId: normalizedChainId,
        chainName,
        isConnecting,
        isConnected: !!account,
        isSepolia,
        isSupportedNetwork,
        connectWallet,
        disconnectWallet,
        switchToSepolia,
        signMessage,
        getContract,
        checkContractDeployed,
      }}
    >
      {children}
    </Web3Context.Provider>
  );
};

export const useWeb3 = () => {
  const context = useContext(Web3Context);
  if (!context) {
    throw new Error('useWeb3 must be used within a Web3Provider');
  }
  return context;
};
