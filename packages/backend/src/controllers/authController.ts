import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { ethers } from 'ethers';
import { config } from '../config/env';
import { dbStore } from '../db/prisma';
import { UserRole } from '@tendertrace/shared';

export class AuthController {
  static async login(req: Request, res: Response, next: NextFunction) {
    try {
      const { email, password } = req.body;
      const user = dbStore.findUserByEmail(email);

      if (!user) {
        return res.status(401).json({
          success: false,
          error: 'Invalid email address or password.',
        });
      }

      const isMatch = await bcrypt.compare(password, user.passwordHash);
      if (!isMatch) {
        return res.status(401).json({
          success: false,
          error: 'Invalid email address or password.',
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

      dbStore.createAuditLog({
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

      const existing = dbStore.findUserByEmail(email);
      if (existing) {
        return res.status(409).json({
          success: false,
          error: 'An account with this email address already exists.',
        });
      }

      // Prohibit self-granting GOVERNMENT_ADMIN
      const userRole = role === UserRole.GOVERNMENT_ADMIN ? UserRole.PUBLIC : (role || UserRole.PUBLIC);
      const passwordHash = await bcrypt.hash(password, 10);

      const newUser = dbStore.createUser({
        email,
        passwordHash,
        fullName,
        phoneNumber,
        role: userRole,
        walletAddress: walletAddress ? ethers.getAddress(walletAddress) : undefined,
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
      const existingUser = dbStore.findUserByWallet(checksumAddress);
      if (existingUser && existingUser.id !== userId) {
        return res.status(409).json({
          success: false,
          error: 'This wallet address is already linked to another user account.',
        });
      }

      const updated = dbStore.updateUser(userId, { walletAddress: checksumAddress });

      dbStore.createAuditLog({
        userId,
        userRole: req.user!.role,
        action: 'WALLET_LINKED',
        resourceType: 'User',
        resourceId: userId,
        details: { walletAddress: checksumAddress },
        ipAddress: req.ip,
      });

      return res.json({
        success: true,
        message: 'Wallet address verified and linked successfully.',
        data: {
          id: updated.id,
          walletAddress: updated.walletAddress,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  static async getMe(req: Request, res: Response, next: NextFunction) {
    try {
      const user = dbStore.findUserById(req.user!.id);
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
          departmentId: user.departmentId,
          contractorId: user.contractorId,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  static async refreshToken(req: Request, res: Response, next: NextFunction) {
    try {
      const { refreshToken } = req.body;
      if (!refreshToken) {
        return res.status(400).json({ success: false, error: 'Refresh token required.' });
      }

      const decoded = jwt.verify(refreshToken, config.jwt.refreshSecret) as any;
      const user = dbStore.findUserById(decoded.id);

      if (!user || !user.isActive) {
        return res.status(401).json({ success: false, error: 'Invalid refresh token.' });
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
}
