import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { ethers } from 'ethers';
import { config } from '../config/env';
import { dbStore } from '../db/prisma';
import { UserRole, isDesignatedSuperAdminUser } from '@tendertrace/shared';

export class AuthController {
  static async login(req: Request, res: Response, next: NextFunction) {
    try {
      const normalizedEmail = String(req.body.email || '').trim().toLowerCase();
      const { password } = req.body;
      const user = await dbStore.findUserByEmail(normalizedEmail);

      if (!user) {
        await dbStore.createAuditLog({
          userId: null,
          userRole: null,
          action: 'LOGIN_FAILED',
          resourceType: 'User',
          resourceId: null,
          reason: 'Invalid credentials (unknown email)',
          details: { email: normalizedEmail, reason: 'USER_NOT_FOUND' },
          ipAddress: req.ip,
        });
        return res.status(401).json({
          success: false,
          error: 'Invalid email address or password.',
        });
      }

      if (!user.isActive) {
        await dbStore.createAuditLog({
          userId: user.id,
          userRole: user.role,
          action: 'LOGIN_FAILED',
          resourceType: 'User',
          resourceId: user.id,
          reason: 'Account is suspended or deactivated',
          details: { email: user.email, role: user.role, reason: 'INACTIVE_ACCOUNT' },
          ipAddress: req.ip,
        });
        return res.status(403).json({
          success: false,
          error: 'Account is suspended or deactivated. Please contact platform governance.',
        });
      }

      const isMatch = await bcrypt.compare(password, user.passwordHash);
      if (!isMatch) {
        await dbStore.createAuditLog({
          userId: user.id,
          userRole: user.role,
          action: 'LOGIN_FAILED',
          resourceType: 'User',
          resourceId: user.id,
          reason: 'Invalid password',
          details: { email: user.email, role: user.role, reason: 'INVALID_PASSWORD' },
          ipAddress: req.ip,
        });
        return res.status(401).json({
          success: false,
          error: 'Invalid email address or password.',
        });
      }

      if (user.role === UserRole.SUPER_ADMIN && !isDesignatedSuperAdminUser(user)) {
        await dbStore.createAuditLog({
          userId: user.id,
          userRole: user.role,
          action: 'SUPER_ADMIN_ACCESS_DENIED',
          resourceType: 'User',
          resourceId: user.id,
          reason: 'Non-designated account attempted SUPER_ADMIN login',
          details: { email: user.email, role: user.role },
          ipAddress: req.ip,
        });
        return res.status(403).json({
          success: false,
          error: 'Access Denied. Only the single designated Super Admin account may authenticate with SUPER_ADMIN privileges.',
        });
      }

      const payload = {
        id: user.id,
        email: user.email,
        role: user.role,
      };

      const accessToken = jwt.sign(payload, config.jwt.accessSecret, {
        expiresIn: config.jwt.accessExpiry as any,
      });

      const refreshToken = jwt.sign(payload, config.jwt.refreshSecret, {
        expiresIn: config.jwt.refreshExpiry as any,
      });

      await dbStore.createAuditLog({
        userId: user.id,
        userRole: user.role,
        action: 'USER_LOGIN',
        resourceType: 'User',
        resourceId: user.id,
        details: { email: user.email, role: user.role },
        ipAddress: req.ip,
      });

      return res.json({
        success: true,
        message: 'Authentication successful.',
        data: {
          user: {
            id: user.id,
            email: user.email,
            fullName: user.fullName,
            role: user.role,
            walletAddress: user.walletAddress,
            walletVerified: Boolean(user.walletVerified),
            departmentId: user.departmentId,
            contractorId: user.contractorId,
          },
          tokens: {
            accessToken,
            refreshToken,
          },
        },
      });
    } catch (err) {
      next(err);
    }
  }

  static async register(req: Request, res: Response, next: NextFunction) {
    try {
      const { email, password, fullName, phoneNumber, role, walletAddress } = req.body;

      const requestedRole = role ? String(role).trim() : UserRole.PUBLIC;
      if (requestedRole !== UserRole.PUBLIC && requestedRole !== UserRole.CONTRACTOR) {
        return res.status(403).json({
          success: false,
          error: `Public self-registration is restricted to PUBLIC and CONTRACTOR roles. '${requestedRole}' cannot be self-assigned.`,
        });
      }

      const normalizedEmail = String(email || '').trim().toLowerCase();
      const existing = await dbStore.findUserByEmail(normalizedEmail);
      if (existing) {
        return res.status(409).json({
          success: false,
          error: 'An account with this email address already exists.',
        });
      }

      const passwordHash = await bcrypt.hash(password, 10);

      // walletVerified stays false until proven via cryptographic signature on /auth/link-wallet
      const newUser = await dbStore.createUser({
        email: normalizedEmail,
        passwordHash,
        fullName,
        phoneNumber,
        role: requestedRole,
        walletAddress: walletAddress ? ethers.getAddress(walletAddress) : undefined,
        walletVerified: false,
      });

      return res.status(201).json({
        success: true,
        message: 'Account registered successfully.',
        data: {
          id: newUser.id,
          email: newUser.email,
          fullName: newUser.fullName,
          role: newUser.role,
          walletAddress: newUser.walletAddress,
          walletVerified: Boolean(newUser.walletVerified),
        },
      });
    } catch (err) {
      next(err);
    }
  }

