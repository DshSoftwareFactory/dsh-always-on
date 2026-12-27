import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { WorkspaceFilesService } from '../src/context.ts';
import { statSessionFile } from '../src/session-file.ts';

/** The arguments `stat` gets for a path, from a Harness whose scope is `scope`. */
async function statArguments(scope: { workspaceRoot: string } | { roots: [] }, path: string) {
  let received: unknown[] = [];
  const workspaceFiles: WorkspaceFilesService = {
    scopeOf: async (sessionId) => ({ sessionId, ...scope }),
    stat: async (...args) => {
      received = args.slice(0, 2);
      return { absolutePath: '/found' };
    },
  };
  const signal = new AbortController().signal;
  await statSessionFile(workspaceFiles, { sessionId: 's', root: '/caller/', path }, signal);
  return received;
}

test('DSH before 0.4.0-alpha.2 resolves the path itself, against the root of the caller', async () => {
  for (const path of ['a.txt', '/abs/a.txt', '~/a.txt', 'link/../a.txt']) {
    assert.deepEqual(await statArguments({ workspaceRoot: '/scope' }, path), [
      { sessionId: 's', workspaceRoot: '/caller/' },
      path,
    ]);
  }
});

test('DSH since 0.4.0-alpha.2 gets an absolute path, joined as it is written', async () => {
  for (const [path, absolute] of [
    ['a.txt', '/caller/a.txt'],
    ['/abs/a.txt', '/abs/a.txt'],
    ['link/../a.txt', '/caller/link/../a.txt'],
  ]) {
    assert.deepEqual(await statArguments({ roots: [] }, path), [
      { sessionId: 's', roots: [] },
      { path: absolute },
    ]);
  }
});
