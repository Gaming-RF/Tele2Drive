'use strict';
// A channel that already stores parts of indexed files must not be adopted as a new
// root folder. It happens when a folder channel is created for one path (so the channel
// carries the folder marker and an anonymous token title) but the folder record for that
// path is missing from meta.pastas: detectar() would then surface an empty hex-named
// folder next to the real one, and deleting that empty folder deletes the channel — i.e.
// the data of the files that live in the other path.

const assert = require('assert');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { IndexStore } = require('../src/index-store');
const { Pastas } = require('../src/pastas');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tdpartes-'));
process.on('exit', () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });

class FakeTG {
  constructor(canais) { this.canais = canais; this.pasteados = []; }
  async meusCanais() { return this.canais.map((c) => ({ ...c })); }
  async canalExiste(ref) { return this.canais.some((c) => String(c.id) === String(ref.id)); }
  async pastearCanal(ref) { this.pasteados.push(String(ref.id)); }
}

(async () => {
  const index = new IndexStore(path.join(tmp, 'i.json'));
  const tg = new FakeTG([
    { id: '777', hash: 'h777', title: 'a1b2c3d4e5f6' }, // container created by the app itself
    { id: '888', hash: 'h888', title: 'Fotos' },        // a real channel created on the phone
    { id: '999', hash: 'h999', title: 'Imagens' },      // folder channel whose record went missing
  ]);
  const logs = [];
  const engine = { index, tg, log: (...a) => logs.push(a.join(' ')) };
  const pa = new Pastas(engine);

  // /server-backups exists as a directory and its files live in channel 777, but the
  // folder record for /server-backups is gone (old relogin / merged snapshot).
  index.mkdirp('/server-backups', true);
  index.putFile('/server-backups/db-dump.tar.zst', {
    size: 10, mtime: Date.now(),
    parts: [{ msgId: 3, size: 10, chat: { type: 'channel', id: '777', hash: 'h777' } }],
  });
  // /Imagens: same situation, but the channel title matches the path — re-adoption must work
  index.mkdirp('/Imagens', true);
  index.putFile('/Imagens/foto.bin', {
    size: 5, mtime: Date.now(),
    parts: [{ msgId: 8, size: 5, chat: { type: 'channel', id: '999', hash: 'h999' } }],
  });

  await pa.detectar();

  assert.ok(!pa.entrada('/a1b2c3d4e5f6'), 'parts channel became a phantom root folder');
  assert.ok(!index.get('/a1b2c3d4e5f6'), 'phantom folder entered the index');
  assert.ok(logs.some((l) => l.includes('keeping it internal')), 'the skip was not logged');
  assert.ok(pa.entrada('/Fotos'), 'a genuinely new channel still becomes a folder');
  assert.ok(pa.porCanal('888'), 'the new channel is registered in the folder map');
  assert.ok(pa.entrada('/Imagens'), 're-adoption of a folder channel by its own title was blocked');
  assert.ok(pa.porCanal('999'), 'the re-adopted folder channel is not registered');

  await pa.detectar(); // idempotent: nothing is added on the next cycle
  assert.strictEqual(Object.keys(pa.mapa()).length, 2, 'second cycle added folder entries');
  assert.ok(!index.get('/a1b2c3d4e5f6'), 'second cycle resurrected the phantom folder');

  // and once the folder record is there, the channel is matched by porCanal() as usual
  pa.mapa()['/server-backups'] = { path: '/server-backups', title: 'a1b2c3d4e5f6', ref: { type: 'channel', id: '777', hash: 'h777' }, lastId: 0, at: Date.now() };
  await pa.detectar();
  assert.ok(pa.porCanal('777'), 'channel with a folder record is not lost');

  // A phantom already present in the registry (it comes back from the merged cloud snapshot:
  // pastas are merged by channel, without delete semantics) must be unregistered in place —
  // no channel deletion, directory tombstoned, token out of the name map, idempotent.
  tg.canais.push({ id: '1010', hash: 'h1010', title: 'ffffffffffff' }, { id: '1011', hash: 'h1011', title: 'eeeeeeeeeeee' });
  index.putFile('/server-backups/extra.bin', {
    size: 7, mtime: Date.now(),
    parts: [{ msgId: 21, size: 7, chat: { type: 'channel', id: '1010', hash: 'h1010' } }],
  });
  index.mkdirp('/ffffffffffff', true);
  pa.mapa()['/ffffffffffff'] = { path: '/ffffffffffff', title: 'ffffffffffff', ref: { type: 'channel', id: '1010', hash: 'h1010' }, lastId: 0, at: Date.now() };
  // same, but the folder is not empty: a phantom with content is never touched
  index.putFile('/server-backups/mais.bin', {
    size: 3, mtime: Date.now(),
    parts: [{ msgId: 22, size: 3, chat: { type: 'channel', id: '1011', hash: 'h1011' } }],
  });
  index.mkdirp('/eeeeeeeeeeee', true);
  index.putFile('/eeeeeeeeeeee/qualquer.bin', {
    size: 4, mtime: Date.now(),
    parts: [{ msgId: 23, size: 4, chat: { type: 'channel', id: '888', hash: 'h888' } }],
  });
  pa.mapa()['/eeeeeeeeeeee'] = { path: '/eeeeeeeeeeee', title: 'eeeeeeeeeeee', ref: { type: 'channel', id: '1011', hash: 'h1011' }, lastId: 0, at: Date.now() };
  index.meta.nomesPastas = { ffffffffffff: '/ffffffffffff', eeeeeeeeeeee: '/eeeeeeeeeeee' };

  await pa.detectar();

  assert.ok(!pa.entrada('/ffffffffffff'), 'an empty phantom folder survived detectar()');
  assert.ok(!index.get('/ffffffffffff'), 'the phantom directory is still in the tree');
  assert.strictEqual(typeof (index.meta.tombstones || {})['/ffffffffffff'], 'number', 'the phantom directory was not tombstoned');
  assert.ok(!('ffffffffffff' in index.meta.nomesPastas), 'the phantom token stayed in the name map');
  assert.ok(logs.some((l) => l.includes('the channel itself stays')), 'the heal was not logged');
  assert.ok(index.get('/server-backups/extra.bin').parts[0].chat.id === '1010', 'the parts lost their channel');
  assert.ok(pa.entrada('/eeeeeeeeeeee'), 'a non-empty phantom folder was unregistered');
  assert.ok(index.get('/eeeeeeeeeeee/qualquer.bin'), 'content of a non-empty phantom was dropped');

  const avisos = logs.filter((l) => l.includes('the channel itself stays')).length;
  await pa.detectar(); // o mesclamento pode trazer a volta; o heal não deve repetir o aviso
  assert.strictEqual(logs.filter((l) => l.includes('the channel itself stays')).length, avisos, 'the healed phantom was announced again');
  assert.ok(!pa.entrada('/ffffffffffff'), 'the healed phantom came back');

  console.log('ok - channels that store parts are not adopted as folders');
})().catch((e) => { console.error(e); process.exit(1); });
