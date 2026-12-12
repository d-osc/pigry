/** The scripts the agent's Browser tool runs inside a page (agentTool.ts). Each is a function of
 * one argument, `ask` — what was asked — that answers a JSON string. Nothing of the agent stays in
 * the page but the `data-pigry-ref` marks a snapshot leaves on its elements, which the page's own
 * scripts can reach as they can reach anything in it. */

/** What every script shares: elements by ref or selector, their names, whether they are shown. */
const HELPERS = `
var MARK = 'data-pigry-ref';
// Every element of a root, those of its open shadow roots included.
function deepAll(root, out) {
  var all = root.querySelectorAll('*');
  for (var i = 0; i < all.length; i++) {
    var el = all[i];
    out.push(el);
    if (el.shadowRoot) deepAll(el.shadowRoot, out);
  }
  return out;
}
function same(left, right) { return left.trim().toLowerCase() === right.trim().toLowerCase(); }
function short(text, most) { most = most || 80; text = String(text == null ? '' : text).replace(/\\s+/g, ' ').trim(); return text.length > most ? text.slice(0, most) + '…' : text; }
function path(el) {
  var parts = [];
  for (var n = el; n && n.nodeType === 1 && n !== document.documentElement; n = n.parentElement || (n.getRootNode() && n.getRootNode().host)) {
    var part = n.tagName.toLowerCase();
    if (n.id) { parts.unshift(part + '#' + n.id); break; }
    parts.unshift(part);
    if (parts.length >= 4) break;
  }
  return parts.join(' > ');
}
function ref(el) { return el.getAttribute(MARK) || path(el); }
// Which document of the page this is: another one each time the page goes somewhere. A ref names
// an element only while this is what it was when the snapshot gave the ref.
function doc() {
  if (!window.__pigryDoc) window.__pigryDoc = Math.random().toString(36).slice(2, 10);
  return window.__pigryDoc;
}
// An element by its ref (e12) or by a CSS selector of the page — a selector does not enter a shadow root.
function find(target) {
  if (!target) throw new Error('no element was named');
  if (/^e\\d+$/.test(target)) {
    var all = deepAll(document, []);
    for (var i = 0; i < all.length; i++) if (all[i].getAttribute(MARK) === target) return all[i];
    throw new Error('no element ' + target + ' — the page changed: run snapshot again');
  }
  var el = null;
  try { el = document.querySelector(target); } catch (error) { throw new Error('bad selector ' + target); }
  if (!el) throw new Error('no element ' + target);
  return el;
}
function shown(el) {
  var style = getComputedStyle(el);
  if (style.visibility === 'hidden' || style.display === 'none') return false;
  var box = el.getBoundingClientRect();
  return box.width > 0 && box.height > 0;
}
function inView(box) {
  return box.width > 0 && box.height > 0 && box.bottom > 0 && box.right > 0 && box.top < window.innerHeight && box.left < window.innerWidth;
}
// What an element is called: its label, its own text, what it asks for.
function label(el) {
  var labelled = el.getAttribute('aria-labelledby');
  if (labelled) {
    var names = labelled.split(/\\s+/).map(function (id) { var one = document.getElementById(id); return one ? one.textContent : ''; }).filter(Boolean);
    if (names.length) return short(names.join(' '));
  }
  if (el.id && window.CSS && CSS.escape) {
    var own = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
    if (own && own.textContent.trim()) return short(own.textContent);
  }
  var wrap = el.closest('label');
  if (wrap && wrap !== el && wrap.textContent.trim()) return short(wrap.textContent);
  for (var n = el; n && n.nodeType === 1; n = n.parentElement) {
    if (n.hasAttribute('aria-label')) return short(n.getAttribute('aria-label'));
  }
  var text = (el.innerText || el.textContent || '').trim();
  if (text) return short(text);
  for (var name of ['placeholder', 'title', 'alt', 'name', 'value']) if (el.getAttribute && el.getAttribute(name)) return short(el.getAttribute(name));
  return '';
}
`;

