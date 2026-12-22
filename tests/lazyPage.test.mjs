import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mayReload } from '../src/lib/lazyPage.ts';

test('a missing section reloads the app once, never in a loop', () => {
    assert.equal(mayReload(0, 1_000_000), true);
    assert.equal(mayReload(1_000_000, 1_005_000), false);
    assert.equal(mayReload(1_000_000, 1_040_000), true);
});

test('every page is loaded through lazyPage', async () => {
    const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8');
    assert.doesNotMatch(app, /[^a-zA-Z]lazy\(/);
});
