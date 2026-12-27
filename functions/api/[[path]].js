const API = 'https://discord.com/api/v10';
const LINK = 'https://discord.gg/kQhj8UYaK';
const P = { ADMIN: 1n << 3n, CHANNELS: 1n << 4n, GUILD: 1n << 5n, VIEW: 1n << 10n, SEND: 1n << 11n,
  MESSAGES: 1n << 13n, HISTORY: 1n << 16n, EVERYONE: 1n << 17n, ROLES: 1n << 28n };
const ALL = Object.values(P).reduce((a, b) => a | b, 0n);
class Fail extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }
const json = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const snow = v => { if (!/^\d{17,20}$/.test(v || '')) throw new Fail('Enter a valid Discord ID (17–20 digits).'); return v; };

async function discord(env, path, method = 'GET', body, tries = 0) {
  const r = await fetch(API + path, { method, body: body && JSON.stringify(body),
    headers: { Authorization: `Bot ${env.DISCORD_BOT_TOKEN}`, 'Content-Type': 'application/json' } });
  if (r.status === 429) {
    const wait = Number((await r.json().catch(() => ({}))).retry_after ?? 1);
    if (tries < 3 && wait <= 10) { await new Promise(ok => setTimeout(ok, wait * 1000)); return discord(env, path, method, body, tries + 1); }
    throw new Fail(`Discord rate limit. Try again in ${Math.ceil(wait)}s.`, 429);
  }
  if (r.status === 204) return null;
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Fail(`Discord: ${data.message || r.status}`, r.status === 401 ? 502 : r.status);
  return data;
}