/** Where the page is and how it stands. */
export const STATE = `${HELPERS}
return JSON.stringify({
  url: location.href, title: document.title, ready: document.readyState,
  scroll: [Math.round(window.scrollX), Math.round(window.scrollY)], size: [window.innerWidth, window.innerHeight],
  height: document.documentElement.scrollHeight, frames: window.frames.length, doc: doc(),
});`;

/** The elements a user can act on — links, fields, buttons and what a script made so — each with
 * a ref to name it by, from then on: `ask.needle` keeps those that say or lead to it, `ask.max`
 * says how many (120). */
export const SNAPSHOT = `${HELPERS}
var ROLES = { button: 1, link: 1, tab: 1, checkbox: 1, radio: 1, switch: 1, menuitem: 1, menuitemcheckbox: 1, menuitemradio: 1, option: 1, combobox: 1, textbox: 1, searchbox: 1, listbox: 1, slider: 1, spinbutton: 1, treeitem: 1, search: 1 };
function wanted(el) {
  var tag = el.tagName.toLowerCase();
  if (tag === 'input') return (el.getAttribute('type') || '').toLowerCase() !== 'hidden';
  if (/^(button|textarea|select|summary|details)$/.test(tag)) return true;
  if (tag === 'a') return el.hasAttribute('href');
  if (tag === 'video' || tag === 'audio') return el.hasAttribute('controls');
  if (tag === 'iframe' || tag === 'frame') return true;
  if (el.isContentEditable) return true;
  var role = el.getAttribute('role');
  if (role && ROLES[role.split(' ')[0]]) return true;
  if (el.hasAttribute('onclick')) return true;
  var tab = el.getAttribute('tabindex');
  return tab !== null && tab !== '-1';
}
function line(el) {
  var tag = el.tagName.toLowerCase();
  var type = (el.getAttribute('type') || '').toLowerCase();
  var role = el.getAttribute('role');
  var head = '<' + tag + (type ? ' ' + type : role ? ' ' + role : '') + '>';
  var more = [];
  // What it is called: a label of its own, else its text — and both when they differ.
  var text = label(el);
  var own = short((el.innerText || el.textContent || '').replace(/\\s+/g, ' '), 80);
  if (!text) text = own;
  else if (own && !/^(input|textarea|select)$/.test(tag) && own.indexOf(text) === -1 && text.indexOf(own) === -1) text = text + ' · ' + own;
  if (el.getAttribute('name')) more.push('name=' + el.getAttribute('name'));
  if ((tag === 'a' || tag === 'iframe' || tag === 'frame') && el.getAttribute(tag === 'a' ? 'href' : 'src')) more.push((tag === 'a' ? 'href=' : 'src=') + short(el.getAttribute(tag === 'a' ? 'href' : 'src'), 70));
  if (tag === 'input' || tag === 'textarea') {
    if (type === 'checkbox' || type === 'radio') more.push(el.checked ? 'checked' : 'unchecked');
    else if (type === 'file') more.push(el.files && el.files.length ? 'files=' + el.files.length : 'no file');
    else if (type === 'range' || type === 'number') more.push('value=' + JSON.stringify(el.value) + (el.min ? ' min=' + el.min : '') + (el.max ? ' max=' + el.max : ''));
    else if (type !== 'password') more.push('value=' + JSON.stringify(short(el.value, 40)));
    if (el.placeholder) more.push('placeholder=' + JSON.stringify(short(el.placeholder, 40)));
  }
  if (tag === 'select') {
    more.push('value=' + JSON.stringify(short(el.value, 40)));
    more.push('options=' + Array.prototype.map.call(el.options, function (o) { return short(o.text || o.value, 30); }).slice(0, 15).join(' | ') + (el.options.length > 15 ? ' | …' : ''));
  }
  if (tag === 'button' || (tag === 'input' && (type === 'submit' || type === 'button'))) more.push(el.disabled ? 'disabled' : 'enabled');
  else if (el.disabled) more.push('disabled');
  if (el.readOnly) more.push('readonly');
  if (el.required) more.push('required');
  if (el.isContentEditable) more.push('editable');
  if (el.getAttribute('aria-expanded')) more.push('expanded=' + el.getAttribute('aria-expanded'));
  if (el.getAttribute('aria-pressed')) more.push('pressed=' + el.getAttribute('aria-pressed'));
  if (el.getAttribute('aria-selected') === 'true') more.push('selected');
  if (el.getAttribute('aria-checked')) more.push('checked=' + el.getAttribute('aria-checked'));
  if (el.getAttribute('href') && el.getAttribute('target') === '_blank') more.push('new tab');
  if (!shown(el)) more.push('not shown');
  return [ref(el), head, text ? JSON.stringify(text) : '', more.join(' ')].filter(Boolean).join(' ');
}
var all = deepAll(document, []).filter(wanted);
var highest = 0;
all.forEach(function (el) { var m = /^e(\\d+)$/.exec(el.getAttribute(MARK) || ''); if (m) highest = Math.max(highest, Number(m[1])); });
// No element of this document is marked yet — it is another document than the one marked
// before, or one whose marked elements are all gone: what named those elements names nothing now.
if (!highest) window.__pigryDoc = '';
all.forEach(function (el) { if (!el.hasAttribute(MARK)) { highest += 1; el.setAttribute(MARK, 'e' + highest); } });
var needle = String(ask.needle || '').toLowerCase();
var lines = all.map(line);
if (needle) lines = lines.filter(function (one) { return one.toLowerCase().indexOf(needle) !== -1; });
var most = Math.max(1, Number(ask.max) || 120);
return JSON.stringify({ url: location.href, title: document.title, doc: doc(), lines: lines.slice(0, most), more: Math.max(0, lines.length - most), total: all.length });`;

