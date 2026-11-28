import { Request, Response, NextFunction } from 'express';
import { UserRole } from '@tendertrace/shared';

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
 * Security Rule: Self-escalation prevention
 * Rejects requests if any user attempts to assign themselves or others GOVERNMENT_ADMIN without root authorization.
 */
export function preventSelfEscalation(req: Request, res: Response, next: NextFunction) {
  const targetRole = req.body.role;
  if (targetRole === UserRole.GOVERNMENT_ADMIN) {
    if (!req.user || req.user.role !== UserRole.GOVERNMENT_ADMIN) {
      return res.status(403).json({
        success: false,
        error: 'Security Violation: Granting the GOVERNMENT_ADMIN role requires existing administrator privileges.',
      });
    }
  }
  next();
}
