import type { SandboxPolicy, SaveContext } from './context.ts';
import { codedError } from './errors.ts';

/** What resolving a session's policy needs from the Host context. */
export type PolicyContext = Pick<
  SaveContext,
  'sandboxPolicy' | 'sessions' | 'get' | 'workspaceFiles'
>;

/**
 * Sandbox policy for the Session a mutation belongs to: the Session's own
 * workspace boundary and mode when it is live, else its persisted workspace
 * root under the deployment default mode. Never widened beyond that.
 *
 * Throws `workspace-file/host-not-authorized` for a Session that runs on a
 * remote execution host (DSH >= 0.4.0-alpha.2): its paths name files over
 * there, and the plugin would change the same paths on this Host. When the
 * Harness cannot tell where a Session runs, `scopeOf` itself throws
 * `workspace-file/host-unavailable`: also a refusal, since it may be remote.
 */
export async function policyFor(
  ctx: PolicyContext,
  sessionId: string,
  signal: AbortSignal,
): Promise<SandboxPolicy | undefined> {
  const scope = await ctx.workspaceFiles.scopeOf(sessionId, signal);
  if (
    scope !== undefined &&
    'roots' in scope &&
    !scope.roots.some((root) => root.host.kind === 'local')
  )
    throw codedError(
      'session runs on a remote execution host',
      'workspace-file/host-not-authorized',
    );
  const live = ctx.sessions?.get(sessionId);
  if (live !== undefined) return ctx.sandboxPolicy.resolve({ session: live });
  const stored = await ctx.get('sessionPersistence')?.stat(sessionId);
  signal.throwIfAborted();
  if (stored === undefined) return undefined;
  return {
    mode: ctx.sandboxPolicy.defaultMode,
    workspaceRoot: stored.header?.cwd ?? ctx.sandboxPolicy.workspaceRoot,
    sessionId,
  };
}
