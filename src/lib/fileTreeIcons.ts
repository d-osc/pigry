/**
 * Icons of the file tree: Font Awesome Pro glyphs (styles/fontawesome.css), tinted
 * per file type the way VS Code's icon themes do. Files take the `fa-file-<type>`
 * icon where one exists (file-js, file-css, file-pdf, …).
 */

/** Every tint has a `.tree-icon--<tint>` rule and a `--ti-<tint>` color in FileTree.css. */
export const ICON_TINTS = [
  'blue', 'accent', 'cyan', 'yellow', 'orange', 'flame', 'red', 'green', 'purple', 'violet',
  'rust', 'indigo', 'sky', 'git', 'muted', 'folder',
] as const;

export type IconTint = (typeof ICON_TINTS)[number];

export type IconStyle = 'solid' | 'regular' | 'brands';

export interface TreeGlyph {
  /** Font Awesome icon class, e.g. `fa-file-js`. */
  icon: string;
  style: IconStyle;
  tint: IconTint;
}

const glyph = (style: IconStyle, icon: string, tint: IconTint): TreeGlyph => ({
  style, icon: `fa-${icon}`, tint,
});

/** One icon shared by several names. */
const entry = (style: IconStyle, icon: string, tint: IconTint, ...names: string[]): [string, TreeGlyph][] =>
  names.map((name) => [name, glyph(style, icon, tint)]);

const GEAR = glyph('solid', 'gear', 'cyan');
const ENV = glyph('solid', 'leaf', 'green');
const DEFAULT_FILE = glyph('regular', 'file', 'muted');

/** Whole file names (lower-case), looked up before prefixes and extensions. */
const FILES_BY_NAME = new Map<string, TreeGlyph>([
  ...entry('brands', 'npm', 'red', 'package.json', '.npmrc'),
  ...entry('brands', 'npm', 'muted', 'package-lock.json', 'npm-shrinkwrap.json'),
  ...entry('brands', 'yarn', 'sky', 'yarn.lock'),
  ...entry('solid', 'file-brackets-curly', 'yellow', 'bun.lock'),
  ...entry('solid', 'file-md', 'accent', 'readme', 'readme.md', 'readme.mdx', 'readme.rst'),
  ...entry('solid', 'file-txt', 'accent', 'readme.txt'),
  ...entry('solid', 'file-contract', 'muted', 'license', 'licence', 'license.md', 'license.txt', 'copying'),
  ...entry('brands', 'rust', 'rust', 'cargo.toml'),
  ...entry('solid', 'file-lock', 'rust', 'cargo.lock'),
  ...entry('solid', 'gem', 'red', 'gemfile'),
  ...entry('solid', 'file-lock', 'red', 'gemfile.lock'),
  ...entry('brands', 'golang', 'sky', 'go.mod', 'go.sum'),
  ...entry('brands', 'python', 'sky', 'pyproject.toml', 'pipfile', 'requirements.txt'),
  ...entry('solid', 'file-lock', 'sky', 'pipfile.lock'),
  ['cmakelists.txt', GEAR],
  ...entry('solid', 'file-code', 'green', 'makefile'),
]);

/** File name prefixes, looked up after the whole names and before extensions. */
const FILES_BY_PREFIX: [prefix: string, glyph: TreeGlyph][] = [
  ['dockerfile', glyph('brands', 'docker', 'sky')],
  ['docker-compose', glyph('brands', 'docker', 'sky')],
  ['tsconfig', GEAR],
  ['jsconfig', GEAR],
  ['.git', glyph('brands', 'git-alt', 'git')],
  ['.eslintrc', GEAR],
  ['.eslintignore', GEAR],
  ['.prettierrc', GEAR],
  ['.prettierignore', GEAR],
  ['.babelrc', GEAR],
  ['.editorconfig', GEAR],
  ['.nvmrc', GEAR],
];

