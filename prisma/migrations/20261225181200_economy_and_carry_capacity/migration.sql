BEGIN;

CREATE TABLE "global_economy_settings" (
  "id" TEXT NOT NULL,
  "diamondWeightGrams" INTEGER NOT NULL DEFAULT 5,
  "goldWeightGrams" INTEGER NOT NULL DEFAULT 10,
  "silverWeightGrams" INTEGER NOT NULL DEFAULT 8,
  "bronzeWeightGrams" INTEGER NOT NULL DEFAULT 6,
  "defaultSalePercent" INTEGER NOT NULL DEFAULT 80,
  "carryCapacityRules" JSONB,
  "version" INTEGER NOT NULL DEFAULT 1,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "global_economy_settings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "global_economy_settings_singleton" CHECK ("id" = 'global'),
  CONSTRAINT "global_economy_settings_weights_nonnegative"
    CHECK (
      "diamondWeightGrams" >= 0 AND "goldWeightGrams" >= 0
      AND "silverWeightGrams" >= 0 AND "bronzeWeightGrams" >= 0
    ),
  CONSTRAINT "global_economy_settings_salePercent_range"
    CHECK ("defaultSalePercent" BETWEEN 0 AND 100)
);
INSERT INTO "global_economy_settings" (
  "id", "diamondWeightGrams", "goldWeightGrams", "silverWeightGrams",
  "bronzeWeightGrams", "defaultSalePercent", "version", "updatedAt"
)
VALUES ('global', 5, 10, 8, 6, 80, 1, CURRENT_TIMESTAMP);

ALTER TABLE "campaigns"
  ADD COLUMN "economyRules" JSONB,
  ADD COLUMN "economyRulesVersion" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "economySettingsId" TEXT NOT NULL DEFAULT 'global';
ALTER TABLE "campaigns"
  ADD CONSTRAINT "campaigns_economySettingsId_fkey"
    FOREIGN KEY ("economySettingsId") REFERENCES "global_economy_settings"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "campaign_items"
  ADD COLUMN "weightGrams" INTEGER,
  ADD COLUMN "basePriceBronze" BIGINT,
  ADD COLUMN "sellPercent" INTEGER,
  ADD COLUMN "maxStack" INTEGER NOT NULL DEFAULT 99,
  ADD COLUMN "itemType" TEXT NOT NULL DEFAULT 'GENERAL',
  ADD COLUMN "liquidDensityGramsPerLiter" INTEGER,
  ADD COLUMN "globalEntryId" TEXT,
  ADD COLUMN "globalSourceVersion" INTEGER,
  ADD COLUMN "catalogCopyId" TEXT;
ALTER TABLE "campaign_items"
  ADD CONSTRAINT "campaign_items_globalEntryId_fkey"
    FOREIGN KEY ("globalEntryId") REFERENCES "global_catalog_entries"("id")
    ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "campaign_items_catalogCopyId_fkey"
    FOREIGN KEY ("catalogCopyId") REFERENCES "campaign_catalog_copies"("id")
    ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "campaign_items_weightGrams_nonnegative"
    CHECK ("weightGrams" IS NULL OR "weightGrams" >= 0),
  ADD CONSTRAINT "campaign_items_basePriceBronze_nonnegative"
    CHECK ("basePriceBronze" IS NULL OR "basePriceBronze" >= 0),
  ADD CONSTRAINT "campaign_items_sellPercent_range"
    CHECK ("sellPercent" IS NULL OR "sellPercent" BETWEEN 0 AND 100),
  ADD CONSTRAINT "campaign_items_maxStack_positive"
    CHECK ("maxStack" > 0);
CREATE UNIQUE INDEX "campaign_items_id_campaignId_key"
  ON "campaign_items"("id", "campaignId");
CREATE UNIQUE INDEX "campaign_items_catalogCopyId_key"
  ON "campaign_items"("catalogCopyId");

UPDATE "campaign_items"
SET "basePriceBronze" = ("properties"->>'price')::BIGINT
WHERE jsonb_typeof("properties"->'price') IN ('number', 'string')
  AND ("properties"->>'price') ~ '^[0-9]+([.]0+)?$'
  AND ("properties"->>'price')::NUMERIC <= 9223372036854775807;

ALTER TABLE "adventure_inventory_items"
  ADD COLUMN "weightGrams" INTEGER,
  ADD COLUMN "liquidDensityGramsPerLiter" INTEGER,
  ADD CONSTRAINT "adventure_inventory_items_weightGrams_nonnegative"
    CHECK ("weightGrams" IS NULL OR "weightGrams" >= 0),
  ADD CONSTRAINT "adventure_inventory_items_liquidDensity_nonnegative"
    CHECK ("liquidDensityGramsPerLiter" IS NULL OR "liquidDensityGramsPerLiter" >= 0);

ALTER TABLE "character_wallets"
  RENAME COLUMN "balance" TO "balanceBronze";
ALTER TABLE "character_wallets"
  ALTER COLUMN "balanceBronze" TYPE BIGINT;

ALTER TABLE "money_movements"
  RENAME COLUMN "amount" TO "amountBronze";
ALTER TABLE "money_movements"
  ALTER COLUMN "amountBronze" TYPE BIGINT,
  ADD COLUMN "source" TEXT NOT NULL DEFAULT 'MANUAL',
  ADD COLUMN "requestId" TEXT,
  ADD COLUMN "balanceBeforeBronze" BIGINT,
  ADD COLUMN "balanceAfterBronze" BIGINT,
  ADD COLUMN "itemId" TEXT,
  ADD COLUMN "quantity" INTEGER;
