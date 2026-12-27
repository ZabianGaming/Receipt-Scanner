import { CATEGORY } from './categories.ts';
import type { MerchantRecord } from './match.ts';

const merchant = (canonicalName: string, domains: string[] = [], aliases: string[] = []): MerchantRecord => ({
  key: canonicalName.toLowerCase().replace(/['’.]/g, '').replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-'),
  canonicalName,
  aliases,
  domains,
});

const inCategory = (category: string, ...merchants: MerchantRecord[]): MerchantRecord[] => merchants.map((m) => ({ ...m, category }));

/** Common stores, so the first receipt from each is recognized. The owner's own merchants are added to these. */
export const SEED_MERCHANTS: MerchantRecord[] = [
  ...inCategory(
    CATEGORY.home,
    merchant('Home Depot', ['homedepot.com']),
    merchant("Lowe's", ['lowes.com'], ["LOWE'S HOME CENTERS"]),
    merchant('Ace Hardware', ['acehardware.com']),
    merchant('Harbor Freight', ['harborfreight.com'], ['HARBOR FREIGHT TOOLS']),
    merchant('Tractor Supply', ['tractorsupply.com'], ['TRACTOR SUPPLY CO']),
    merchant('IKEA', ['ikea.com']),
  ),
  ...inCategory(
    CATEGORY.groceries,
    merchant('Walmart', ['walmart.com'], ['WAL-MART', 'WALMART SUPERCENTER']),
    merchant('Costco', ['costco.com'], ['COSTCO WHOLESALE']),
    merchant("Sam's Club", ['samsclub.com']),
    merchant("BJ's Wholesale Club", ['bjs.com']),
    merchant('Publix', ['publix.com'], ['PUBLIX SUPER MARKETS']),
    merchant('Kroger', ['kroger.com']),
    merchant('Aldi', ['aldi.us']),
    merchant("Trader Joe's", ['traderjoes.com']),
    merchant('Whole Foods Market', ['wholefoodsmarket.com'], ['WHOLE FOODS']),
    merchant('Winn-Dixie', ['winndixie.com']),
    merchant('Food Lion', ['foodlion.com']),
    merchant('Safeway', ['safeway.com']),
  ),
  ...inCategory(
    CATEGORY.shopping,
    merchant('Target', ['target.com']),
    merchant('Amazon', ['amazon.com']),
    merchant('Best Buy', ['bestbuy.com']),
    merchant('Micro Center', ['microcenter.com']),
    merchant('Dollar General', ['dollargeneral.com']),
    merchant('Dollar Tree', ['dollartree.com']),
    merchant('Family Dollar', ['familydollar.com']),
    merchant('PetSmart', ['petsmart.com']),
    merchant('Petco', ['petco.com']),
    merchant("Dick's Sporting Goods", ['dickssportinggoods.com']),
    merchant('TJ Maxx', ['tjmaxx.com'], ['T.J. MAXX']),
    merchant('Marshalls', ['marshalls.com']),
    merchant('Ross', ['rossstores.com'], ['ROSS DRESS FOR LESS']),
    merchant('Office Depot', ['officedepot.com']),
    merchant('Staples', ['staples.com']),
  ),
  ...inCategory(
    CATEGORY.health,
    merchant('CVS Pharmacy', ['cvs.com'], ['CVS']),
    merchant('Walgreens', ['walgreens.com']),
  ),
  ...inCategory(
    CATEGORY.auto,
    merchant('AutoZone', ['autozone.com']),
    merchant("O'Reilly Auto Parts", ['oreillyauto.com']),
    merchant('Advance Auto Parts', ['advanceautoparts.com']),
  ),
  // Gas stations are here for what is bought inside. Fuel is recognized on the receipt itself.
  ...inCategory(
    CATEGORY.dining,
    merchant('Shell'),
    merchant('BP'),
    merchant('Exxon', [], ['EXXONMOBIL']),
    merchant('Chevron'),
    merchant('Wawa', ['wawa.com']),
    merchant('RaceTrac', ['racetrac.com']),
    merchant('RaceWay'),
    merchant('QuikTrip', ['quiktrip.com']),
    merchant('Texaco'),
    merchant('Sunoco'),
    merchant('Valero'),
    merchant('Citgo'),
    merchant('Speedway'),
    merchant('Murphy USA', ['murphyusa.com']),
    merchant("Buc-ee's", ['buc-ees.com']),
    merchant('Circle K', ['circlek.com']),
    merchant('7-Eleven', ['7-eleven.com']),
    merchant('Starbucks', ['starbucks.com']),
    merchant("McDonald's", ['mcdonalds.com']),
    merchant('Chick-fil-A', ['chick-fil-a.com']),
  ),
  ...inCategory(
    CATEGORY.other,
    merchant('USPS', ['usps.com'], ['UNITED STATES POSTAL SERVICE']),
  ),
];
