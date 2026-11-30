-- CreateEnum
CREATE TYPE "PlatformSettingCategory" AS ENUM ('GENERAL', 'SECURITY', 'ACCESS_CONTROL', 'NOTIFICATIONS', 'AUDIT_COMPLIANCE', 'SYSTEM');

-- CreateTable
CREATE TABLE "PlatformSetting" (
    "key" TEXT NOT NULL,
    "category" "PlatformSettingCategory" NOT NULL,
    "value" JSONB NOT NULL,
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformSetting_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "PlatformSetting_category_idx" ON "PlatformSetting"("category");
