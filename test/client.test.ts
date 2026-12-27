/**
 * How the browser half (src/client.ts) calls `workspaceFiles`, on Harnesses
 * from either side of DSH 0.4.0-alpha.2. It is a classic script for a page, so
 * it is loaded here with the page globals and the few React hooks these paths
 * use faked; e2e/browser.e2e.mts runs it in a real browser.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { failureStatus, failWith } from '../src/http.ts';

const script = stripTypeScriptTypes(
  readFileSync(join(import.meta.dirname, '../src/client.ts'), 'utf8'),
);

interface Element {
  type: any;
  props: any;
  children: any[];
}

/** Just enough React to call one component at a time and read what it returns. */
function fakeReact() {
  let hooks: any[] = [];
  let next = 0;
  const slot = (initial: () => any) => {
    const i = next++;
    if (!(i in hooks)) hooks[i] = initial();
    return i;
  };
  const React = {
    Fragment: 'fragment',
    createElement: (type: any, props: any, ...children: any[]): Element => ({
      type,
      props: props ?? {},
      children,
    }),
    forwardRef: (render: any) => render,
    useState(initial: any) {
      const state = hooks;
      const i = slot(() => (typeof initial === 'function' ? initial() : initial));
      const set = (value: any) => {
        state[i] = typeof value === 'function' ? value(state[i]) : value;
      };
      return [state[i], set];
    },
    useRef: (current: any) => hooks[slot(() => ({ current }))],
    useCallback: (callback: any) => callback,
    useSyncExternalStore: (_subscribe: any, snapshot: any) => snapshot(),
    /** Effects run once, on the first render. */
    useEffect: (effect: any) => void slot(() => effect() ?? null),
  };
  /** A mounted component: each call renders it again with its state kept. */
  const mount = ({ type, props }: Element) => {
    const own: any[] = [];
    return (): Element => {
      [hooks, next] = [own, 0];
      return type(props);
    };
  };
  return { React, mount };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));
const address = (path: string) => `dsh-resource://file/session/sess/${path}`;
const TEXT = new TextEncoder().encode('one\n');

/** The client on a Harness taking `{ path }` (absolute only), or strings when `legacy`. */
function load({
  legacy = false,
  files = {} as Record<string, string>,
  /** What the plugin's POST routes answer. */
  answer = () => Response.json({ absolutePath: '/ws/renamed' }),
} = {}) {
  const calls: unknown[] = [];
  const closed: string[] = [];
  const opened: string[] = [];
  const tabs: { id: string; kind: string; contentId: string }[] = [];
  const components = new Map<string, any>();
  /** Every component by slot, for the slots several are registered on. */
  const inSlot = new Map<string, any[]>();
  let editorTab: any;
  const menus = new Map<string, any>();
  /** A Remote method: refuses the arguments the real gateway and service refuse. */
  const onFile = (answer: (absolutePath: string) => object) => async (_id: string, file: any) => {
    calls.push(file);
    const failed = (code: string) => ({ ok: false, error: { code } });
    if (typeof file !== (legacy ? 'string' : 'object')) return failed('gateway/input-invalid');
    const path = legacy ? file : file.path;
    if (!legacy && !path.startsWith('/')) return failed('gateway/bad-request');
    const absolutePath = path.startsWith('/') ? path : files[path];
    if (absolutePath === undefined) return failed('workspace-file/not-found');
    return { ok: true, value: { absolutePath, ...answer(absolutePath) } };
  };
  const slots = {
    inject(_name: string, register: () => any) {
      const entries = register();
      if (typeof entries?.next === 'function') Array.from(entries);
    },
    register(at: { name: string }, component: any) {
      components.set(at.name, component);
      inSlot.set(at.name, [...(inSlot.get(at.name) ?? []), component]);
    },
  };
  const ctx: any = {
    slots,
    effect: (run: () => unknown) => run(),
    inject: (_names: string[], run: (scope: unknown) => void) => run(ctx),
    on: () => () => {},
    locale: { register: () => () => {}, bind: () => (key: string) => key },
    theme: { getTheme: () => ({ active: {} }) },
    sidebarRightTabs: {
      register(tab: any) {
        editorTab = tab;
      },
    },
    sidebarRight: {
      registerCloseHandler: () => {},
      tabsIn: () => tabs,
      closeIn: (_id: string, tab: string) => closed.push(tab),
      openResource: (at: string) => opened.push(at),
    },
    contextMenus: { register: (menu: any) => menus.set(menu.target, menu) },
    // The session's workspace root is not known, so the Host has to place tabs.
    sessions: { list: { getSnapshot: () => ({ byId: {} }) } },
    remote: {
      workspaceFiles: {
        stat: onFile(() => ({})),
        readBytes: onFile(() => ({ data: TEXT, eof: true, version: 'v1' })),
      },
    },
  };
  const { React, mount } = fakeReact();
  const document = {
    baseURI: 'http://x/',
    createElement: () => ({ dataset: {}, remove() {} }),
    head: { appendChild() {} },
  };
  const window = {
    addEventListener() {},
    __ModuleLoader__: {
      load({ factory }: { factory(require: (name: string) => unknown): any }) {
        const require = (name: string) => {
          if (name === 'react') return React;
          throw new Error(`no ${name}`);
        };
        factory(require).apply(ctx, { cdn: { get: () => false } });
      },
    },
  };
  const fetch = async (_url: string, init: { method: string; body?: string }) =>
    init.method === 'POST' ? answer() : new Response(null, { status: 404 });
  new Function('window', 'document', 'fetch', script)(window, document, fetch);

  /** Mount an editor tab and let it read its file; returns its next render. */
  const openEditor = async (id: string, path: string) => {
    const tab = {
      id,
      contentId: address(path),
      signal: new AbortController().signal,
      actions: { bindCommands() {} },
    };
    const Body = components.get('sidebar.right.pane.tab');
    const render = mount(Body({ useTabInfo: () => ({ tab }), sessionId: 'sess' }));
    render();
    await settle();
    return render();
  };
  /** Pick Rename in a folder's menu and submit it; returns the dialog's error key. */
  const renameFolder = async (path: string): Promise<string | undefined> => {
    const actions = menus.get('directory').resolve({ sessionId: 'sess', path });
    actions.find((action: any) => action.id === 'rename').run();
    const overlay: Element = components.get('shell.overlay')({});
    const dialog = withProp(mount(overlay)(), 'dialog');
    assert.ok(dialog, 'rename dialog');
    return withProp(mount(dialog)(), 'submit')?.props.submit('renamed');
  };
  return { calls, closed, opened, tabs, menus, inSlot, editorTab, openEditor, renameFolder };
}

