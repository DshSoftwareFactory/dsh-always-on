import type { FsTarget, SandboxPolicy, SaveFs, WriteIntent, WriteOutcome } from './context.ts';
import { errorCode } from './errors.ts';

/** Mode of a file the plugin creates, before the umask: what the Harness's own file tools ask for. */
const CREATE_MODE = 0o644;

/**
 * `ctx.fs.writeText` with a write guard, on either of its APIs:
 *  - Before DSH 0.4.1-alpha.1 the third argument is the guard itself.
 *  - Since then it is `{ createMode, expected: guard }`, `createMode` required.
 *
 * The bare guard goes first, and the order matters: the newer API refuses it
 * with `FS_INVALID_ARGUMENT` before it touches the file, so nothing is written
 * twice. The older one would take the options for a guard it does not know and
 * write WITHOUT any check, replacing a file that changed on disk.
 */
export async function writeText(
  fs: SaveFs,
  target: FsTarget,
  content: string,
  intent: WriteIntent | undefined,
  signal: AbortSignal | undefined,
  policy: SandboxPolicy,
): Promise<WriteOutcome> {
  try {
    return await fs.writeText(target, content, intent, signal, policy);
  } catch (error) {
    if (errorCode(error) !== 'FS_INVALID_ARGUMENT') throw error;
    const options = { createMode: CREATE_MODE, ...(intent && { expected: intent }) };
    return fs.writeText(target, content, options, signal, policy);
  }
}
