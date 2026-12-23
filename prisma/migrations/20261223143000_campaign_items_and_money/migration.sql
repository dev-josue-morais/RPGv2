BEGIN;

ALTER TABLE "campaigns"
  ADD COLUMN "currencyName" TEXT NOT NULL DEFAULT 'Moedas';

CREATE TABLE "campaign_items" (
  "id" TEXT NOT NULL,
  "campaignId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "category" TEXT NOT NULL DEFAULT 'GERAL',
  "weight" DOUBLE PRECISION,
  "properties" JSONB,
  "availableQuantity" INTEGER,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "campaign_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "campaign_items_campaignId_fkey"
    FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "campaign_items_campaignId_name_key"
  ON "campaign_items"("campaignId", "name");
CREATE INDEX "campaign_items_campaignId_isActive_idx"
  ON "campaign_items"("campaignId", "isActive");

ALTER TABLE "adventure_inventory_items"
  ADD COLUMN "state" TEXT NOT NULL DEFAULT 'NORMAL',
  ADD COLUMN "catalogItemId" TEXT;
ALTER TABLE "adventure_inventory_items"
  ADD CONSTRAINT "adventure_inventory_items_catalogItemId_fkey"
    FOREIGN KEY ("catalogItemId") REFERENCES "campaign_items"("id")
    ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "adventure_inventory_items_quantity_positive"
    CHECK ("quantity" >= 1);
CREATE UNIQUE INDEX "adventure_inventory_items_combatantId_catalogItemId_key"
  ON "adventure_inventory_items"("combatantId", "catalogItemId");

CREATE TABLE "character_wallets" (
  "id" TEXT NOT NULL,
  "campaignId" TEXT NOT NULL,
  "combatantId" TEXT NOT NULL,
  "balance" INTEGER NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "character_wallets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "character_wallets_campaignId_fkey"
    FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "character_wallets_combatantId_fkey"
    FOREIGN KEY ("combatantId") REFERENCES "combatants"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "character_wallets_balance_nonnegative" CHECK ("balance" >= 0)
);
CREATE UNIQUE INDEX "character_wallets_combatantId_key"
  ON "character_wallets"("combatantId");
CREATE INDEX "character_wallets_campaignId_idx"
  ON "character_wallets"("campaignId");

CREATE TABLE "money_movements" (
  "id" TEXT NOT NULL,
  "campaignId" TEXT NOT NULL,
  "walletId" TEXT NOT NULL,
  "combatantId" TEXT NOT NULL,
  "amount" INTEGER NOT NULL,
  "kind" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "money_movements_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "money_movements_campaignId_fkey"
    FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "money_movements_walletId_fkey"
    FOREIGN KEY ("walletId") REFERENCES "character_wallets"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "money_movements_campaignId_createdAt_idx"
  ON "money_movements"("campaignId", "createdAt");
CREATE INDEX "money_movements_walletId_createdAt_idx"
  ON "money_movements"("walletId", "createdAt");

CREATE TABLE "item_movements" (
  "id" TEXT NOT NULL,
  "campaignId" TEXT NOT NULL,
  "itemId" TEXT NOT NULL,
  "combatantId" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  "operation" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "item_movements_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "item_movements_itemId_fkey"
    FOREIGN KEY ("itemId") REFERENCES "campaign_items"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "item_movements_campaignId_createdAt_idx"
  ON "item_movements"("campaignId", "createdAt");
CREATE INDEX "item_movements_combatantId_createdAt_idx"
  ON "item_movements"("combatantId", "createdAt");

COMMIT;
