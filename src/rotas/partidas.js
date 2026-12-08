/**
 * Recurso /partidas e a sumula.
 *
 * A sumula e um recurso unico da partida, por isso PUT e nao POST: reenviar
 * substitui. E o que torna possivel corrigir placar digitado errado — no app
 * de hoje publicar e irreversivel.
 *
 * Grava tudo numa transacao: ou placar, eventos e goleiros entram juntos, ou
 * nenhum entra. Meia sumula gravada seria pior que nenhuma.
 */
const { Router } = require('express');

const { consultar, emTransacao, umaLinha } = require('../db');
const { exigirSessao } = require('../autenticacao');
const { conflito, invalido, naoEncontrado, rota } = require('../erros');
const {
  exigirCampeonatoDoUsuario,
  exigirData,
  exigirHora,
  exigirId,
  exigirInteiro,
  textoOpcional,
} = require('../validacao');

const rotas = Router();

const TIPOS_EVENTO = ['gol', 'assistencia', 'amarelo', 'vermelho'];
const LIMITE_POR_TIPO = { gol: 20, assistencia: 20, amarelo: 2, vermelho: 1 };

const SELECT_PARTIDA = `
  SELECT p.id_partida,
         p.id_campeonato,
         p.data,
         p.hora,
         p.local,
         -- NUMERIC volta como string no driver pg; o app faz
         -- coords.latitude.toFixed(5) e quebraria. float8 vem como number.
         p.latitude::float8  AS latitude,
         p.longitude::float8 AS longitude,
         p.placar_mandante,
         p.placar_visitante,
         p.status,
         p.id_equipe_mandante,
         p.id_equipe_visitante,
         m.nome AS mandante_nome,
         m.escudo_url AS mandante_escudo_url,
         v.nome AS visitante_nome,
         v.escudo_url AS visitante_escudo_url
    FROM partida p
    JOIN equipe m ON m.id_equipe = p.id_equipe_mandante
    JOIN equipe v ON v.id_equipe = p.id_equipe_visitante
`;

const ORDEM = 'ORDER BY p.data, p.hora, p.id_partida';

// --- leitura ---------------------------------------------------------------

rotas.get(
  '/partidas',
  rota(async (req, res) => {
    const idCampeonato = exigirId(req.query.id_campeonato, 'O campeonato');
    const status = req.query.status;

    if (status !== undefined) {
      if (!['agendado', 'finalizado'].includes(status)) {
        throw invalido('status deve ser agendado ou finalizado.');
      }
      return res.json(
        await consultar(
          `${SELECT_PARTIDA} WHERE p.id_campeonato = $1 AND p.status = $2 ${ORDEM}`,
          [idCampeonato, status],
        ),
      );
    }

    res.json(
      await consultar(`${SELECT_PARTIDA} WHERE p.id_campeonato = $1 ${ORDEM}`, [idCampeonato]),
    );
  }),
);

/**
 * A agendada mais proxima — alimenta o card da Home.
 * Precisa vir antes de /partidas/:id, senao "proxima" cai como id.
 */
rotas.get(
  '/partidas/proxima',
  rota(async (req, res) => {
    const idCampeonato = exigirId(req.query.id_campeonato, 'O campeonato');
    const partida = await umaLinha(
      `${SELECT_PARTIDA}
        WHERE p.id_campeonato = $1 AND p.status = 'agendado'
        ${ORDEM} LIMIT 1`,
      [idCampeonato],
    );
    res.json(partida); // null quando nao ha nenhuma: o app trata
  }),
);

rotas.get(
  '/partidas/:id',
  rota(async (req, res) => {
    const id = exigirId(req.params.id, 'A partida');
    const partida = await umaLinha(`${SELECT_PARTIDA} WHERE p.id_partida = $1`, [id]);
    if (!partida) throw naoEncontrado('Partida nao encontrada.');
    res.json(partida);
  }),
);

// --- escrita ---------------------------------------------------------------

/** Carrega a partida e confere que o campeonato e do usuario da sessao. */
async function partidaDoUsuario(idPartida, idUsuario, cliente = null) {
  const exec = cliente
    ? (sql, v) => cliente.query(sql, v).then(r => r.rows[0] ?? null)
    : (sql, v) => umaLinha(sql, v);

  const partida = await exec(
    `SELECT id_partida, id_campeonato, id_equipe_mandante, id_equipe_visitante, status
       FROM partida WHERE id_partida = $1`,
    [idPartida],
  );
  if (!partida) throw naoEncontrado('Partida nao encontrada.');
  await exigirCampeonatoDoUsuario(partida.id_campeonato, idUsuario, cliente);
  return partida;
}

