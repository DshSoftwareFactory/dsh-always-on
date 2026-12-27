import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import type { WorkspaceFilesService } from '../src/context.ts';

/**
 * `workspaceFiles` for the known `sessions` of a workspace, as DSH >=
 * 0.4.0-alpha.2 has it (scope with `roots`, `{ path }`) or as earlier ones do
 * (`legacy`), each refusing the other's arguments. Stat names the file without
 * looking at the disk; only the legacy one takes a relative path.
 */
export function fakeWorkspaceFiles(options: {
  root: string;
  sessions: readonly string[];
  legacy?: boolean;
}): WorkspaceFilesService {
  const { root, sessions, legacy = false } = options;
  return {
    async scopeOf(sessionId) {
      if (!sessions.includes(sessionId)) return undefined;
      return legacy
        ? { sessionId, workspaceRoot: root }
        : { sessionId, roots: [{ host: { kind: 'local' }, rootDir: root }] };
    },
    async stat(scope, file) {
      if (legacy) {
        assert.ok('workspaceRoot' in scope && typeof file === 'string', 'legacy arguments');
        return { absolutePath: resolve(scope.workspaceRoot, file) };
      }
      assert.ok('roots' in scope && typeof file === 'object', '{ path } arguments');
      assert.ok(file.path.startsWith('/'), `absolute path, got ${file.path}`);
      return { absolutePath: file.path };
    },
  };
}
