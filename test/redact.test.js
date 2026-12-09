'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { redact, short } = require('../src/core/redact');

const hidden = (input, secret) => {
  const r = redact(input);
  assert.ok(!r.includes(secret), `"${secret}" leaked in: ${r}`);
  return r;
};

test('masks tokens and keys', () => {
  hidden('curl -H "Authorization: Bearer abcdefghijklmnop123"', 'abcdefghijklmnop123');
  hidden('export OPENAI=sk-proj-abcdefghij1234567890', 'sk-proj-abcdefghij1234567890');
  hidden('ANTHROPIC_API_KEY=sk-ant-api03-abcdefghijklmnop', 'abcdefghijklmnop');
  hidden('git clone https://ghp_abcdefghijklmnopqrstuvwxyz12@github.com/x', 'ghp_abcdefghijklmnopqrstuvwxyz12');
  hidden('aws AKIAABCDEFGHIJKLMNOP', 'AKIAABCDEFGHIJKLMNOP');
  hidden('jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N', 'dozjgNryP4J3jVmNHl0w5N');
});

test('masks passwords in commands and URLs', () => {
  hidden('DB_PASSWORD=Sup3rSecret java -jar app.jar', 'Sup3rSecret');
  hidden('mysql -uroot -pS3cretPw shop', 'S3cretPw');
  hidden('psql postgres://admin:hunter2@db:5432/shop', 'hunter2');
  hidden('tool --password=abc123 run', 'abc123');
  hidden('gh auth login --token ghx123456 now', 'ghx123456');
  hidden('{"api_key": "k-998877"}', 'k-998877');
  hidden('client_secret: "zzTopSecret"', 'zzTopSecret');
  hidden('-----BEGIN RSA PRIVATE KEY-----\nMIIEow\n-----END RSA PRIVATE KEY-----', 'MIIEow');
});

test('does not break ordinary commands', () => {
  assert.equal(redact('mkdir -p src/main/java'), 'mkdir -p src/main/java');
  assert.equal(redact('npm run build && npm test'), 'npm run build && npm test');
  assert.equal(redact('git commit -m "fix: token refresh"'), 'git commit -m "fix: token refresh"');
  assert.equal(redact('ssh -p 2222 host'), 'ssh -p 2222 host');
  assert.equal(redact('/src/auth/TokenService.java'), '/src/auth/TokenService.java');
  assert.equal(redact('refresh the password reset flow'), 'refresh the password reset flow');
});

test('short: one line, shortened, masked', () => {
  assert.equal(short('a\n\n  b'), 'a b');
  assert.equal(short('x'.repeat(300), 10).length, 10);
  assert.ok(!short('token=abcdef').includes('abcdef'));
  assert.equal(short(undefined), '');
});
