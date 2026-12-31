const { WebSocketServer } = require('ws');
const criarGapGuard = require('./gap');
const salas = new Map();
const CFG = { vmax: +process.env.VMAX || 90, limite: +process.env.GAP || 45, graceMs: 3500 };
const envia = (ws, m) => ws && ws.readyState === 1 && ws.send(JSON.stringify(m));
const todos = (s, m) => s.players.forEach(p => envia(p.ws, m));
const num = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;

function encerra(s, loser, reason, gap = 0) {
  if (s.fim) return;
  s.fim = { t: 'match_end', reason, loser, winner: [...s.players.keys()].find(i => i !== loser) || null, gap: Math.round(gap), at: Date.now() };
  todos(s, s.fim);
}

new WebSocketServer({ port: process.env.PORT || 8080, maxPayload: 512 }).on('connection', ws => {
  let sala, eu, fichas = 40, ultima = Date.now();
  ws.on('message', bruto => {
    const agora = Date.now();
    fichas = Math.min(40, fichas + (agora - ultima) * 0.035); ultima = agora; // rate limit ~35 msg/s
    if (--fichas < 0) return ws.close(1008, 'rate');
    let m; try { m = JSON.parse(bruto); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'ping') return envia(ws, { t: 'pong', c: m.c, s: agora });

    if (m.t === 'join') {
      if (sala || !/^[A-Z0-9]{4}$/.test(m.room) || typeof m.id !== 'string' || !/^[\w-]{6,40}$/.test(m.id)) return;
      const s = salas.get(m.room) || { players: new Map(), guard: criarGapGuard(CFG), inicio: 0, fim: null };
      let p = s.players.get(m.id); // mesmo id = reconexão, a sala continua
      if (!p && s.players.size >= 2) return envia(ws, { t: 'error', code: 'room_full' });
      if (!p) s.players.set(m.id, p = { id: m.id, p: 0, v: 0, at: agora, q: -1, dead: false });
      else if (p.ws) p.ws.terminate();
      p.ws = ws; p.q = -1; p.caiu = 0;
      sala = s; eu = p; salas.set(m.room, s);
      if (s.players.size === 2 && !s.inicio) s.inicio = agora + 5000;
      if (s.inicio) todos(s, { t: 'start', at: s.inicio, seed: m.room });
      if (s.fim) envia(ws, s.fim);
      return;
    }
    if (!sala || !sala.inicio || agora < sala.inicio || sala.fim) return;
    if (m.t === 'state_sync') {
      if (!(num(m.q, eu.q + 1, 1e9) && num(m.x, -8, 8) && num(m.p, 0, 1e6) && num(m.v, 0, CFG.vmax) &&
            num(m.rotY, -3.2, 3.2) && num(m.steer, -1, 1) && num(m.charge, 0, 1) && [-1, 0, 1].includes(m.dir))) return;
      // progresso só anda para a frente e nunca mais que a velocidade máxima permite
      const teto = Math.min(CFG.vmax * (agora - sala.inicio) / 1000 + 10, eu.p + CFG.vmax * (agora - eu.at) / 1000 + 10);
      if (m.p < eu.p || m.p > teto) return;
      Object.assign(eu, { q: m.q, p: m.p, v: m.v, at: agora, dead: !!m.dead });
      sala.players.forEach(o => o !== eu && envia(o.ws, { ...m, id: eu.id, s: agora }));
    } else if (m.t === 'drift_state' && [-1, 0, 1].includes(m.dir)) {
      sala.players.forEach(o => o !== eu && envia(o.ws, { t: 'drift_state', id: eu.id, on: !!m.on, dir: m.dir }));
    }
  });
  ws.on('close', () => { if (eu && eu.ws === ws) eu.caiu = Date.now(); });
});

setInterval(() => {
  const agora = Date.now();
  salas.forEach((s, cod) => {
    const ps = [...s.players.values()];
    if (ps.every(p => p.caiu && agora - p.caiu > 30000)) return salas.delete(cod);
    if (s.fim || ps.length < 2 || agora < s.inicio) return;
    const sumiu = ps.find(p => p.caiu && agora - p.caiu > 15000);
    if (sumiu) return encerra(s, sumiu.id, 'disconnect');
    if (ps.every(p => p.dead)) return encerra(s, ps[0].p < ps[1].p ? ps[0].id : ps[1].id, 'both_crashed');
    const r = s.guard(ps[0], ps[1], agora);
    todos(s, { t: 'gap', gap: Math.round(r.gap), loser: r.perdedor, leftMs: r.restaMs });
    if (r.fim) encerra(s, r.perdedor, 'distance_gap', r.gap);
  });
}, 200);
