'use strict';
// Web Push: encryption exactly per RFC 8291 (official test vector), VAPID signature (RFC 8292), sending and cleaning up subscriptions.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const crypto = require('crypto');
const { sandbox, useSandbox, freePort } = require('./helpers');
useSandbox(sandbox('webpush'));
const wp = require('../src/notify/webpush');

test('RFC 8291 Appendix A — byte-for-byte the same result', () => {
  const out = wp.encrypt(
    Buffer.from('V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24', 'base64url'),
    {
      keys: {
        p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
        auth: 'BTBZMqHH6r4Tts7J_aSIgg',
      },
    },
    { salt: Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url'), asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' },
  );
  assert.equal(
    out.toString('base64url'),
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
  );
});

test('VAPID: a valid ES256 JWT for the push service', () => {
  const k = wp.vapid();
  const h = wp.vapidHeader('https://fcm.googleapis.com/fcm/send/abc', k, 1_700_000_000);
  const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(h);
  assert.ok(m, h);
  const claims = JSON.parse(Buffer.from(m[2], 'base64url'));
  assert.equal(claims.aud, 'https://fcm.googleapis.com');
  assert.equal(claims.exp, 1_700_000_000 + 12 * 3600);
  assert.equal(m[4], k.publicKey);
  const pub = Buffer.from(k.publicKey, 'base64url');
  const key = crypto.createPublicKey({
    key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') },
    format: 'jwk',
  });
  assert.ok(crypto.verify('sha256', Buffer.from(m[1] + '.' + m[2]), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(m[3], 'base64url')));
  assert.equal(wp.vapid().publicKey, k.publicKey, 'the key is kept and does not change');
});

// recipient: decrypt like a browser (RFC 8291)
function decrypt(body, uaEcdh, auth) {
  const salt = body.subarray(0, 16),
    idlen = body[20],
    asPub = body.subarray(21, 21 + idlen),
    ct = body.subarray(21 + idlen);
  const shared = uaEcdh.computeSecret(asPub);
  const hk = (s, i, info, l) => Buffer.from(crypto.hkdfSync('sha256', i, s, info, l));
  const ikm = hk(auth, shared, Buffer.concat([Buffer.from('WebPush: info\0'), uaEcdh.getPublicKey(), asPub]), 32);
  const d = crypto.createDecipheriv(
    'aes-128-gcm',
    hk(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16),
    hk(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12),
  );
  d.setAuthTag(ct.subarray(ct.length - 16));
  const pt = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  return JSON.parse(pt.subarray(0, pt.lastIndexOf(2)).toString());
}

test('sending: correct headers, the content decrypts, expired subscriptions are removed', async () => {
  const port = await freePort();
  const got = [];
  const srv = http.createServer((q, r) => {
    const ch = [];
    q.on('data', c => ch.push(c));
    q.on('end', () => {
      got.push({ url: q.url, h: q.headers, body: Buffer.concat(ch) });
      r.writeHead(q.url.includes('gone') ? 410 : 201);
      r.end();
    });
  });
  await new Promise(r => srv.listen(port, '127.0.0.1', r));
  try {
    const ua = crypto.createECDH('prime256v1');
    ua.generateKeys();
    const auth = crypto.randomBytes(16);
    const keys = { p256dh: ua.getPublicKey().toString('base64url'), auth: auth.toString('base64url') };
    wp.subscribe({ endpoint: `http://127.0.0.1:${port}/push/phone`, keys }, 'Android');
    wp.subscribe({ endpoint: `http://127.0.0.1:${port}/push/gone`, keys }, 'old');
    assert.throws(() => wp.subscribe({ endpoint: 'javascript:alert(1)', keys }), /invalid/);
    assert.throws(() => wp.subscribe({ endpoint: 'https://x', keys: { p256dh: 'abc', auth: 'x' } }), /invalid/);
    const r = await wp.sendAll(
      { title: '⏳ shop is waiting for you', body: 'asks for permission: Bash git push', token: 'tok123', kind: 'waiting' },
      { urgency: 'high' },
    );
    assert.equal(r.sent, 1);
    const g = got.find(x => x.url.includes('phone'));
    assert.equal(g.h['content-encoding'], 'aes128gcm');
    assert.equal(g.h.urgency, 'high');
    assert.match(g.h.authorization, /^vapid t=/);
    const msg = decrypt(g.body, ua, auth);
    assert.equal(msg.title, '⏳ shop is waiting for you');
    assert.equal(msg.token, 'tok123');
    assert.deepEqual(
      wp.subs().map(s => s.label),
      ['Android'],
      '410 = subscription deleted',
    );
  } finally {
    srv.close();
  }
});
