import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTION_LABELS,
  continueList,
  cycleHeading,
  indentList,
  insideFence,
  insertBlock,
  markdownShortcut,
  runAction,
  setHeading,
  stripMarkdown,
  toggleList,
  toggleQuote,
} from '../src/lib/markdownEditor.ts';
import { htmlToMarkdown, isRichHtml, pastedText } from '../src/lib/htmlToMarkdown.ts';

/** `text|more` → the range with the caret where the bar is. */
const at = (text) => {
  const caret = text.indexOf('|');
  return { value: text.slice(0, caret) + text.slice(caret + 1), start: caret, end: caret };
};
/** `a [b c] d` → the range with `b c` selected (the brackets mark it). */
const sel = (text) => {
  const start = text.indexOf('[');
  const end = text.indexOf(']');
  return { value: text.slice(0, start) + text.slice(start + 1, end) + text.slice(end + 1), start, end: end - 1 };
};
/** An edit as `before|after`, or `before[selection]|after`. */
const show = ({ value, start, end }) => (start === end ? `${value.slice(0, start)}|${value.slice(start)}` : `${value.slice(0, start)}[${value.slice(start, end)}]|${value.slice(end)}`);

test('wrapping: selection in, markers out again, an empty pair for the caret', () => {
  assert.equal(show(runAction('bold', sel('make [tab] now'))), 'make **[tab]|** now');
  assert.equal(show(runAction('italic', sel('make [tab] now'))), 'make _[tab]|_ now');
  assert.equal(show(runAction('strike', sel('make [tab] now'))), 'make ~~[tab]|~~ now');
  assert.equal(show(runAction('code', sel('make [tab] now'))), 'make `[tab]|` now');
  // the selection already carries the markers, or they sit right around it: they come off
  assert.equal(show(runAction('bold', sel('make [**tab**] now'))), 'make [tab]| now');
  assert.equal(show(runAction('bold', sel('make **[tab]** now'))), 'make [tab]| now');
  // the caret between an empty pair closes it
  assert.equal(show(runAction('bold', { value: 'make **** now', start: 7, end: 7 })), 'make | now');
  // nothing selected: an empty pair with the caret inside
  assert.equal(show(runAction('bold', at('make | now'))), 'make **|** now');
  assert.equal(show(runAction('code', at('make | now'))), 'make `|` now');
  assert.equal(show(runAction('math', at('so | here'))), 'so $|$ here');
  // spaces around the selection stay outside the markers
  assert.equal(show(runAction('bold', sel('make [ tab ] now'))), 'make  **[tab]|**  now');
  // a selection becomes a code block, the caret landing on the line below it
  // (typing on there leaves the fence alone); nothing selected, an empty one
  // with the caret inside
  const fenced = runAction('codeBlock', sel('a [CODE] b'));
  assert.equal(show(fenced), 'a \n\n```\nCODE\n```\n|\n b');
  assert.equal(show(runAction('codeBlock', { value: 'CODE\nnext', start: 0, end: 4 })), '```\nCODE\n```\n|\nnext');
  assert.equal(show(runAction('codeBlock', at('x | y'))), 'x \n\n```\n|\n```\n\n y');
});

test('headings: each level, cycling, and back to a paragraph', () => {
  assert.equal(show(runAction('heading2', at('|Title here'))), '## |Title here');
  assert.equal(show(runAction('heading3', at('## Title| here'))), '### Title| here');
  assert.equal(show(runAction('heading2', at('### Title| here'))), '## Title| here');
  assert.equal(show(runAction('paragraph', at('### Title| here'))), 'Title| here');
  assert.equal(show(runAction('heading1', at('## Title| here'))), '# Title| here');
  // the toolbar's button: paragraph → h2 → h3 → h4 → paragraph
  assert.equal(show(cycleHeading(at('|text'))), '## |text');
  assert.equal(show(cycleHeading(at('## |text'))), '### |text');
  assert.equal(show(cycleHeading(at('### |text'))), '#### |text');
  assert.equal(show(cycleHeading(at('#### |text'))), '|text');
  // every selected line
  assert.equal(show(setHeading({ value: 'a\nb', start: 0, end: 3 }, 2)), '## [a\n## b]|');
  // `#tag` is not a heading
  assert.equal(show(runAction('heading2', at('|#skill-name x'))), '## |#skill-name x');
});

