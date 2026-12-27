// Keeps Beto Bot online. Needs Node 22+ and an always-on host.
const token = process.env.DISCORD_BOT_TOKEN;
if (!token) throw new Error('DISCORD_BOT_TOKEN is not set');
function connect() {
  const ws = new WebSocket('wss://gateway.discord.gg/?v=10&encoding=json');
  let beat, seq = null, acked = true;
  const send = (op, d) => ws.send(JSON.stringify({ op, d }));
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    seq = m.s ?? seq;
    if (m.op === 10) {
      beat = setInterval(() => { if (!acked) return ws.close(4000); acked = false; send(1, seq); }, m.d.heartbeat_interval);
      send(2, { token, intents: 0, properties: { os: 'linux', browser: 'beto', device: 'beto' } });
    }
    if (m.op === 11) acked = true;
    if (m.op === 1) send(1, seq);
    if (m.op === 7 || m.op === 9) ws.close(4000);
    if (m.t === 'READY') console.log('Online as', m.d.user.username);
  };
  ws.onclose = ({ code }) => {
    clearInterval(beat);
    if ([4004, 4010, 4011, 4012, 4013, 4014].includes(code)) { console.error('Fatal gateway error', code); process.exit(1); }
    setTimeout(connect, 5000 + Math.random() * 5000);
  };
  ws.onerror = () => console.error('Gateway connection error');
}
connect();
