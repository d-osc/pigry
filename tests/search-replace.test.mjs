import test from 'node:test';
import assert from 'node:assert/strict';
import {
  inTheCaseOf,
  replacementFor,
  replaceMatches,
  resultsOf,
} from '../src/lib/searchView.ts';

const options = (patch = {}) => ({ caseSensitive: false, wholeWord: false, regex: false, ...patch });
const text = '  const userName = USER_NAME; // userName';
const matchesOf = (ranges) => resultsOf([{ path: 'a.ts', line: 1, text: text.trim(), offset: 3, ranges }]).matches;
const [camel, upper, comment] = matchesOf([[6, 14], [17, 26], [31, 39]]);

test('what a match is replaced with: the text, the groups of a regular expression, the case of the match', () => {
  assert.deepEqual([camel.text.slice(camel.start, camel.end), upper.text.slice(upper.start, upper.end), comment.text.slice(comment.start, comment.end)], ['userName', 'USER_NAME', 'userName']);
  assert.deepEqual([camel.column, camel.start, upper.column, comment.start], [9, 6, 20, 31]);
  assert.equal(replacementFor(camel, options(), 'userName', 'login', false), 'login');
  // `$1` is the group caught by the pattern, `$&` the whole match, `$$` a dollar sign.
  assert.equal(replacementFor(camel, options({ regex: true }), 'use[rR]([A-Za]+)', 'x_$1', false), 'x_Name');
  assert.equal(replacementFor(camel, options({ regex: true }), 'user\\w+', '[$&]', false), '[userName]');
  assert.equal(replacementFor(camel, options({ regex: true }), 'user\\w+', '$$', false), '$');
  assert.equal(replacementFor(camel, options({ regex: true }), '(?<word>user\\w+)', '<$<word>>', false), '<userName>');
  // Preserve Case: as the match is written.
  assert.equal(replacementFor(upper, options(), 'USER_NAME', 'login_id', true), 'LOGIN_ID');
  assert.equal(replacementFor(comment, options(), 'userName', 'login', true), 'login');
  const capital = resultsOf([{ path: 'a.ts', line: 1, text: 'UserName x', offset: 1, ranges: [[0, 8]] }]).matches[0];
  assert.equal(replacementFor(capital, options(), 'UserName', 'log in', true), 'Log in');
  assert.equal(inTheCaseOf('a-b', 'X'), 'x');
  assert.equal(inTheCaseOf('ABC', 'x-y'), 'X-Y');
  assert.equal(inTheCaseOf('abc', 'X-Y'), 'x-y');
  // Joined by `-` or `_` in both: segment by segment; else the whole takes its first character's case.
  assert.equal(inTheCaseOf('user-Name', 'log in-Here'), 'log in-Here');
  assert.equal(inTheCaseOf('USER_name', 'log in here'), 'Log in here');
});

test('the given matches of a file are replaced where they are, and none other', () => {
  const all = [camel, upper, comment];
  const replaced = replaceMatches(text, all, (match) => (match === upper ? 'ACCOUNT' : 'name'));
  assert.deepEqual(replaced, { content: '  const name = ACCOUNT; // name', count: 3 });
  // Two on one line, from the end: what is replaced does not shift the other.
  const twice = replaceMatches('a b a b', resultsOf([
    { path: 'x', line: 1, text: 'a b a b', offset: 1, ranges: [[0, 1], [4, 5]] },
  ]).matches, () => 'c');
  assert.deepEqual(twice, { content: 'c b c b', count: 2 });
  // The file changed since the search: the match is not there, and is left alone.
  const stale = replaceMatches('const x = OTHER;', all, () => 'name');
  assert.deepEqual(stale, { content: 'const x = OTHER;', count: 0 });
  // A line of its own keeps what follows it.
  const second = resultsOf([{ path: 'x', line: 2, text: 'b\r', offset: 1, ranges: [[0, 1]] }]).matches;
  assert.deepEqual(replaceMatches('a\nb\r\n', second, () => 'c'), { content: 'a\nc\r\n', count: 1 });
});
