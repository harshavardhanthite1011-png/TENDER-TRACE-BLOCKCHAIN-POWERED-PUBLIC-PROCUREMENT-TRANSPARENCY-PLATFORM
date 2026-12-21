import * as fs from 'fs';
import * as path from 'path';
import { DESIGNATED_SUPER_ADMIN_EMAIL } from '@tendertrace/shared';

const BCRYPT_HASH_PATTERN = /^\$2[aby]\$(1[0-9]|2[0-9]|3[01])\$[./A-Za-z0-9]{53}$/;

export function upsertSuperAdminEnvFile(
  envFilePath: string,
  email: string,
  passwordHash: string
): void {
  const normalizedEmail = stripWrappingQuotes(email).trim().toLowerCase();
  if (normalizedEmail !== DESIGNATED_SUPER_ADMIN_EMAIL) {
    throw new Error(`Refusing to write non-designated email '${normalizedEmail}' to env file.`);
  }
  const normalizedHash = stripWrappingQuotes(passwordHash);
  if (!isValidBcryptHash(normalizedHash)) {
    throw new Error('Refusing to write invalid bcrypt hash to env file.');
  }

  const existingContent = fs.existsSync(envFilePath)
    ? fs.readFileSync(envFilePath, 'utf8')
    : '';
  const lines = existingContent.length > 0 ? existingContent.split(/\r?\n/) : [];

  const filtered = lines.filter(
    (line) =>
      !/^\s*SUPER_ADMIN_EMAIL\s*=/.test(line) &&
      !/^\s*SUPER_ADMIN_PASSWORD_HASH\s*=/.test(line) &&
      !/^\s*SUPER_ADMIN_PASSWORD\s*=/.test(line)
  );
  while (filtered.length > 0 && filtered[filtered.length - 1] === '') {
    filtered.pop();
  }

  filtered.push(`SUPER_ADMIN_EMAIL=${normalizedEmail}`);
  filtered.push(`SUPER_ADMIN_PASSWORD_HASH='${normalizedHash}'`);

  const dir = path.dirname(envFilePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(envFilePath, filtered.join('\n') + '\n', { mode: 0o600 });
}

export function stripWrappingQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function isValidBcryptHash(hash: string): boolean {
  const normalized = stripWrappingQuotes(hash || '');
  return BCRYPT_HASH_PATTERN.test(normalized);
}

export function validateSuperAdminPasswordStrength(password: string): void {
  if (!password || password.length < 8) {
    throw new Error('Super Admin password must be at least 8 characters long.');
  }
  const hasLetter = /[A-Za-z]/.test(password);
  const hasDigit = /[0-9]/.test(password);
  if (!hasLetter || !hasDigit) {
    throw new Error('Super Admin password must include at least one letter and one number.');
  }
  const lower = password.toLowerCase();
  if (
    lower === '12345678' ||
    lower.includes('password@123') ||
    lower.includes('changeme') ||
    lower.includes('your_')
  ) {
    throw new Error('Super Admin password cannot use a default or placeholder value.');
  }
}

export interface BootstrapPrismaAdapter {
  user: {
    findMany: (args: { where: { role: any }; select?: any }) => Promise<Array<{ id: string; email: string }>>;
    findUnique: (args: { where: { email: string } }) => Promise<any>;
    create: (args: { data: any }) => Promise<any>;
    update: (args: { where: { id: string }; data: any }) => Promise<any>;
  };
  auditLog: {
    create: (args: { data: any }) => Promise<any>;
  };
}

export interface BootstrapSuperAdminOptions {
  email: string;
  passwordHash: string;
  plaintextPasswordEnv?: string;
  fullName?: string;
  rotatePassword?: boolean;
  promoteExisting?: boolean;
}

export interface BootstrapSuperAdminResult {
  status: 'CREATED' | 'PRESERVED' | 'ROTATED' | 'PROMOTED';
  userId: string;
  email: string;
}

export async function bootstrapDesignatedSuperAdmin(
  prisma: BootstrapPrismaAdapter,
  options: BootstrapSuperAdminOptions
): Promise<BootstrapSuperAdminResult> {
  if (options.plaintextPasswordEnv && options.plaintextPasswordEnv.trim().length > 0) {
    throw new Error(
      "Plaintext SUPER_ADMIN_PASSWORD is disabled for security. Generate a bcrypt hash with 'npm run superadmin:hash --workspace=@tendertrace/backend' and set SUPER_ADMIN_PASSWORD_HASH."
    );
  }

  const normalizedEmail = stripWrappingQuotes(options.email || '').trim().toLowerCase();
  if (normalizedEmail !== DESIGNATED_SUPER_ADMIN_EMAIL) {
    throw new Error(
      `Invalid SUPER_ADMIN_EMAIL '${normalizedEmail || '(empty)'}'. Only '${DESIGNATED_SUPER_ADMIN_EMAIL}' may be bootstrapped as Super Admin.`
    );
  }

  const normalizedHash = stripWrappingQuotes(options.passwordHash || '');
  if (!isValidBcryptHash(normalizedHash)) {
    throw new Error(
      "SUPER_ADMIN_PASSWORD_HASH must be a valid bcrypt hash ($2a$/$2b$/$2y$ with cost >= 10). Generate one safely via 'npm run superadmin:hash --workspace=@tendertrace/backend'."
    );
  }

  const fullName = (options.fullName || 'Platform Governance Super Admin').trim();

  // Enforce strict single Super Admin invariant
  const existingSuperAdmins = await prisma.user.findMany({
    where: { role: 'SUPER_ADMIN' },
    select: { id: true, email: true },
  });
  const unauthorizedSuperAdmin = existingSuperAdmins.find(
    (u) => u.email.trim().toLowerCase() !== DESIGNATED_SUPER_ADMIN_EMAIL
  );
  if (unauthorizedSuperAdmin) {
    throw new Error(
      `Multiple or unauthorized SUPER_ADMIN accounts detected ('${unauthorizedSuperAdmin.email}'). Resolve duplicate privileges before bootstrapping.`
    );
  }

  const existing = await prisma.user.findUnique({
    where: { email: DESIGNATED_SUPER_ADMIN_EMAIL },
  });

  if (existing) {
    if (existing.contractorId || existing.role === 'CONTRACTOR') {
      throw new Error('Refusing to promote a CONTRACTOR account to SUPER_ADMIN (role separation violation).');
    }

    if (existing.role === 'SUPER_ADMIN') {
      if (!options.rotatePassword) {
        return {
          status: 'PRESERVED',
          userId: existing.id,
          email: existing.email,
        };
      }

      const rotated = await prisma.user.update({
        where: { id: existing.id },
        data: {
          fullName,
          passwordHash: normalizedHash,
          isActive: true,
          suspendedAt: null,
          suspendedById: null,
          suspensionReason: null,
        },
      });
      await prisma.auditLog.create({
        data: {
          userId: rotated.id,
          userRole: 'SUPER_ADMIN',
          action: 'SUPER_ADMIN_PASSWORD_ROTATED',
          resourceType: 'User',
          resourceId: rotated.id,
          previousValue: 'SUPER_ADMIN',
          newValue: 'SUPER_ADMIN',
          reason: 'Explicit CLI Super Admin credential rotation (--rotate-password)',
          details: { email: rotated.email, rotated: true },
        },
      });
      return {
        status: 'ROTATED',
        userId: rotated.id,
        email: rotated.email,
      };
    }

    if (!options.promoteExisting) {
      throw new Error(
        `Account '${DESIGNATED_SUPER_ADMIN_EMAIL}' already exists with role '${existing.role}'. Refusing automatic promotion; pass --promote-existing explicitly after verifying ownership.`
      );
    }

    const promoted = await prisma.user.update({
      where: { id: existing.id },
      data: {
        role: 'SUPER_ADMIN',
        fullName,
        passwordHash: normalizedHash,
        isActive: true,
        suspendedAt: null,
        suspendedById: null,
        suspensionReason: null,
      },
    });
    await prisma.auditLog.create({
      data: {
        userId: promoted.id,
        userRole: 'SUPER_ADMIN',
        action: 'SUPER_ADMIN_BOOTSTRAPPED',
        resourceType: 'User',
        resourceId: promoted.id,
        previousValue: existing.role,
        newValue: 'SUPER_ADMIN',
        reason: 'Explicit CLI promotion of designated Super Admin account with fresh hash',
        details: { email: promoted.email, promoted: true },
      },
    });
    return {
      status: 'PROMOTED',
      userId: promoted.id,
      email: promoted.email,
    };
  }

  const created = await prisma.user.create({
    data: {
      email: DESIGNATED_SUPER_ADMIN_EMAIL,
      passwordHash: normalizedHash,
      fullName,
      role: 'SUPER_ADMIN',
      isActive: true,
      walletVerified: false,
    },
  });

  await prisma.auditLog.create({
    data: {
      userId: created.id,
      userRole: 'SUPER_ADMIN',
      action: 'SUPER_ADMIN_BOOTSTRAPPED',
      resourceType: 'User',
      resourceId: created.id,
      newValue: 'SUPER_ADMIN',
      reason: 'Initial CLI Super Admin bootstrap',
      details: { email: created.email, created: true },
    },
  });

  return {
    status: 'CREATED',
    userId: created.id,
    email: created.email,
  };
}