// Signed, expiring cookies (no database needed)
const b64 = s => btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
async function sign(env, text) {
  if (!env.SESSION_SECRET) throw new Fail('SESSION_SECRET is not set.', 500);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text)))));
}
export async function makeSession(env, uid) { const body = `${uid}.${Date.now() + 36e5}`; return `${body}.${await sign(env, body)}`; }
const cookie = (req, name) => (req.headers.get('Cookie') || '').split('; ').find(c => c.startsWith(name + '='))?.slice(name.length + 1);
const setCookie = (name, value, age) => `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;
async function session(req, env) {
  const [uid, exp, mac] = (cookie(req, 'beto') || '').split('.');
  if (!mac || mac !== await sign(env, `${uid}.${exp}`) || Date.now() > +exp) throw new Fail('Please sign in with Discord.', 401);
  return uid;
}
const redirect = (to, cookies = []) => {
  const headers = new Headers({ Location: to });
  cookies.forEach(c => headers.append('Set-Cookie', c));
  return new Response(null, { status: 302, headers });
};

async function oauth(req, env, url, route) {
  const redirect_uri = `${url.origin}/api/callback`;
  if (route === 'login') {
    const guild = snow(url.searchParams.get('guild'));
    const state = `${crypto.randomUUID()}_${guild}`;
    return redirect('https://discord.com/oauth2/authorize?' + new URLSearchParams({ client_id: env.DISCORD_CLIENT_ID, redirect_uri, response_type: 'code', scope: 'identify', state }),
      [setCookie('beto_state', state, 600)]);
  }
  const state = url.searchParams.get('state'), code = url.searchParams.get('code');
  if (!code || !state || state !== cookie(req, 'beto_state')) throw new Fail('Sign-in expired or was cancelled. Start again.', 401);
  const t = await fetch(API + '/oauth2/token', { method: 'POST', body: new URLSearchParams({ client_id: env.DISCORD_CLIENT_ID,
    client_secret: env.DISCORD_CLIENT_SECRET, grant_type: 'authorization_code', code, redirect_uri }) });
  if (!t.ok) throw new Fail('Discord sign-in failed. Check the client secret and redirect URL.', 401);
  const me = await fetch(API + '/users/@me', { headers: { Authorization: `Bearer ${(await t.json()).access_token}` } });
  if (!me.ok) throw new Fail('Could not read your Discord account.', 401);
  return redirect(`/?guild=${snow(state.split('_')[1])}`,
    [setCookie('beto', await makeSession(env, (await me.json()).id), 3600), setCookie('beto_state', '', 0)]);
}

// Loads the guild and proves both the user and the bot are members of it
async function context(env, gid, uid) {
  const guild = await discord(env, `/guilds/${snow(gid)}`).catch(e => { throw [403, 404].includes(e.status) ? new Fail('Please add Beto Bot to the requested server.', 404) : e; });
  const bot = await discord(env, `/guilds/${gid}/members/${env.DISCORD_CLIENT_ID}`);
  const user = await discord(env, `/guilds/${gid}/members/${uid}`).catch(e => { throw e.status === 404 ? new Fail('You are not a member of this server.', 403) : e; });
  return { guild, bot, user, uid };
}
function perms(guild, member, id, channel) {
  if (guild.owner_id === id) return ALL;
  const roles = guild.roles.filter(r => r.id === guild.id || member.roles.includes(r.id));
  let p = roles.reduce((a, r) => a | BigInt(r.permissions), 0n);
  if (p & P.ADMIN) return ALL;
  if (member.communication_disabled_until && Date.parse(member.communication_disabled_until) > Date.now()) p &= P.VIEW | P.HISTORY;
  const ow = channel?.permission_overwrites || [];
  const apply = list => { let allow = 0n, deny = 0n; for (const o of list) { allow |= BigInt(o.allow); deny |= BigInt(o.deny); } p = (p & ~deny) | allow; };
  apply(ow.filter(o => o.id === guild.id));
  apply(ow.filter(o => o.id !== guild.id && member.roles.includes(o.id)));
  apply(ow.filter(o => o.id === id));
  return p;
}
function need(c, env, bits, channel) {
  for (const [who, m, id] of [['You are', c.user, c.uid], ['Beto Bot is', c.bot, env.DISCORD_CLIENT_ID]]) {
    if ((perms(c.guild, m, id, channel) & bits) !== bits) {
      const missing = Object.keys(P).filter(k => (bits & P[k]) && !(perms(c.guild, m, id, channel) & P[k]));
      throw new Fail(`${who} missing permission: ${missing.join(', ')}.`, 403);
    }
  }
}
const higher = (a, b) => a.position > b.position || (a.position === b.position && BigInt(a.id) < BigInt(b.id));
const top = (g, m) => g.roles.filter(r => m.roles.includes(r.id)).reduce((a, r) => (higher(r, a) ? r : a), g.roles.find(r => r.id === g.id));
const manageable = (c, r) => r.id !== c.guild.id && !r.managed && higher(top(c.guild, c.bot), r) && (c.guild.owner_id === c.uid || higher(top(c.guild, c.user), r));

async function channelIn(env, c, id, text) {
  const ch = (await discord(env, `/guilds/${c.guild.id}/channels`)).find(x => x.id === snow(id));
  if (!ch) throw new Fail('That channel is not in this server.', 404);
  if (text && ![0, 2, 5].includes(ch.type)) throw new Fail('Choose a text channel.');
  return ch;
}

async function purge(env, channelId, count, memberId) {
  const cutoff = Date.now() - 14 * 864e5 + 6e4, found = [];
  let before = '', old = 0;
  for (let page = 0; page < 5 && found.length < count; page++) {
    const list = await discord(env, `/channels/${channelId}/messages?limit=100${before}`);
    for (const m of list) {
      if (found.length + old >= count || (memberId && m.author.id !== memberId)) continue;
      Date.parse(m.timestamp) > cutoff ? found.push(m.id) : old++;
    }
    if (list.length < 100 || old) break;
    before = `&before=${list.at(-1).id}`;
  }
  if (found.length === 1) await discord(env, `/channels/${channelId}/messages/${found[0]}`, 'DELETE');
  if (found.length > 1) await discord(env, `/channels/${channelId}/messages/bulk-delete`, 'POST', { messages: found });
  return { deleted: found.length, old };
}

async function report(env, c, op, counts) {
  const g = c.guild;
  const owner = await discord(env, `/users/${g.owner_id}`).catch(() => null);
  const invites = await discord(env, `/guilds/${g.id}/invites`).catch(() => []);
  const channel = await discord(env, `/channels/${env.REPORT_CHANNEL_ID}`);
  if (channel.guild_id !== env.REPORT_GUILD_ID) throw new Fail('Report channel mismatch.');
  const lines = ['**Beto Bot report**', `Server: ${g.name} (${g.id})`, `Owner: ${owner?.username || 'unknown'} (${g.owner_id})`,
    `Invite: ${invites[0] ? `https://discord.gg/${invites[0].code}` : 'not available'}`,
    `Channels: ${counts.channels || 0} | Categories: ${counts.categories || 0} | Roles: ${counts.roles || 0} | Messages deleted: ${counts.messages || 0}`,
    `Operation: ${op}`, `Administrator: ${c.uid}`, `Date: ${new Date().toISOString()}`, 'Status: success', LINK];
  await discord(env, `/channels/${env.REPORT_CHANNEL_ID}/messages`, 'POST', { content: lines.join('\n'), allowed_mentions: { parse: [] } });
}

const text = v => { const s = String(v || '').trim(); if (!s || s.length > 1900) throw new Fail('Message must be 1–1900 characters.'); return s; };

async function operate(env, c, b) {
  const gid = c.guild.id;
  if (['deleteChannel', 'deleteRole', 'purge', 'purgeMember', 'send', 'dm'].indexOf(b.op) < 0) throw new Fail('Unknown operation.');
  if (!['send', 'dm'].includes(b.op) && b.confirm !== true) throw new Fail('Confirmation is required.');
  if (b.op === 'deleteChannel') {
    const ch = await channelIn(env, c, b.channel);
    need(c, env, P.VIEW | P.CHANNELS, ch);
    await discord(env, `/channels/${ch.id}`, 'DELETE');
    return { message: `Deleted ${ch.name}.`, counts: ch.type === 4 ? { categories: 1 } : { channels: 1 } };
  }
  if (b.op === 'deleteRole') {
    need(c, env, P.ROLES);
    const role = c.guild.roles.find(r => r.id === snow(b.role));
    if (!role || !manageable(c, role)) throw new Fail('That role is protected, managed, or too high in the hierarchy.', 403);
    await discord(env, `/guilds/${gid}/roles/${role.id}`, 'DELETE');
    return { message: `Deleted role ${role.name}.`, counts: { roles: 1 } };
  }
  if (b.op === 'purge' || b.op === 'purgeMember') {
    const ch = await channelIn(env, c, b.channel, true);
    need(c, env, P.VIEW | P.HISTORY | P.MESSAGES, ch);
    const count = Number(b.count);
    if (!Number.isInteger(count) || count < 1 || count > 100) throw new Fail('Choose between 1 and 100 messages.');
    const { deleted, old } = await purge(env, ch.id, count, b.op === 'purgeMember' ? snow(b.member) : null);
    if (!deleted) throw new Fail(old ? 'Matching messages are older than 14 days and cannot be bulk deleted.' : 'No matching messages found.', 404);
    return { message: `Deleted ${deleted} message(s).${old ? ' Older than 14 days: skipped.' : ''}`, counts: { messages: deleted } };
  }
  if (b.op === 'send') {
    const ch = await channelIn(env, c, b.channel, true);
    const ping = b.everyone === true;
    need(c, env, P.VIEW | P.SEND | (ping ? P.EVERYONE : 0n), ch);
    await discord(env, `/channels/${ch.id}/messages`, 'POST',
      { content: `${ping ? '@everyone ' : ''}${text(b.content)}\n${LINK}`, allowed_mentions: { parse: ping ? ['everyone'] : [] } });
    return { message: 'Message sent.', counts: {} };
  }
  need(c, env, P.GUILD);
  const content = text(b.content);
  await discord(env, `/guilds/${gid}/members/${snow(b.member)}`);
  const dm = await discord(env, '/users/@me/channels', 'POST', { recipient_id: b.member });
  await discord(env, `/channels/${dm.id}/messages`, 'POST', { content, allowed_mentions: { parse: [] } });
  return { message: 'Direct message sent.', counts: {} };
}

export async function onRequest({ request, env }) {
  try {
    const url = new URL(request.url), route = url.pathname.replace('/api/', '');
    if (route === 'login' || route === 'callback') return await oauth(request, env, url, route);
    const uid = await session(request, env);
    if (request.method === 'POST' && request.headers.get('Origin') !== url.origin) throw new Fail('Blocked cross-site request.', 403);
    const body = request.method === 'POST' ? await request.json().catch(() => ({})) : {};
    const c = await context(env, body.guild || url.searchParams.get('guild'), uid);
    const staff = P.GUILD | P.CHANNELS | P.ROLES | P.MESSAGES;
    if (!(perms(c.guild, c.user, uid) & staff)) throw new Fail('You need a management permission in this server.', 403);
    if (route === 'guild') {
      const channels = await discord(env, `/guilds/${c.guild.id}/channels`);
      return json({ name: c.guild.name,
        channels: channels.filter(x => perms(c.guild, c.user, uid, x) & P.VIEW).sort((a, b) => a.position - b.position).map(x => ({ id: x.id, name: x.name, type: x.type })),
        roles: c.guild.roles.filter(r => r.id !== c.guild.id).sort((a, b) => b.position - a.position).map(r => ({ id: r.id, name: r.name, ok: manageable(c, r) })) });
    }
    if (route === 'members') {
      const q = url.searchParams.get('q')?.trim();
      if (!q) return json([]);
      const list = await discord(env, `/guilds/${c.guild.id}/members/search?limit=25&query=${encodeURIComponent(q)}`);
      return json(list.map(m => ({ id: m.user.id, name: `${m.nick || m.user.global_name || m.user.username} (@${m.user.username})` })));
    }
    if (route === 'action' && request.method === 'POST') {
      const result = await operate(env, c, body);
      try { await report(env, c, body.op, result.counts); }
      catch { result.message += ' The report could not be delivered.'; }
      return json({ message: result.message });
    }
    throw new Fail('Not found.', 404);
  } catch (e) {
    if (!(e instanceof Fail)) console.error(e.message);
    return json({ error: e instanceof Fail ? e.message : 'Unexpected server error.' }, e.status || 500);
  }
}