rotas.post(
  '/partidas',
  exigirSessao,
  rota(async (req, res) => {
    const idCampeonato = exigirId(req.body?.id_campeonato, 'O campeonato');
    await exigirCampeonatoDoUsuario(idCampeonato, req.usuario.id_usuario);

    const mandante = exigirId(req.body?.id_equipe_mandante, 'A equipe mandante');
    const visitante = exigirId(req.body?.id_equipe_visitante, 'A equipe visitante');
    if (mandante === visitante) {
      throw invalido('O mandante e o visitante devem ser equipes diferentes.');
    }

    // as duas equipes precisam ser deste campeonato
    const { n } = await umaLinha(
      `SELECT count(*)::int AS n FROM equipe
        WHERE id_equipe = ANY($1::int[]) AND id_campeonato = $2`,
      [[mandante, visitante], idCampeonato],
    );
    if (n !== 2) throw invalido('Selecione duas equipes deste campeonato.');

    const [criada] = await consultar(
      `INSERT INTO partida (id_campeonato, id_equipe_mandante, id_equipe_visitante,
                            data, hora, local, latitude, longitude)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id_partida`,
      [
        idCampeonato,
        mandante,
        visitante,
        exigirData(req.body?.data),
        exigirHora(req.body?.hora),
        textoOpcional(req.body?.local, { max: 120 }),
        req.body?.latitude ?? null,
        req.body?.longitude ?? null,
      ],
    );

    res.status(201).json(
      await umaLinha(`${SELECT_PARTIDA} WHERE p.id_partida = $1`, [criada.id_partida]),
    );
  }),
);

rotas.delete(
  '/partidas/:id',
  exigirSessao,
  rota(async (req, res) => {
    const id = exigirId(req.params.id, 'A partida');
    await partidaDoUsuario(id, req.usuario.id_usuario);
    // evento e goleiro saem por CASCADE; a classificacao e view, recalcula
    await consultar('DELETE FROM partida WHERE id_partida = $1', [id]);
    res.status(204).end();
  }),
);

// --- sumula ---------------------------------------------------------------

rotas.get(
  '/partidas/:id/sumula',
  rota(async (req, res) => {
    const id = exigirId(req.params.id, 'A partida');
    const partida = await umaLinha(`${SELECT_PARTIDA} WHERE p.id_partida = $1`, [id]);
    if (!partida) throw naoEncontrado('Partida nao encontrada.');

    const [eventos, goleiros] = await Promise.all([
      consultar(
        `SELECT e.id_jogador, e.tipo, e.quantidade, j.nome, j.numero, j.id_equipe
           FROM partida_evento e
           JOIN jogador j ON j.id_jogador = e.id_jogador
          WHERE e.id_partida = $1
          ORDER BY j.id_equipe, j.numero`,
        [id],
      ),
      consultar(
        `SELECT g.id_jogador, j.nome, j.numero, j.id_equipe
           FROM partida_goleiro g
           JOIN jogador j ON j.id_jogador = g.id_jogador
          WHERE g.id_partida = $1`,
        [id],
      ),
    ]);

    res.json({
      id_partida: partida.id_partida,
      status: partida.status,
      placar_mandante: partida.placar_mandante,
      placar_visitante: partida.placar_visitante,
      eventos,
      goleiros,
    });
  }),
);

/** Confere a lista de eventos contra o elenco das duas equipes. */
function validarEventos(bruto, jogadoresPorId, partida) {
  if (bruto !== undefined && !Array.isArray(bruto)) {
    throw invalido('eventos deve ser uma lista.');
  }

  const golsPorEquipe = {
    [partida.id_equipe_mandante]: 0,
    [partida.id_equipe_visitante]: 0,
  };
  const vistos = new Set();
  const limpos = [];

  for (const evento of bruto ?? []) {
    const idJogador = exigirId(evento?.id_jogador, 'O jogador do evento');
    const jogador = jogadoresPorId.get(idJogador);
    if (!jogador) {
      throw invalido(`O jogador ${idJogador} nao esta no elenco das equipes desta partida.`);
    }

    const tipo = String(evento?.tipo ?? '');
    if (!TIPOS_EVENTO.includes(tipo)) {
      throw invalido(`Tipo de evento invalido: "${tipo}".`);
    }

    const chave = `${idJogador}:${tipo}`;
    if (vistos.has(chave)) {
      throw invalido(`Evento "${tipo}" repetido para ${jogador.nome}: some as quantidades.`);
    }
    vistos.add(chave);

    const quantidade = exigirInteiro(evento?.quantidade ?? 1, 'A quantidade do evento', {
      min: 1,
      max: LIMITE_POR_TIPO[tipo],
    });

    if (tipo === 'gol') golsPorEquipe[jogador.id_equipe] += quantidade;
    limpos.push({ idJogador, tipo, quantidade });
  }

  return { limpos, golsPorEquipe };
}

