import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/shared/settings';

const read = (folder: string): string =>
  fs
    .readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts'))
    .map((name) => fs.readFileSync(path.join(folder, name), 'utf8'))
    .join('\n');

/**
 * A control without an effect is a text that pretends to be a setting. This finds a setting that
 * no code outside the pages reads. The end-to-end tests check that the effect is the right one.
 */
describe('Every setting', () => {
  const engine = ['offscreen', 'workers', 'background', 'content', 'engines'].map((name) => read(`src/${name}`));
  const helpers = ['speaker-voices.ts', 'model-needs.ts'].map((name) =>
    fs.readFileSync(`src/shared/models/${name}`, 'utf8')
  );
  const code = [...engine, ...helpers].join('\n');
  const pages = ['popup/quick.html', 'settings/settings.html'].map((name) =>
    fs.readFileSync(`src/pages/${name}`, 'utf8')
  );
  const controls = new Set(
    pages.flatMap((html) => [...html.matchAll(/data-setting="(\w+)"/g)].map(([, name]) => name))
  );

  it.each([...controls].filter((name) => name !== 'uiLanguage'))('%s reaches the engine', (name) => {
    expect(DEFAULT_SETTINGS).toHaveProperty(name);
    expect(code).toMatch(new RegExp(`[sS]ettings\\??\\.${name}\\b|\\b${name}\\b[^:]*\\} = `));
  });
});
