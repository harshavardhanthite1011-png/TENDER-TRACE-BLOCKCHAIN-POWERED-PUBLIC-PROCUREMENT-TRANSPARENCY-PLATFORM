import { Request, Response, NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import { UserRole, isDesignatedSuperAdminUser } from '@tendertrace/shared';
import { config } from '../config/env';
import { dbStore } from '../db/prisma';

const PUBLIC_SELF_REGISTRATION_ROLES = new Set<string>([
  UserRole.PUBLIC,
  UserRole.CONTRACTOR,
]);

export function requireRoles(...allowedRoles: (UserRole | string)[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        error: 'Authentication required to access this resource.',
      });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        error: `Access Denied. Your role '${req.user.role}' is not authorized to perform this action.`,
        requiredRoles: allowedRoles,
      });
    }

    next();
  };
}

/**
 * Dedicated Super Admin guard — strictly isolated to the single designated SUPER_ADMIN account.
 */
export function requireSuperAdmin(req: Request, res: Response, next: NextFunction) {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      error: 'Authentication required to access Super Admin governance portal.',
    });
  }
  if (!isDesignatedSuperAdminUser(req.user)) {
    return res.status(403).json({
      success: false,
      error: `Access Denied. Only the single designated SUPER_ADMIN account is authorized; role '${req.user.role}' is not permitted.`,
    });
  }
  next();
}

/**
 * Rate limiter protecting authentication endpoints against brute-force login attempts.
 */
export const loginRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  keyGenerator: (req) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : 'unknown';
    return `${req.ip || 'ip'}:${email}`;
  },
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: 'Too many login attempts for this account. Please wait 15 minutes before retrying.',
  },
});

/**
 * Dedicated rate limiter for Super Admin governance & export endpoints.
 */
export const superAdminRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: 'Too many Super Admin governance requests. Please wait before retrying.',
  },
});

/**
 * Re-authentication guard for critical / irreversible Super Admin actions.
 * Verifies `confirmPassword` against the authenticated Super Admin's stored bcrypt hash.
 */
export async function requireCriticalReauth(req: Request, res: Response, next: NextFunction) {
  if (!isDesignatedSuperAdminUser(req.user)) {
    return res.status(403).json({
      success: false,
      error: 'Designated SUPER_ADMIN authorization required for critical administrative actions.',
    });
  }

  const confirmPassword = typeof req.body?.confirmPassword === 'string' ? req.body.confirmPassword : '';
  if (!confirmPassword) {
    return res.status(400).json({
      success: false,
      error: 'Password re-authentication (`confirmPassword`) is required to confirm this critical administrative action.',
    });
  }

  const adminUser = await dbStore.findUserById(req.user!.id);
  if (!adminUser || !adminUser.isActive || !isDesignatedSuperAdminUser(adminUser)) {
    return res.status(401).json({
      success: false,
      error: 'Designated Super Admin account is inactive or unauthorized.',
    });
  }

  const valid = await bcrypt.compare(confirmPassword, adminUser.passwordHash);
  if (!valid) {
    return res.status(403).json({
      success: false,
      error: 'Re-authentication failed: invalid administrator password.',
    });
  }

  next();
}

/**
 * Public self-registration restriction:
 * Only PUBLIC and CONTRACTOR accounts may self-register.
 * Operational government roles (GOVERNMENT_ADMIN, DEPARTMENT_OFFICER, ENGINEER, FINANCE_OFFICER, AUDITOR)
 * must be provisioned or assigned by an authenticated GOVERNMENT_ADMIN.
 */
export function preventSelfEscalation(req: Request, res: Response, next: NextFunction) {
  const requestedRole = req.body?.role ? String(req.body.role).trim() : UserRole.PUBLIC;
  if (!PUBLIC_SELF_REGISTRATION_ROLES.has(requestedRole)) {
    return res.status(403).json({
      success: false,
      error: `Security Violation: Self-registration is restricted to PUBLIC and CONTRACTOR roles. Assigning '${requestedRole}' requires administrator authorization.`,
    });
  }
  next();
}

/**
 * Rejects `isSimulated: true` write operations when running in production.
 */
export function blockSimulationInProduction(req: Request, res: Response, next: NextFunction) {
  if (config.env === 'production' && req.body?.isSimulated === true) {
    return res.status(403).json({
      success: false,
      error: 'Simulated blockchain operations are strictly prohibited in production.',
    });
  }
  next();
}

/**
 * Requires an authenticated user with a cryptographically verified linked Ethereum wallet
 * for all non-simulated on-chain operations (or all operations in production).
 */
export function requireVerifiedWallet(req: Request, res: Response, next: NextFunction) {
  if (!req.user) {
    return res.status(401).json({ success: false, error: 'Authentication required.' });
  }
  const isSimulated = req.body?.isSimulated === true && config.env !== 'production';
  if (!isSimulated) {
    if (!req.user.walletAddress || !req.user.walletVerified) {
      return res.status(403).json({
        success: false,
        error: 'Verified Ethereum wallet required: link and sign with your wallet (/auth/link-wallet) before performing on-chain operations.',
      });
    }
  }
  next();
}
