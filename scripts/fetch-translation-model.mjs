/**
 * Downloads Mozilla's English to Persian model (15 MB) once and checks it.
 * Every build puts it into the extension, so translation works offline right after the install.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const BASE_URL =
  'https://storage.googleapis.com/moz-fx-translations-data--303e-prod-translations-data/models/en-fa/h1-2025_c_TYU1BOTByxOnnkAunO7g/exported';
const OUT_DIR = path.resolve(process.cwd(), 'public/models/en-fa');

const FILES = {
  'model.enfa.intgemm.alphas.bin.gz':
    '9200d122bb62c7935f9c31a2d84c5503d22c0905d4f9e965743099b7c3748c8b',
  'lex.50.50.enfa.s2t.bin.gz':
    'a5fc8b6d661f493767954c138c40b336e10aa8d2a1957ecb330face9e2fd36d2',
  'vocab.enfa.spm.gz': '9a9961f08f3c015e8b0963d6537d931e0d3829736b9ab9766fcfaabf4f32cab4',
};

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

async function hasValidFile(file, hash) {
  try {
    return sha256(await fs.readFile(file)) === hash;
  } catch {
    return false;
  }
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  for (const [name, hash] of Object.entries(FILES)) {
    const file = path.join(OUT_DIR, name);
    if (await hasValidFile(file, hash)) continue;

    console.log(`Downloading ${name} ...`);
    const response = await fetch(`${BASE_URL}/${name}`);
    if (!response.ok) throw new Error(`${name}: the server answered ${response.status}`);
    const data = Buffer.from(await response.arrayBuffer());
    if (sha256(data) !== hash) throw new Error(`${name}: the file does not match its checksum`);
    await fs.writeFile(file, data);
  }
}

main().catch((err) => {
  console.error('Could not get the translation model:', err.message);
  process.exit(1);
});