/** An element brought into view, where it is, and whether something lies over it. */
export const LOCATE = `${HELPERS}
var el = find(ask.target);
var block = ask.to === 'start' ? 'start' : ask.to === 'end' ? 'end' : ask.to === 'none' ? 'nearest' : 'center';
el.scrollIntoView({ block: block, inline: 'nearest', behavior: 'instant' });
var box = el.getBoundingClientRect();
var x = Math.round(box.left + box.width / 2), y = Math.round(box.top + box.height / 2);
var hit = document.elementFromPoint(x, y);
// What lies over the element may be in its shadow root, or it in the shadow root of what was hit.
var own = !!hit && (hit === el || el.contains(hit) || hit.contains(el) || (!!hit.shadowRoot && hit.shadowRoot.contains(el)));
function name(node) { return node ? '<' + node.tagName.toLowerCase() + '>' + (label(node) ? ' ' + JSON.stringify(label(node)) : '') : ''; }
return JSON.stringify({
  ref: ref(el), tag: el.tagName.toLowerCase(), label: label(el), kind: el.getAttribute('type') || '', x: Math.round(box.left), y: Math.round(box.top),
  width: Math.round(box.width), height: Math.round(box.height), cx: x, cy: y, seen: inView(box), covered: !!hit && !own, by: own ? '' : name(hit),
  disabled: !!el.disabled || el.getAttribute('aria-disabled') === 'true', editable: el.isContentEditable || /^(input|textarea|select)$/.test(el.tagName.toLowerCase()),
  url: location.href, doc: doc(),
});`;

/** What a script does where the engine cannot play the user's hand: the page is told the pointer
 * came over the element. */
export const SCRIPT_HOVER = `${HELPERS}
var el = find(ask.target);
el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
var box = el.getBoundingClientRect();
var at = { bubbles: true, cancelable: true, view: window, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'mousemove'].forEach(function (name) {
  el.dispatchEvent(name.indexOf('pointer') === 0 && typeof PointerEvent === 'function' ? new PointerEvent(name, at) : new MouseEvent(name, at));
});
return JSON.stringify({ ref: ref(el), label: label(el) });`;

