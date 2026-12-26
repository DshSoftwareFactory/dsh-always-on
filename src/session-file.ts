import { isAbsolute } from 'node:path';
import type { FileStat, WorkspaceFilesService } from './context.ts';
import { codedError } from './errors.ts';

/**
 * Where a Session's file really is, as the Harness's `workspaceFiles` reports
 * it. Speaks both of its APIs, told apart by the scope `scopeOf` returns:
 * since DSH 0.4.0-alpha.2 it lists `roots` and files are named `{ path }`;
 * before, it holds a `workspaceRoot` and files are named by a string. The new
 * one takes absolute paths only, so a relative one is joined to `root` first,
 * as it is written: `path.resolve` would drop the `link/..` of `link/../a.txt`
 * and name another file when `link` is a symlink.
 * Only files on this Host are asked for: a Session that runs on a remote
 * execution host is refused (`workspace-file/host-not-authorized`).
 */
export async function statSessionFile(
  workspaceFiles: WorkspaceFilesService,
  { sessionId, root, path }: { sessionId: string; root: string; path: string },
  signal: AbortSignal,
): Promise<FileStat> {
  const scope = await workspaceFiles.scopeOf(sessionId, signal);
  if (scope === undefined) throw codedError('session not found', 'session/not-found');
  const absolute = isAbsolute(path) ? path : `${root.replace(/\/+$/, '')}/${path}`;
  return workspaceFiles.stat(scope, 'roots' in scope ? { path: absolute } : absolute, signal);
}
