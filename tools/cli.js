#!/usr/bin/env node
'use strict';
// CLI de manutenção das coleções (canais do app) sem abrir a interface.
//   node tools/cli.js storages              — lista todos os canais-coleção da conta
//   node tools/cli.js prune --keep ID[,ID]  — mostra o que seria apagado (ensaio)
//   node tools/cli.js prune --keep ID --apply — apaga os canais fora da keep-list
//   node tools/cli.js drop ID[,ID] --apply  — точечно удалить указанные каналы
// Сессия читается из config.json так же, как в main.js (l1: или keyring), без electron.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bigInt = require('big-integer');
const { TelegramClient, Api } = require('telegram');
const { StringSession } = require('telegram/sessions');
const { lerChaveEmbutida } = require('../src/chave-api');

const CHANNEL_MARK = '#teledisco-v1';
const ANON_MARK = '#t2d-v2';

function dataDir() {
  return process.env.T2D_DATA
    || path.join(process.env.HOME || process.env.USERPROFILE, '.config/tele2drive/dados');
}

// Ключ локальной папки: TPM-креденшл systemd, иначе chave-local.bin (как chaveLocal() в main.js).
function chaveLocal(dir) {
  const cred = process.env.CREDENTIALS_DIRECTORY && path.join(process.env.CREDENTIALS_DIRECTORY, 'tele2drive-chave');
  if (cred) { try { const k = fs.readFileSync(cred); if (k.length === 32) return k; } catch {} }
  const p = path.join(dir, 'chave-local.bin');
  try { const k = fs.readFileSync(p); if (k.length === 32) return k; } catch {}
  throw new Error('chave-local.bin não encontrada em ' + dir);
}

function sessionDeConfig(dir) {
  const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
  const enc = cfg.sessionEnc;
  if (!enc) throw new Error('config.json sem sessionEnc (войдите в аккаунт)');
  if (!enc.startsWith('l1:')) throw new Error('формат sessionEnc не l1: (keyring) — запустите из приложения');
  const b = Buffer.from(enc.slice(3), 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', chaveLocal(dir), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}

async function canaisColecao(client) {
  const out = [];
  for await (const dl of client.iterDialogs({ limit: 500 })) {
    const ent = dl.entity && dl.entity._ === 'channel' ? dl.entity : (dl.entity instanceof Api.Channel ? dl.entity : null);
    if (!ent) continue;
    try {
      const full = await client.invoke(new Api.channels.GetFullChannel({ channel: new Api.InputChannel({ channelId: ent.id, accessHash: ent.accessHash || bigInt(0) }) }));
      const about = (full.fullChat && full.fullChat.about) || '';
      if (about.includes(CHANNEL_MARK) || about.includes(ANON_MARK)) {
        out.push({ id: ent.id.toString(), hash: (ent.accessHash || bigInt(0)).toString(), title: ent.title, dialogs: dl.dialog && dl.dialog.topMessage, mensagens: full.dialogCount });
      }
    } catch {}
  }
  return out;
}

async function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  const flag = (n) => argv.indexOf(n) >= 0;
  const optVal = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
  const dir = optVal('--data') || dataDir();
  const api = optVal('--api') ? JSON.parse(optVal('--api')) : lerChaveEmbutida();
  if (!api) throw new Error('api_id/api_hash не найдены (chave-api.dat)');
  const session = sessionDeConfig(dir);
  const client = new TelegramClient(new StringSession(session), Number(api.apiId), api.apiHash, {
    connectionRetries: 3, autoReconnect: false, deviceModel: 'CLI Tele2Drive', appVersion: 'cli', systemVersion: 'linux',
  });
  await client.connect();
  const canais = await canaisColecao(client);
  const ids = (s) => String(s || '').split(/[,\s]+/).filter(Boolean);

  if (cmd === 'storages') {
    for (const c of canais) console.log(c.id.padEnd(14), (c.mensagens ?? '?').toString().padStart(6), c.title);
  } else if (cmd === 'prune' || cmd === 'drop') {
    const keep = ids(optVal('--keep'));
    const alvos = cmd === 'drop' ? canais.filter((c) => ids(optVal('--ids')).includes(c.id))
      : canais.filter((c) => !keep.includes(c.id));
    if (!alvos.length) console.log('нечего удалять');
    for (const c of alvos) {
      console.log(flag('--apply') ? 'APAGANDO' : 'будет удалён', c.id, c.title);
      if (flag('--apply')) {
        await client.invoke(new Api.channels.DeleteChannel({ channel: new Api.InputChannel({ channelId: bigInt(c.id), accessHash: bigInt(c.hash || 0) }) }));
      }
    }
  } else if (cmd === 'peek') {
    for (const c of canais) {
      if (optVal('--id') && !String(c.id).startsWith(optVal('--id'))) continue;
      const msgs = await client.getMessages(new Api.InputChannel({ channelId: bigInt(c.id), accessHash: bigInt(c.hash || 0) }), { limit: optVal('--limit') ? Number(optVal('--limit')) : 8 });
      console.log(c.id, c.title, '—', msgs.length, 'последних сообщений');
      for (const m of msgs) {
        const doc = m.file && m.file.name ? m.file.name : (m.media && m.media._ === 'messageMediaDocument' ? 'doc' : (m.text ? JSON.stringify(String(m.text).slice(0, 40)) : '—'));
        console.log('   ', m.id, doc, m.date ? (m.date instanceof Date ? m.date.toISOString() : new Date(Number(m.date) * 1000).toISOString()) : '');
      }
    }
  } else {
    console.log('uso: cli.js storages | prune --keep ID[,ID] [--apply] | drop --ids ID[,ID] [--apply] [--data DIR]');
  }
  await client.disconnect().catch(() => {});
}

main().catch((e) => { console.error('FATAL', e.message); process.exit(1); });
