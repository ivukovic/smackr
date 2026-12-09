'use strict';
// Masking secrets before display and storage. Heuristic — deliberately masks too much rather than too little.

/** @type {[RegExp, string][]} */
const SECRET_PATTERNS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, '●●● private key ●●●'],
  [/\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 ●●●'],
  [
    /\b(sk-ant-[A-Za-z0-9_-]{10,}|sk-[A-Za-z0-9_-]{10,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abpr]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|glpat-[A-Za-z0-9_-]{16,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,})/g,
    '●●●',
  ],
  // KEY=value / key: value (env variables, config, JSON)
  [
    /\b([A-Za-z0-9_]*(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret)[A-Za-z0-9_]*)(["']?\s*[=:]\s*)(["']?)[^\s"',}]{3,}\3/gi,
    '$1$2$3●●●$3',
  ],
  // --token value / --api-key value (command flags)
  [/(--?(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|client[_-]?secret)\s+)(["']?)[^\s"'-][^\s"']*\2/gi, '$1$2●●●$2'],
  [/(--password[= ])(['"]?)[^\s'"]+\2/g, '$1$2●●●$2'],
  // mysql -pSecret (password glued to -p); "mkdir -p dir" stays untouched because it has a space
  [/(\s-p)(?!ort)([^\s'"-][^\s'"]{2,})/g, '$1●●●'],
  [/(\/\/[^/\s:@]+:)[^@\s/]+@/g, '$1●●●@'],
];

const redact = s => SECRET_PATTERNS.reduce((t, [re, rep]) => t.replace(re, rep), String(s ?? ''));

// shorten + mask + single line
function short(s, n = 160) {
  const t = redact(
    String(s ?? '')
      .replace(/\s+/g, ' ')
      .trim(),
  );
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

module.exports = { redact, short };
