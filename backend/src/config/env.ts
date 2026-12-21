import * as dotenv from 'dotenv';
import * as fs from 'fs';
import * as path from 'path';
import { DESIGNATED_SUPER_ADMIN_EMAIL } from '@tendertrace/shared';

const candidateEnvPaths = [
  path.resolve(__dirname, '../../../.env'), // <workspaceRoot>/.env (from src/config or dist/config)
  path.resolve(__dirname, '../../.env'),    // backend/.env (symlink or package-local .env)
  path.resolve(process.cwd(), '.env'),      // fallback current working directory
];

for (const envPath of candidateEnvPaths) {
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath });
    break;
  }
}

const DEV_JWT_ACCESS_FALLBACK = 'tendertrace_super_secret_access_jwt_key_2026_dev_only';
const DEV_JWT_REFRESH_FALLBACK = 'tendertrace_super_secret_refresh_jwt_key_2026_dev_only';
const INSECURE_PLACEHOLDER_PREFIXES = [
  'tendertrace_super_secret',
  'changeme',
  'default',
  'secret',
];

export function isConfiguredPostgresUrl(url: string | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed.startsWith('postgres://') && !trimmed.startsWith('postgresql://')) return false;
  if (trimmed.includes('<YOUR_POSTGRES_PASSWORD>')) return false;
  return true;
}

export function validateProductionConfig(envObj: NodeJS.ProcessEnv): {
  accessSecret: string;
  refreshSecret: string;
  databaseUrl: string;
} {
  const nodeEnv = envObj.NODE_ENV || 'development';
  const accessSecret = envObj.JWT_ACCESS_SECRET;
  const refreshSecret = envObj.JWT_REFRESH_SECRET;
  const databaseUrl = envObj.DATABASE_URL;

  if (nodeEnv === 'production') {
    const validateSecret = (name: string, value: string | undefined) => {
      if (!value || value.trim().length < 32) {
        throw new Error(`SECURITY_CONFIG_ERROR: ${name} must be explicitly configured with at least 32 characters in production.`);
      }
      const lower = value.toLowerCase();
      if (INSECURE_PLACEHOLDER_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
        throw new Error(`SECURITY_CONFIG_ERROR: ${name} cannot use an insecure fallback or placeholder value in production.`);
      }
    };
    validateSecret('JWT_ACCESS_SECRET', accessSecret);
    validateSecret('JWT_REFRESH_SECRET', refreshSecret);
    if (accessSecret === refreshSecret) {
      throw new Error('SECURITY_CONFIG_ERROR: JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct in production.');
    }
    if (!isConfiguredPostgresUrl(databaseUrl)) {
      throw new Error('SECURITY_CONFIG_ERROR: DATABASE_URL (PostgreSQL with valid credentials) must be explicitly configured in production.');
    }
    return {
      accessSecret: accessSecret!,
      refreshSecret: refreshSecret!,
      databaseUrl: databaseUrl!,
    };
  }

  return {
    accessSecret: accessSecret || DEV_JWT_ACCESS_FALLBACK,
    refreshSecret: refreshSecret || DEV_JWT_REFRESH_FALLBACK,
    databaseUrl: databaseUrl || '',
  };
}

const rawSepoliaRpc = (process.env.SEPOLIA_RPC_URL || '').trim().replace(/^["']|["']$/g, '');

export function isConfiguredSepoliaRpcUrl(url: string | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim().replace(/^["']|["']$/g, '');
  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) return false;
  if (trimmed.includes('your_alchemy_api_key') || trimmed.endsWith('/demo')) return false;
  if (trimmed.includes('127.0.0.1') || trimmed.includes('localhost')) return false;
  return true;
}

const resolvedJwtSecrets = validateProductionConfig(process.env);

const resolvedUploadsDir = path.resolve(
  process.env.UPLOAD_DIR || (process.env.VERCEL ? '/tmp/tendertrace-uploads' : './uploads')
);
const extraCorsOrigins = (process.env.CORS_ALLOWED_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

export const config = {
  env: process.env.NODE_ENV || 'development',
  port: parseInt(process.env.PORT || '5000', 10),
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:5173',
  adminUrl: process.env.ADMIN_URL || 'http://localhost:5174',
  corsAllowedOrigins: extraCorsOrigins,
  usePostgres: isConfiguredPostgresUrl(resolvedJwtSecrets.databaseUrl),
  jwt: {
    accessSecret: resolvedJwtSecrets.accessSecret,
    refreshSecret: resolvedJwtSecrets.refreshSecret,
    accessExpiry: process.env.JWT_ACCESS_EXPIRY || '15m',
    refreshExpiry: process.env.JWT_REFRESH_EXPIRY || '7d',
  },
  databaseUrl: resolvedJwtSecrets.databaseUrl || 'postgresql://postgres:postgres@localhost:5432/tendertrace?schema=public',
  blockchain: {
    rpcUrl: rawSepoliaRpc || 'https://rpc.sepolia.org',
    network: 'sepolia',
    chainId: 11155111,
  },
  uploads: {
    dir: resolvedUploadsDir,
    maxFileSizeMb: parseInt(process.env.MAX_FILE_SIZE_MB || '10', 10),
  },
  superAdmin: {
    designatedEmail: DESIGNATED_SUPER_ADMIN_EMAIL,
  },
};
