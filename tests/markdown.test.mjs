import test from 'node:test';
import assert from 'node:assert/strict';
import { toHtml } from 'hast-util-to-html';
import { collapseThinking, extractHeadings, parseMarkdown, slugOf } from '../src/lib/markdownCore.ts';

/** The pipeline's tree as HTML — what the React side turns into elements. */
const html = (source, options) => toHtml(parseMarkdown(source, options));
const chat = (source, options = {}) => html(source, { fileLinks: true, breaks: true, ...options });
/** The newlines the serializer puts between block elements go (the React side
 * has none); the ones inside text — code blocks — stay. */
const flat = (markup) => markup.split(/(<pre>[\s\S]*?<\/pre>)/).map((part, index) => (index % 2 ? part : part.replace(/>\n+/g, '>'))).join('');

test('headings: every level, setext, and GitHub-style ids with duplicates numbered', () => {
  const markup = flat(html('# One\n\n## Two\n\n### Three\n\n#### Four\n\n##### Five\n\n###### Six\n\nSetext\n-------\n\n## Two\n\n## Two', { headingIds: true }));
  for (const level of ['h1', 'h2', 'h3', 'h4', 'h5', 'h6']) assert.match(markup, new RegExp(`<${level} id="`), level);
  assert.match(markup, /<h1 id="one">One<\/h1>/);
  assert.match(markup, /<h2 id="setext">Setext<\/h2>/);
  assert.match(markup, /<h2 id="two">Two<\/h2>/);
  assert.match(markup, /<h2 id="two-1">Two<\/h2>/);
  assert.match(markup, /<h2 id="two-2">Two<\/h2>/);
  // without the option nothing gets an id (chat bubbles would repeat them all over the page)
  assert.doesNotMatch(html('## Two'), /<h2 id=/);
});

test('the "On this page" rail reads the ids the headings get', () => {
  const source = "# Skipped\n\n## What's **new**?\n\n```md\n## Inside a fence\n```\n\n### Setup\n\nSetext two\n-----------\n";
  const headings = extractHeadings(source);
  assert.deepEqual(headings, [
    { text: "What's new?", slug: 'whats-new', level: 2 },
    { text: 'Setup', slug: 'setup', level: 3 },
    { text: 'Setext two', slug: 'setext-two', level: 2 },
  ]);
  const markup = html(source, { headingIds: true });
  for (const { slug } of headings) assert.ok(markup.includes(`id="${slug}"`), slug);
  // letters of any script and digits stay; punctuation and symbols go
  assert.equal(slugOf('  Héllo, Wörld! — 2024 ✨ '), 'héllo-wörld-2024-');
});

test('emphasis in every spelling, nested, and strikethrough', () => {
  const markup = flat(chat('**bold** __too__ *em* _too_ ***both*** ~~gone~~ and **bold *em* `code`**'));
  assert.match(markup, /<strong>bold<\/strong>/);
  assert.match(markup, /<strong>too<\/strong>/);
  assert.match(markup, /<em>em<\/em>/);
  assert.match(markup, /<em>too<\/em>/);
  assert.match(markup, /<em><strong>both<\/strong><\/em>/);
  assert.match(markup, /<del>gone<\/del>/);
  assert.match(markup, /<strong>bold <em>em<\/em> <code>code<\/code><\/strong>/);
  // a lone marker is text, not emphasis
  assert.equal(html('a * b and snake_case_name'), '<p>a * b and snake_case_name</p>');
});

test('inline code keeps its characters; escapes keep punctuation literal', () => {
  assert.equal(flat(html('`` a ` b `` and `*not em*` and \\*not em\\*')), '<p><code>a ` b</code> and <code>*not em*</code> and *not em*</p>');
});

