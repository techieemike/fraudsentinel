CREATE TABLE "MerchantOwnership" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "merchantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MerchantOwnership_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "MerchantOwnership_orgId_userId_idx"
ON "MerchantOwnership"("orgId", "userId");

CREATE INDEX "MerchantOwnership_orgId_merchantId_idx"
ON "MerchantOwnership"("orgId", "merchantId");

CREATE UNIQUE INDEX "MerchantOwnership_orgId_merchantId_userId_key"
ON "MerchantOwnership"("orgId", "merchantId", "userId");

ALTER TABLE "MerchantOwnership"
ADD CONSTRAINT "MerchantOwnership_merchantId_orgId_fkey"
FOREIGN KEY ("merchantId", "orgId")
REFERENCES "Merchant"("id", "orgId")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "MerchantOwnership"
ADD CONSTRAINT "MerchantOwnership_userId_orgId_fkey"
FOREIGN KEY ("userId", "orgId")
REFERENCES "User"("id", "orgId")
ON DELETE RESTRICT ON UPDATE CASCADE;
