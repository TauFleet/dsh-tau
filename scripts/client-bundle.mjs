// A package's browser half, lib/client.js, built from its src/client/index.ts,
// run in the package's folder, as its build does, `node
// ../../scripts/client-bundle.mjs [library...]`, as dsh's web client loads a
// plugin's `./client` (dsh-client-modules): one script that registers a
// factory with the page's module loader, which runs it with the loader's
// `require` the first time the plugin is used. What it requires is the
// shell's own module table, React and dsh's UI libraries, which the page has
// before it loads another plugin, and which the bundle leaves to it; another package's browser half its package.json names
// among its externals, `dsh.client.external`, as a harness's names dsh-tau's,
// `@sleepymug/dsh-tau/client`, which the loader gives it, from that package's
// bundle, loaded first; the libraries its arguments name, which keep nothing a
// page shares, as xterm for dsh-tau's box terminal, are bundled, a stylesheet
// as text; any other package fails the build, rather than being bundled,
// since the page has no copy of it to share. esbuild is the package's own.
import {readFileSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

const PACKAGE = process.cwd();

const PLATFORM = new Set([
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  '@deepseek-ai/cordis',
  '@deepseek-ai/dsh-client-store',
  '@deepseek-ai/dsh-client-ui-dockkit',
  '@deepseek-ai/dsh-client-ui-primitives',
  '@deepseek-ai/dsh-client-ui-slots',
]);

/** Self-contained libraries, which the bundle carries a copy of. */
const BUNDLED = new Set(process.argv.slice(2));

const {name, dsh} = JSON.parse(
  readFileSync(join(PACKAGE, 'package.json'), 'utf8'),
);

/** Other packages' browser halves, which the loader gives the bundle. */
const EXTERNAL = new Set(dsh?.client?.external ?? []);
const fromPackage = createRequire(join(PACKAGE, 'package.json'));
const {build} = await import(
  pathToFileURL(fromPackage.resolve('esbuild')).href
);

const platformOnly = {
  name: 'platform-only',
  setup(build) {
    build.onResolve({filter: /^[^./]/}, ({path, importer}) => {
      if (PLATFORM.has(path) || EXTERNAL.has(path)) {
        return {path, external: true};
      }
      if (BUNDLED.has(path.replace(/^((?:@[^/]+\/)?[^/]+).*$/u, '$1'))) {
        return undefined;
      }
      return {
        errors: [
          {
            text: `${path}, which ${importer} imports, is not in the web client's module table`,
          },
        ],
      };
    });
  },
};

const result = await build({
  entryPoints: [join(PACKAGE, 'src/client/index.ts')],
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: 'es2022',
  jsx: 'automatic',
  legalComments: 'none',
  loader: {'.css': 'text'},
  write: false,
  plugins: [platformOnly],
});

const body = result.outputFiles[0].text;
writeFileSync(
  join(PACKAGE, 'lib/client.js'),
  `window.__ModuleLoader__.load({
\tid: ${JSON.stringify(name)},
\tfactory: (require) => {
\t\tvar module = { exports: {} };
\t\tvar exports = module.exports;
${body}
\t\treturn module.exports;
\t}
});
`,
);
