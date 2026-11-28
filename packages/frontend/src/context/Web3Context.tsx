import React, { createContext, useContext, useState, useEffect } from 'react';
import { ethers } from 'ethers';
import deploymentArtifacts from '../config/contractsDeployment.json';

interface Web3ContextType {
  account: string | null;
  chainId: string | null;
  isConnecting: boolean;
  isConnected: boolean;
  isSepoliaOrLocal: boolean;
  connectWallet: () => Promise<string | null>;
  disconnectWallet: () => void;
  signMessage: (message: string) => Promise<string>;
  getContract: (name: string) => ethers.Contract | null;
}

const Web3Context = createContext<Web3ContextType | undefined>(undefined);

export const Web3Provider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [account, setAccount] = useState<string | null>(null);
  const [chainId, setChainId] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window !== 'undefined' && (window as any).ethereum) {
      const eth = (window as any).ethereum;

      eth.request({ method: 'eth_accounts' }).then((accounts: string[]) => {
        if (accounts.length > 0) {
          setAccount(ethers.getAddress(accounts[0]));
        }
      });

      eth.request({ method: 'eth_chainId' }).then((cid: string) => {
        setChainId(cid);
      });

      eth.on('accountsChanged', (accounts: string[]) => {
        if (accounts.length > 0) {
          setAccount(ethers.getAddress(accounts[0]));
        } else {
          setAccount(null);
        }
      });

      eth.on('chainChanged', (cid: string) => {
        setChainId(cid);
      });
    }
  }, []);

  const connectWallet = async (): Promise<string | null> => {
    if (typeof window === 'undefined' || !(window as any).ethereum) {
      alert('MetaMask is not detected. Please install MetaMask to interact with on-chain contracts.');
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
      console.error('Wallet connection rejected:', err);
      return null;
    } finally {
      setIsConnecting(false);
    }
  };

  const disconnectWallet = () => {
    setAccount(null);
  };

  const signMessage = async (message: string): Promise<string> => {
    if (!account) throw new Error('Wallet not connected');
    const provider = new ethers.BrowserProvider((window as any).ethereum);
    const signer = await provider.getSigner();
    return await signer.signMessage(message);
  };

  const getContract = (name: string): ethers.Contract | null => {
    if (typeof window === 'undefined' || !(window as any).ethereum) return null;
    const contractMeta = (deploymentArtifacts as any)?.contracts?.[name];
    if (!contractMeta) return null;

    const provider = new ethers.BrowserProvider((window as any).ethereum);
    return new ethers.Contract(contractMeta.address, contractMeta.abi, provider);
  };

  // 11155111 = 0xaa36a7 (Sepolia), 31337 = 0x7a69 (Hardhat Local)
  const isSepoliaOrLocal = chainId === '0xaa36a7' || chainId === '0x7a69' || chainId === '11155111' || chainId === '31337';

  return (
    <Web3Context.Provider
      value={{
        account,
        chainId,
        isConnecting,
        isConnected: !!account,
        isSepoliaOrLocal,
        connectWallet,
        disconnectWallet,
        signMessage,
        getContract,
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
