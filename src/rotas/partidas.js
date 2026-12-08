/**
 * /partidas, a sumula e o gerador de tabela.
 *
 * A sumula e recurso unico da partida, por isso PUT: reenviar substitui, e e
 * assim que se corrige placar errado. Grava em transacao — meia sumula seria
 * pior que nenhuma. `POST /campeonatos/:id/rodadas` mora aqui, e nao em
 * campeonatos.js, porque so cria e valida partida.
 */
const { Router } = require('express');

const { consultar, emTransacao, umaLinha } = require('../db');
const { exigirSessao } = require('../autenticacao');
const { conflito, invalido, naoEncontrado, rota } = require('../erros');
const {
  booleano,
  exigirCampeonatoDoUsuario,
  exigirData,
  exigirHora,
  exigirId,
  exigirInteiro,
  inteiroOpcional,
  textoOpcional,
} = require('../validacao');
const { dataDaRodada, gerarConfrontos } = require('../rodadas');

const rotas = Router();

const TIPOS_EVENTO = ['gol', 'assistencia', 'amarelo', 'vermelho'];
const LIMITE_POR_TIPO = { gol: 20, assistencia: 20, amarelo: 2, vermelho: 1 };
const MAX_RODADAS = 80;
const MAX_PARTIDAS_GERADAS = 500;
const HORA_PADRAO = '15:00';
const DIAS_ENTRE_RODADAS_PADRAO = 7;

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
         p.rodada,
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

