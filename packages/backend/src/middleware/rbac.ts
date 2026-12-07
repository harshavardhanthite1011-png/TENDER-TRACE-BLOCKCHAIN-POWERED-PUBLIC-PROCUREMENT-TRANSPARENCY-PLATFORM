import { Request, Response, NextFunction } from 'express';
import { UserRole } from '@tendertrace/shared';
import { config } from '../config/env';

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
