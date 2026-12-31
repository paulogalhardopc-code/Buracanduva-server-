// Regra de KO por distância: a MESMA no servidor e no cliente (bot/fantasma)
(function (raiz) {
  function criarGapGuard({ limite = 45, graceMs = 3500, freshMs = 600 } = {}) {
    let acumulado = 0, antes = null, perdedor = null;
    // a, b: { id, p: progresso acumulado em metros, v: m/s, at: ms da amostra, dead }
    return function avaliar(a, b, agora) {
      const dt = antes === null ? 0 : Math.min(250, agora - antes);
      antes = agora;
      const est = j => j.p + (j.dead ? 0 : j.v * Math.min(300, agora - j.at) / 1000);
      const gap = Math.abs(est(a) - est(b));
      const atras = est(a) < est(b) ? a : b;
      const fresco = [a, b].every(j => j.dead || agora - j.at <= freshMs);
      if (gap <= limite || atras.id !== perdedor) { acumulado = 0; perdedor = gap > limite ? atras.id : null; }
      else if (fresco) acumulado += dt; // pico de lag congela a contagem, não elimina
      return { gap, perdedor, restaMs: perdedor ? Math.max(0, graceMs - acumulado) : null, fim: !!perdedor && acumulado >= graceMs };
    };
  }
  if (typeof module === 'object') module.exports = criarGapGuard;
  else raiz.criarGapGuard = criarGapGuard;
})(this);