/**
 * Publica ou corrige a sumula. Idempotente: o conteudo enviado passa a ser a
 * sumula, substituindo o que havia.
 */
rotas.put(
  '/partidas/:id/sumula',
  exigirSessao,
  rota(async (req, res) => {
    const idPartida = exigirId(req.params.id, 'A partida');

    const placarMandante = exigirInteiro(req.body?.placar_mandante, 'O placar do mandante', {
      min: 0,
      max: 99,
    });
    const placarVisitante = exigirInteiro(req.body?.placar_visitante, 'O placar do visitante', {
      min: 0,
      max: 99,
    });

    const resultado = await emTransacao(async cliente => {
      const partida = await partidaDoUsuario(idPartida, req.usuario.id_usuario, cliente);

      // elenco das duas equipes, para validar cada evento
      const { rows: elenco } = await cliente.query(
        `SELECT id_jogador, nome, numero, id_equipe, goleiro
           FROM jogador WHERE id_equipe = ANY($1::int[])`,
        [[partida.id_equipe_mandante, partida.id_equipe_visitante]],
      );
      const porId = new Map(elenco.map(j => [j.id_jogador, j]));

      const { limpos, golsPorEquipe } = validarEventos(req.body?.eventos, porId, partida);

      if (golsPorEquipe[partida.id_equipe_mandante] > placarMandante) {
        throw invalido(
          'A soma dos gols dos jogadores do mandante nao pode passar do placar.',
        );
      }
      if (golsPorEquipe[partida.id_equipe_visitante] > placarVisitante) {
        throw invalido(
          'A soma dos gols dos jogadores do visitante nao pode passar do placar.',
        );
      }

      // goleiros escalados: e isto que faz gol sofrido ir para quem jogou
      const goleirosBruto = req.body?.goleiros;
      if (goleirosBruto !== undefined && !Array.isArray(goleirosBruto)) {
        throw invalido('goleiros deve ser uma lista de id_jogador.');
      }
      const goleiros = [...new Set((goleirosBruto ?? []).map(g => exigirId(g, 'O goleiro')))];
      for (const idGoleiro of goleiros) {
        const jogador = porId.get(idGoleiro);
        if (!jogador) {
          throw invalido(`O goleiro ${idGoleiro} nao esta no elenco desta partida.`);
        }
        if (!jogador.goleiro) {
          throw invalido(`"${jogador.nome}" nao esta cadastrado como goleiro.`);
        }
      }

      // substitui: apaga o que havia e grava o que veio
      await cliente.query('DELETE FROM partida_evento WHERE id_partida = $1', [idPartida]);
      await cliente.query('DELETE FROM partida_goleiro WHERE id_partida = $1', [idPartida]);

      for (const e of limpos) {
        await cliente.query(
          `INSERT INTO partida_evento (id_partida, id_jogador, tipo, quantidade)
                VALUES ($1, $2, $3, $4)`,
          [idPartida, e.idJogador, e.tipo, e.quantidade],
        );
      }
      for (const idGoleiro of goleiros) {
        await cliente.query(
          'INSERT INTO partida_goleiro (id_partida, id_jogador) VALUES ($1, $2)',
          [idPartida, idGoleiro],
        );
      }

      await cliente.query(
        `UPDATE partida
            SET placar_mandante = $2, placar_visitante = $3, status = 'finalizado'
          WHERE id_partida = $1`,
        [idPartida, placarMandante, placarVisitante],
      );

      const { rows } = await cliente.query(`${SELECT_PARTIDA} WHERE p.id_partida = $1`, [
        idPartida,
      ]);
      return rows[0];
    });

    res.json(resultado);
  }),
);

/** Despublica: volta para agendado e descarta os eventos. */
rotas.delete(
  '/partidas/:id/sumula',
  exigirSessao,
  rota(async (req, res) => {
    const idPartida = exigirId(req.params.id, 'A partida');

    await emTransacao(async cliente => {
      const partida = await partidaDoUsuario(idPartida, req.usuario.id_usuario, cliente);
      if (partida.status !== 'finalizado') {
        throw conflito('Essa partida ainda nao tem sumula publicada.');
      }

      await cliente.query('DELETE FROM partida_evento WHERE id_partida = $1', [idPartida]);
      await cliente.query('DELETE FROM partida_goleiro WHERE id_partida = $1', [idPartida]);
      // o CHECK exige placar NULL quando agendado
      await cliente.query(
        `UPDATE partida
            SET placar_mandante = NULL, placar_visitante = NULL, status = 'agendado'
          WHERE id_partida = $1`,
        [idPartida],
      );
    });

    res.status(204).end();
  }),
);

module.exports = rotas;