/** The text of the page, or of one element of it. */
export const TEXT = `${HELPERS}
var root = ask.target ? find(ask.target) : document.body;
var text = (root.innerText || root.textContent || '').replace(/[ \\t]+/g, ' ').replace(/\\n\\s*\\n+/g, '\\n').trim();
var most = Number(ask.max) || 4000;
return JSON.stringify({ url: location.href, title: document.title, text: text.length > most ? text.slice(0, most) + '\\n…(' + (text.length - most) + ' more characters — pass max, or read an element)' : text });`;

/** Whether what was waited for is there: an element (shown, when `ask.seen`), a text on the page,
 * or an element gone. */
export const CHECK = `${HELPERS}
var out = { url: location.href, title: document.title, ready: document.readyState };
try {
  if (ask.target) {
    var el = find(ask.target);
    out.found = ask.gone ? false : ask.seen ? shown(el) : true;
  } else out.found = true;
} catch (error) { out.found = Boolean(ask.gone); }
if (ask.text) out.text = (document.body ? document.body.innerText : '').indexOf(ask.text) !== -1;
return JSON.stringify(out);`;

/** Chooses options of a select, by value or by what they say, and tells the page. */
export const SELECT = `${HELPERS}
var el = find(ask.target);
if (el.tagName.toLowerCase() !== 'select') throw new Error(ref(el) + ' is not a select');
var values = (ask.values || []).map(String);
var options = Array.prototype.slice.call(el.options);
var chosen = [];
options.forEach(function (option) {
  var on = values.some(function (value) { return option.value === value || same(option.text, value); });
  if (!on) return;
  if (el.multiple) { option.selected = true; chosen.push(option.value); }
  else if (!chosen.length) { el.value = option.value; chosen.push(option.value); }
});
if (!chosen.length) throw new Error('no option ' + JSON.stringify(values) + ' of ' + ref(el) + ' — its options: ' + options.map(function (o) { return JSON.stringify(short(o.text || o.value, 40)); }).join(', '));
el.dispatchEvent(new Event('input', { bubbles: true }));
el.dispatchEvent(new Event('change', { bubbles: true }));
return JSON.stringify({ ref: ref(el), value: el.value, chosen: chosen });`;

/** Puts the caret where text is to be typed: an empty field (its text all selected when
 * `ask.clear`), or a contenteditable element. */
export const CLEAR = `${HELPERS}
var el = find(ask.target);
el.focus();
var root = el.getRootNode();
var focused = (root.activeElement || document.activeElement) === el || el.contains(root.activeElement || document.activeElement);
if (ask.clear) {
  if (/^(input|textarea)$/.test(el.tagName.toLowerCase()) && typeof el.select === 'function') el.select();
  else { var range = document.createRange(); range.selectNodeContents(el); var sel = getSelection(); sel.removeAllRanges(); sel.addRange(range); }
} else if (/^(input|textarea)$/.test(el.tagName.toLowerCase()) && typeof el.selectionStart === 'number') {
  el.setSelectionRange(el.value.length, el.value.length);
}
return JSON.stringify({ ref: ref(el), focused: focused, empty: el.isContentEditable ? !el.textContent : !el.value });`;

/** What a field holds after the page was typed into. */
export const VALUE = `${HELPERS}
var el = find(ask.target);
var text = el.isContentEditable ? el.textContent : el.value;
return JSON.stringify({ ref: ref(el), value: String(text == null ? '' : text).slice(0, 2000), checked: !!el.checked, valid: typeof el.checkValidity === 'function' ? el.checkValidity() : true, message: el.validationMessage || '' });`;

/** The storage of the page, read or changed. */
export const STORAGE = `${HELPERS}
var store = ask.kind === 'session' ? sessionStorage : localStorage;
if (ask.op === 'set') store.setItem(String(ask.key), String(ask.value == null ? '' : ask.value));
else if (ask.op === 'delete') store.removeItem(String(ask.key));
else if (ask.op === 'clear') store.clear();
else if (ask.op === 'get') return JSON.stringify({ key: ask.key, value: store.getItem(String(ask.key)) });
var out = {};
for (var i = 0; i < store.length && i < 200; i++) { var key = store.key(i); out[key] = short(store.getItem(key), 200); }
return JSON.stringify({ kind: ask.kind === 'session' ? 'session' : 'local', entries: out, count: store.length });`;

