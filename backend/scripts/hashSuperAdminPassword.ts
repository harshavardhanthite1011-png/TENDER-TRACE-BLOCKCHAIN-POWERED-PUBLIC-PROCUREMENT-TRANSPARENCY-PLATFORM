import * as bcrypt from 'bcryptjs';
import * as readline from 'readline';
import { DESIGNATED_SUPER_ADMIN_EMAIL } from '@tendertrace/shared';
import { validateSuperAdminPasswordStrength } from '../src/services/superAdminBootstrap';

function promptHiddenPassword(label: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      let buffered = '';
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (chunk) => {
        buffered += chunk;
      });
      process.stdin.on('end', () => {
        const firstLine = buffered.split(/\r?\n/)[0] || '';
        resolve(firstLine);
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
        reject(new Error('Aborted by user.'));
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

async function main() {
  let password = '';
  if (process.stdin.isTTY) {
    password = await promptHiddenPassword(
      `Enter new Super Admin password for ${DESIGNATED_SUPER_ADMIN_EMAIL} (input hidden): `
    );
    const confirm = await promptHiddenPassword('Confirm Super Admin password (input hidden): ');
    if (password !== confirm) {
      throw new Error('Passwords do not match.');
    }
  } else {
    const rl = readline.createInterface({ input: process.stdin, terminal: false });
    const lines: string[] = [];
    for await (const line of rl) {
      lines.push(line);
      if (lines.length >= 2) break;
    }
    password = lines[0] || '';
    if (lines.length >= 2 && lines[0] !== lines[1]) {
      throw new Error('Passwords do not match.');
    }
  }

  validateSuperAdminPasswordStrength(password);
  const hash = await bcrypt.hash(password, 12);

  console.log('\nAdd these lines to your local .env (keep secret; never commit .env or expose passwords):');
  console.log(`SUPER_ADMIN_EMAIL=${DESIGNATED_SUPER_ADMIN_EMAIL}`);
  console.log(`SUPER_ADMIN_PASSWORD_HASH='${hash}'`);
}

main().catch((err) => {
  console.error('❌ Failed to generate Super Admin hash:', err?.message || err);
  process.exit(1);
});
