/**
 * Both `ctx.fs.writeText` APIs (src/write-text.ts), faked down to how they
 * read their third argument. real-fs.test.ts runs the routes on the installed
 * packages, which have the one of DSH >= 0.4.1-alpha.1.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SaveFs, WriteIntent } from '../src/context.ts';
import { writeText } from '../src/write-text.ts';

const policy = { mode: 'workspace-write', workspaceRoot: '/w' };
const coded = (code: string) => Object.assign(new Error(code), { code });

/** A file at version `v2`; `refuse` makes every accepted write fail with that code. */
function fakeFs({ api, refuse }: { api: 'guard' | 'options'; refuse?: string }) {
  const calls: unknown[] = [];
  const written: string[] = [];
  const fs: Pick<SaveFs, 'writeText'> = {
    async writeText(_target, content, guard) {
      calls.push(guard);
      let intent = guard as WriteIntent | undefined;
      if (api === 'options') {
        if (guard === undefined || !('createMode' in guard)) throw coded('FS_INVALID_ARGUMENT');
        intent = guard.expected;
      }
      if (refuse !== undefined) throw coded(refuse);
      // Like the Harness: a guard of a kind it does not know guards nothing.
      if (intent?.kind === 'replaceIfVersion' && intent.version !== 'v2')
        throw coded('FS_STALE_VERSION');
      if (intent?.kind === 'createIfAbsent') throw coded('FS_NOT_OBSERVED');
      written.push(content);
      return { operation: 'update', version: 'v3' };
    },
  };
  const write = (intent: WriteIntent | undefined) =>
    writeText(fs as SaveFs, { displayPath: '/w/a' }, 'mine', intent, undefined, policy);
  return { calls, written, write };
}

for (const api of ['guard', 'options'] as const) {
  test(`${api} API: a current version and no guard write once`, async () => {
    for (const intent of [{ kind: 'replaceIfVersion', version: 'v2' } as const, undefined]) {
      const { written, write } = fakeFs({ api });
      assert.equal((await write(intent)).version, 'v3');
      assert.deepEqual(written, ['mine']);
    }
  });

  test(`${api} API: a stale version and an existing file are never written over`, async () => {
    const { written, write } = fakeFs({ api });
    await assert.rejects(write({ kind: 'replaceIfVersion', version: 'v1' }), {
      code: 'FS_STALE_VERSION',
    });
    await assert.rejects(write({ kind: 'createIfAbsent' }), { code: 'FS_NOT_OBSERVED' });
    assert.deepEqual(written, []);
  });
}

test('DSH before 0.4.1-alpha.1 is only ever given the bare guard', async () => {
  const intent = { kind: 'replaceIfVersion', version: 'v1' } as const;
  for (const refuse of [undefined, 'FS_SANDBOX_DENIED']) {
    const { calls, write } = fakeFs({ api: 'guard', refuse });
    await assert.rejects(write(intent));
    assert.deepEqual(calls, [intent]);
  }
});

test('DSH since 0.4.1-alpha.1 gets the guard in options, with a createMode', async () => {
  const intent = { kind: 'replaceIfVersion', version: 'v2' } as const;
  const guarded = fakeFs({ api: 'options' });
  await guarded.write(intent);
  assert.deepEqual(guarded.calls, [intent, { createMode: 0o644, expected: intent }]);
  const forced = fakeFs({ api: 'options' });
  await forced.write(undefined);
  assert.deepEqual(forced.calls, [undefined, { createMode: 0o644 }]);
});
