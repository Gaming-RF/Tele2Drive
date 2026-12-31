'use strict';
// Every UpdatePinnedMessage leaves a MessageActionPinMessage service notice in the channel —
// the exact thing that accumulated to 1027 messages in one production channel (the slot
// ceiling is shared with the file parts). backupIndex now reads the notice id out of the
// update response and deletes it immediately; network failures are tolerated because a
// leaked notice is noise, not data loss, and `cli.js limpar --pins` exists for the residue.
// Offline test: a fake client shows which request follows which.

const assert = require('assert');
const { Api } = require('telegram');
const { TelegramStorage } = require('../src/telegram');

function fabrica(otvetPina, lança = []) {
  const tg = Object.create(TelegramStorage.prototype);
  tg.peer = new Api.InputPeerChannel({ channelId: BigInt(7), accessHash: BigInt(8) });
  tg.chave = null;
  tg.log = () => {};
  tg._msgCache = new Map();
  tg.floodWait = { run: async (tag, fn) => fn() };
  tg.novoEnvio = () => ({ async escrever() {}, async concluir() { return { msgId: 42 }; } });
  tg.client = {
    async invoke(req) {
      lança.push(req);
      if (req.className === 'messages.UpdatePinnedMessage') {
        if (otvetPina instanceof Error) throw otvetPina;
        return otvetPina;
      }
      return {};
    },
  };
  return tg;
}

const INDICE = { rev: 1, nodes: [], meta: {} };

async function main() {
  // 1) successful pin that produced a notice: the notice id comes from affectedMessages.newMsgs
  let lançar = [];
  let tg = fabrica({ className: 'messages.Updates', affectedMessages: { className: 'messages.affectedMessages', newMsgs: [43] } }, lançar);
  const id = await tg.backupIndex(INDICE);
  assert.strictEqual(id, 42);
  const pedidos = lançar.map((r) => r.className);
  assert.deepStrictEqual(pedidos, ['messages.UpdatePinnedMessage', 'channels.DeleteMessages'],
    'a DeleteMessages for the notice must follow the pin: ' + pedidos.join(' -> '));
  const del = lançar.find((r) => r.className === 'channels.DeleteMessages');
  assert.deepStrictEqual(del.id.map(Number), [43], 'the notice is deleted, never the snapshot itself');

  // 2) update without new messages (pin already in place): nothing to delete, no second request
  lançar = [];
  tg = fabrica({ className: 'messages.Updates', affectedMessages: { newMsgs: [] } }, lançar);
  await tg.backupIndex(INDICE);
  assert.deepStrictEqual(lançar.map((r) => r.className), ['messages.UpdatePinnedMessage']);

  // 3) newMsgs pointing only at the snapshot itself: the snapshot must survive
  lançar = [];
  tg = fabrica({ affectedMessages: { newMsgs: [42] } }, lançar);
  await tg.backupIndex(INDICE);
  assert.strictEqual(lançar.length, 1, 'id 42 is the snapshot, not a notice');

  // 4) the pin failed: quiet, no deletion, no crash — the snapshot is what matters
  lançar = [];
  tg = fabrica(new Error('FLOOD_WAIT'), lançar);
  await tg.backupIndex(INDICE);
  assert.strictEqual(lançar.length, 1, 'nothing is deleted when the pin itself failed');

  console.log('pin-servico: the pin notice is read from the update and deleted; empty and failing updates are tolerated');
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
