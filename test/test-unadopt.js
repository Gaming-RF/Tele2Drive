'use strict';
// A folder-channel that ended up storing parts of ANOTHER folder's files must leave the
// folder registry: its entry keeps an empty hex directory next to the real one, and deleting
// that directory through the mount deletes the channel — i.e. the parts that other paths
// still point at. desadotar() removes the record and the directory node but never the
// channel, so those parts keep resolving. The function is pure, hence the whole contract is
// tested offline (no session is started, no Telegram touched): refusing a non-empty folder,
// leaving the index byte-identical in the dry run, and the tombstone + name-map cleanup
// under --apply.

const assert = require('assert');
const { desadotar, comRegistro } = require('../tools/cli');

const indice = () => ({
  app: 'tele2drive',
  version: 1,
  rev: 42,
  savedAt: 1000,
  nodes: [
    { path: '/server-backups', type: 'dir' },
    { path: '/server-backups/aistack', type: 'dir' },
    { path: '/server-backups/aistack/aistack.tar', type: 'file', parts: [
      { msgId: 5, chat: { id: '6069536235' } },
      { msgId: 6, chat: { id: '6069536235' } },
      { msgId: 7, chat: { id: '5627341182' } },
    ] },
    { path: '/8ca17550b4b3', type: 'dir' },
    { path: '/projetos', type: 'dir' },
  ],
  meta: {
    pastas: {
      '/server-backups': { path: '/server-backups', title: '10e011a0ee6a', ref: { id: '5627341182' }, lastId: 5 },
      '/8ca17550b4b3': { path: '/8ca17550b4b3', title: '8ca17550b4b3', ref: { id: '6069536235' }, lastId: 6 },
      '/projetos': { path: '/projetos', title: 'aaaa', ref: { id: '1' }, lastId: 1 },
    },
    nomesPastas: { '10e011a0ee6a': '/server-backups', '8ca17550b4b3': '/8ca17550b4b3' },
  },
});

// dry run: nothing is touched, but the report already carries the weight of the decision
{
  const i = indice();
  const antes = JSON.parse(JSON.stringify(i));
  const r = desadotar(i, '/8ca17550b4b3', false);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.id, '6069536235', 'the phantom folder-channel');
  assert.strictEqual(r.partes, 2, 'two parts of another path live in that channel');
  assert.deepStrictEqual(i, antes, 'the dry run does not touch the index');
}

// --apply: record and directory go, the channel and the other folder's file stay
{
  const i = indice();
  const r = desadotar(i, '/8ca17550b4b3', true);
  assert.strictEqual(r.ok, true);
  assert.ok(!i.meta.pastas['/8ca17550b4b3'], 'registry entry removed');
  assert.ok(i.meta.tombstones['/8ca17550b4b3'] > 0, 'directory tombstoned so the guard keeps its word');
  assert.ok(!i.meta.nomesPastas['8ca17550b4b3'], 'the hex title leaves the name map');
  assert.ok(!i.nodes.find((n) => n.path === '/8ca17550b4b3'), 'directory node removed');
  const file = i.nodes.find((n) => n.path === '/server-backups/aistack/aistack.tar');
  assert.strictEqual(file.parts.length, 3, 'the parts that live in the orphaned channel stay addressable');
}

// refusals: an unknown path, a folder that is not empty, an entry without a channel
{
  const r = desadotar(indice(), '/nao-existe', true);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.motivo, 'no registry entry for this folder');
  const r1 = desadotar(indice(), '/server-backups', true);
  assert.strictEqual(r1.ok, false);
  assert.strictEqual(r1.motivo, 'the folder is not empty: 1 file(s) inside', 'a folder with real files is never silently unregistered');
  const i = indice();
  i.meta.pastas['/projetos'].ref = null;
  const r2 = desadotar(i, '/projetos', true);
  assert.strictEqual(r2.ok, false);
  assert.strictEqual(r2.motivo, 'entry without a channel — nothing to do');
}
console.log('unadopt: phantom folder-channel is deregistered, the channel and foreign parts survive; dry run leaves the index byte-identical');
