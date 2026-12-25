import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const fromRoot = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url));

function typeScriptBlocks(markdown: string): string {
  return [...markdown.matchAll(/^```typescript\n(.*?)^```$/gms)].map(([, code]) => code).join('\n');
}

function typeErrorsIn(code: string): string {
  const directory = mkdtempSync(join(tmpdir(), 'readme-example-'));
  try {
    writeFileSync(join(directory, 'example.mts'), `declare const costs: Uint8Array;\n${code}`);
    writeFileSync(
      join(directory, 'tsconfig.json'),
      JSON.stringify({
        extends: fromRoot('tsconfig.base.json'),
        compilerOptions: {
          noEmit: true,
          noUnusedLocals: false,
          lib: ['ESNext', 'DOM'],
          types: [],
          paths: {
            '@leptoquark1/openage-pfadfinder': [fromRoot('packages/pfadfinder/src/index.ts')],
            '@leptoquark1/openage-pfadfinder-crowd': [fromRoot('packages/crowd/src/index.ts')],
          },
        },
        files: ['example.mts'],
      }),
    );
    execFileSync(fromRoot('packages/crowd/node_modules/.bin/tsc'), ['-p', directory], { encoding: 'utf8' });
    return '';
  } catch (error) {
    return (error as { stdout?: string }).stdout || String(error);
  } finally {
    rmSync(directory, { recursive: true });
  }
}

it.each(['README.md', 'packages/crowd/README.md'])(
  'the examples in %s pass the type check',
  { timeout: 30_000 },
  path => {
    const code = typeScriptBlocks(readFileSync(fromRoot(path), 'utf8'));
    expect(code).toContain('import ');
    expect(typeErrorsIn(code)).toBe('');
  },
);
