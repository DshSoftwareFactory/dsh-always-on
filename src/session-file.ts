import { isAbsolute } from 'node:path';
import type { FileStat, WorkspaceFilesService } from './context.ts';
import { codedError } from './errors.ts';

/**
 * Where a Session's file really is, as the Harness's `workspaceFiles` reports
 * it. Speaks both of its APIs, told apart by the scope `scopeOf` returns:
 *  - Before DSH 0.4.0-alpha.2 it holds a `workspaceRoot`, and `stat` takes any
 *    path string: it resolves a relative one against that root, and expands
 *    `~/`. It gets the caller's `root` and `path` as they are.
 *  - Since then it lists `roots`, and `stat` takes `{ path }`, absolute only. A
 *    relative path is joined to `root` as it is written: `path.resolve` would
 *    drop the `link/..` of `link/../a.txt` and name another file when `link`
 *    is a symlink. Only files on this Host are asked for: a Session that runs
 *    on a remote execution host is refused (`workspace-file/host-not-authorized`).
 */
export async function statSessionFile(
  workspaceFiles: WorkspaceFilesService,
  { sessionId, root, path }: { sessionId: string; root: string; path: string },
  signal: AbortSignal,
): Promise<FileStat> {
  const scope = await workspaceFiles.scopeOf(sessionId, signal);
  if (scope === undefined) throw codedError('session not found', 'session/not-found');
  if (!('roots' in scope))
    return workspaceFiles.stat({ ...scope, workspaceRoot: root }, path, signal);
  const absolute = isAbsolute(path) ? path : `${root.replace(/\/+$/, '')}/${path}`;
  return workspaceFiles.stat(scope, { path: absolute }, signal);
}
