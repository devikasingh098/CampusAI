const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const scriptPath = path.join(__dirname, '..', 'static', 'js', 'script.js');
const src = fs.readFileSync(scriptPath, 'utf8');

const startIdx = src.indexOf('function escapeHtml(');
const endIdx = src.indexOf('/* -------------------------------------------------------------\n     ROUTING');
const altEndIdx = src.indexOf('/* -------------------------------------------------------------\r\n     ROUTING');
const cutEnd = endIdx !== -1 ? endIdx : altEndIdx;
assert.ok(startIdx !== -1 && cutEnd !== -1, 'Could not locate Markdown functions in script.js');

const slice = src.slice(startIdx, cutEnd) + '\nthis.__exports = { escapeHtml, highlightCode, renderMarkdown };';
const ctx = { __exports: null };
vm.createContext(ctx);
vm.runInContext(slice, ctx);
const { renderMarkdown, escapeHtml } = ctx.__exports;

const ALLOWED_TAGS = new Set([
  'p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'ul', 'ol', 'li',
  'blockquote', 'strong', 'em', 'del', 'a', 'code', 'pre',
  'div', 'span', 'button', 'table', 'thead', 'tbody', 'tr', 'th', 'td'
]);

function findUnsafeHtml(html) {
  const issues = [];
  const tagRe = /<\/?([a-zA-Z0-9-]+)([^>]*)>/g;
  let m;
  while ((m = tagRe.exec(html)) !== null) {
    const tag = m[1].toLowerCase();
    const attrs = m[2] || '';
    if (!ALLOWED_TAGS.has(tag)) issues.push(`disallowed tag <${tag}>`);
    const attrRe = /([a-zA-Z0-9_-]+)\s*=\s*"([^"]*)"/g;
    let am;
    while ((am = attrRe.exec(attrs)) !== null) {
      const name = am[1].toLowerCase();
      const val = am[2];
      if (name.startsWith('on')) issues.push(`event handler attr ${name}`);
      if (name === 'href' && !/^(https?:\/\/|mailto:)/i.test(val)) issues.push(`unsafe href ${val}`);
    }
  }
  return issues;
}

const payloads = [
  ['script tag', '<script>alert(1)</script>'],
  ['img onerror', '<img src=x onerror=alert(1)>'],
  ['svg onload', '<svg/onload=alert(1)>'],
  ['iframe inject', '<iframe src="https://evil.test"></iframe>'],
  ['javascript link', '[click](javascript:alert(1))'],
  ['vbscript link', '[click](vbscript:msgbox(1))'],
  ['file link', '[click](file:///etc/passwd)'],
  ['data url link', '[click](data:text/html,<script>alert(1)</script>)'],
  ['https link safe', '[docs](https://example.com/a?b=1&c=2)'],
  ['https link attr breakout', '[x](https://example.com/" onclick="alert(1))'],
  ['code block html injection', '```html\n<img src=x onerror=alert(1)>\n```'],
  ['code block attr breakout', '```js\nconst a = "x" onclick="alert(1)";\n```'],
  ['code block lang breakout', '```js" onclick="alert(1)\nconsole.log(1)\n```'],
  ['unclosed code fence xss', '```python\nprint("<script>alert(1)</script>")'],
  ['inline code xss', '`<img src=x onerror=alert(1)>`'],
  ['table xss', '| H1 | H2 |\n| --- | --- |\n| <script>x</script> | **bold** |'],
  ['blockquote xss', '> <script>alert(1)</script>'],
  ['list xss', '- <img src=x onerror=alert(1)>\n- safe item'],
  ['heading xss', '# <script>alert(1)</script> Title'],
  ['nested bold/italic', '**bold *and italic* end**'],
];

let failed = 0;
for (const [name, input] of payloads) {
  const out = renderMarkdown(input);
  const issues = findUnsafeHtml(out);
  if (issues.length > 0) {
    failed++;
    console.error(`FAIL [${name}]: ${issues.join('; ')}`);
  } else {
    console.log(`PASS [${name}]`);
  }
}

// Verify escapeHtml neutralizes all 5 HTML special characters
assert.strictEqual(escapeHtml(`<>&"'`), '&lt;&gt;&amp;&quot;&#39;');
console.log('PASS [escapeHtml special chars]');

// Verify localStorage failure handling exists statically inside script.js
assert.ok(src.includes('Browser storage unavailable'), 'Expected graceful localStorage fallback message');
console.log('PASS [localStorage failure fallback check]');

// Verify zero inline style="" attributes in script.js (strict style-src CSP compliance)
assert.ok(!/style="/.test(src) && !src.includes('cssText'), 'Found inline style attribute or cssText violating strict CSP');
console.log('PASS [strict CSP: zero inline styles in script.js]');

console.log(`\nXSS & Markdown suite: ${payloads.length + 3 - failed}/${payloads.length + 3} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
