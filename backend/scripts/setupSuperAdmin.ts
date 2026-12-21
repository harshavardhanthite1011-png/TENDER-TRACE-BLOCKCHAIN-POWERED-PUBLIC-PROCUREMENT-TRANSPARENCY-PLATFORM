import '../src/config/env';
import * as fs from 'fs';
import * as path from 'path';
import * as bcrypt from 'bcryptjs';
import * as readline from 'readline';
import { PrismaClient } from '@prisma/client';
import { DESIGNATED_SUPER_ADMIN_EMAIL } from '@tendertrace/shared';
import {
  bootstrapDesignatedSuperAdmin,
  upsertSuperAdminEnvFile,
  validateSuperAdminPasswordStrength,
} from '../src/services/superAdminBootstrap';

function promptHiddenPassword(label: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      let buffered = '';
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (chunk) => {
        buffered += chunk;
      });
      process.stdin.on('end', () => {
        resolve((buffered.split(/\r?\n/)[0] || '').trim());
      });
      process.stdin.on('error', reject);
      return;
    }

    process.stdout.write(label);
    const stdin = process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');

    let value = '';
    const onData = (ch: string) => {
      if (ch === '\u0003') {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.removeListener('data', onData);
        process.stdout.write('\n');
        reject(new Error('Setup cancelled by user.'));
        return;
      }
      if (ch === '\r' || ch === '\n') {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.removeListener('data', onData);
        process.stdout.write('\n');
        resolve(value);
        return;
      }
      if (ch === '\u007f' || ch === '\b') {
        if (value.length > 0) {
          value = value.slice(0, -1);
          process.stdout.write('\b \b');
        }
        return;
      }
      value += ch;
      process.stdout.write('*');
    };

    stdin.on('data', onData);
  });
}

function resolveWritableEnvPath(): string {
  const rootEnv = path.resolve(__dirname, '../../.env');
  const backendEnv = path.resolve(__dirname, '../.env');
  if (fs.existsSync(rootEnv)) return fs.realpathSync(rootEnv);
  if (fs.existsSync(backendEnv)) return fs.realpathSync(backendEnv);
  return rootEnv;
}

async function readValidatedPassword(): Promise<string> {
  if (!process.stdin.isTTY) {
    const rl = readline.createInterface({ input: process.stdin, terminal: false });
    const lines: string[] = [];
    for await (const line of rl) {
      lines.push(line);
      if (lines.length >= 2) break;
    }
    const pwd = lines[0] || '';
    if (lines.length >= 2 && lines[0] !== lines[1]) {
      throw new Error('Passwords do not match.');
    }
    validateSuperAdminPasswordStrength(pwd);
    return pwd;
  }

  console.log(`\n🔐 Super Admin Setup for ${DESIGNATED_SUPER_ADMIN_EMAIL}`);
  console.log('   Password requirement: at least 8 characters including letters and numbers.\n');

  for (let attempt = 1; attempt <= 3; attempt++) {
    const pwd = await promptHiddenPassword('Enter Super Admin password (hidden): ');
    const confirm = await promptHiddenPassword('Confirm Super Admin password (hidden): ');
    if (pwd !== confirm) {
      console.error('❌ Passwords do not match. Please try again.\n');
      continue;
    }
    try {
      validateSuperAdminPasswordStrength(pwd);
      return pwd;
    } catch (err: any) {
      console.error(`❌ ${err?.message || 'Password does not meet requirements.'} Please try again.\n`);
    }
  }

  throw new Error('Maximum password entry attempts exceeded.');
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const rotatePassword = args.has('--rotate-password');
  const promoteExisting = args.has('--promote-existing');

  const prisma = new PrismaClient();

  try {
    const existing = await prisma.user.findUnique({
      where: { email: DESIGNATED_SUPER_ADMIN_EMAIL },
      select: { id: true, email: true, role: true },
    });

    if (existing && existing.role === 'SUPER_ADMIN' && !rotatePassword) {
      console.log(
        `ℹ️ SUPER_ADMIN account already exists: ${existing.email} (id=${existing.id}) — existing password preserved. Re-run with '-- --rotate-password' to update credentials.`
      );
      return;
    }

    const password = await readValidatedPassword();
    const passwordHash = await bcrypt.hash(password, 12);
    const envPath = resolveWritableEnvPath();

    const result = await bootstrapDesignatedSuperAdmin(prisma as any, {
      email: DESIGNATED_SUPER_ADMIN_EMAIL,
      passwordHash,
      fullName: 'Platform Governance Super Admin',
      rotatePassword,
      promoteExisting,
    });

    upsertSuperAdminEnvFile(envPath, DESIGNATED_SUPER_ADMIN_EMAIL, passwordHash);
    console.log(
      `✅ Bootstrapped designated SUPER_ADMIN account in PostgreSQL: ${result.email} (id=${result.userId}, status=${result.status})`
    );
    console.log(`🔒 Stored bcrypt hash (not plaintext) in local gitignored ${path.basename(envPath)}.`);
    console.log('🌐 You can now sign in at http://localhost:5174/login');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('❌ Super Admin interactive setup failed:', err?.message || err);
  process.exit(1);
});
