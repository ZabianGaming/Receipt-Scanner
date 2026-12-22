import { FIXTURE_MERCHANTS } from '@receipts/fixtures';
import type { MerchantCatalog, MerchantRecord } from '@receipts/merchant-profiles';

/**
 * Add household merchants here while collecting Phase 0 samples. Keys must match the
 * `merchantKey` values in fixtures/private/labels.json.
 */
const OWNER_MERCHANTS: MerchantRecord[] = [];

export const LAB_CATALOG: MerchantCatalog = { merchants: [...FIXTURE_MERCHANTS, ...OWNER_MERCHANTS], profiles: [] };
