-- CreateEnum
CREATE TYPE "AdventureStatus" AS ENUM ('ACTIVE', 'ENDED');

-- CreateEnum
CREATE TYPE "AdventureMessageRole" AS ENUM ('PLAYER', 'GM');

-- CreateTable
CREATE TABLE "adventure_sessions" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "theme" TEXT NOT NULL,
    "summary" TEXT NOT NULL DEFAULT '',
    "currentScene" TEXT NOT NULL DEFAULT '',
    "status" "AdventureStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "adventure_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "adventure_messages" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "role" "AdventureMessageRole" NOT NULL,
    "content" TEXT NOT NULL,
    "mechanics" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "adventure_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "story_events" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "data" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "story_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "adventure_inventory_items" (
    "id" TEXT NOT NULL,
    "combatantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "adventure_inventory_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "adventure_sessions_campaignId_status_idx" ON "adventure_sessions"("campaignId", "status");

-- CreateIndex
CREATE INDEX "adventure_messages_sessionId_createdAt_idx" ON "adventure_messages"("sessionId", "createdAt");

-- CreateIndex
CREATE INDEX "story_events_sessionId_createdAt_idx" ON "story_events"("sessionId", "createdAt");

-- CreateIndex
CREATE INDEX "adventure_inventory_items_combatantId_idx" ON "adventure_inventory_items"("combatantId");

-- AddForeignKey
ALTER TABLE "adventure_sessions" ADD CONSTRAINT "adventure_sessions_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "adventure_messages" ADD CONSTRAINT "adventure_messages_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "adventure_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "story_events" ADD CONSTRAINT "story_events_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "adventure_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "adventure_inventory_items" ADD CONSTRAINT "adventure_inventory_items_combatantId_fkey" FOREIGN KEY ("combatantId") REFERENCES "combatants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