  static async linkWallet(req: Request, res: Response, next: NextFunction) {
    try {
      const { walletAddress, signature, message } = req.body;
      const userId = req.user!.id;

      if (!walletAddress || !signature || !message) {
        return res.status(400).json({
          success: false,
          error: 'walletAddress, signature, and message are required for wallet verification.',
        });
      }

      // Cryptographically verify wallet signature
      const recoveredAddress = ethers.verifyMessage(message, signature);
      if (recoveredAddress.toLowerCase() !== walletAddress.toLowerCase()) {
        return res.status(400).json({
          success: false,
          error: 'Cryptographic signature verification failed. Address does not match signer.',
        });
      }

      const checksumAddress = ethers.getAddress(walletAddress);
      const existingUser = await dbStore.findUserByWallet(checksumAddress);
      if (existingUser && existingUser.id !== userId) {
        return res.status(409).json({
          success: false,
          error: 'This wallet address is already linked to another user account.',
        });
      }

      const updated = await dbStore.updateUser(userId, {
        walletAddress: checksumAddress,
        walletVerified: true,
      });

      await dbStore.createAuditLog({
        userId,
        userRole: req.user!.role,
        action: 'WALLET_LINKED',
        resourceType: 'User',
        resourceId: userId,
        details: { walletAddress: checksumAddress, walletVerified: true },
        ipAddress: req.ip,
      });

      return res.json({
        success: true,
        message: 'Wallet address verified and linked successfully.',
        data: {
          id: updated.id,
          walletAddress: updated.walletAddress,
          walletVerified: Boolean(updated.walletVerified),
        },
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Administrator-only operational role assignment enforcing smart-contract separation rules:
   * - Operational roles require a verified linked wallet.
   * - Contractors and GOVERNMENT_ADMIN accounts cannot hold operational roles simultaneously.
   */
  static async assignRole(req: Request, res: Response, next: NextFunction) {
    try {
      const { userId, role } = req.body;
      const assignableRoles = new Set<string>([
        UserRole.DEPARTMENT_OFFICER,
        UserRole.ENGINEER,
        UserRole.FINANCE_OFFICER,
        UserRole.AUDITOR,
        UserRole.PUBLIC,
      ]);

      if (!assignableRoles.has(role)) {
        return res.status(400).json({
          success: false,
          error: `Role '${role}' cannot be assigned via this operational provisioning endpoint.`,
        });
      }

      const targetUser = await dbStore.findUserById(userId);
      if (!targetUser) {
        return res.status(404).json({ success: false, error: 'Target user not found.' });
      }

      if (targetUser.role === UserRole.SUPER_ADMIN || targetUser.role === UserRole.GOVERNMENT_ADMIN) {
        return res.status(409).json({
          success: false,
          error: 'Role separation violation: administrative accounts (SUPER_ADMIN / GOVERNMENT_ADMIN) cannot be reassigned operational roles.',
        });
      }

      if (targetUser.contractorId || targetUser.role === UserRole.CONTRACTOR) {
        return res.status(409).json({
          success: false,
          error: 'Role separation violation: CONTRACTOR account cannot hold government operational roles.',
        });
      }

      if (role !== UserRole.PUBLIC && (!targetUser.walletAddress || !targetUser.walletVerified)) {
        return res.status(400).json({
          success: false,
          error: 'User must link and cryptographically verify their Ethereum wallet before receiving an operational role.',
        });
      }

      const updated = await dbStore.updateUser(userId, { role });

      await dbStore.createAuditLog({
        userId: req.user!.id,
        userRole: req.user!.role,
        action: 'ROLE_ASSIGNED',
        resourceType: 'User',
        resourceId: userId,
        details: { previousRole: targetUser.role, assignedRole: role, walletAddress: targetUser.walletAddress },
        ipAddress: req.ip,
      });

      return res.json({
        success: true,
        message: `Role '${role}' assigned to ${targetUser.email}.`,
        data: {
          id: updated.id,
          email: updated.email,
          role: updated.role,
          walletAddress: updated.walletAddress,
          walletVerified: Boolean(updated.walletVerified),
        },
      });
    } catch (err) {
      next(err);
    }
  }

  static async getMe(req: Request, res: Response, next: NextFunction) {
    try {
      const user = await dbStore.findUserById(req.user!.id);
      if (!user) {
        return res.status(404).json({ success: false, error: 'User not found.' });
      }

      return res.json({
        success: true,
        data: {
          id: user.id,
          email: user.email,
          fullName: user.fullName,
          role: user.role,
          walletAddress: user.walletAddress,
          walletVerified: Boolean(user.walletVerified),
          departmentId: user.departmentId,
          contractorId: user.contractorId,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  static async refreshToken(req: Request, res: Response, _next: NextFunction) {
    try {
      const { refreshToken } = req.body;
      if (!refreshToken) {
        return res.status(400).json({ success: false, error: 'Refresh token required.' });
      }

      const decoded = jwt.verify(refreshToken, config.jwt.refreshSecret) as any;
      const user = await dbStore.findUserById(decoded.id);

      if (!user || !user.isActive) {
        return res.status(401).json({ success: false, error: 'Invalid refresh token.' });
      }

      if (user.role === UserRole.SUPER_ADMIN && !isDesignatedSuperAdminUser(user)) {
        return res.status(403).json({
          success: false,
          error: 'SUPER_ADMIN session denied for non-designated account.',
        });
      }

      const newAccessToken = jwt.sign(
        { id: user.id, email: user.email, role: user.role },
        config.jwt.accessSecret,
        { expiresIn: config.jwt.accessExpiry as any }
      );

      return res.json({
        success: true,
        data: { accessToken: newAccessToken },
      });
    } catch (err) {
      return res.status(401).json({ success: false, error: 'Invalid or expired refresh token.' });
    }
  }

  static async getNotifications(req: Request, res: Response, next: NextFunction) {
    try {
      const notifications = await dbStore.getNotificationsForUser(req.user!.id);
      return res.json({
        success: true,
        count: notifications.length,
        data: notifications,
      });
    } catch (err) {
      next(err);
    }
  }
}