ALTER TABLE "money_movements"
  ADD CONSTRAINT "money_movements_itemId_fkey"
    FOREIGN KEY ("itemId") REFERENCES "campaign_items"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "character_wallets"
  ADD CONSTRAINT "character_wallets_balanceBronze_nonnegative"
    CHECK ("balanceBronze" >= 0);
ALTER TABLE "money_movements"
  ADD CONSTRAINT "money_movements_amountBronze_nonnegative"
    CHECK ("amountBronze" >= 0),
  ADD CONSTRAINT "money_movements_source_valid"
    CHECK ("source" IN ('MANUAL', 'PURCHASE')),
  ADD CONSTRAINT "money_movements_purchase_consistent"
    CHECK (
      "source" <> 'PURCHASE'
      OR ("kind" = 'SPEND' AND "itemId" IS NOT NULL AND "quantity" > 0)
    ),
  ADD CONSTRAINT "money_movements_requestId_valid"
    CHECK (
      "requestId" IS NULL
      OR (
        length("requestId") BETWEEN 8 AND 128
        AND "requestId" = btrim("requestId")
      )
    );
CREATE UNIQUE INDEX "money_movements_campaignId_requestId_key"
  ON "money_movements"("campaignId", "requestId");

ALTER TABLE "item_movements"
  ADD COLUMN "requestId" TEXT,
  ADD COLUMN "amountBronze" BIGINT;
CREATE UNIQUE INDEX "item_movements_campaignId_requestId_key"
  ON "item_movements"("campaignId", "requestId");
ALTER TABLE "item_movements"
  DROP CONSTRAINT "item_movements_itemId_fkey",
  ADD CONSTRAINT "item_movements_itemId_fkey"
    FOREIGN KEY ("itemId") REFERENCES "campaign_items"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "global_catalog_entries"
  ADD COLUMN "weightGrams" INTEGER,
  ADD COLUMN "basePriceBronze" BIGINT,
  ADD COLUMN "sellPercent" INTEGER,
  ADD COLUMN "maxStack" INTEGER,
  ADD COLUMN "itemType" TEXT,
  ADD COLUMN "liquidDensityGramsPerLiter" INTEGER,
  ADD CONSTRAINT "global_catalog_weightGrams_nonnegative"
    CHECK ("weightGrams" IS NULL OR "weightGrams" >= 0),
  ADD CONSTRAINT "global_catalog_basePriceBronze_nonnegative"
    CHECK ("basePriceBronze" IS NULL OR "basePriceBronze" >= 0),
  ADD CONSTRAINT "global_catalog_sellPercent_range"
    CHECK ("sellPercent" IS NULL OR ("sellPercent" BETWEEN 0 AND 100)),
  ADD CONSTRAINT "global_catalog_maxStack_positive"
    CHECK ("maxStack" IS NULL OR "maxStack" > 0);

CREATE TABLE "campaign_merchants" (
  "id" TEXT NOT NULL,
  "campaignId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "buyPercent" INTEGER NOT NULL DEFAULT 80,
  "sellPercent" INTEGER NOT NULL DEFAULT 100,
  "balanceBronze" BIGINT NOT NULL DEFAULT 0,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "campaign_merchants_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "campaign_merchants_campaignId_fkey"
    FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "campaign_merchants_balance_nonnegative" CHECK ("balanceBronze" >= 0),
  CONSTRAINT "campaign_merchants_buyPercent_range" CHECK ("buyPercent" BETWEEN 0 AND 100),
  CONSTRAINT "campaign_merchants_sellPercent_range" CHECK ("sellPercent" BETWEEN 0 AND 1000)
);
CREATE UNIQUE INDEX "campaign_merchants_campaignId_name_key"
  ON "campaign_merchants"("campaignId", "name");
CREATE UNIQUE INDEX "campaign_merchants_id_campaignId_key"
  ON "campaign_merchants"("id", "campaignId");

CREATE TABLE "campaign_merchant_stock" (
  "id" TEXT NOT NULL,
  "campaignId" TEXT NOT NULL,
  "merchantId" TEXT NOT NULL,
  "itemId" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL DEFAULT 0,
  "priceBronze" BIGINT,
  "isAvailable" BOOLEAN NOT NULL DEFAULT true,
  CONSTRAINT "campaign_merchant_stock_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "campaign_merchant_stock_merchantId_campaignId_fkey"
    FOREIGN KEY ("merchantId", "campaignId") REFERENCES "campaign_merchants"("id", "campaignId")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "campaign_merchant_stock_itemId_campaignId_fkey"
    FOREIGN KEY ("itemId", "campaignId") REFERENCES "campaign_items"("id", "campaignId")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "campaign_merchant_stock_quantity_nonnegative" CHECK ("quantity" >= 0),
  CONSTRAINT "campaign_merchant_stock_price_nonnegative"
    CHECK ("priceBronze" IS NULL OR "priceBronze" >= 0)
);
CREATE UNIQUE INDEX "campaign_merchant_stock_merchantId_itemId_key"
  ON "campaign_merchant_stock"("merchantId", "itemId");
CREATE INDEX "campaign_merchant_stock_itemId_isAvailable_idx"
  ON "campaign_merchant_stock"("itemId", "isAvailable");

COMMIT;
