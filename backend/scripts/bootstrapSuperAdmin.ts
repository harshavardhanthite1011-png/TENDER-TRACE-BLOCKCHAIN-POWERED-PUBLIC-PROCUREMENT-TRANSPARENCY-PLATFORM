import '../config/env';
import * as bcrypt from 'bcryptjs';
import { PrismaClient, Role } from '@prisma/client';

async function bootstrapSuperAdmin() {
  const email = (process.env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.SUPER_ADMIN_PASSWORD || '';
  const fullName = (process.env.SUPER_ADMIN_NAME || 'Platform Governance Super Admin').trim();

  if (!email || !email.includes('@')) {
    throw new Error('SUPER_ADMIN_EMAIL environment variable is required and must be a valid email address.');
  }
  if (!password || password.length < 12) {
    throw new Error('SUPER_ADMIN_PASSWORD environment variable is required and must be at least 12 characters long.');
  }
  const lowerPwd = password.toLowerCase();
  if (lowerPwd.includes('password@123') || lowerPwd.includes('changeme') || lowerPwd.includes('your_')) {
    throw new Error('SUPER_ADMIN_PASSWORD cannot use a default or placeholder value.');
  }

  const prisma = new PrismaClient();
  try {
    const passwordHash = await bcrypt.hash(password, 12);
    const existing = await prisma.user.findUnique({ where: { email } });

    if (existing) {
      if (existing.contractorId || existing.role === Role.CONTRACTOR) {
        throw new Error('Refusing to promote a CONTRACTOR account to SUPER_ADMIN (role separation violation).');
      }
      const updated = await prisma.user.update({
        where: { id: existing.id },
        data: {
          role: Role.SUPER_ADMIN,
          fullName,
          passwordHash,
          isActive: true,
          suspendedAt: null,
          suspendedById: null,
          suspensionReason: null,
        },
      });
      await prisma.auditLog.create({
        data: {
          userId: updated.id,
          userRole: Role.SUPER_ADMIN,
          action: 'SUPER_ADMIN_BOOTSTRAPPED',
          resourceType: 'User',
          resourceId: updated.id,
          previousValue: existing.role,
          newValue: Role.SUPER_ADMIN,
          reason: 'CLI Super Admin bootstrap (password updated/verified)',
          details: { email: updated.email, promoted: true },
        },
      });
      console.log(`✅ Updated and verified SUPER_ADMIN account: ${updated.email} (id=${updated.id})`);
    } else {
      const created = await prisma.user.create({
        data: {
          email,
          passwordHash,
          fullName,
          role: Role.SUPER_ADMIN,
          isActive: true,
          walletVerified: false,
        },
      });
      await prisma.auditLog.create({
        data: {
          userId: created.id,
          userRole: Role.SUPER_ADMIN,
          action: 'SUPER_ADMIN_BOOTSTRAPPED',
          resourceType: 'User',
          resourceId: created.id,
          newValue: Role.SUPER_ADMIN,
          reason: 'Initial CLI Super Admin bootstrap',
          details: { email: created.email, created: true },
        },
      });
      console.log(`✅ Created SUPER_ADMIN account: ${created.email} (id=${created.id})`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

bootstrapSuperAdmin().catch((err) => {
  console.error('❌ Super Admin bootstrap failed:', err?.message || err);
  process.exit(1);
});