test('lists: bullets, numbers, tasks — on, off, and from one kind to another', () => {
  assert.equal(show(runAction('bullet', { value: 'a\nb', start: 0, end: 3 })), '- [a\n- b]|');
  assert.equal(show(runAction('bullet', { value: '- a\n- b', start: 0, end: 7 })), '[a\nb]|');
  assert.equal(show(runAction('ordered', { value: 'a\nb', start: 0, end: 3 })), '1. [a\n2. b]|');
  // the selection starts after the new marker
  assert.equal(show(runAction('ordered', { value: '- a\n- b', start: 0, end: 7 })), '1. [a\n2. b]|');
  assert.equal(show(runAction('bullet', { value: '1. a\n2. b', start: 0, end: 9 })), '- [a\n- b]|');
  assert.equal(show(runAction('task', { value: 'a\nb', start: 0, end: 3 })), '- [ ] [a\n- [ ] b]|');
  assert.equal(show(runAction('task', { value: '- a\n- b', start: 0, end: 7 })), '- [ ] [a\n- [ ] b]|');
  assert.equal(show(runAction('bullet', { value: '- [ ] a\n- [ ] b', start: 0, end: 15 })), '- [a\n- b]|');
  // indentation stays, and each level counts its own numbers
  assert.equal(show(runAction('bullet', at('  |one'))), '  - |one');
  assert.equal(toggleList({ value: 'a\n  b\n  c\nd', start: 0, end: 11 }, 'ordered').value, '1. a\n  1. b\n  2. c\n2. d');
  // empty lines are left alone
  assert.equal(toggleList({ value: 'a\n\nb', start: 0, end: 4 }, 'bullet').value, '- a\n\n- b');
  // a caret at the start of the line lands after a marker that is added, and stays when one goes
  assert.equal(show(runAction('quote', at('|text'))), '> |text');
  assert.equal(show(runAction('quote', at('> |text'))), '|text');
  assert.equal(show(toggleQuote({ value: 'a\nb', start: 0, end: 3 })), '> [a\n> b]|');
  assert.equal(show(toggleQuote({ value: '> a\n> b', start: 0, end: 9 })), '[a\nb]|');
});

test('blocks go on lines of their own: fences, tables, math, rules, links, images', () => {
  // in the middle of a word: the rest moves below the block, with blank lines around
  assert.equal(show(insertBlock(at('hello |world'), '```\n\n```', 4)), 'hello \n\n```\n|\n```\n\nworld');
  // a divider leaves the caret on the line below it, so typing on never
  // grows onto the rule itself
  assert.equal(show(insertBlock(at('|'), '---', 'after')), '---\n|');
  assert.equal(show(insertBlock(at('text|'), '---', 'after')), 'text\n\n---\n|');
  assert.equal(show(insertBlock(at('text\n|'), '---', 'after')), 'text\n\n---\n|');
  assert.equal(show(insertBlock(at('|after'), '---', 'after')), '---\n|\nafter');
  assert.equal(show(insertBlock(at('|'), '---')), '|---\n');
  const table = runAction('table', at('intro|'));
  assert.equal(table.value, 'intro\n\n| Column 1 | Column 2 | Column 3 |\n| --- | --- | --- |\n| Cell | Cell | Cell |\n');
  // the first header cell is selected, ready to be typed over
  assert.equal(show(table), 'intro\n\n| [Column 1]| | Column 2 | Column 3 |\n| --- | --- | --- |\n| Cell | Cell | Cell |\n');
  assert.equal(show(runAction('mathBlock', at('x | y'))), 'x \n\n$$\n|\n$$\n\n y');
  assert.equal(show(runAction('divider', at('a|b'))), 'a\n\n---\n|\nb');
  assert.equal(show(runAction('divider', at('a|\nb'))), 'a\n\n---\n|\nb');
  // links: the selection is the label and the URL is selected next
  assert.equal(show(runAction('link', sel('see [PAGE] here'))), 'see [PAGE]([https://]|) here');
  assert.equal(show(runAction('image', sel('see [PIC] here'))), 'see ![PIC]([https://]|) here');
  // a selected address becomes the target
  assert.equal(show(runAction('link', sel('go to [https://a.dev/x] now'))), 'go to [link]([https://a.dev/x]|) now');
  // nothing selected: the label is
  assert.equal(show(runAction('link', at('go |'))), 'go [[link text]|](https://)');
  assert.equal(show(runAction('image', at('go |'))), 'go ![[alt text]|](https://)');
});

