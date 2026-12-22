import type { MerchantRecord } from './match.ts';

/** Test-only catalog. */
export const TEST_MERCHANTS: MerchantRecord[] = [
  { key: 'home-depot', canonicalName: 'Home Depot', aliases: ['THE HOME DEPOT'], domains: ['homedepot.com'] },
  { key: 'publix', canonicalName: 'Publix', aliases: ['PUBLIX SUPER MARKETS'], domains: ['publix.com'] },
  { key: 'walmart', canonicalName: 'Walmart', aliases: ['WAL-MART', 'WALMART SUPERCENTER'], domains: ['walmart.com'] },
  { key: 'bp', canonicalName: 'BP', aliases: [], domains: [] },
  { key: 'lowes', canonicalName: "Lowe's", aliases: ["LOWE'S HOME CENTERS"], domains: ['lowes.com'] },
];
