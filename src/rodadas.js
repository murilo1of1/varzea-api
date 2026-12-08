/**
 * Tabela de um campeonato pelo metodo do circulo (round-robin).
 *
 * Funcao pura: recebe ids, devolve confrontos. Sem banco, sem Express.
 */

/**
 * Confrontos de todos contra todos, agrupados por rodada.
 *
 * O primeiro time fica parado e os outros giram ao redor dele. Com numero
 * impar de equipes entra uma folga: quem cai contra ela descansa na rodada.
 *
 * @param {number[]} equipes ids das equipes
 * @param {{ turnoEReturno?: boolean }} opcoes
 * @returns {Array<Array<[number, number]>>} por rodada, pares [mandante, visitante]
 */
function gerarConfrontos(equipes, { turnoEReturno = false } = {}) {
  const FOLGA = null;
  const times = [...equipes];
  if (times.length % 2 === 1) times.push(FOLGA);

  const total = times.length;
  const turno = [];

  for (let rodada = 0; rodada < total - 1; rodada += 1) {
    const jogos = [];

    for (let i = 0; i < total / 2; i += 1) {
      const casa = times[i];
      const fora = times[total - 1 - i];
      if (casa === FOLGA || fora === FOLGA) continue;

      // so o jogo do time parado alterna o mando; sem isso ele jogaria
      // todas as rodadas do turno em casa
      const inverter = i === 0 && rodada % 2 === 1;
      jogos.push(inverter ? [fora, casa] : [casa, fora]);
    }

    turno.push(jogos);
    times.splice(1, 0, times.pop());
  }

  if (!turnoEReturno) return turno;

  const returno = turno.map(jogos => jogos.map(([casa, fora]) => [fora, casa]));
  return [...turno, ...returno];
}

/** data da rodada (1-based) em ISO, somando o intervalo a cada rodada */
function dataDaRodada(dataInicio, rodada, diasEntreRodadas) {
  const data = new Date(`${dataInicio}T00:00:00Z`);
  data.setUTCDate(data.getUTCDate() + (rodada - 1) * diasEntreRodadas);
  return data.toISOString().slice(0, 10);
}

module.exports = { gerarConfrontos, dataDaRodada };
