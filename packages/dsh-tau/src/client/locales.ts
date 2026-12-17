/**
 * The box terminal's copy, in the web client's languages, English and Chinese.
 * @module @sleepymug/dsh-arun/client/locales
 */

/** The box terminal's dictionary namespace. */
export const SHELL_NS = 'arun.shell';

/** The box terminal's English copy. */
export const shellEn = {
  title: 'Box terminal',
  description: "A shell in this run's box",
  starting: 'Opening a shell in the box…',
  exited: 'The shell exited with {code}.',
  signalled: 'The shell ended on {signal}.',
  ended: 'The shell ended.',
  lost: 'The shell was lost with its box: {message}',
  noBox: "This session is not a run's, so it has no box to open a shell in.",
  failed: 'The shell could not be opened: {message}',
  disconnected: "The connection to the shell's output dropped.",
  reconnect: 'Reconnect',
  restart: 'New shell',
};

/** The box terminal's dictionary keys. */
export type ShellKey = keyof typeof shellEn;

/** The box terminal's Chinese copy. */
export const shellZh: Record<ShellKey, string> = {
  title: '盒子终端',
  description: '在此运行的盒子中打开 shell',
  starting: '正在盒子中打开 shell…',
  exited: 'shell 已退出，退出码 {code}。',
  signalled: 'shell 因 {signal} 结束。',
  ended: 'shell 已结束。',
  lost: 'shell 随盒子丢失：{message}',
  noBox: '此会话不是某次运行的会话，没有可打开 shell 的盒子。',
  failed: '无法打开 shell：{message}',
  disconnected: '与 shell 输出的连接已断开。',
  reconnect: '重新连接',
  restart: '新建 shell',
};
