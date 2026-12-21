import '../src/config/env';
import { PrismaClient } from '@prisma/client';
import { bootstrapDesignatedSuperAdmin } from '../src/services/superAdminBootstrap';

async function main() {
  const args = new Set(process.argv.slice(2));
  const rotatePassword = args.has('--rotate-password');
  const promoteExisting = args.has('--promote-existing');

  const prisma = new PrismaClient();
  try {
    const result = await bootstrapDesignatedSuperAdmin(prisma as any, {
      email: process.env.SUPER_ADMIN_EMAIL || '',
      passwordHash: process.env.SUPER_ADMIN_PASSWORD_HASH || '',
      plaintextPasswordEnv: process.env.SUPER_ADMIN_PASSWORD,
      fullName: process.env.SUPER_ADMIN_NAME || 'Platform Governance Super Admin',
      rotatePassword,
      promoteExisting,
    });

    if (result.status === 'CREATED') {
      console.log(`✅ Created single designated SUPER_ADMIN account: ${result.email} (id=${result.userId})`);
    } else if (result.status === 'PRESERVED') {
      console.log(`ℹ️ SUPER_ADMIN account already exists: ${result.email} (id=${result.userId}) — existing credentials preserved (use --rotate-password to rotate intentionally).`);
    } else if (result.status === 'ROTATED') {
      console.log(`✅ Rotated SUPER_ADMIN credentials for: ${result.email} (id=${result.userId})`);
    } else if (result.status === 'PROMOTED') {
      console.log(`✅ Promoted designated SUPER_ADMIN account: ${result.email} (id=${result.userId})`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('❌ Super Admin bootstrap failed:', err?.message || err);
  process.exit(1);
});