test('clear formatting strips the markers', () => {
  const text = '## Head\n\n> quote **b**\n\n- [ ] task `c` ~~s~~ *e* ![i](u) [l](u) $x$\n\n```js\nx\n```\n\n---';
  assert.equal(stripMarkdown(text), 'Head\n> quote b\n\ntask c s e i l x\n\nx\n');
  assert.equal(show(runAction('clearFormatting', sel('a [**b** _c_] z'))), 'a [b c]| z');
  assert.equal(show(runAction('clearFormatting', at('a | z'))), 'a | z');
});

test('shortcuts map to the actions the tooltips name', () => {
  const key = (k, code, extra = {}) => markdownShortcut({ key: k, code, ctrl: true, shift: false, alt: false, ...extra });
  assert.equal(key('b', 'KeyB'), 'bold');
  assert.equal(key('B', 'KeyB'), 'bold');
  assert.equal(key('i', 'KeyI'), 'italic');
  assert.equal(key('e', 'KeyE'), 'code');
  assert.equal(key('k', 'KeyK'), 'link');
  assert.equal(key('q', 'KeyQ'), 'quote');
  assert.equal(key('m', 'KeyM'), 'math');
  assert.equal(key('\\', 'Backslash'), 'clearFormatting');
  assert.equal(key('&', 'Digit7', { shift: true }), 'ordered');
  assert.equal(key('*', 'Digit8', { shift: true }), 'bullet');
  assert.equal(key('(', 'Digit9', { shift: true }), 'task');
  assert.equal(key('X', 'KeyX', { shift: true }), 'strike');
  assert.equal(key('E', 'KeyE', { shift: true }), 'codeBlock');
  assert.equal(key('K', 'KeyK', { shift: true }), 'image');
  assert.equal(key('M', 'KeyM', { shift: true }), 'mathBlock');
  assert.equal(key('1', 'Digit1', { alt: true }), 'heading1');
  assert.equal(key('4', 'Digit4', { alt: true }), 'heading4');
  assert.equal(key('0', 'Digit0', { alt: true }), 'paragraph');
  assert.equal(key('t', 'KeyT', { alt: true }), 'table');
  // keys that aren't markdown's
  for (const none of [key('t', 'KeyT'), key('w', 'KeyW'), key('7', 'Digit7'), key('5', 'Digit5', { alt: true }), key('p', 'KeyP', { shift: true })]) {
    assert.equal(none, null);
  }
  assert.equal(markdownShortcut({ key: 'b', code: 'KeyB', ctrl: false, shift: false, alt: false }), null);
  // every action has a label, and runs on any field
  for (const name of ['bold', 'italic', 'strike', 'code', 'codeBlock', 'heading', 'link', 'image', 'bullet', 'ordered', 'task', 'quote', 'table', 'math', 'mathBlock', 'divider', 'clearFormatting']) {
    assert.ok(ACTION_LABELS[name], name);
    assert.doesNotThrow(() => runAction(name, at('x|y')), name);
  }
});

test('Enter inside a list starts the next item', () => {
  assert.equal(show(continueList(at('- one|'))), '- one\n- |');
  assert.equal(show(continueList(at('- one two| three'))), '- one two\n- | three');
  assert.equal(show(continueList(at('* one|'))), '* one\n* |');
  assert.equal(show(continueList(at('1. one|'))), '1. one\n2. |');
  assert.equal(show(continueList(at('3) one|'))), '3) one\n4) |');
  assert.equal(show(continueList(at('10. one|'))), '10. one\n11. |');
  assert.equal(show(continueList(at('- [ ] task|'))), '- [ ] task\n- [ ] |');
  assert.equal(show(continueList(at('- [x] task|'))), '- [x] task\n- [ ] |');
  assert.equal(show(continueList(at('  - nested|'))), '  - nested\n  - |');
  assert.equal(show(continueList(at('  2. nested|'))), '  2. nested\n  3. |');
  // at the end of the field, or of its line
  assert.equal(show(continueList(at('- item|\n'))), '- item\n- |\n');
});

test('Enter on an empty item steps out of the list, then ends it', () => {
  assert.equal(show(continueList(at('a\n- |'))), 'a\n|');
  assert.equal(show(continueList(at('a\n- one\n- |'))), 'a\n- one\n|');
  assert.equal(show(continueList(at('x\n\n- |'))), 'x\n\n|');
  // an indented empty item first moves out one level
  assert.equal(show(continueList(at('a\n- x\n  - |'))), 'a\n- x\n- |');
  assert.equal(show(continueList(at('a\n- x\n    - |'))), 'a\n- x\n  - |');
  assert.equal(show(continueList(at('1. |\nnext'))), '|next');
});

