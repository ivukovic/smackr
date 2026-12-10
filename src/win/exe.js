'use strict';
// build-exe: turn this (bundled) file into a standalone Smackr.exe — a Node single executable application.
// Needs Node 20+ and internet access (downloads the "postject" tool once via npx).
const fs = require('fs');
const path = require('path');
const os = require('os');
const cp = require('child_process');
const C = require('../config');

// Never write the fuse as one literal: this file is bundled into the app blob that gets injected, and postject
// refuses a binary that holds the fuse twice.
const FUSE = ['NODE_SEA_FUSE', 'fce680ab2cc467b6e072b8b5df1996b2'].join('_');

/** how many times `needle` occurs in `buf` */
function countOf(buf, needle) {
  let n = 0,
    i = -1;
  while ((i = buf.indexOf(needle, i + 1)) !== -1) n++;
  return n;
}

/** @param {{ out?: string }} [o] */
function build({ out } = {}) {
  if (C.IS_EXE) {
    console.log('This is already an exe.');
    return false;
  }
  const major = Number(process.versions.node.split('.')[0]);
  if (major < 20) {
    console.log('Building the exe needs Node 20 or newer (you have ' + process.versions.node + ').');
    return false;
  }
  const win = process.platform === 'win32';
  out = out || path.join(path.dirname(C.SELF), win ? 'Smackr.exe' : 'smackr');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-exe-'));
  const cfg = path.join(tmp, 'sea.json'),
    blob = path.join(tmp, 'sea.blob');
  const step = (t, fn) => {
    process.stdout.write('  ' + t + ' … ');
    fn();
    console.log('ok');
  };
  try {
    console.log('\n  Building ' + out + '\n');
    step('1/4 packing the app', () => {
      fs.writeFileSync(cfg, JSON.stringify({ main: C.SELF, output: blob, disableExperimentalSEAWarning: true }));
      cp.execFileSync(process.execPath, ['--experimental-sea-config', cfg], { stdio: 'pipe' });
    });
    step('2/4 copying the Node runtime', () => {
      try {
        fs.unlinkSync(out);
      } catch {
        /* none */
      }
      fs.copyFileSync(process.execPath, out);
      if (!win) fs.chmodSync(out, 0o755);
    });
    // CI: icon and version info (rcedit, Windows only) — before injecting the app
    const rcedit = C.env('RCEDIT'),
      icon = C.env('ICON');
    if (win && rcedit && fs.existsSync(rcedit)) {
      step('   icon and version', () =>
        cp.execFileSync(
          rcedit,
          [
            out,
            ...(icon && fs.existsSync(icon) ? ['--set-icon', icon] : []),
            '--set-version-string',
            'ProductName',
            'Smackr',
            '--set-version-string',
            'FileDescription',
            'Smackr',
            '--set-file-version',
            C.VERSION,
            '--set-product-version',
            C.VERSION,
          ],
          { stdio: 'pipe' },
        ),
      );
    }
    // postject refuses a binary that holds the fuse string more than once: say so up front
    const copies = countOf(fs.readFileSync(out), FUSE);
    if (copies !== 1)
      throw new Error(
        'this Node (' +
          process.version +
          ') holds the SEA fuse ' +
          copies +
          ' times, postject needs exactly 1 — build with another Node version',
      );
    console.log('  3/4 injecting (npx postject — downloads the tool the first time) …');
    const args = ['--yes', 'postject', out, 'NODE_SEA_BLOB', blob, '--sentinel-fuse', FUSE];
    if (process.platform === 'darwin') args.push('--macho-segment-name', 'NODE_SEA');
    const npxCli = [
      path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npx-cli.js'),
      path.join(path.dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npx-cli.js'),
    ].find(f => fs.existsSync(f));
    if (npxCli) cp.execFileSync(process.execPath, [npxCli, ...args], { stdio: 'inherit' });
    else cp.execSync(['npx', ...args].map(a => (/[\s"]/.test(a) ? '"' + a.replace(/"/g, '\\"') + '"' : a)).join(' '), { stdio: 'inherit' });
    if (process.platform === 'darwin') {
      try {
        cp.execFileSync('codesign', ['--sign', '-', out]);
      } catch {
        /* ignore */
      }
    }
    step('4/4 verifying', () => {
      const r = cp.execFileSync(out, ['version'], { encoding: 'utf8', timeout: 20000 });
      if (!/exe/.test(r)) throw new Error('the exe does not behave as expected: ' + r);
    });
    console.log(
      '\n  Done: ' +
        out +
        '\n\n  Next:\n   1. (optional) move it to a permanent place, e.g. C:\\Tools\\\n   2. double-click it — it switches the hooks to the exe itself\n   3. restart Claude Code\n',
    );
    if (win) console.log('  Windows may say "Windows protected your PC" (the exe is not signed): More info → Run anyway.\n');
    return true;
  } catch (e) {
    console.log('\n\n  Failed: ' + (e.message || e) + '\n');
    return false;
  } finally {
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

module.exports = { build };
