-- TenderTrace Governance, Database Oversight & Tender Verification Migration
-- Additive, non-destructive migration preserving all existing data and foreign-key integrity.

-- 1. Extend Role enum with SUPER_ADMIN
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'SUPER_ADMIN';

-- 2. Create TenderVerificationStatus enum
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'TenderVerificationStatus') THEN
    CREATE TYPE "TenderVerificationStatus" AS ENUM (
      'PENDING_REVIEW',
      'VERIFIED',
      'REJECTED',
      'SUSPENDED',
      'CANCELLED',
      'ARCHIVED'
    );
  END IF;
END $$;

-- 3. Extend User with suspension oversight metadata
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "suspendedAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "suspendedById" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "suspensionReason" TEXT;

-- 4. Extend Tender with administrative verification, suspicious-activity & soft-archival fields
ALTER TABLE "Tender" ADD COLUMN IF NOT EXISTS "createdById" TEXT;
ALTER TABLE "Tender" ADD COLUMN IF NOT EXISTS "verificationStatus" "TenderVerificationStatus" NOT NULL DEFAULT 'PENDING_REVIEW';
ALTER TABLE "Tender" ADD COLUMN IF NOT EXISTS "isSuspicious" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Tender" ADD COLUMN IF NOT EXISTS "suspiciousReason" TEXT;
ALTER TABLE "Tender" ADD COLUMN IF NOT EXISTS "reviewedById" TEXT;
ALTER TABLE "Tender" ADD COLUMN IF NOT EXISTS "reviewedAt" TIMESTAMP(3);
ALTER TABLE "Tender" ADD COLUMN IF NOT EXISTS "reviewReason" TEXT;
ALTER TABLE "Tender" ADD COLUMN IF NOT EXISTS "suspendedAt" TIMESTAMP(3);
ALTER TABLE "Tender" ADD COLUMN IF NOT EXISTS "cancelledAt" TIMESTAMP(3);
ALTER TABLE "Tender" ADD COLUMN IF NOT EXISTS "isArchived" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Tender" ADD COLUMN IF NOT EXISTS "archivedAt" TIMESTAMP(3);
ALTER TABLE "Tender" ADD COLUMN IF NOT EXISTS "archivedById" TEXT;
ALTER TABLE "Tender" ADD COLUMN IF NOT EXISTS "archiveReason" TEXT;
ALTER TABLE "Tender" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);

-- Preserve operational status of existing non-draft published/awarded tenders in DB
UPDATE "Tender"
SET "verificationStatus" = 'VERIFIED'
WHERE "status" IN ('PUBLISHED', 'EVALUATION', 'AWARDED', 'CLOSED')
  AND "verificationStatus" = 'PENDING_REVIEW'
  AND "reviewedAt" IS NULL;

-- 5. Foreign keys & indexes on Tender
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Tender_createdById_fkey') THEN
    ALTER TABLE "Tender"
      ADD CONSTRAINT "Tender_createdById_fkey"
      FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Tender_reviewedById_fkey') THEN
    ALTER TABLE "Tender"
      ADD CONSTRAINT "Tender_reviewedById_fkey"
      FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Tender_archivedById_fkey') THEN
    ALTER TABLE "Tender"
      ADD CONSTRAINT "Tender_archivedById_fkey"
      FOREIGN KEY ("archivedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "Tender_verificationStatus_idx" ON "Tender"("verificationStatus");
CREATE INDEX IF NOT EXISTS "Tender_isArchived_idx" ON "Tender"("isArchived");
CREATE INDEX IF NOT EXISTS "Tender_createdById_idx" ON "Tender"("createdById");

-- 6. Create TenderReview immutable decision timeline table
CREATE TABLE IF NOT EXISTS "TenderReview" (
  "id" TEXT NOT NULL,
  "tenderId" TEXT NOT NULL,
  "reviewerId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "previousStatus" "TenderVerificationStatus" NOT NULL,
  "newStatus" "TenderVerificationStatus" NOT NULL,
  "reason" TEXT,
  "blockchainTxHash" TEXT,
  "ipAddress" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TenderReview_pkey" PRIMARY KEY ("id")
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TenderReview_tenderId_fkey') THEN
    ALTER TABLE "TenderReview"
      ADD CONSTRAINT "TenderReview_tenderId_fkey"
      FOREIGN KEY ("tenderId") REFERENCES "Tender"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TenderReview_reviewerId_fkey') THEN
    ALTER TABLE "TenderReview"
      ADD CONSTRAINT "TenderReview_reviewerId_fkey"
      FOREIGN KEY ("reviewerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "TenderReview_tenderId_createdAt_idx" ON "TenderReview"("tenderId", "createdAt");
CREATE INDEX IF NOT EXISTS "TenderReview_reviewerId_idx" ON "TenderReview"("reviewerId");

-- 7. Extend AuditLog with structured governance columns
ALTER TABLE "AuditLog" ADD COLUMN IF NOT EXISTS "previousValue" TEXT;
ALTER TABLE "AuditLog" ADD COLUMN IF NOT EXISTS "newValue" TEXT;
ALTER TABLE "AuditLog" ADD COLUMN IF NOT EXISTS "reason" TEXT;
ALTER TABLE "AuditLog" ADD COLUMN IF NOT EXISTS "blockchainTxHash" TEXT;
CREATE INDEX IF NOT EXISTS "AuditLog_action_idx" ON "AuditLog"("action");
