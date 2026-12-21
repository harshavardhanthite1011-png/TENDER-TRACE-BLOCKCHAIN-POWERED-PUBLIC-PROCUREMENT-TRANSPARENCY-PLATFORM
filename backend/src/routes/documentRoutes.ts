import { Router } from 'express';
import multer from 'multer';
import * as path from 'path';
import * as fs from 'fs';
import { DocumentController } from '../controllers/documentController';
import { authenticateJWT } from '../middleware/auth';
import { config } from '../config/env';

const router = Router();

// Configure storage for file uploads (falls back safely to /tmp on read-only serverless filesystems)
let uploadDir = path.resolve(config.uploads.dir);
try {
  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }
} catch {
  uploadDir = '/tmp/tendertrace-uploads';
  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname);
    const uniqueName = `${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`;
    cb(null, uniqueName);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: config.uploads.maxFileSizeMb * 1024 * 1024 },
});

router.post(
  '/upload',
  authenticateJWT,
  upload.single('file'),
  DocumentController.uploadDocument
);

router.post(
  '/verify-hash',
  DocumentController.verifyFileHash
);

router.post(
  '/verify-file',
  upload.single('file'),
  DocumentController.verifyUploadedFile
);

export default router;
