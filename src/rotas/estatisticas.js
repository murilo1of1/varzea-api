/**
 * /classificacao e /estatisticas/*
 *
 * Tudo sai de view. Nao existe tabela de classificacao nem coluna de contador:
 * `vw_classificacao` e `vw_estatistica_jogador` calculam a partir de partida e
 * partida_evento, entao corrigir uma sumula corrige a tabela sozinho.
 *
 * `/estatisticas/lideres` devolve o pacote inteiro de proposito: no app isso
 * era 5 chamadas locais paralelas, e virar 5 round-trips HTTP seria piorar.
 */
const { Router } = require('express');

const { consultar, umaLinha } = require('../db');
const { rota } = require('../erros');
const { exigirId, exigirInteiro } = require('../validacao');

const rotas = Router();

/** Desempate: pontos, saldo, gols pro, nome. */
const ORDEM_TABELA = `
  ORDER BY pontos DESC, saldo DESC, gols_pro DESC, nome
`;

function limite(req, padrao = 3) {
  if (req.query.limite === undefined) return padrao;
  return exigirInteiro(req.query.limite, 'O limite', { min: 1, max: 100 });
}

rotas.get(
  '/classificacao',
  rota(async (req, res) => {
    const id = exigirId(req.query.id_campeonato, 'O campeonato');
    const linhas = await consultar(
      `SELECT * FROM vw_classificacao WHERE id_campeonato = $1 ${ORDEM_TABELA}`,
      [id],
    );
    // posicao e do ranking, nao do dado: calculada na ordem final
    res.json(linhas.map((linha, i) => ({ ...linha, posicao: i + 1 })));
  }),
);

/** Ranking de jogador por um campo da view. */
function rankingPor(campo) {
  return rota(async (req, res) => {
    const id = exigirId(req.query.id_campeonato, 'O campeonato');
    const linhas = await consultar(
      `SELECT id_jogador, nome, foto_url, equipe_nome, ${campo} AS valor
         FROM vw_estatistica_jogador
        WHERE id_campeonato = $1 AND ${campo} > 0
        ORDER BY ${campo} DESC, nome
        LIMIT $2`,
      [id, limite(req)],
    );
    res.json(linhas.map((linha, i) => ({ ...linha, posicao: i + 1 })));
  });
}

rotas.get('/estatisticas/artilheiros', rankingPor('gols'));
rotas.get('/estatisticas/assistencias', rankingPor('assistencias'));

/**
 * Melhor defesa: so entra goleiro que pegou jogo, e ordena por media de gols
 * sofridos por partida. Era aqui o bug do app — sem o filtro de jogos, goleiro
 * recem-cadastrado tem 0 sofridos e ganhava sempre.
 */
function melhorDefesa(idCampeonato) {
  return umaLinha(
    `SELECT nome, foto_url, equipe_nome, gols_sofridos AS valor, jogos_no_gol
       FROM vw_estatistica_jogador
      WHERE id_campeonato = $1 AND jogos_no_gol > 0
      ORDER BY gols_sofridos::numeric / jogos_no_gol ASC, gols_sofridos ASC, nome
      LIMIT 1`,
    [idCampeonato],
  );
}

/** maior = melhor ataque; !maior = pior ataque. So conta quem jogou. */
function extremoDeAtaque(idCampeonato, maior) {
  return umaLinha(
    `SELECT nome, escudo_url, gols_pro AS valor
       FROM vw_classificacao
      WHERE id_campeonato = $1 AND jogos > 0
      ORDER BY gols_pro ${maior ? 'DESC' : 'ASC'}, nome
      LIMIT 1`,
    [idCampeonato],
  );
}

/**
 * Pior disciplina. Ordena pelo peso (amarelo 1, vermelho 3), mas `valor` e o
 * total de cartoes — o numero que o card mostra. E a mesma regra dos outros
 * destaques: `valor` e o que se le na tela, o ORDER BY e o criterio.
 *
 * O peso vai entre parenteses de proposito: sem eles, `a + b * 3` ainda da o
 * resultado certo por precedencia, mas o leitor precisa conferir isso.
 */
function piorDisciplina(idCampeonato) {
  return umaLinha(
    `SELECT e.nome,
            e.escudo_url,
            COALESCE(SUM(v.amarelos), 0)::int  AS amarelos,
            COALESCE(SUM(v.vermelhos), 0)::int AS vermelhos,
            (COALESCE(SUM(v.amarelos), 0) + COALESCE(SUM(v.vermelhos), 0))::int AS valor
       FROM equipe e
       LEFT JOIN vw_estatistica_jogador v ON v.id_equipe = e.id_equipe
      WHERE e.id_campeonato = $1
      GROUP BY e.id_equipe, e.nome, e.escudo_url
     HAVING COALESCE(SUM(v.amarelos), 0) + COALESCE(SUM(v.vermelhos), 0) > 0
      ORDER BY (COALESCE(SUM(v.amarelos), 0) * 1 + COALESCE(SUM(v.vermelhos), 0) * 3) DESC,
               e.nome
      LIMIT 1`,
    [idCampeonato],
  );
}

const comPosicao = linhas => linhas.map((linha, i) => ({ ...linha, posicao: i + 1 }));

function topN(idCampeonato, campo, n) {
  return consultar(
    `SELECT id_jogador, nome, foto_url, equipe_nome, ${campo} AS valor
       FROM vw_estatistica_jogador
      WHERE id_campeonato = $1 AND ${campo} > 0
      ORDER BY ${campo} DESC, nome
      LIMIT $2`,
    [idCampeonato, n],
  );
}

/** Card da Home: artilheiro + melhor ataque. Uma chamada. */
rotas.get(
  '/estatisticas/destaques',
  rota(async (req, res) => {
    const id = exigirId(req.query.id_campeonato, 'O campeonato');
    const [artilheiros, ataque] = await Promise.all([
      topN(id, 'gols', 1),
      extremoDeAtaque(id, true),
    ]);
    res.json({ artilheiro: comPosicao(artilheiros)[0] ?? null, melhor_ataque: ataque });
  }),
);

/** Tela de estatisticas inteira numa chamada. */
rotas.get(
  '/estatisticas/lideres',
  rota(async (req, res) => {
    const id = exigirId(req.query.id_campeonato, 'O campeonato');
    const n = limite(req);

    const [assistencias, artilheiros, defesa, ataqueFraco, disciplina] = await Promise.all([
      topN(id, 'assistencias', n),
      topN(id, 'gols', n),
      melhorDefesa(id),
      extremoDeAtaque(id, false),
      piorDisciplina(id),
    ]);

    res.json({
      assistencias: comPosicao(assistencias),
      artilheiros: comPosicao(artilheiros),
      defesa,
      ataque_fraco: ataqueFraco,
      disciplina,
    });
  }),
);

module.exports = rotas;
