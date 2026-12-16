import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config/env';
import { dbStore } from '../db/prisma';

export interface AuthUser {
  id: string;
  email: string;
  role: string;
  fullName: string;
  walletAddress?: string;
  walletVerified?: boolean;
  departmentId?: string;
  contractorId?: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export async function authenticateJWT(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({
      success: false,
      error: 'Authentication token missing or invalid. Please log in.',
    });
  }

  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, config.jwt.accessSecret) as any;
    const user = await dbStore.findUserById(decoded.id);

    if (!user || !user.isActive) {
      return res.status(401).json({
        success: false,
        error: 'User account is inactive or no longer exists.',
      });
    }

    req.user = {
      id: user.id,
      email: user.email,
      role: user.role,
      fullName: user.fullName,
      walletAddress: user.walletAddress ?? undefined,
      walletVerified: Boolean(user.walletVerified),
      departmentId: user.departmentId ?? undefined,
      contractorId: user.contractorId ?? undefined,
    };

    next();
  } catch (err: any) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({
        success: false,
        error: 'Session expired. Please refresh your session or log in again.',
      });
    }
    return res.status(401).json({
      success: false,
      error: 'Invalid authentication token.',
    });
  }
}

// Optional auth for public routes where logged-in user context is useful but not required
export async function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return next();
  }
  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, config.jwt.accessSecret) as any;
    const user = await dbStore.findUserById(decoded.id);
    if (user && user.isActive) {
      req.user = {
        id: user.id,
        email: user.email,
        role: user.role,
        fullName: user.fullName,
        walletAddress: user.walletAddress ?? undefined,
        walletVerified: Boolean(user.walletVerified),
        departmentId: user.departmentId ?? undefined,
        contractorId: user.contractorId ?? undefined,
      };
    }
  } catch {
    // Ignore invalid token on optional routes
  }
  next();
}
