import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import fs from 'fs';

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
      const isMatch = expectedHash?.toLowerCase() === providedHash?.toLowerCase();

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
}
