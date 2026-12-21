import express, { Express } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import * as path from 'path';
import apiRoutes from './routes';
import { errorHandler } from './middleware/errorHandler';
import { config } from './config/env';

// Polyfill BigInt JSON serialization
(BigInt.prototype as any).toJSON = function () {
  return this.toString();
};

export function createApp(): Express {
  const app = express();
  app.set('trust proxy', 1);

  // 1. Security Headers
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  // 2. CORS Policy
  const allowedOrigins = Array.from(
    new Set(
      [
        config.frontendUrl,
        config.adminUrl,
        ...(config.corsAllowedOrigins || []),
        'http://localhost:5173',
        'http://127.0.0.1:5173',
        'http://localhost:5174',
        'http://127.0.0.1:5174',
      ].filter(Boolean)
    )
  );

  app.use(
    cors({
      origin: allowedOrigins,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
    })
  );

  // 3. Rate Limiter (100 requests per 15 minutes)
  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 500,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: 'Too many requests. Please try again later.' },
  });
  app.use('/api/', limiter);

  // 4. Body Parsers
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));

  // 5. Static File Serving for Uploaded Reports/Images
  app.use('/uploads', express.static(path.resolve(config.uploads.dir)));

  // 6. Health Check
  app.get('/health', (_req, res) => {
    res.json({
      status: 'UP',
      timestamp: new Date().toISOString(),
      service: 'TenderTrace Backend API',
    });
  });

  // 7. Mount Versioned REST APIs
  app.use('/api/v1', apiRoutes);

  // 8. Centralized Error Handler
  app.use(errorHandler);

  return app;
}
