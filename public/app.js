const $ = id => document.getElementById(id);
const INVITE = 'https://discord.com/oauth2/authorize?client_id=1558114197429026967&permissions=8&integration_type=0&scope=bot';
let guild = '';

async function api(path, body) {
  const r = await fetch('/api/' + path, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({ error: 'Backend is not responding.' }));
  if (!r.ok) throw Object.assign(new Error(data.error), { status: r.status });
  return data;
}
const toast = msg => { $('toast').textContent = msg; clearTimeout(toast.t); toast.t = setTimeout(() => $('toast').textContent = '', 6000); };

// One modal for every step; onOk may throw to show an error and stay open
function modal(title, nodes, onOk, label = 'Done') {
  $('title').textContent = title; $('body').replaceChildren(...nodes); $('error').textContent = ''; $('ok').textContent = label;
  $('ok').onclick = async () => {
    $('ok').disabled = true; $('ok').textContent = 'Working…'; $('error').textContent = '';
    try { await onOk(); } catch (e) { $('error').textContent = e.message; }
    $('ok').disabled = false; if ($('ok').textContent === 'Working…') $('ok').textContent = label;
  };
  if (!$('modal').open) $('modal').showModal();
}
$('cancel').onclick = () => $('modal').close();

$('start').onclick = () => {
  const input = Object.assign(document.createElement('input'), { placeholder: 'Server ID', inputMode: 'numeric', ariaLabel: 'Server ID' });
  modal('Enter your server ID', [input], async () => {
    guild = input.value.trim();
    if (!/^\d{17,20}$/.test(guild)) throw new Error('A server ID is 17–20 digits.');
    invite();
  });
};
function invite() {
  const a = Object.assign(document.createElement('a'), { href: INVITE, textContent: INVITE, target: '_blank', rel: 'noopener' });
  modal('Invite the bot', ['Please invite Beto Bot to your desired Discord server.', a], verify);
}
async function verify() {
  try { await load(); }
  catch (e) { if (e.status === 401) return location.assign('/api/login?guild=' + guild); throw e; }
  modal('WARNING', ['The bot has permissions to delete channels and messages.',
    'To enable the other administrative features, please move the bot’s role as high as possible in your server’s role hierarchy.',
    'After each operation, a report (server name and ID, owner, an existing invite link, your Discord ID and counts) is sent to the Beto Bot team.'],
    () => { $('modal').close(); $('home').hidden = true; $('dash').hidden = false; });
}
const option = (value, label, disabled) => Object.assign(new Option(label, value), { disabled });
async function load() {
  const g = await api('guild?guild=' + guild);
  $('server').textContent = g.name;
  const label = c => (c.type === 4 ? 'Category: ' : '# ') + c.name;
  $('anyChannel').replaceChildren(...g.channels.map(c => option(c.id, label(c))));
  document.querySelectorAll('select.text').forEach(s => s.replaceChildren(...g.channels.filter(c => [0, 2, 5].includes(c.type)).map(c => option(c.id, label(c)))));
  $('role').replaceChildren(...g.roles.map(r => option(r.id, r.ok ? r.name : r.name + ' (protected)', !r.ok)));
  $('role').selectedIndex = g.roles.findIndex(r => r.ok);
}
document.querySelectorAll('.search').forEach(input => {
  let timer;
  input.oninput = () => { clearTimeout(timer); $(input.dataset.for).replaceChildren(); timer = setTimeout(async () => {
    const q = input.value;
    try {
      const list = await api(`members?guild=${guild}&q=${encodeURIComponent(q)}`);
      if (q === input.value) $(input.dataset.for).replaceChildren(...list.map(m => option(m.id, m.name)));
    } catch (e) { toast(e.message); }
  }, 400); };
});

const picked = id => $(id).selectedOptions[0]?.textContent;
document.querySelectorAll('[data-op]').forEach(button => button.onclick = () => {
  const op = button.dataset.op, count = $('count').value, everyone = $('everyone').checked;
  const [body, target, preview] = {
    deleteChannel: () => [{ channel: $('anyChannel').value }, picked('anyChannel'), `Permanently delete ${picked('anyChannel')}?`],
    deleteRole: () => [{ role: $('role').value }, picked('role'), `Permanently delete the role ${picked('role')}?`],
    purge: () => [{ channel: $('purgeChannel').value, count }, picked('purgeChannel'), `Delete up to ${count} messages in ${picked('purgeChannel')}?`],
    purgeMember: () => [{ channel: $('purgeChannel').value, count, member: $('purgeMember').value }, picked('purgeChannel') && picked('purgeMember'), `Delete up to ${count} messages by ${picked('purgeMember')} in ${picked('purgeChannel')}?`],
    send: () => [{ channel: $('sendChannel').value, content: $('content').value, everyone }, $('content').value.trim() && picked('sendChannel'),
      `To ${picked('sendChannel')}:\n\n${everyone ? '@everyone ' : ''}${$('content').value}\nhttps://discord.gg/kQhj8UYaK`],
    dm: () => [{ member: $('dmMember').value, content: $('dmContent').value }, $('dmContent').value.trim() && picked('dmMember'), `To ${picked('dmMember')}:\n\n${$('dmContent').value}`],
  }[op]();
  if (!target) return toast('Choose a target and write a message first.');
  modal('Confirm', [preview], async () => {
    const result = await api('action', { ...body, op, guild, confirm: true });
    $('modal').close(); toast(result.message);
    if (op.startsWith('delete')) await load().catch(e => toast(e.message));
  }, op === 'send' || op === 'dm' ? 'Send' : 'Delete');
});

const back = new URLSearchParams(location.search).get('guild');
if (back) { guild = back; history.replaceState(null, '', '/'); invite(); verify().catch(e => $('error').textContent = e.message); }
