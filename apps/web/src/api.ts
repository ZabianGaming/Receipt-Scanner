import type { Category, ItemName, MerchantSummary, NewReceipt, Product, Purchase, ReceiptDetail, ReceiptFields, ReceiptItem, ReceiptPage, ReceiptSummary, Spending } from '@receipts/api/types';

export class SignInRequired extends Error {
  constructor() {
    super('Sign in to use Receipts.');
  }
}
export class Offline extends Error {
  constructor() {
    super("Can't reach Receipts right now.");
  }
}
export class Conflict extends Error {
  readonly receipt: ReceiptDetail;
  constructor(text: string, receipt: ReceiptDetail) {
    super(text);
    this.receipt = receipt;
  }
}
/** The server will keep refusing this request, so repeating it unchanged won't help. */
export class Refused extends Error {}

const listeners = new Set<(signedIn: boolean) => void>();
export const onSignIn = (listener: (signedIn: boolean) => void) => listeners.add(listener);
const report = (signedIn: boolean) => listeners.forEach((listener) => listener(signedIn));

export const fileUrl = (id: string): string => `/receipts/api/files/${id}`;

async function request(method: string, path: string, body?: Blob | object, timeout = 30_000): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`/receipts/api/${path}`, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      // An expired session answers with a redirect to the sign-in page.
      redirect: 'manual',
      headers: {
        Accept: 'application/json',
        ...(method === 'GET' ? {} : { 'X-Receipts': '1' }),
        ...(body && !(body instanceof Blob) ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: body instanceof Blob ? body : JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw new Offline();
  }
  if (response.type === 'opaqueredirect' || response.status === 401) {
    report(false);
    throw new SignInRequired();
  }
  report(true);
  if (response.ok) return response;
  const details = (await response.json().catch(() => ({}))) as { error?: string; receipt?: ReceiptDetail };
  const text = details.error ?? 'Receipts had a problem. Try again.';
  if (response.status === 409 && details.receipt) throw new Conflict(text, details.receipt);
  throw [403, 404, 422].includes(response.status) ? new Refused(text) : new Error(text);
}

const get = async <T>(path: string): Promise<T> => (await request('GET', path)).json() as Promise<T>;

export const api = {
  list: (query: URLSearchParams) => get<ReceiptPage>(`receipts?${query}`),
  receipt: async (id: string) => (await get<{ receipt: ReceiptDetail }>(`receipts/${id}`)).receipt,
  merchants: async () => (await get<{ merchants: MerchantSummary[] }>('merchants')).merchants,
  products: async () => (await get<{ products: Product[] }>('products')).products,
  categories: async () => (await get<{ categories: Category[] }>('categories')).categories,
  spending: (from: string, to: string) => get<Spending>(`spending?${new URLSearchParams({ from, to })}`),
  duplicates: (query: Record<string, string>) => get<{ sameFile: ReceiptSummary[]; similar: ReceiptSummary[] }>(`duplicates?${new URLSearchParams(query)}`),
  exportPage: (after: number) => get<{ receipts: ReceiptDetail[]; next: number | null }>(`export?after=${after}`),
  file: async (id: string) => (await request('GET', `files/${id}`, undefined, 120_000)).blob(),

  start: async (id: string, receipt: NewReceipt) => (await request('PUT', `receipts/${id}`, { base: null, ...receipt })).json() as Promise<{ saved: boolean; missing: string[] }>,
  upload: (id: string, file: string, content: Blob) => request('PUT', `receipts/${id}/files/${file}`, content, 120_000),
  complete: (id: string) => request('POST', `receipts/${id}/complete`),
  update: async (id: string, base: number, fields: ReceiptFields, items: ReceiptItem[], alias?: string) =>
    ((await (await request('PUT', `receipts/${id}`, { base, ...fields, items, ...(alias ? { alias } : {}) })).json()) as { receipt: ReceiptDetail }).receipt,
  /** Full names for a store's shorthand that are known. `suggest` adds suggestions, and `complete` is false when those weren't available. */
  names: async (merchant: string, items: ReceiptItem[], suggest: boolean) =>
    (await request('POST', 'names', { merchant, items: items.map(({ text, code }) => ({ text, code })), suggest }, 70_000)).json() as Promise<{ names: (ItemName | null)[]; complete: boolean }>,
  purchases: async (id: string, item: number) => (await get<{ purchases: Purchase[] }>(`receipts/${id}/purchases?item=${item}`)).purchases,
  trash: (id: string) => request('DELETE', `receipts/${id}`),
  restore: (id: string) => request('POST', `receipts/${id}/restore`),
  purge: (id: string) => request('DELETE', `receipts/${id}?forever=1`),
  saveMerchant: (id: string, name: string, categoryId: string | null) => request('PUT', `merchants/${id}`, { name, categoryId }),
  saveCategory: (id: string, name: string) => request('PUT', `categories/${id}`, { name }),
  removeCategory: (id: string, into: string) => request('DELETE', `categories/${id}${into && `?into=${into}`}`),
  mergeMerchant: (id: string, into: string) => request('POST', `merchants/${id}/merge`, { into }),
  removeAlias: (id: string, alias: string) => request('DELETE', `merchants/${id}/aliases?${new URLSearchParams({ alias })}`),
};
