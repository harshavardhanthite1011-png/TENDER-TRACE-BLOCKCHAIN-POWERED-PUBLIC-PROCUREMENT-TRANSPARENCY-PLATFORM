-- TenderTrace Security Remediation Migration
-- Adds PARTIALLY_APPROVED enum value, dual-approval columns, commitmentVersion,
-- verified wallet flag, and unique constraints on on-chain IDs & txHashes.

-- 1. Extend PaymentStatus enum
ALTER TYPE "PaymentStatus" ADD VALUE IF NOT EXISTS 'PARTIALLY_APPROVED';

-- 2. User wallet verification status
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "walletVerified" BOOLEAN NOT NULL DEFAULT false;

-- 3. Bid commitment versioning (default V2 domain-bound hash)
ALTER TABLE "Bid" ADD COLUMN IF NOT EXISTS "commitmentVersion" INTEGER NOT NULL DEFAULT 2;

-- 4. Payment dual-approval & persistent on-chain ID tracking
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "onChainPaymentId" BIGINT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "firstApproverId" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "firstApprovedAt" TIMESTAMP(3);
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "approvalCount" INTEGER NOT NULL DEFAULT 0;

-- 5. BlockchainTransaction metadata
ALTER TABLE "BlockchainTransaction" ADD COLUMN IF NOT EXISTS "isSimulated" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "BlockchainTransaction" ADD COLUMN IF NOT EXISTS "entityType" TEXT;
ALTER TABLE "BlockchainTransaction" ADD COLUMN IF NOT EXISTS "entityId" TEXT;

-- 6. Foreign key for Payment.firstApproverId
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Payment_firstApproverId_fkey'
  ) THEN
    ALTER TABLE "Payment"
      ADD CONSTRAINT "Payment_firstApproverId_fkey"
      FOREIGN KEY ("firstApproverId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- 7. Unique constraints preventing duplicate on-chain IDs or transaction replay
CREATE UNIQUE INDEX IF NOT EXISTS "Tender_onChainTenderId_key" ON "Tender"("onChainTenderId");
CREATE UNIQUE INDEX IF NOT EXISTS "Tender_blockchainTxHash_key" ON "Tender"("blockchainTxHash");
CREATE UNIQUE INDEX IF NOT EXISTS "Bid_blockchainTxHash_key" ON "Bid"("blockchainTxHash");
CREATE UNIQUE INDEX IF NOT EXISTS "Milestone_onChainMilestoneId_key" ON "Milestone"("onChainMilestoneId");
CREATE UNIQUE INDEX IF NOT EXISTS "Milestone_blockchainTxHash_key" ON "Milestone"("blockchainTxHash");
CREATE UNIQUE INDEX IF NOT EXISTS "Payment_onChainPaymentId_key" ON "Payment"("onChainPaymentId");
CREATE UNIQUE INDEX IF NOT EXISTS "Payment_milestoneId_key" ON "Payment"("milestoneId");
CREATE UNIQUE INDEX IF NOT EXISTS "Payment_blockchainTxHash_key" ON "Payment"("blockchainTxHash");
