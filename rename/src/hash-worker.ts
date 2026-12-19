// Worker: hasht Dateien gestreamt. Nachricht: { id, file, algo } -> { id, hash, bytes } | { id, error }
import { parentPort } from 'node:worker_threads';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
type Algo = 'sha256' | 'blake3' | 'blake3-wasm' | 'xxh128-wasm' | 'xxh3-wasm' | 'sha1' | 'md5';
interface Hasher { update(b: Uint8Array): unknown; digest(): string }

let hw: any = null;
async function makeHasher(algo: Algo): Promise<Hasher> {
  switch (algo) {
    case 'sha256': case 'sha1': case 'md5': {
      const h = createHash(algo);
      return { update: (b) => h.update(b), digest: () => h.digest('hex') };
    }
    case 'blake3': {
      const { Blake3Hasher } = require('@napi-rs/blake-hash');
      const h = new Blake3Hasher();
      return { update: (b) => h.update(b), digest: () => h.digest('hex') };
    }
    default: {
      hw ??= await import('hash-wasm');
      const h = algo === 'blake3-wasm' ? await hw.createBLAKE3() : algo === 'xxh128-wasm' ? await hw.createXXHash128() : await hw.createXXHash3();
      h.init();
      return { update: (b) => h.update(b), digest: () => h.digest('hex') };
    }
  }
}

export async function hashFile(file: string, algo: Algo): Promise<{ hash: string; bytes: number }> {
  const h = await makeHasher(algo);
  let bytes = 0;
  for await (const chunk of createReadStream(file, { highWaterMark: 1 << 20 })) {
    h.update(chunk as Buffer);
    bytes += (chunk as Buffer).length;
  }
  return { hash: h.digest(), bytes };
}

parentPort?.on('message', async (msg: { id: number; file: string; algo: Algo }) => {
  try {
    const r = await hashFile(msg.file, msg.algo);
    parentPort!.postMessage({ id: msg.id, ...r });
  } catch (e: any) {
    parentPort!.postMessage({ id: msg.id, error: String(e?.code ?? e?.message ?? e) });
  }
});
