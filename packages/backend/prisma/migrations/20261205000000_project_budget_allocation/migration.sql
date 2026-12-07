-- AlterTable (Non-destructive additive columns for Project budget allocation tracking)
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "onChainProjectId" BIGINT;
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "budgetAllocated" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "budgetAllocationTxHash" TEXT;

-- Mark existing seeded or settled projects that already have payments as budgetAllocated
UPDATE "Project"
SET "budgetAllocated" = true
WHERE "id" IN (SELECT DISTINCT "projectId" FROM "Payment");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "Project_onChainProjectId_key" ON "Project"("onChainProjectId");
CREATE UNIQUE INDEX IF NOT EXISTS "Project_budgetAllocationTxHash_key" ON "Project"("budgetAllocationTxHash");
