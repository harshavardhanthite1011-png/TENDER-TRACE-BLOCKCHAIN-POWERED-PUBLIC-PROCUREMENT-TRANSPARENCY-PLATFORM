-- Scope Payment onChainPaymentId uniqueness by (chainId, contractAddress) so legacy/local rows do not collide with Sepolia payment #1
DROP INDEX IF EXISTS "Payment_onChainPaymentId_key";

ALTER TABLE "Payment"
  ADD COLUMN IF NOT EXISTS "chainId" INTEGER,
  ADD COLUMN IF NOT EXISTS "contractAddress" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "Payment_chainId_contractAddress_onChainPaymentId_key"
  ON "Payment"("chainId", "contractAddress", "onChainPaymentId");

CREATE INDEX IF NOT EXISTS "Payment_onChainPaymentId_idx"
  ON "Payment"("onChainPaymentId");
