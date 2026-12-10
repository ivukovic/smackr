'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

// The bundle is injected into the exe; if it held the SEA fuse literally, postject would find it twice and fail.
test('the bundle does not contain the SEA fuse literally', () => {
  const bundle = fs.readFileSync(path.join(__dirname, '..', 'dist', 'smackr.js'), 'utf8');
  assert.ok(!bundle.includes('NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2'));
});
