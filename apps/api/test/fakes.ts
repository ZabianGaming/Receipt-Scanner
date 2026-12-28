/** Local stand-ins for the Worker's Cloudflare bindings and sign-in, for tests only. */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { Bucket, Database, Env, Statement } from '../src/types.ts';

export const ISSUER = 'https://receipts-test.cloudflareaccess.com';
export const AUDIENCE = 'a'.repeat(64);
export const OWNER = 'owner@example.com';

export function fakeDatabase(): Database & { sqlite: DatabaseSync } {
  const sqlite = new DatabaseSync(':memory:');
  const folder = new URL('../migrations/', import.meta.url);
  for (const file of readdirSync(folder).sort()) sqlite.exec(readFileSync(new URL(file, folder), 'utf8'));
  const prepare = (sql: string, values: SQLInputValue[] = []): Statement => {
    const run = () => {
      const statement = sqlite.prepare(sql);
      const results = statement.all(...values) as never[];
      return { results, meta: { changes: Number(sqlite.prepare('SELECT changes() AS n').get()!.n) } };
    };
    return {
      bind: (...next) => prepare(sql, next as SQLInputValue[]),
      first: async <T>() => (run().results[0] as T | undefined) ?? null,
      all: async () => run(),
      run: async () => {
        const { changes } = sqlite.prepare(sql).run(...values);
        return { meta: { changes: Number(changes) } };
      },
    };
  };
  return {
    sqlite,
    prepare: (sql) => prepare(sql),
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const results = [];
        for (const statement of statements) results.push({ results: [], ...(await statement.run()) });
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

export function fakeBucket(): Bucket & { objects: Map<string, Uint8Array> } {
  const objects = new Map<string, Uint8Array>();
  return {
    objects,
    head: async (key) => (objects.has(key) ? { size: objects.get(key)!.length } : null),
    async get(key) {
      const bytes = objects.get(key);
      return bytes ? { size: bytes.length, body: new Blob([bytes as Uint8Array<ArrayBuffer>]).stream() } : null;
    },
    async put(key, body, { sha256 }) {
      const bytes = new Uint8Array(await new Response(body).arrayBuffer());
      if (createHash('sha256').update(bytes).digest('hex') !== sha256) throw new Error('put: The SHA-256 checksum you specified did not match what we received.');
      objects.set(key, bytes);
      return { size: bytes.length };
    },
    async delete(keys) {
      for (const key of [keys].flat()) objects.delete(key);
    },
  };
}

export function fakeEnv(assets: Env['ASSETS']['fetch'] = async () => new Response('Not found', { status: 404 })): Omit<Env, 'DB' | 'IMAGES'> & { DB: ReturnType<typeof fakeDatabase>; IMAGES: ReturnType<typeof fakeBucket> } {
  return { ACCESS_ISSUER: ISSUER, ACCESS_AUD: AUDIENCE, OWNER_EMAIL: OWNER, DB: fakeDatabase(), IMAGES: fakeBucket(), ASSETS: { fetch: assets } };
}

const pair = await generateKeyPair('RS256', { extractable: true });
const jwk = { ...(await exportJWK(pair.publicKey)), kid: 'test-key', alg: 'RS256' };
const stranger = await generateKeyPair('RS256');

/** Answers the Worker's request for the sign-in keys, and nothing else. */
export async function fakeFetch(input: RequestInfo | URL): Promise<Response> {
  const url = input instanceof Request ? input.url : String(input);
  if (url !== `${ISSUER}/cdn-cgi/access/certs`) throw new Error(`Unexpected request to ${url}`);
  return Response.json({ keys: [jwk] });
}

export function signIn({
  claims = { email: 'Owner@Example.com' } as Record<string, unknown>,
  audience = AUDIENCE,
  issuer = ISSUER,
  expires = '1h',
  forged = false,
} = {}): Promise<string> {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'RS256', kid: jwk.kid })
    .setIssuer(issuer)
    .setAudience(audience)
    .setExpirationTime(expires)
    .sign((forged ? stranger : pair).privateKey);
}
