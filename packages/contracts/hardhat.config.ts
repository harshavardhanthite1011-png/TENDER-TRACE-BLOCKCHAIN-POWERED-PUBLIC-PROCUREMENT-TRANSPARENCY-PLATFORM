import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";
import * as dotenv from "dotenv";
import * as dns from "dns";
import * as path from "path";

// Prefer IPv4 DNS ordering to avoid Node undici 10s IPv6 connect timeouts against Sepolia RPC endpoints
dns.setDefaultResultOrder("ipv4first");

// Load environment variables from repository root (.env) and local package directory (.env)
dotenv.config({ path: path.resolve(__dirname, "../../.env") });
dotenv.config({ path: path.resolve(__dirname, ".env") });

// Sanitize RPC URL: trim whitespace and remove potential bounding quotes
const rawRpcUrl = (process.env.SEPOLIA_RPC_URL || "").trim().replace(/^["']|["']$/g, "");
const SEPOLIA_RPC_URL = rawRpcUrl || "https://eth-sepolia.g.alchemy.com/v2/demo";

// Sanitize deployer private key: trim quotes/whitespace and accept only valid 32-byte hex keys
const rawPrivateKey = (process.env.DEPLOYER_PRIVATE_KEY || "").trim().replace(/^["']|["']$/g, "");
const formattedPrivateKey = /^(0x)?[0-9a-fA-F]{64}$/.test(rawPrivateKey)
  ? (rawPrivateKey.startsWith("0x") ? rawPrivateKey : `0x${rawPrivateKey}`)
  : null;
const DEPLOYER_PRIVATE_KEYS = formattedPrivateKey ? [formattedPrivateKey] : [];

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.24",
    settings: {
      optimizer: {
        enabled: true,
        runs: 200,
      },
      viaIR: true,
    },
  },
  networks: {
    hardhat: {
      chainId: 31337,
    },
    localhost: {
      url: "http://127.0.0.1:8545",
      chainId: 31337,
    },
    sepolia: {
      url: SEPOLIA_RPC_URL,
      accounts: DEPLOYER_PRIVATE_KEYS,
      chainId: 11155111,
      timeout: 60000,
    },
  },
  paths: {
    sources: "./contracts",
    tests: "./test",
    cache: "./cache",
    artifacts: "./artifacts",
  },
};

export default config;
