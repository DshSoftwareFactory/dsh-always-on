import assert from 'node:assert/strict';
import type { WorkspaceFilesService } from '../src/context.ts';

/**
 * `workspaceFiles` for the known `sessions` of a workspace, as DSH >=
 * 0.4.0-alpha.2 has it (scope with `roots`, `{ path }`) or as earlier ones do
 * (`legacy`), each refusing the other's arguments. Stat answers any absolute
 * path as it is, without looking at the disk.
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
      assert.equal('roots' in scope, !legacy);
      const path = legacy ? file : (file as { path: string }).path;
      assert.ok(typeof path === 'string' && path.startsWith('/'), `absolute path, got ${path}`);
      return { absolutePath: path };
    },
  };
}
