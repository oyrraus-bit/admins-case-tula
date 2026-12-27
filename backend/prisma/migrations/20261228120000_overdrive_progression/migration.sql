ALTER TABLE "User" ADD COLUMN "xp" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "User" ADD COLUMN "dailyStreak" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "User" ADD COLUMN "lastDailyClaimDay" TEXT;

CREATE TABLE "DailyClaim" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "day" VARCHAR(10) NOT NULL,
  "bonus" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DailyClaim_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "InventoryItem" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "openingId" TEXT NOT NULL,
  "rewardSnapshot" JSONB NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'available',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "InventoryItem_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "UserAchievement" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "awardedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "UserAchievement_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DailyClaim_userId_day_key" ON "DailyClaim"("userId","day");
CREATE INDEX "DailyClaim_day_idx" ON "DailyClaim"("day");
CREATE UNIQUE INDEX "InventoryItem_openingId_key" ON "InventoryItem"("openingId");
CREATE INDEX "InventoryItem_userId_status_createdAt_idx" ON "InventoryItem"("userId","status","createdAt");
CREATE UNIQUE INDEX "UserAchievement_userId_code_key" ON "UserAchievement"("userId","code");
CREATE INDEX "UserAchievement_userId_awardedAt_idx" ON "UserAchievement"("userId","awardedAt");
ALTER TABLE "DailyClaim" ADD CONSTRAINT "DailyClaim_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "InventoryItem" ADD CONSTRAINT "InventoryItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UserAchievement" ADD CONSTRAINT "UserAchievement_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
