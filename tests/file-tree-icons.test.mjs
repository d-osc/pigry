import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ICON_TINTS, fileIcon, folderIcon } from '../src/lib/fileTreeIcons.ts';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const treeCss = read('../src/screens/explorer/FileTree.css');
// Classic icons are defined in fontawesome.css, the brands in brands.css.
const fontawesomeCss = ['fontawesome', 'solid', 'regular', 'brands']
  .map((name) => read(`../src/assets/fontawesome/css/${name}.css`))
  .join('\n');

test('file icons match whole names, then config suffixes and prefixes, then extensions', () => {
  assert.equal(fileIcon('package.json').icon, 'fa-npm');
  assert.equal(fileIcon('README.MD').icon, 'fa-file-md');
  // tsconfig.json ends in .json and vite.config.ts in .ts: the specific rules win.
  assert.equal(fileIcon('tsconfig.app.json').icon, 'fa-gear');
  assert.equal(fileIcon('vite.config.ts').icon, 'fa-gear');
  assert.equal(fileIcon('jest.config.mjs').icon, 'fa-gear');
  assert.equal(fileIcon('.gitignore').icon, 'fa-git-alt');
  assert.equal(fileIcon('.env').icon, 'fa-leaf');
  assert.equal(fileIcon('.env.production').icon, 'fa-leaf');
  assert.equal(fileIcon('Dockerfile').icon, 'fa-docker');
  assert.equal(fileIcon('index.tsx').icon, 'fa-react');
  assert.equal(fileIcon('main.rs').icon, 'fa-rust');
  assert.equal(fileIcon('Photo.JPG').icon, 'fa-file-jpg');
  assert.equal(fileIcon('notes.YML').icon, 'fa-file-lines');
});

test('file types use their own fa-file-* icon', () => {
  const expected = {
    js: 'fa-file-js', css: 'fa-file-css', html: 'fa-file-html', md: 'fa-file-md', txt: 'fa-file-txt',
    json: 'fa-file-brackets-curly', ts: 'fa-file-code', svg: 'fa-file-svg', png: 'fa-file-png',
    pdf: 'fa-file-pdf', zip: 'fa-file-zipper', xml: 'fa-file-xml', csv: 'fa-file-csv',
    xlsx: 'fa-file-excel', docx: 'fa-file-word', pptx: 'fa-file-powerpoint', mp3: 'fa-file-audio',
    mp4: 'fa-file-video', lock: 'fa-file-lock',
  };
  for (const [extension, icon] of Object.entries(expected)) {
    assert.equal(fileIcon(`name.${extension}`).icon, icon, extension);
    assert.equal(fileIcon(`name.${extension}`).style, 'solid', extension);
  }
});

test('unknown and extension-less files fall back to the plain file glyph', () => {
  assert.equal(fileIcon('z.codeignore').style, 'regular');
  assert.equal(fileIcon('z.codeignore').icon, 'fa-file');
  // A leading dot alone is not an extension, and plain names never hit inherited object keys.
  assert.equal(fileIcon('LICENSE').icon, 'fa-file-contract');
  assert.equal(fileIcon('constructor').icon, 'fa-file');
  assert.equal(fileIcon('.envlocal').icon, 'fa-file');
});

test('every icon carries a tint the tree stylesheet defines and a class Font Awesome defines', () => {
  const names = [
    'package.json', 'package-lock.json', 'yarn.lock', 'bun.lock', 'README.md', 'README.txt', 'LICENSE',
    'Cargo.toml', 'Cargo.lock', 'Dockerfile', 'tsconfig.json', '.gitignore', '.env', '.eslintrc', 'a.ts', 'a.tsx',
    'a.js', 'a.jsx', 'a.json', 'a.css', 'a.scss', 'a.html', 'a.md', 'a.txt', 'a.yml', 'a.toml', 'a.lock', 'a.sh',
    'a.py', 'a.rb', 'a.go', 'a.rs', 'a.java', 'a.kt', 'a.swift', 'a.php', 'a.vue', 'a.c', 'a.sql', 'a.xml', 'a.svg',
    'a.png', 'a.jpg', 'a.gif', 'a.ai', 'a.woff', 'a.pdf', 'a.zip', 'a.mp3', 'a.mp4', 'a.csv', 'a.xlsx', 'a.docx',
    'a.pptx', 'a.epub', 'unknown', 'Makefile', 'Gemfile', 'requirements.txt',
  ];
  const glyphs = [...names.map(fileIcon), folderIcon('src'), folderIcon('src', true)];
  const missing = glyphs
    .filter(({ icon }) => !new RegExp(`\\.${icon}[,{]`).test(fontawesomeCss))
    .map(({ icon }) => icon);
  assert.deepEqual(missing, [], 'icons missing from fontawesome.css');
  for (const { tint } of glyphs) {
    assert.ok(ICON_TINTS.includes(tint), `tint ${tint} is a known tint`);
  }
  for (const tint of ICON_TINTS) {
    assert.ok(treeCss.includes(`.tree-icon--${tint} {`), `FileTree.css styles .tree-icon--${tint}`);
    assert.ok(treeCss.includes(`--ti-${tint}:`), `FileTree.css defines --ti-${tint}`);
  }
});

test('folders share one outline glyph and take their tint from the name', () => {
  assert.deepEqual(folderIcon('src'), { icon: 'fa-folder', style: 'regular', tint: 'blue' });
  assert.equal(folderIcon('SRC').tint, 'blue');
  assert.equal(folderIcon('Components').tint, 'cyan');
  assert.equal(folderIcon('__tests__').tint, 'green');
  assert.equal(folderIcon('node_modules').tint, 'muted');
  assert.equal(folderIcon('review').tint, 'folder');
  assert.equal(folderIcon('constructor').tint, 'folder');
  assert.equal(folderIcon('src', true).icon, 'fa-folder-open');
});
