import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('flow undo copies the board before the change, not inside a state updater', async () => {
    const board = await readFile(new URL('../src/components/BrainstormBoard.tsx', import.meta.url), 'utf8');
    assert.doesNotMatch(board, /set(?:History|Future)\([^;]*snapshot\(\)/);
});