/** recusa equipe de outro campeonato — o banco so garante que a equipe existe */
async function exigirEquipesDoCampeonato(ids, idCampeonato) {
  const { n } = await umaLinha(
    `SELECT count(*)::int AS n FROM equipe
      WHERE id_equipe = ANY($1::int[]) AND id_campeonato = $2`,
    [ids, idCampeonato],
  );
  if (n !== new Set(ids).size) {
    throw invalido('Selecione duas equipes deste campeonato.');
  }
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

    await exigirEquipesDoCampeonato([mandante, visitante], idCampeonato);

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

rotas.patch(
  '/partidas/:id',
  exigirSessao,
  rota(async (req, res) => {
    const id = exigirId(req.params.id, 'A partida');
    await partidaDoUsuario(id, req.usuario.id_usuario);

    const atual = await umaLinha(
      `SELECT id_campeonato, id_equipe_mandante, id_equipe_visitante, data, hora,
              local, latitude, longitude, rodada, status
         FROM partida WHERE id_partida = $1`,
      [id],
    );

    const mandante = req.body?.id_equipe_mandante;
    const visitante = req.body?.id_equipe_visitante;
    if ((mandante !== undefined || visitante !== undefined) && atual.status !== 'agendado') {
      throw conflito(
        'Partida finalizada nao troca de equipe: a sumula aponta para os jogadores de hoje. ' +
          'Despublique a sumula primeiro.',
      );
    }

    const novoMandante =
      mandante === undefined ? atual.id_equipe_mandante : exigirId(mandante, 'A equipe mandante');
    const novoVisitante =
      visitante === undefined
        ? atual.id_equipe_visitante
        : exigirId(visitante, 'A equipe visitante');
    if (novoMandante === novoVisitante) {
      throw invalido('O mandante e o visitante devem ser equipes diferentes.');
    }
    await exigirEquipesDoCampeonato([novoMandante, novoVisitante], atual.id_campeonato);

    await consultar(
      `UPDATE partida
          SET id_equipe_mandante  = $2,
              id_equipe_visitante = $3,
              data      = $4,
              hora      = $5,
              local     = $6,
              latitude  = $7,
              longitude = $8,
              rodada    = $9
        WHERE id_partida = $1`,
      [
        id,
        novoMandante,
        novoVisitante,
        req.body?.data === undefined ? atual.data : exigirData(req.body.data),
        req.body?.hora === undefined ? atual.hora : exigirHora(req.body.hora),
        req.body?.local === undefined
          ? atual.local
          : textoOpcional(req.body.local, { max: 120 }),
        req.body?.latitude === undefined ? atual.latitude : req.body.latitude,
        req.body?.longitude === undefined ? atual.longitude : req.body.longitude,
        req.body?.rodada === undefined
          ? atual.rodada
          : inteiroOpcional(req.body.rodada, 'A rodada', { min: 1, max: MAX_RODADAS }),
      ],
    );

    res.json(await umaLinha(`${SELECT_PARTIDA} WHERE p.id_partida = $1`, [id]));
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

// --- tabela do campeonato --------------------------------------------------

/** recusa gerar por cima do que ja existe; so o agendado pode ser trocado */
async function exigirTabelaLivre(idCampeonato, substituir) {
  const { finalizadas, agendadas } = await umaLinha(
    `SELECT count(*) FILTER (WHERE status = 'finalizado')::int AS finalizadas,
            count(*) FILTER (WHERE status = 'agendado')::int   AS agendadas
       FROM partida WHERE id_campeonato = $1`,
    [idCampeonato],
  );

  if (finalizadas > 0) {
    throw conflito(
      `O campeonato ja tem ${finalizadas} partida(s) com sumula publicada. ` +
        'Gerar a tabela de novo apagaria esses resultados.',
    );
  }
  if (agendadas > 0 && !substituir) {
    throw conflito(
      `O campeonato ja tem ${agendadas} partida(s) na agenda. ` +
        'Confirme a substituicao para trocar a tabela atual.',
    );
  }
}

rotas.post(
  '/campeonatos/:id/rodadas',
  exigirSessao,
  rota(async (req, res) => {
    const idCampeonato = exigirId(req.params.id, 'O campeonato');
    await exigirCampeonatoDoUsuario(idCampeonato, req.usuario.id_usuario);

    const substituir = booleano(req.body?.substituir, false);
    await exigirTabelaLivre(idCampeonato, substituir);

    const equipes = await consultar(
      'SELECT id_equipe FROM equipe WHERE id_campeonato = $1 ORDER BY id_equipe',
      [idCampeonato],
    );
    if (equipes.length < 2) {
      throw invalido('Cadastre pelo menos duas equipes antes de gerar a tabela.');
    }

    const dataInicio = exigirData(req.body?.data_inicio);
    const hora = req.body?.hora === undefined ? HORA_PADRAO : exigirHora(req.body.hora);
    const local = textoOpcional(req.body?.local, { max: 120 });
    const dias =
      req.body?.dias_entre_rodadas === undefined
        ? DIAS_ENTRE_RODADAS_PADRAO
        : exigirInteiro(req.body.dias_entre_rodadas, 'O intervalo entre rodadas', {
            min: 1,
            max: 90,
          });

    const rodadas = gerarConfrontos(
      equipes.map(equipe => equipe.id_equipe),
      { turnoEReturno: booleano(req.body?.turno_e_returno, false) },
    );

    const jogos = rodadas.flatMap((confrontos, indice) =>
      confrontos.map(([casa, fora]) => ({
        casa,
        fora,
        rodada: indice + 1,
        data: dataDaRodada(dataInicio, indice + 1, dias),
      })),
    );

    if (rodadas.length > MAX_RODADAS || jogos.length > MAX_PARTIDAS_GERADAS) {
      throw invalido(
        `A tabela daria ${jogos.length} partidas em ${rodadas.length} rodadas, ` +
          'acima do limite. Gere so o turno ou reduza as equipes.',
      );
    }

    await emTransacao(async cliente => {
      if (substituir) {
        await cliente.query(
          `DELETE FROM partida WHERE id_campeonato = $1 AND status = 'agendado'`,
          [idCampeonato],
        );
      }
      // uma ida ao banco so: 56 INSERTs em laco seriam 56 round-trips
      await cliente.query(
        `INSERT INTO partida (id_campeonato, id_equipe_mandante, id_equipe_visitante,
                              data, hora, local, rodada)
         SELECT $1, j.casa, j.fora, j.data, $2::time, $3, j.rodada
           FROM unnest($4::int[], $5::int[], $6::date[], $7::int[])
                AS j(casa, fora, data, rodada)`,
        [
          idCampeonato,
          hora,
          local,
          jogos.map(jogo => jogo.casa),
          jogos.map(jogo => jogo.fora),
          jogos.map(jogo => jogo.data),
          jogos.map(jogo => jogo.rodada),
        ],
      );
    });

    res.status(201).json({ rodadas: rodadas.length, partidas: jogos.length });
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
