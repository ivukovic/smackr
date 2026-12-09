'use strict';
// "Always allow": Smackr rules for approving permissions automatically.
// Security: a Bash rule is a command prefix, but it NEVER approves commands with chaining or redirection
// (&&, ||, ;, |, `, $(, >, <, newline) — "npm test && rm -rf ~" does not pass the rule "npm test".
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const C = require('../config');
const { t } = require('../i18n');

const FILE = () => path.join(C.DATA_DIR, 'rules.json');
const CHAIN = /&&|\|\||[;|`<>\n\r]|\$\(/;
const DANGER =
  /\brm\s+-[a-z]*r|\bgit\s+push\b[^\n]*(--force|-f\b)|\bdrop\s+(table|database)\b|\bmkfs\b|\bdd\s+if=|\bchmod\s+-R\s+777|\bcurl\b[^\n]*\|\s*(ba)?sh|\bshutdown\b|\bformat\s+[a-z]:/i;

function list() {
  try {
    const r = JSON.parse(fs.readFileSync(FILE(), 'utf8'));
    return Array.isArray(r) ? r : [];
  } catch {
    return [];
  }
}
function save(r) {
  fs.mkdirSync(C.DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE(), JSON.stringify(r, null, 2), { mode: 0o600 });
}

const norm = s =>
  String(s || '')
    .trim()
    .replace(/\s+/g, ' ');
// suggested rule for a request: Bash → the first two words of the command (without flags), other tools → the whole tool or a folder
function suggest(tool, input) {
  input = input || {};
  if (tool === 'Bash' || tool === 'PowerShell') {
    const words = norm(input.command).split(CHAIN)[0].trim().split(' ');
    const pick = [words[0]];
    for (const w of words.slice(1)) {
      if (!w.startsWith('-')) {
        pick.push(w);
        break;
      }
    }
    return { tool, pattern: pick.filter(Boolean).join(' ') };
  }
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)) {
    const f = String(input.file_path || input.notebook_path || '');
    const dir = f.replace(/[\\/][^\\/]*$/, '');
    return { tool, pattern: dir ? dir.replace(/\\/g, '/') + '/' : '*' };
  }
  if (tool === 'WebFetch') {
    try {
      return { tool, pattern: new URL(input.url).hostname };
    } catch {
      return { tool, pattern: '*' };
    }
  }
  return { tool, pattern: '*' };
}
function validate(r) {
  const tool = String(r.tool || '').trim(),
    pattern = norm(r.pattern);
  if (!/^[A-Za-z][A-Za-z0-9_:.-]{0,60}$/.test(tool)) throw new Error(t('invalid tool'));
  if (!pattern) throw new Error(t('empty rule'));
  if ((tool === 'Bash' || tool === 'PowerShell') && pattern === '*') throw new Error(t('a Bash rule must be a specific command, not "*"'));
  if ((tool === 'Bash' || tool === 'PowerShell') && (CHAIN.test(pattern) || DANGER.test(pattern)))
    throw new Error(t('this kind of command cannot be allowed permanently'));
  return { tool, pattern };
}
function add(r) {
  const v = validate(r);
  const project = r.project ? String(r.project) : null;
  const all = list().filter(x => !(x.tool === v.tool && x.pattern === v.pattern && (x.project || null) === project));
  const rule = { id: crypto.randomBytes(6).toString('hex'), ...v, project, created: Date.now(), hits: 0 };
  all.push(rule);
  save(all.slice(-200));
  return rule;
}
function remove(id) {
  save(list().filter(x => x.id !== id));
}

// returns the rule that allows this request, or null
function match(tool, input, projectRoot) {
  input = input || {};
  for (const r of list()) {
    if (r.tool !== tool) continue;
    if (r.project && r.project !== projectRoot) continue;
    let ok = false;
    if (tool === 'Bash' || tool === 'PowerShell') {
      const cmd = norm(input.command);
      // the rule's words (without flags) must be the first words of the command (without flags): "mvn test" ⇒ "mvn -q test -Dx=1"
      const core = t =>
        norm(t)
          .split(' ')
          .filter(w => w && !w.startsWith('-'));
      const rw = core(r.pattern),
        cw = core(cmd);
      ok = !CHAIN.test(cmd) && !DANGER.test(cmd) && rw.length > 0 && rw.every((w, i) => cw[i] === w);
    } else if (r.pattern === '*') ok = true;
    else if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)) {
      const f = String(input.file_path || input.notebook_path || '').replace(/\\/g, '/');
      ok = !!f && f.startsWith(r.pattern) && !f.slice(r.pattern.length).includes('..');
    } else if (tool === 'WebFetch') {
      try {
        const h = new URL(input.url).hostname;
        ok = h === r.pattern || h.endsWith('.' + r.pattern);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      hit(r.id);
      return r;
    }
  }
  return null;
}
function hit(id) {
  const all = list();
  const r = all.find(x => x.id === id);
  if (r) {
    r.hits = (r.hits || 0) + 1;
    r.lastHit = Date.now();
    save(all);
  }
}
const isDangerous = (tool, input) => (tool === 'Bash' || tool === 'PowerShell') && DANGER.test(norm((input || {}).command));

module.exports = { list, add, remove, match, suggest, validate, isDangerous };