test('code blocks are highlighted by language; unknown and prose languages stay plain', () => {
  const markup = flat(chat('```ts\nexport const n: number = 1;\n```\n\n```python\nreturn 1\n```\n\n```nope\nx = 1\n```\n\n```text\nconst a = 1\n```\n\n    indented code\n'));
  assert.match(markup, /<code class="hljs language-ts"><span class="hljs-keyword">export<\/span>/);
  assert.match(markup, /<code class="hljs language-python"><span class="hljs-keyword">return<\/span>/);
  // an unknown language keeps its name and the code stays plain
  assert.match(markup, /<code class="hljs language-nope">x = 1\n<\/code>/);
  assert.doesNotMatch(markup, /language-nope"><span/);
  assert.match(markup, /<code class="language-text">const a = 1\n<\/code>/);
  assert.match(markup, /<pre><code>indented code\n<\/code><\/pre>/);
  assert.equal((markup.match(/<pre>/g) ?? []).length, 5);
});

test('lists: nesting, ordered start, task items, loose items', () => {
  const markup = flat(chat('- one\n- two\n  - nested\n    1. deep\n- [ ] todo\n- [x] done\n\n3. third\n4. fourth\n\n- loose\n\n  item\n'));
  assert.match(markup, /<li>two\n<ul><li>nested\n<ol><li>deep<\/li><\/ol><\/li><\/ul><\/li>/);
  assert.match(markup, /<li class="task-list-item"><input type="checkbox" disabled> todo<\/li>/);
  assert.match(markup, /<li class="task-list-item"><input type="checkbox" checked disabled> done<\/li>/);
  assert.match(markup, /<ol start="3"><li>third<\/li><li>fourth<\/li><\/ol>/);
  assert.match(markup, /<ul><li><p>loose<\/p><p>item<\/p><\/li><\/ul>/);
});

test('tables keep their alignment, escaped pipes and inline formatting', () => {
  const markup = flat(chat('| Left | Center | Right |\n|:-----|:------:|------:|\n| a \\| b | **c** | d |'));
  assert.match(markup, /<th align="left">Left<\/th><th align="center">Center<\/th><th align="right">Right<\/th>/);
  assert.match(markup, /<td align="left">a \| b<\/td>/);
  assert.match(markup, /<td align="center"><strong>c<\/strong><\/td><td align="right">d<\/td>/);
});

test('links: inline, reference, autolinks and bare addresses', () => {
  const markup = flat(chat('[text](https://a.dev "title") [ref][r] <https://b.dev> www.c.dev me@d.dev\n\n[r]: https://e.dev "Ref"'));
  assert.match(markup, /<a href="https:\/\/a.dev" title="title">text<\/a>/);
  assert.match(markup, /<a href="https:\/\/e.dev" title="Ref">ref<\/a>/);
  assert.match(markup, /<a href="https:\/\/b.dev">https:\/\/b.dev<\/a>/);
  assert.match(markup, /<a href="http:\/\/www.c.dev">www.c.dev<\/a>/);
  assert.match(markup, /<a href="mailto:me@d.dev">me@d.dev<\/a>/);
});

test('line endings: documents join lines, chat breaks on each one', () => {
  assert.equal(html('one\ntwo\n\nthree'), '<p>one\ntwo</p>\n<p>three</p>');
  assert.equal(chat('one\ntwo\n\nthree'), '<p>one<br>\ntwo</p>\n<p>three</p>');
  // a hard break is one in both
  assert.match(html('one  \ntwo'), /one<br>\ntwo/);
});

test('quotes, rules, images', () => {
  const markup = flat(chat('> quoted\n> > deeper\n\n---\n\n![pic](https://a.dev/p.png)\n\n![local](assets/p.png)'));
  assert.match(markup, /<blockquote><p>quoted<\/p><blockquote><p>deeper<\/p><\/blockquote><\/blockquote>/);
  assert.match(markup, /<hr>/);
  assert.match(markup, /<img src="https:\/\/a.dev\/p.png" alt="pic">/);
  assert.match(markup, /<img src="assets\/p.png" alt="local">/);
});

test('footnotes: references, the section, and links that point at each other', () => {
  const markup = flat(chat('One[^a] and two[^b].\n\n[^a]: First.\n[^b]: Second with `code`.'));
  assert.match(markup, /<sup><a href="#user-content-fn-a" id="user-content-fnref-a" data-footnote-ref="" aria-describedby="user-content-footnote-label">1<\/a><\/sup>/);
  assert.match(markup, /<section data-footnotes="" class="footnotes"><h2 class="sr-only" id="user-content-footnote-label">Footnotes<\/h2><ol>/);
  assert.match(markup, /<li id="user-content-fn-a"><p>First\. <a href="#user-content-fnref-a" data-footnote-backref=""/);
  assert.match(markup, /<li id="user-content-fn-b"><p>Second with <code>code<\/code>\./);
});

test('GitHub alerts become callouts, with the text that follows', () => {
  // the marker's line and the text on the next line are one paragraph in markdown
  for (const breaks of [false, true]) {
    const markup = flat(chat('> [!NOTE]\n> Useful **info**.\n> still the first paragraph\n>\n> More of it.\n\n> plain quote\n\n> [!TIP] on one line\n', { breaks }));
    assert.match(markup, /<div class="md-alert md-alert--note"><p class="md-alert__title">Note<\/p><p>Useful <strong>info<\/strong>\.(?:<br>|\n)?still the first paragraph<\/p><p>More of it\.<\/p><\/div>/);
    assert.match(markup, /<blockquote><p>plain quote<\/p><\/blockquote>/);
    // a marker with text on its own line is a quote, the way GitHub shows it
    assert.match(markup, /<blockquote><p>\[!TIP\] on one line<\/p><\/blockquote>/);
  }
  // one quote holding several alerts splits into one callout each
  const split = flat(html('> [!NOTE]\n> a\n>\n> [!CAUTION]\n> b\n\n> [!TIP]\n> c\n\n> [!IMPORTANT]\n> d\n\n> [!WARNING]\n> e\n'));
  assert.match(split, /<div class="md-alert md-alert--note"><p class="md-alert__title">Note<\/p><p>a<\/p><\/div><div class="md-alert md-alert--caution"><p class="md-alert__title">Caution<\/p><p>b<\/p><\/div>/);
  for (const [kind, title] of [['tip', 'Tip'], ['important', 'Important'], ['warning', 'Warning']]) {
    assert.ok(split.includes(`<div class="md-alert md-alert--${kind}"><p class="md-alert__title">${title}</p>`), kind);
  }
  assert.equal((split.match(/md-alert__title/g) ?? []).length, 5);
});

test('math renders with KaTeX; broken LaTeX never throws', () => {
  const markup = flat(chat('Inline $a^2 + b^2$ and\n\n$$\n\\frac{1}{2}\n$$\n\nBad $\\frac{$ here.'));
  assert.match(markup, /<span class="katex">/);
  assert.match(markup, /<span class="katex-display"><span class="katex">/);
  assert.match(markup, /class="katex-error"/);
  // money stays money: a dollar in front of a digit never opens math, nor one
  // with a space just inside it
  for (const money of ['Costs $5 and $10, or $x total.', 'Price $20 plus $3 tax', 'ราคา $5 กับ $10 บาท', 'a $5$', 'x $a and $b$', 'A $5-$10 range', '\\$5 is five']) {
    assert.doesNotMatch(flat(chat(money)), /katex/, money);
  }
  assert.match(flat(chat('Costs $5 and $10.')), /Costs \$5 and \$10\./);
  assert.match(flat(chat('So $x$ works and $$y$$ too.')), /<annotation encoding="application\/x-tex">x<\/annotation>[\s\S]*<annotation encoding="application\/x-tex">y<\/annotation>/);
});

test('emoji shortcodes expand; addresses and unknown names stay as typed', () => {
  const markup = flat(chat('Ship it :sparkles: :heart: but not :notanemoji: — see https://a.dev/:smile:/x'));
  assert.match(markup, /Ship it ✨ ❤️ but not :notanemoji:/);
  assert.match(markup, /<a href="https:\/\/a\.dev\/:smile:\/x">https:\/\/a\.dev\/:smile:\/x<\/a>/);
});

test('raw HTML: the safe tags stay, scripts, handlers and styles go', () => {
  const markup = flat(chat('<details><summary>More</summary>\n\n- hidden **item**\n</details>\n\n<kbd>Ctrl</kbd> <sub>2</sub> <sup>2</sup> <mark>hi</mark>\n\n<div class="mention-menu" onclick="x()" style="color:red">text</div>\n\n<script>alert(1)</script>\n\n<span class="md-think">kept class</span>'));
  assert.match(markup, /<details><summary>More<\/summary><ul><li>hidden <strong>item<\/strong><\/li><\/ul><\/details>/);
  assert.match(markup, /<p><kbd>Ctrl<\/kbd> <sub>2<\/sub> <sup>2<\/sup> <mark>hi<\/mark><\/p>/);
  assert.doesNotMatch(markup, /mention-menu|onclick|style=|<script/);
  assert.match(markup, /<div class="">text<\/div>/);
  assert.match(markup, /<span class="md-think">kept class<\/span>/);
  // links the sanitizer refuses come out without an address
  assert.doesNotMatch(html('[x](javascript:alert(1))'), /javascript:/);
});

test('a leading <think> block folds away for replies, and only there', () => {
  const source = '<think>\nLet me **think**.\n- a thought\n</think>\n\nHere is the answer.';
  assert.equal(collapseThinking(source), '<details class="md-think"><summary>Thought process</summary>\n\nLet me **think**.\n- a thought\n\n</details>\n\nHere is the answer.');
  const markup = flat(chat(source, { thinking: true }));
  assert.match(markup, /<details class="md-think"><summary>Thought process<\/summary><p>Let me <strong>think<\/strong>\.<\/p><ul><li>a thought<\/li><\/ul><\/details><p>Here is the answer\.<\/p>/);
  // a user's message, or a reply without the option: the tags are just text
  assert.doesNotMatch(chat(source), /md-think/);
  // empty block disappears; an unclosed one (a reply still streaming) runs to the end
  assert.equal(collapseThinking('<think>\n\n</think>\nAnswer.'), 'Answer.');
  assert.match(collapseThinking('<think>still going'), /<details class="md-think">/);
  // a tag further down is content, not reasoning
  assert.equal(collapseThinking('Use <think> tags here.'), 'Use <think> tags here.');
});

test('@handles read as mention chips; mail addresses and filtered names stay text', () => {
  // a mail address is GFM's mailto link, never a chip
  const markup = flat(chat('Ask @coder and @Explorer, mail me@coder.dev'));
  assert.match(markup, /Ask <span class="mention">@coder<\/span> and <span class="mention">@Explorer<\/span>, mail <a href="mailto:me@coder.dev">me@coder\.dev<\/a>/);
  assert.match(flat(chat('Ask @coder not @nobody', { usernames: new Set(['coder']) })), /Ask <span class="mention">@coder<\/span> not @nobody/);
  // never inside code, links or the math markup
  assert.doesNotMatch(chat('`@coder` and [@coder](https://a.dev) and `$x@y$`'), /class="mention"/);
});

test("workspace paths and code symbols become the chat panel's buttons", () => {
  const markup = flat(chat('See src/lib/markdown.tsx:12, src/lib/a.ts#L3, .\\src\\b.ts, `src/lib/ooxml.ts`, `renderMarkdown()` and `UserStore.save()`.'));
  assert.match(markup, /<button type="button" class="md-file-link" title="Open src\/lib\/markdown\.tsx at line 12 in the editor" data-file-path="src\/lib\/markdown\.tsx" data-file-line="12">src\/lib\/markdown\.tsx:12<\/button>/);
  assert.match(markup, /class="md-file-link" title="Open src\/lib\/a\.ts at line 3 in the editor" data-file-path="src\/lib\/a\.ts" data-file-line="3">src\/lib\/a\.ts#L3<\/button>/);
  assert.match(markup, /data-file-path="src\/b\.ts">\.\\src\\b\.ts<\/button>/);
  assert.match(markup, /class="md-file-link md-file-link--code" title="Open src\/lib\/ooxml\.ts in the editor" data-file-path="src\/lib\/ooxml\.ts">src\/lib\/ooxml\.ts<\/button>/);
  assert.match(markup, /title="Go to definition of renderMarkdown" data-symbol="renderMarkdown"/);
  assert.match(markup, /data-symbol="save">UserStore\.save\(\)<\/button>/);
  // a plain word in backticks is only code, and code blocks are never linked
  assert.doesNotMatch(chat('`plain` `null` `x`\n\n```\nsrc/lib/a.ts\n```'), /md-file-link/);
  // other screens render the same text without the buttons
  assert.doesNotMatch(html('See src/lib/a.ts'), /md-file-link/);
});

test('a link to a workspace file opens the file', () => {
  const markup = flat(chat('[the renderer](src/lib/markdown.tsx) and [site](https://a.dev)'));
  assert.match(markup, /<button type="button" class="md-file-link"[^>]*data-file-path="src\/lib\/markdown\.tsx"[^>]*>the renderer<\/button>/);
  assert.match(markup, /<a href="https:\/\/a\.dev">site<\/a>/);
});

test('long replies, odd input and empty text never throw', () => {
  assert.equal(html('', { fileLinks: true }), '');
  assert.equal(html('   \n\n  '), '');
  const big = Array.from({ length: 400 }, (_, i) => `- item ${i} with **bold** and \`code\``).join('\n');
  assert.equal((html(big).match(/<li>/g) ?? []).length, 400);
  assert.doesNotThrow(() => chat('```\nunclosed fence\n> [!NOTE]\n| a | b |\n| <script> | [x](javascript:) |'));
});
