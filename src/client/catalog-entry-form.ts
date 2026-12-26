import { parseItemMechanics } from '../server/game/item-validation.js';
import type { ItemMechanics } from '../shared/game/items.js';

export interface PreservedCatalogFields {
  payload: Record<string, unknown>;
  mechanics?: unknown;
}

export function preservedCatalogFields(
  entry?: PreservedCatalogFields,
): PreservedCatalogFields {
  if (!entry) return { payload: {} };
  return {
    payload: structuredClone(entry.payload),
    ...(entry.mechanics === undefined ? {} : { mechanics: structuredClone(entry.mechanics) }),
  };
}

export function catalogFieldsForSave(
  payload: Record<string, unknown>,
  mechanics: unknown,
): { payload: Record<string, unknown>; mechanics: ItemMechanics } {
  return {
    payload: structuredClone(payload),
    mechanics: parseItemMechanics(mechanics),
  };
}