const FILES_BY_EXTENSION = new Map<string, TreeGlyph>([
  ...entry('solid', 'file-code', 'blue', 'ts', 'mts', 'cts', 'c', 'h', 'cpp', 'cc', 'cxx', 'hpp', 'hh', 'm', 'mm', 'cs'),
  ...entry('brands', 'react', 'cyan', 'tsx', 'jsx'),
  ...entry('solid', 'file-js', 'yellow', 'js', 'mjs', 'cjs'),
  ...entry('solid', 'file-brackets-curly', 'yellow', 'json', 'jsonc', 'json5', 'webmanifest'),
  ...entry('solid', 'file-css', 'accent', 'css', 'scss', 'sass', 'less'),
  ...entry('solid', 'file-html', 'flame', 'html', 'htm', 'xhtml'),
  ...entry('solid', 'file-md', 'accent', 'md', 'mdx', 'markdown'),
  ...entry('solid', 'file-txt', 'muted', 'txt', 'text', 'log'),
  ...entry('solid', 'file-lines', 'orange', 'yaml', 'yml'),
  ...entry('solid', 'gear', 'cyan', 'toml', 'ini', 'cfg', 'conf', 'properties'),
  ...entry('solid', 'file-lock', 'orange', 'lock'),
  ...entry('solid', 'leaf', 'green', 'env'),
  ...entry('solid', 'terminal', 'green', 'sh', 'bash', 'zsh', 'ps1', 'bat', 'cmd'),
  ...entry('brands', 'python', 'sky', 'py', 'pyi'),
  ...entry('solid', 'gem', 'red', 'rb', 'gemspec'),
  ...entry('brands', 'golang', 'sky', 'go'),
  ...entry('brands', 'rust', 'rust', 'rs'),
  ...entry('brands', 'java', 'red', 'java', 'jar'),
  ...entry('solid', 'file-code', 'purple', 'kt', 'kts'),
  ...entry('brands', 'swift', 'red', 'swift'),
  ...entry('brands', 'php', 'indigo', 'php'),
  ...entry('brands', 'vuejs', 'green', 'vue'),
  ...entry('solid', 'database', 'blue', 'sql', 'ddl', 'psql'),
  ...entry('solid', 'file-xml', 'flame', 'xml', 'plist', 'xsd', 'xsl'),
  ...entry('solid', 'file-svg', 'violet', 'svg'),
  ...entry('solid', 'file-png', 'violet', 'png'),
  ...entry('solid', 'file-jpg', 'violet', 'jpg', 'jpeg'),
  ...entry('solid', 'file-gif', 'violet', 'gif'),
  ...entry('solid', 'file-icns', 'violet', 'icns'),
  ...entry('solid', 'file-image', 'violet', 'webp', 'bmp', 'avif', 'tif', 'tiff', 'ico', 'psd'),
  ...entry('solid', 'file-vector', 'violet', 'ai', 'fig', 'sketch', 'xd'),
  ...entry('solid', 'font', 'red', 'woff', 'woff2', 'ttf', 'otf', 'eot'),
  ...entry('solid', 'file-pdf', 'red', 'pdf'),
  ...entry('solid', 'file-zipper', 'orange', 'zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar', 'zst'),
  ...entry('solid', 'file-audio', 'purple', 'mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac', 'opus'),
  ...entry('solid', 'file-video', 'purple', 'mp4', 'mov', 'avi', 'mkv', 'webm', 'm4v', 'wmv'),
  ...entry('solid', 'file-csv', 'green', 'csv', 'tsv'),
  ...entry('solid', 'file-excel', 'green', 'xls', 'xlsx', 'xlsm', 'ods'),
  ...entry('solid', 'file-word', 'blue', 'doc', 'docx', 'odt', 'rtf'),
  ...entry('solid', 'file-powerpoint', 'flame', 'ppt', 'pptx', 'odp'),
  ...entry('solid', 'book', 'accent', 'epub', 'mobi'),
]);

/** `vite.config.ts`, `jest.config.mjs`, … — the suffix, so `.ts` alone does not win. */
const CONFIG_SUFFIX = /\.config\.[cm]?[jt]s$/;
/** `.env`, `.env.local`, `.env.production` — not any name that merely starts like it. */
const ENV_FILE = /^\.env($|\.)/;

export function fileIcon(name: string): TreeGlyph {
  const lower = name.toLowerCase();
  const named = FILES_BY_NAME.get(lower);
  if (named) return named;
  if (CONFIG_SUFFIX.test(lower)) return GEAR;
  if (ENV_FILE.test(lower)) return ENV;
  const prefixed = FILES_BY_PREFIX.find(([prefix]) => lower.startsWith(prefix));
  if (prefixed) return prefixed[1];
  // A leading dot alone (".env", "LICENSE") is not an extension.
  const dot = lower.lastIndexOf('.');
  const extension = dot > 0 ? lower.slice(dot + 1) : '';
  return FILES_BY_EXTENSION.get(extension) ?? DEFAULT_FILE;
}

const FOLDER_TINTS: [tint: IconTint, names: string[]][] = [
  ['blue', ['src', 'source', 'sources', 'lib', 'libs', 'core', 'shared', 'common', 'include', 'packages',
    'infra', 'infrastructure', 'deploy', 'deployment', 'docker', 'k8s', 'helm', 'charts', 'terraform']],
  ['accent', ['docs', 'doc', 'documentation', 'examples', 'example', 'demos', 'demo', 'samples', 'sandbox']],
  ['cyan', ['app', 'apps', 'components', 'pages', 'views', 'screens', 'ui', 'layouts', 'themes', 'styles',
    'config', 'configs', 'configuration', 'settings', '.vscode', '.idea', '.config', '.devcontainer', '.cursor', '.claude']],
  ['purple', ['hooks', 'store', 'stores', 'models', 'types', 'interfaces', 'services', 'api', 'utils', 'helpers',
    'contexts', 'controllers', 'server', 'domain']],
  ['green', ['test', 'tests', '__tests__', 'spec', 'specs', 'e2e', '__mocks__', 'fixtures', 'testing', '__snapshots__']],
  ['violet', ['public', 'assets', 'static', 'images', 'img', 'media', 'fonts', 'icons', 'resources', 'res']],
  ['orange', ['scripts', 'script', 'tasks', 'tools', 'bin', 'migrations']],
  ['git', ['.github', '.gitlab', '.git', '.husky', '.githooks', '.circleci']],
  ['rust', ['src-tauri', 'tauri']],
  ['muted', ['build', 'dist', 'out', 'output', 'target', 'release', 'coverage', '.next', '.nuxt', '.output',
    '.turbo', '.vercel', '.netlify', '.cache', 'tmp', 'temp', 'node_modules', 'vendor', 'bower_components',
    '.pnpm', 'third_party', 'thirdparty', 'external']],
];

const FOLDER_TINT = new Map<string, IconTint>(
  FOLDER_TINTS.flatMap(([tint, names]) => names.map((name): [string, IconTint] => [name, tint])),
);

/** Folders keep one glyph so they still read as drop targets; the name picks the tint. */
export function folderIcon(name: string, open = false): TreeGlyph {
  const lower = name.toLowerCase();
  return { icon: open ? 'fa-folder-open' : 'fa-folder', style: 'regular', tint: FOLDER_TINT.get(lower) ?? 'folder' };
}
