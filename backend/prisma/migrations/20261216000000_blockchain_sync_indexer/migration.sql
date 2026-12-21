-- Drop global single-column unique constraint on onChainTenderId so multi-network / post-migration Sepolia IDs do not collide with legacy pre-deployment rows
DROP INDEX IF EXISTS "Tender_onChainTenderId_key";

-- Add additive blockchain identity and synchronization tracking columns to Tender
ALTER TABLE "Tender"
  ADD COLUMN IF NOT EXISTS "chainId" INTEGER,
  ADD COLUMN IF NOT EXISTS "contractAddress" TEXT,
  ADD COLUMN IF NOT EXISTS "blockchainNetwork" TEXT,
  ADD COLUMN IF NOT EXISTS "blockNumber" BIGINT,
  ADD COLUMN IF NOT EXISTS "eventLogIndex" INTEGER,
  ADD COLUMN IF NOT EXISTS "syncStatus" TEXT NOT NULL DEFAULT 'LOCAL_ONLY';

-- Backfill existing records non-destructively so prior rows retain accurate sync status
UPDATE "Tender"
SET "syncStatus" = 'SYNCED'
WHERE "blockchainTxHash" IS NOT NULL AND "syncStatus" = 'LOCAL_ONLY';

-- Create scoped unique indexes for idempotent on-chain event ingestion
CREATE UNIQUE INDEX IF NOT EXISTS "Tender_chainId_contractAddress_onChainTenderId_key"
  ON "Tender"("chainId", "contractAddress", "onChainTenderId");

CREATE UNIQUE INDEX IF NOT EXISTS "Tender_chainId_blockchainTxHash_eventLogIndex_key"
  ON "Tender"("chainId", "blockchainTxHash", "eventLogIndex");

CREATE INDEX IF NOT EXISTS "Tender_syncStatus_idx" ON "Tender"("syncStatus");

-- Persistent checkpoint store for resilient blockchain event indexing
CREATE TABLE IF NOT EXISTS "BlockchainIndexerCheckpoint" (
  "id" TEXT NOT NULL,
  "chainId" INTEGER NOT NULL,
  "network" TEXT NOT NULL,
  "contractName" TEXT NOT NULL,
  "contractAddress" TEXT NOT NULL,
  "lastProcessedBlock" BIGINT NOT NULL,
  "lastSyncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastError" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "BlockchainIndexerCheckpoint_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "BlockchainIndexerCheckpoint_chainId_contractAddress_contractName_key"
  ON "BlockchainIndexerCheckpoint"("chainId", "contractAddress", "contractName");
