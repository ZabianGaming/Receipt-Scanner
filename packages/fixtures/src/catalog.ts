import type { MerchantCatalog, MerchantRecord } from '@receipts/merchant-profiles';

/** Merchants referenced by the synthetic corpus. Real names, invented layouts. */
export const FIXTURE_MERCHANTS: MerchantRecord[] = [
  { key: 'home-depot', canonicalName: 'Home Depot', aliases: ['THE HOME DEPOT'], domains: ['homedepot.com'] },
  { key: 'publix', canonicalName: 'Publix', aliases: ['PUBLIX SUPER MARKETS'], domains: ['publix.com'] },
  { key: 'walmart', canonicalName: 'Walmart', aliases: ['WAL-MART', 'WALMART SUPERCENTER'], domains: ['walmart.com'] },
  { key: 'costco', canonicalName: 'Costco', aliases: ['COSTCO WHOLESALE'], domains: ['costco.com'] },
  { key: 'target', canonicalName: 'Target', aliases: [], domains: ['target.com'] },
  { key: 'shell', canonicalName: 'Shell', aliases: [], domains: [] },
  { key: 'bp', canonicalName: 'BP', aliases: [], domains: [] },
  { key: 'lowes', canonicalName: "Lowe's", aliases: ["LOWE'S HOME CENTERS"], domains: ['lowes.com'] },
  { key: 'canadian-tire', canonicalName: 'Canadian Tire', aliases: [], domains: ['canadiantire.ca'] },
];

export const FIXTURE_CATALOG: MerchantCatalog = { merchants: FIXTURE_MERCHANTS, profiles: [] };
