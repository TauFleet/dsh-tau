/**
 * The box terminal tab's body: its shell's screen, an xterm sized to the
 * tab, in dsh's colors, with a status line while the shell is not open.
 * @module @sleepymug/dsh-tau/client/shell/shell-body
 */

import {useEffect, useLayoutEffect, useRef, type ReactNode} from 'react';
import {Button} from '@deepseek-ai/dsh-client-ui-primitives';
import type {UseSidebarRightTabInfo} from '@deepseek-ai/dsh-client-ui-sidebar-right/client';
import type {Translate} from '@deepseek-ai/dsh-client-ui-slots';
import {FitAddon} from '@xterm/addon-fit';
import {type ITheme, Terminal} from '@xterm/xterm';
import type {Store} from '../store.ts';
import type {ShellTab, ShellTabState} from './controller.ts';
import {shellClasses} from '../styles.ts';
import type {ShellKey} from '../locales.ts';

/** What the plugin gives the body (../index.ts). */
export interface ShellBodyInjected {
  keyedHooks: {tauShell: (key: string) => Store<ShellTabState>};
  /** Steps as dsh's theme changes. */
  hooks: {themeRevision: Store<number>};
  /** A tab's shell. */
  shell(key: string): ShellTab;
}

/**
 * What the body is given: its tab, its strings, its shell, and the hooks the
 * slot makes of what the plugin injects.
 */
export interface ShellBodyProps {
  readonly t: Translate<ShellKey>;
  readonly useTabInfo: UseSidebarRightTabInfo;
  useTauShell(key: string): ShellTabState | undefined;
  useThemeRevision<S>(selector: (revision: number) => S): S;
  shell(key: string): ShellTab;
}

/** The tab's shell on its screen, and where the shell is. */
export function ShellBody(props: ShellBodyProps): ReactNode {
  const {t} = props;
  const {tab} = props.useTabInfo();
  const shell = props.shell(tab.id);
  const state = props.useTauShell(tab.id) ?? shell.store.getSnapshot();
  const themeRevision = props.useThemeRevision(revision => revision);
  const element = useRef<HTMLDivElement>(null);
  const terminal = useRef<Terminal | undefined>(undefined);

  useLayoutEffect(() => {
    const node = element.current;
    if (node === null) return undefined;
    const xterm = new Terminal({
      cursorBlink: true,
      fontSize: 13,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    });
    const fit = new FitAddon();
    xterm.loadAddon(fit);
    xterm.open(node);
    terminal.current = xterm;
    const detach = attach(shell, node, xterm, fit);
    return () => {
      detach();
      xterm.dispose();
      terminal.current = undefined;
    };
  }, [shell]);

  useLayoutEffect(() => {
    const node = element.current;
    const xterm = terminal.current;
    if (node === null || xterm === undefined) return;
    xterm.options.theme = themeOf(node);
  }, [themeRevision, shell]);

  useEffect(() => {
    if (tab.visible && state.phase === 'open') terminal.current?.focus();
  }, [tab.visible, state.phase]);

  return (
    <section className={shellClasses.root}>
      <ShellStatus t={t} state={state} shell={shell} />
      <div className={shellClasses.screen} ref={element} />
    </section>
  );
}

/**
 * Show `shell` on `xterm`, which is open in `node`, typed into and sized to
 * it, until the returned detach.
 */
function attach(
  shell: ShellTab,
  node: HTMLElement,
  xterm: Terminal,
  fit: FitAddon,
): () => void {
  const fitScreen = (): void => {
    if (node.clientWidth === 0 || node.clientHeight === 0) return;
    const size = fit.proposeDimensions();
    if (size === undefined || size.cols < 2 || size.rows < 1) return;
    xterm.resize(size.cols, size.rows);
    shell.resize(size.cols, size.rows);
  };
  fitScreen();
  const typed = xterm.onData(data => {
    shell.type(data);
  });
  const observer = new ResizeObserver(fitScreen);
  observer.observe(node);
  const hide = shell.show({
    write: data => {
      xterm.write(data);
    },
    reset: () => {
      xterm.reset();
    },
    size: () => ({cols: xterm.cols, rows: xterm.rows}),
  });
  return () => {
    hide();
    observer.disconnect();
    typed.dispose();
  };
}

/** A terminal's colors, those dsh gives `node`. */
function themeOf(node: HTMLElement): ITheme {
  const style = getComputedStyle(node);
  return {
    background: style.backgroundColor,
    foreground: style.color,
    cursor: style.color,
    cursorAccent: style.backgroundColor,
    selectionBackground: style.color,
    selectionForeground: style.backgroundColor,
  };
}

/**
 * Where the shell is, while it is not open, and what gets it back, if
 * anything does.
 */
function ShellStatus({
  t,
  state,
  shell,
}: Pick<ShellBodyProps, 't'> & {
  readonly state: ShellTabState;
  readonly shell: ShellTab;
}): ReactNode {
  const status = statusOf(state, t);
  if (status === undefined) return null;
  return (
    <div className={shellClasses.status} role="status">
      <span>{status}</span>
      {state.phase === 'disconnected' ? (
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            shell.reconnect();
          }}
        >
          {t('reconnect')}
        </Button>
      ) : null}
      {state.phase === 'exited' || state.phase === 'failed' ? (
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            shell.restart();
          }}
        >
          {t('restart')}
        </Button>
      ) : null}
    </div>
  );
}

/** What the status line says of the shell; nothing while it is open. */
function statusOf(
  state: ShellTabState,
  t: ShellBodyProps['t'],
): string | undefined {
  switch (state.phase) {
    case 'open':
      return undefined;
    case 'starting':
      return t('starting');
    case 'disconnected':
      return t('disconnected');
    case 'noBox':
      return t('noBox');
    case 'failed':
      return t('failed', {message: state.error ?? ''});
    case 'exited': {
      const exit = state.exit;
      if (exit?.error !== undefined) return t('lost', {message: exit.error});
      if (exit?.code !== undefined && exit.code !== null) {
        return t('exited', {code: String(exit.code)});
      }
      if (exit?.signal !== undefined && exit.signal !== null) {
        return t('signalled', {signal: exit.signal});
      }
      return t('ended');
    }
    default:
      return undefined;
  }
}
