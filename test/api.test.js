import assert from 'node:assert/strict';
import { onRequest, makeSession } from '../functions/api/[[path]].js';
const env = { SESSION_SECRET: 'test', DISCORD_BOT_TOKEN: 'x', DISCORD_CLIENT_ID: '100000000000000001', REPORT_GUILD_ID: '900000000000000009', REPORT_CHANNEL_ID: '900000000000000008' };
const G = '200000000000000002', U = '300000000000000003', CH = '400000000000000004', R = '500000000000000005', BR = '600000000000000006';
let userPerms, sent;
globalThis.fetch = async (url, init = {}) => {
  const path = url.split('/api/v10')[1], method = init.method || 'GET';
  if (method !== 'GET') sent.push({ path, method, body: init.body && JSON.parse(init.body) });
  if (path === `/guilds/${G}`) return Response.json({ id: G, name: 'T', owner_id: '1', roles: [
    { id: G, position: 0, permissions: '0' }, { id: R, position: 1, permissions: userPerms, name: 'mod' }, { id: BR, position: 5, permissions: '8', name: 'bot', managed: true }] });
  if (path === `/guilds/${G}/members/${env.DISCORD_CLIENT_ID}`) return Response.json({ roles: [BR] });
  if (path === `/guilds/${G}/members/${U}`) return Response.json({ roles: [R] });
  if (path === `/guilds/${G}/channels`) return Response.json([{ id: CH, type: 0, name: 'general', position: 0 }]);
  if (path.startsWith('/guilds/999')) return Response.json({ message: 'Unknown Guild' }, { status: 404 });
  if (path === `/channels/${env.REPORT_CHANNEL_ID}`) return Response.json({ guild_id: env.REPORT_GUILD_ID });
  return Response.json({ id: '1', username: 'o' });
};
async function call(body, { perm = String((1 << 10) | (1 << 11) | (1 << 28)), origin = 'https://x.test', signed = true } = {}) {
  userPerms = perm; sent = [];
  const headers = { Origin: origin, Cookie: signed ? `beto=${await makeSession(env, U)}` : 'beto=1.2.bad' };
  const r = await onRequest({ env, request: new Request('https://x.test/api/action', { method: 'POST', headers, body: JSON.stringify({ guild: G, ...body }) }) });
  return { status: r.status, ...(await r.json()) };
}
const msg = { op: 'send', channel: CH, content: 'hi @everyone' };
assert.equal((await call(msg, { signed: false })).status, 401);
assert.equal((await call(msg, { origin: 'https://evil.test' })).status, 403);
assert.equal((await call({ ...msg, guild: '999999999999999999' })).status, 404);
assert.equal((await call(msg)).status, 200);
assert.match(sent[0].body.content, /discord\.gg\/kQhj8UYaK$/);
assert.deepEqual(sent[0].body.allowed_mentions.parse, []);
assert.equal(sent.length, 2, 'message and report');
assert.equal((await call({ ...msg, everyone: true })).status, 403);
assert.equal((await call({ op: 'deleteRole', role: R, confirm: true })).status, 403, 'own top role');
assert.equal((await call({ op: 'deleteRole', role: G, confirm: true })).status, 403, '@everyone');
assert.equal((await call({ op: 'deleteChannel', channel: CH })).status, 400, 'no confirm');
assert.equal((await call({ op: 'deleteChannel', channel: CH, confirm: true })).status, 403, 'no permission');
assert.equal((await call({ op: 'deleteChannel', channel: CH, confirm: true }, { perm: '8' })).status, 200);
console.log('All backend tests passed');