test('Enter is left alone outside a list item', () => {
  assert.equal(continueList(at('plain| text')), null);
  // before the item's marker
  assert.equal(continueList(at('|- item')), null);
  // with a selection
  assert.equal(continueList(sel('- [item]')), null);
  assert.equal(continueList(at('v1.2| shipped')), null);
});

test('Tab moves list items in and out', () => {
  assert.equal(show(indentList(at('- one\n- two|'), false)), '- one\n  - two|');
  assert.equal(show(indentList(at('  - one|'), true)), '- one|');
  assert.equal(indentList(at('- one|'), true), null);
  assert.equal(show(indentList({ value: '- a\n- b', start: 0, end: 7 }, false)), '  - [a\n  - b]|');
  assert.equal(show(indentList({ value: '  - a\n  - b', start: 0, end: 11 }, true)), '- [a\n- b]|');
  assert.equal(indentList(at('plain|'), false), null);
});

test('code fences: where Enter is a newline and Tab indents', () => {
  assert.equal(insideFence('```\ncode', 8), true);
  assert.equal(insideFence('```\ncode\n```\n', 13), false);
  assert.equal(insideFence('a `b` c', 5), false);
  assert.equal(insideFence('~~~\nx', 6), true);
  assert.equal(insideFence('```\n```js\nx', 10), true);
  assert.equal(insideFence('```', 0), false);
  // a fence looking line inside is content: an info string can't close
  assert.equal(insideFence('```\n~~~\n```js\nx', 16), true);
  assert.equal(insideFence('````\n```\nx', 12), true);
  // four spaces of indent are an indented code block, not a fence
  assert.equal(insideFence('    ```\nx', 10), false);
});

test('rich HTML pastes as markdown', () => {
  const html = [
    '<h2>Plan <b>v2</b></h2>',
    '<p>First <b>bold</b> and <b><span style="font-weight:700">nested</span></b>, <i>it</i>, <span style="font-style:italic">styled</span> and <s>gone</s> with <code>inline()</code> and <a href="https://example.com/a?b=1">a link</a>.</p>',
    '<ul><li>one</li><li><input type="checkbox" checked disabled> done</li><li><input type="checkbox" disabled> todo</li></ul>',
    '<ol><li>first</li><li>second</li></ol>',
    '<table><thead><tr><th align="left">Name</th><th align="center">Qty</th></tr></thead><tbody><tr><td>A *star*</td><td>2</td></tr></tbody></table>',
    '<pre><code class="language-ts">const a = 1;\nhi();\n</code></pre>',
    '<p><img src="data:image/png;base64,AAAA" alt="shot"> <img src="https://example.com/x.png" alt="pic"> <kbd>Ctrl</kbd>+<kbd>K</kbd> H<sub>2</sub>O x<sup>2</sup><script>alert(1)</script><style>p{}</style></p>',
  ].join('');
  assert.equal(
    htmlToMarkdown(html),
    [
      '## Plan **v2**',
      'First **bold** and **nested**, _it_, _styled_ and ~~gone~~ with `inline()` and [a link](https://example.com/a?b=1).',
      '- one\n- [x] done\n- [ ] todo',
      '1. first\n2. second',
      '| Name | Qty |\n| :-- | :-: |\n| A \\*star\\* | 2 |',
      '```ts\nconst a = 1;\nhi();\n```',
      'shot ![pic](https://example.com/x.png) <kbd>Ctrl</kbd>+<kbd>K</kbd> H<sub>2</sub>O x<sup>2</sup>',
    ].join('\n\n'),
  );
});

test("plain text wrapped in bare markup isn't rich: it pastes as the text", () => {
  assert.equal(isRichHtml('<div><span style="color:red">plain</span></div><br>'), false);
  assert.equal(isRichHtml('<p>one</p><p>two</p>'), false);
  assert.equal(isRichHtml(''), false);
  assert.equal(isRichHtml(null), false);
  assert.equal(isRichHtml('<b>bold</b>'), true);
  assert.equal(isRichHtml('<table><tr><td>1</td></tr></table>'), true);
  assert.equal(pastedText('<div>a<br>b</div>', 'a\nb'), 'a\nb');
  assert.equal(pastedText(null, 'plain'), 'plain');
  assert.equal(pastedText('<p><strong>yes</strong></p>', 'yes'), '**yes**');
});
