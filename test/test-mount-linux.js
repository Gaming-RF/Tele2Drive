'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Mounter, winfspInstalled, findInPath, findFusermount } = require('../src/mount-linux');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mount-linux-'));
const origPath = process.env.PATH;

(async () => {
  try {
    // 1) Missing rclone both at rclonePath and in PATH
    const binDir = path.join(tmp, 'bin');
    fs.mkdirSync(binDir);
    process.env.PATH = binDir;

    const missingRclone = path.join(tmp, 'missing-rclone');
    const m1 = new Mounter({ rclonePath: missingRclone, cacheDir: path.join(tmp, 'cache') });
    assert.strictEqual(m1.hasRclone(), false);
    assert.strictEqual(findInPath('rclone'), null);
    assert.strictEqual(findFusermount(), null);
    assert.strictEqual(winfspInstalled(), false);

    // 2) Fallback to rclone in PATH when bundled binary is absent
    const fakeRclone = path.join(binDir, 'rclone');
    fs.writeFileSync(fakeRclone, '#!/bin/sh\nexit 0\n');
    if (process.platform !== 'win32') fs.chmodSync(fakeRclone, 0o755);
    assert.strictEqual(findInPath('rclone'), fakeRclone);
    assert.strictEqual(m1.hasRclone(), true);
    assert.strictEqual(m1._resolveRclone(), fakeRclone);

    // 3) Bundled rclonePath takes precedence over PATH
    const bundledRclone = path.join(tmp, 'bundled-rclone');
    fs.writeFileSync(bundledRclone, '#!/bin/sh\nexit 0\n');
    if (process.platform !== 'win32') fs.chmodSync(bundledRclone, 0o755);
    const m2 = new Mounter({ rclonePath: bundledRclone, cacheDir: path.join(tmp, 'cache') });
    assert.strictEqual(m2._resolveRclone(), bundledRclone);

    // 4) mount() fails cleanly with missing-FUSE error when fusermount is absent
    const mnt = path.join(tmp, 'mnt');
    await assert.rejects(
      () => m1.mount({ mountPoint: mnt, port: 12345, token: 't' }),
      /FUSE is not available/
    );

    // 5) FUSE check succeeds when /dev/fuse + fusermount3 exist (Linux)
    if (process.platform === 'linux' && fs.existsSync('/dev/fuse')) {
      const fakeFm = path.join(binDir, 'fusermount3');
      fs.writeFileSync(fakeFm, '#!/bin/sh\nexit 0\n');
      fs.chmodSync(fakeFm, 0o755);
      assert.strictEqual(findFusermount(), fakeFm);
      assert.strictEqual(winfspInstalled(), true);

      // With FUSE present and rclone removed, mount() reports missing rclone
      fs.unlinkSync(fakeRclone);
      await assert.rejects(
        () => m1.mount({ mountPoint: mnt, port: 12345, token: 't' }),
        /rclone is missing/
      );
    }

    console.log('test-mount-linux: OK');
  } finally {
    process.env.PATH = origPath;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error('FALHOU:', e);
  process.exit(1);
});
