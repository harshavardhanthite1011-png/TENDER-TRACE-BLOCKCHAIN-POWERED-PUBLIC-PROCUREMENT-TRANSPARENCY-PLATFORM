import * as dotenv from 'dotenv';
import * as path from 'path';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

export const config = {
  env: process.env.NODE_ENV || 'development',
  port: parseInt(process.env.PORT || '5000', 10),
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:5173',
  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET || 'tendertrace_super_secret_access_jwt_key_2026_xyz',
    refreshSecret: process.env.JWT_REFRESH_SECRET || 'tendertrace_super_secret_refresh_jwt_key_2026_xyz',
    accessExpiry: process.env.JWT_ACCESS_EXPIRY || '15m',
    refreshExpiry: process.env.JWT_REFRESH_EXPIRY || '7d',
  },
  databaseUrl: process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/tendertrace?schema=public',
  blockchain: {
    rpcUrl: process.env.SEPOLIA_RPC_URL || 'http://127.0.0.1:8545',
    network: process.env.HARDHAT_NETWORK || 'hardhat',
  },
  uploads: {
    dir: path.resolve(process.env.UPLOAD_DIR || './uploads'),
    maxFileSizeMb: parseInt(process.env.MAX_FILE_SIZE_MB || '10', 10),
  }
};