/** The first element in a rendered tree with the given prop. */
function withProp(node: any, prop: string): Element | undefined {
  if (typeof node !== 'object' || node === null) return undefined;
  if (node.props?.[prop] !== undefined) return node;
  for (const child of node.children ?? []) {
    const found = withProp(child, prop);
    if (found !== undefined) return found;
  }
  return undefined;
}

test('the editor reads its file with { path }, or a string on an older Harness', async () => {
  for (const [legacy, expected] of [
    [false, [{ path: '/ws/a.txt' }]],
    [true, [{ path: '/ws/a.txt' }, '/ws/a.txt']],
  ] as const) {
    const client = load({ legacy });
    const view = await client.openEditor('tab', '/ws/a.txt');
    assert.deepEqual(client.calls, expected);
    assert.equal(withProp(view, 'initial')?.props.initial, 'one\n', `legacy=${legacy}`);
  }
});

test('a folder rename moves the tabs inside it and leaves the others alone', async () => {
  const inside = { id: 'inside', kind: 'text', contentId: address('/ws/folder/a.txt') };
  const relative = { id: 'relative', kind: 'text', contentId: address('elsewhere/a.txt') };
  for (const { legacy, files } of [
    { legacy: false, files: {} }, // takes absolute paths only: cannot place the relative tab
    { legacy: true, files: { 'elsewhere/a.txt': '/ws/elsewhere/a.txt' } },
    { legacy: true, files: {} }, // no such file
  ]) {
    const client = load({ legacy, files });
    client.tabs.push(inside, relative);
    assert.equal(await client.renameFolder('/ws/folder'), undefined);
    assert.deepEqual(client.closed, ['inside']);
    assert.deepEqual(client.opened, [address('/ws/renamed/a.txt')]);
  }
});

test('unsaved edits in a tab the Host cannot place block a folder rename', async () => {
  const client = load();
  const view = await client.openEditor('relative', '/ws/elsewhere/a.txt');
  withProp(view, 'onDirty')?.props.onDirty(true);
  client.tabs.push({ id: 'relative', kind: 'dlf-editor', contentId: address('elsewhere/a.txt') });
  assert.equal(await client.renameFolder('/ws/folder'), 'entry.dirtyFolder');
  assert.deepEqual(client.closed, []);
});

test('a path on a remote execution host gets no action, a local one keeps them', () => {
  const { inSlot, menus } = load();
  const local = { sessionId: 'sess', absolutePath: '/ws/a.txt' };
  for (const [slot, count] of [
    ['sidebar.right.tab.files.actions', 3],
    ['sidebar.right.tab.document.actions', 1],
    ['sidebar.right.tab.document.unpreviewable', 1],
  ] as const) {
    const components = inSlot.get(slot) ?? [];
    assert.equal(components.length, count, slot);
    for (const component of components) {
      assert.notEqual(component(local), null, slot);
      assert.equal(component({ ...local, hostId: 'box' }), null, slot);
    }
  }
  for (const [kind, ids] of [
    ['directory', ['upload', 'rename', 'delete', 'zip']],
    ['file', ['rename', 'delete']],
  ] as const) {
    const actions = (target: object) =>
      menus
        .get(kind)
        .resolve({ sessionId: 'sess', path: '/ws/a', ...target })
        .map((action: any) => action.id);
    assert.deepEqual(actions({}), ids);
    assert.deepEqual(actions({ hostId: 'box' }), []);
  }
});

test('a tab address on a remote execution host is not taken for the same path here', async () => {
  const client = load();
  const { canOpen } = client.editorTab;
  for (const suffix of ['?host=box', '?line=3&host=box', '?host=box#L3'])
    assert.equal(canOpen(address('/ws/folder/a.txt') + suffix), false, suffix);
  for (const suffix of ['', '?line=3', '?host=', '#?host=box'])
    assert.equal(canOpen(address('/ws/folder/a.txt') + suffix), true, suffix);
  client.tabs.push(
    { id: 'local', kind: 'text', contentId: address('/ws/folder/a.txt') },
    { id: 'remote', kind: 'text', contentId: `${address('/ws/folder/a.txt')}?host=box` },
  );
  assert.equal(await client.renameFolder('/ws/folder'), undefined);
  assert.deepEqual(client.closed, ['local']);
});

test('a host the Harness cannot verify is named, a 503 from a proxy is not taken for it', async () => {
  const code = 'workspace-file/host-unavailable';
  const refused = () => failWith({}, 'failed')(failureStatus({ code }));
  assert.equal(
    await load({ answer: refused }).renameFolder('/ws/folder'),
    'mutation.hostUnverified',
  );
  const proxy = () => new Response('<h1>503</h1>', { status: 503 });
  assert.equal(await load({ answer: proxy }).renameFolder('/ws/folder'), 'create.failed');
});
