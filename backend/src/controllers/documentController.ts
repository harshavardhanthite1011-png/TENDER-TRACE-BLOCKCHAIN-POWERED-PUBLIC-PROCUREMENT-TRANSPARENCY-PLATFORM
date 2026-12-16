import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import { dbStore } from '../db/prisma';

export class DocumentController {
  static async uploadDocument(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.file) {
        return res.status(400).json({ success: false, error: 'No document file uploaded.' });
      }

      // Compute cryptographic SHA-256 hash of uploaded file
      const fileBuffer = fs.readFileSync(req.file.path);
      const hash = crypto.createHash('sha256').update(fileBuffer).digest('hex');

      return res.status(201).json({
        success: true,
        message: 'Document uploaded and cryptographic hash computed successfully.',
        data: {
          fileName: req.file.originalname,
          filePath: `/uploads/${req.file.filename}`,
          fileSizeBytes: req.file.size,
          mimeType: req.file.mimetype,
          sha256Hash: hash,
          uploadedAt: new Date(),
        },
      });
    } catch (err) {
      next(err);
    }
  }

  static async verifyFileHash(req: Request, res: Response, next: NextFunction) {
    try {
      const { expectedHash, providedHash } = req.body;
      const isMatch = !!expectedHash && expectedHash?.toLowerCase() === providedHash?.toLowerCase();

      return res.json({
        success: true,
        isMatch,
        message: isMatch
          ? 'Cryptographic integrity verified: Document content matches on-chain anchor.'
          : 'Tamper warning: Document hash does NOT match on-chain record.',
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Verifies document authenticity by accepting an uploaded file and checking its SHA-256
   * against either an explicitly supplied expectedHash or a recorded milestone's evidenceHash.
   */
  static async verifyUploadedFile(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.file) {
        return res.status(400).json({ success: false, error: 'No document file uploaded for verification.' });
      }

      const { expectedHash, milestoneId } = req.body;
      const fileBuffer = fs.readFileSync(req.file.path);
      const computedHash = crypto.createHash('sha256').update(fileBuffer).digest('hex');

      let targetExpectedHash = expectedHash;
      if (!targetExpectedHash && milestoneId) {
        const milestone = await dbStore.getMilestoneById(milestoneId);
        targetExpectedHash = milestone?.evidenceHash;
      }

      const isMatch = !!targetExpectedHash && targetExpectedHash.toLowerCase() === computedHash.toLowerCase();

      return res.json({
        success: true,
        isMatch,
        fileName: req.file.originalname,
        fileSizeBytes: req.file.size,
        computedHash,
        expectedHash: targetExpectedHash || null,
        message: isMatch
          ? 'Cryptographic integrity verified: Uploaded document matches the on-chain recorded anchor.'
          : 'Tamper warning: Uploaded file SHA-256 hash does NOT match the expected recorded anchor.',
      });
    } catch (err) {
      next(err);
    }
  }
}