/** Scrolls the page, or an element of it that scrolls. */
export const SCROLL = `${HELPERS}
var root = ask.target ? find(ask.target) : document.scrollingElement || document.documentElement;
var before = [root.scrollLeft, root.scrollTop];
if (ask.to === 'top') root.scrollTo({ top: 0, behavior: 'instant' });
else if (ask.to === 'bottom') root.scrollTo({ top: root.scrollHeight, behavior: 'instant' });
else root.scrollBy({ left: Number(ask.x) || 0, top: ask.y == null ? 600 : Number(ask.y), behavior: 'instant' });
return JSON.stringify({ before: before, after: [root.scrollLeft, root.scrollTop], height: root.scrollHeight, seen: root.clientHeight });`;

/** The element itself, by ref or selector — for the engine to hold (a file is put in its field). */
export const ELEMENT = `${HELPERS}
return find(ask.target);`;

/** What a script does where the engine cannot play the user's hand: the element is clicked by the
 * page itself. */
export const SCRIPT_CLICK = `${HELPERS}
var el = find(ask.target);
el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
var box = el.getBoundingClientRect();
var at = { bubbles: true, cancelable: true, view: window, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2, button: ask.button === 'right' ? 2 : 0 };
if (ask.button === 'right') el.dispatchEvent(new MouseEvent('contextmenu', at));
else if (ask.double) el.dispatchEvent(new MouseEvent('dblclick', at));
else el.click();
return JSON.stringify({ ref: ref(el), label: label(el), url: location.href });`;

/** What a script does where the engine cannot play the keyboard: the text is put in the field and
 * the page told, or the keys are sent as the page would get them. */
export const SCRIPT_TYPE = `${HELPERS}
var el = find(ask.target);
el.focus();
var tag = el.tagName.toLowerCase();
if (tag === 'input' || tag === 'textarea') {
  var type = (el.getAttribute('type') || 'text').toLowerCase();
  if (type === 'checkbox' || type === 'radio') { el.checked = ask.text === 'true' || ask.text === '1' || ask.text === 'on'; }
  else if (type === 'date' || type === 'time' || type === 'color' || type === 'range') el.value = ask.text;
  else {
    var set = Object.getOwnPropertyDescriptor(tag === 'input' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype, 'value').set;
    set.call(el, ask.clear ? ask.text : el.value + ask.text);
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
} else if (el.isContentEditable) {
  if (ask.clear) el.textContent = '';
  document.execCommand('insertText', false, ask.text);
} else throw new Error(ref(el) + ' is nothing to type into');
return JSON.stringify({ ref: ref(el), value: String(el.isContentEditable ? el.textContent : el.value).slice(0, 500) });`;

export const SCRIPT_KEY = `${HELPERS}
var el = (deepAll(document, []).filter(function (one) { var root = one.getRootNode(); return root.activeElement === one; })[0]) || document.activeElement || document.body;
var at = { key: ask.key, code: ask.code || ask.key, bubbles: true, cancelable: true, ctrlKey: !!ask.ctrl, shiftKey: !!ask.shift, altKey: !!ask.alt, metaKey: !!ask.meta };
var down = el.dispatchEvent(new KeyboardEvent('keydown', at));
if (down && ask.text && /^(input|textarea)$/.test(el.tagName.toLowerCase())) {
  var set = Object.getOwnPropertyDescriptor(el.tagName === 'INPUT' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype, 'value').set;
  var start = el.selectionStart == null ? el.value.length : el.selectionStart, end = el.selectionEnd == null ? start : el.selectionEnd;
  set.call(el, el.value.slice(0, start) + ask.text + el.value.slice(end));
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
// What the page does by itself with Enter in a field: its form is sent.
if (down && ask.key === 'Enter' && el.form && typeof el.form.requestSubmit === 'function') el.form.requestSubmit();
el.dispatchEvent(new KeyboardEvent('keyup', at));
return JSON.stringify({ sent: ask.key, to: ref(el), defaultPrevented: !down });`;
