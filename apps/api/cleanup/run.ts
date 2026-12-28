/** `pnpm cleanup`: see docs/cleanup.md. Uses the Cloudflare sign-in of Wrangler on this computer. */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPlatformProxy, unstable_readConfig } from 'wrangler';
import type { Bucket, Database } from '../src/types.ts';
import { InvalidInput } from '../src/validate.ts';
import { applyFindings, correctReceipt, listWork, undoLast, type Report } from './cleanup.ts';

const HELP = `pnpm cleanup list [--all] [--limit 20]   Get receipts that need cleaning up, with their pictures
pnpm cleanup apply <file> [--check]      Save findings, or only show what would change
pnpm cleanup correct <file>              Correct a store, date or total that the owner agreed to
pnpm cleanup undo                        Take back the last change
pnpm cleanup done                        Delete the pictures from this computer`;

/** Outside the repository, which is public. */
const FOLDER = join(tmpdir(), 'receipts-cleanup');
const API = fileURLToPath(new URL('../', import.meta.url));

interface Storage {
  DB: Database;
  IMAGES: Bucket;
}

/** Reaches only the database and the pictures, and only while a command runs. */
async function connect(): Promise<{ env: Storage; dispose: () => Promise<void> }> {
  const config = unstable_readConfig({ config: join(API, 'wrangler.jsonc') });
  mkdirSync(join(API, '.wrangler'), { recursive: true });
  const configPath = join(API, '.wrangler', 'cleanup.json');
  writeFileSync(configPath, JSON.stringify({
    name: 'receipts-cleanup', compatibility_date: config.compatibility_date,
    d1_databases: config.d1_databases.map(({ binding, database_name, database_id }) => ({ binding, database_name, database_id, remote: true })),
    r2_buckets: config.r2_buckets.map(({ binding, bucket_name }) => ({ binding, bucket_name, remote: true })),
  }));
  const { env, dispose } = await getPlatformProxy({ configPath, persist: false });
  return { env: env as unknown as Storage, dispose };
}

async function list({ DB, IMAGES }: Storage, options: { all: boolean; limit: number }): Promise<void> {
  const { receipts, left, products } = await listWork(DB, options);
  rmSync(FOLDER, { recursive: true, force: true });
  mkdirSync(FOLDER, { recursive: true });
  for (const photo of receipts.flatMap((receipt) => receipt.photos)) {
    const stored = await IMAGES.get(photo.key);
    if (!stored?.body) throw new Error(`A picture is missing: ${photo.key}`);
    writeFileSync(join(FOLDER, photo.name), Buffer.from(await new Response(stored.body).arrayBuffer()));
  }
  const work = { receipts: receipts.map((receipt) => ({ ...receipt, photos: receipt.photos.map((photo) => join(FOLDER, photo.name)) })), products };
  writeFileSync(join(FOLDER, 'work.json'), JSON.stringify(work, null, 1));
  console.log(`Receipts to clean up: ${receipts.length}${left ? `, and ${left} more after these` : ''}. Known products: ${products.length}.\n${join(FOLDER, 'work.json')}`);
}

function show({ lines, warnings }: Report): void {
  for (const line of lines) console.log(line);
  for (const warning of warnings) console.log(`CHECK: ${warning}`);
}

/** The file named after the command. pnpm runs this in apps/api, but the path is meant from where it was typed. */
function readFindings(rest: string[]): unknown {
  const path = rest.find((part) => !part.startsWith('--'));
  if (!path) throw new InvalidInput('Name the file.');
  return JSON.parse(readFileSync(resolve(process.env.INIT_CWD ?? '.', path), 'utf8'));
}

async function main([command = '', ...rest]: string[]): Promise<void> {
  if (command === 'done') {
    rmSync(FOLDER, { recursive: true, force: true });
    console.log('The pictures were deleted from this computer.');
    return;
  }
  if (!['list', 'apply', 'correct', 'undo'].includes(command)) throw new InvalidInput(HELP);
  const limit = rest.includes('--limit') ? Number(rest[rest.indexOf('--limit') + 1]) : 20;
  if (!Number.isSafeInteger(limit) || limit < 1) throw new InvalidInput('The limit must be a number.');
  const findings = command === 'apply' || command === 'correct' ? readFindings(rest) : undefined;
  const { env, dispose } = await connect();
  const now = new Date().toISOString();
  try {
    if (command === 'list') await list(env, { all: rest.includes('--all'), limit });
    else if (command === 'apply') show(await applyFindings(env.DB, findings, now, rest.includes('--check')));
    else if (command === 'correct') show(await correctReceipt(env.DB, findings, now));
    else show(await undoLast(env.DB, now));
  } finally {
    await dispose();
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  const text = error instanceof Error ? error.message : String(error);
  console.error(text.includes('malformed JSON') ? 'A receipt was changed meanwhile, so nothing was saved. List again.' : text);
  process.exitCode = 1;
}
