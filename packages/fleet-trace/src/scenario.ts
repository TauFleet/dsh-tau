/** Explicit fixture configuration without external bundle mutations. */
import {
  cpSync,
  chmodSync,
  createWriteStream,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  realpathSync,
} from 'node:fs';
import {homedir, tmpdir} from 'node:os';
import {dirname, isAbsolute, join, relative, resolve} from 'node:path';

/** An original external bundle staged for an isolated fixture profile. */
export interface ExternalBundle {
  /** Relative to the scenario, or an explicit ${ENV:NAME} value. */
  path: string;
  /** Explicit package-relative files, including manifest and bundle patch. */
  files: string[];
  /** Imports resolved only from this runner's locked DSH installation. */
  modules?: string[];
}

/** Expand explicit test tokens, preserving ordinary TAU placeholders. */
export function expandFixture<T>(
  value: T,
  bundles: Readonly<Record<string, string>> = {},
): T {
  const expand = (item: unknown): unknown => {
    if (typeof item === 'string') {
      return item.replace(
        /\$\{(ENV|BUNDLE):([^}]+)\}/gu,
        (_all, kind: string, name: string) => {
          const found =
            kind === 'ENV'
              ? process.env[name]
              : Object.hasOwn(bundles, name)
                ? bundles[name]
                : undefined;
          if (found === undefined || found === '') {
            throw new Error(`undefined fixture ${kind}: ${name}`);
          }
          return found;
        },
      );
    }
    if (Array.isArray(item)) return item.map(expand);
    if (item !== null && typeof item === 'object') {
      return Object.fromEntries(
        Object.entries(item).map(([key, entry]) => [key, expand(entry)]),
      );
    }
    return item;
  };
  return expand(value) as T;
}

function overlaps(a: string, b: string): boolean {
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

/** Preserve output; refuse dangerous, linked, source or nonempty paths. */
export function prepareOutput(
  out: string,
  protectedPaths: readonly string[],
): string {
  const target = resolve(out);
  const forbidden = [
    homedir(),
    tmpdir(),
    '/',
    process.cwd(),
    ...protectedPaths.map(path => resolve(path)),
  ];
  if (
    forbidden.some(path => target === path || path.startsWith(`${target}/`)) ||
    protectedPaths.some(path => overlaps(target, resolve(path)))
  ) {
    throw new Error(`unsafe trace output path: ${target}`);
  }
  let ancestor = target;
  while (!existsSync(ancestor)) {
    ancestor = dirname(ancestor);
  }
  if (realpathSync(ancestor) !== ancestor) {
    throw new Error(`trace output traverses a symbolic link: ${target}`);
  }
  if (
    existsSync(target) &&
    (!lstatSync(target).isDirectory() || readdirSync(target).length !== 0)
  ) {
    throw new Error(`trace output must be absent or empty: ${target}`);
  }
  mkdirSync(target, {recursive: true, mode: 0o700});
  // mkdir does not tighten an already existing empty directory.
  const owner = process.getuid?.();
  if (owner !== undefined && lstatSync(target).uid !== owner) {
    throw new Error('trace output must be owned by the current user');
  }
  chmodSync(target, 0o700);
  return target;
}

/** Create a private, fresh log; never reuse a file or follow a file symlink. */
export function createPrivateLog(
  file: string,
): ReturnType<typeof createWriteStream> {
  return createWriteStream(file, {mode: 0o600, flags: 'wx'});
}

/** Copy selected package bytes; reject symlinks and accidental state. */
export function copyBundleFiles(
  source: string,
  target: string,
  files: readonly string[],
): void {
  if (!files.includes('package.json')) {
    throw new Error('external bundle files must include package.json');
  }
  if (realpathSync(source) !== resolve(source)) {
    throw new Error('external bundle root must not traverse a symlink');
  }
  const inspect = (path: string): void => {
    const name = path.split('/').at(-1) as string;
    if (
      [
        'node_modules',
        '.git',
        '.env',
        '.ssh',
        '.aws',
        '.npmrc',
        '.netrc',
        'auth.json',
        'credentials.json',
        'id_rsa',
        'id_ed25519',
      ].includes(name) ||
      /^(?:\.env\.|credentials\.|secrets?\.)|\.(?:pem|key)$/u.test(name)
    ) {
      throw new Error(`excluded external bundle content: ${name}`);
    }
    const info = lstatSync(path);
    if (info.isSymbolicLink() || (!info.isFile() && !info.isDirectory())) {
      throw new Error(`unsupported external bundle entry: ${path}`);
    }
    if (info.isDirectory()) {
      for (const child of readdirSync(path)) {
        inspect(join(path, child));
      }
    }
  };
  const selected: string[] = [];
  for (const file of files) {
    if (
      isAbsolute(file) ||
      file === '' ||
      file === '.' ||
      relative(source, resolve(source, file)).startsWith('..')
    ) {
      throw new Error(`invalid bundle-relative file: ${file}`);
    }
    const path = resolve(source, file);
    if (selected.some(other => overlaps(path, other))) {
      throw new Error(`overlapping external bundle selection: ${file}`);
    }
    selected.push(path);
    inspect(path);
    mkdirSync(dirname(join(target, file)), {recursive: true});
    cpSync(path, join(target, file), {recursive: true, verbatimSymlinks: true});
  }
}
