import { createRemoteJWKSet, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';
import type { Env } from './types.ts';

interface AccessSettings {
  issuer: string;
  audience: string;
  owner: string;
}

let issuerForKeys: string | undefined;
let keys: JWTVerifyGetKey | undefined;

function accessSettings(env: Env): AccessSettings | null {
  const { ACCESS_ISSUER: issuer = '', ACCESS_AUD: audience = '' } = env;
  const owner = (env.OWNER_EMAIL ?? '').trim().toLowerCase();
  if (!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer) || !/^[a-f0-9]{64}$/.test(audience)) return null;
  return owner.includes('@') ? { issuer, audience, owner } : null;
}

async function verify(token: string, { issuer, audience }: AccessSettings): Promise<JWTPayload | null> {
  if (!keys || issuer !== issuerForKeys) {
    keys = createRemoteJWKSet(new URL('/cdn-cgi/access/certs', issuer));
    issuerForKeys = issuer;
  }
  try {
    return (await jwtVerify(token, keys, { issuer, audience, algorithms: ['RS256'], requiredClaims: ['exp'] })).payload;
  } catch {
    return null;
  }
}

/** Returns why the request is refused, or null when it comes from the signed-in owner. */
export async function refusal(request: Request, env: Env): Promise<{ status: number; error: string } | null> {
  const settings = accessSettings(env);
  if (!settings) return { status: 503, error: 'Receipts sign-in is not configured.' };
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  const claims = token ? await verify(token, settings) : null;
  if (!claims) return { status: 401, error: 'Sign in to use Receipts.' };
  // Service tokens have no email, so the desktop sync token is refused here too.
  const email = typeof claims.email === 'string' ? claims.email.toLowerCase() : '';
  return email === settings.owner ? null : { status: 403, error: 'This account cannot use Receipts.' };
}
