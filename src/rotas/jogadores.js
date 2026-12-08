/**
 * Recurso /jogadores
 * GET ?id_campeonato= | ?id_equipe= | GET :id | POST | PATCH | DELETE
 *
 * As estatisticas vem de vw_estatistica_jogador, nunca de coluna no jogador:
 * gol, assistencia e cartao sao somados a partir de partida_evento, e gol
 * sofrido so conta para quem esta em partida_goleiro daquela partida.
 */
const { Router } = require('express');

const { consultar, umaLinha } = require('../db');
const { exigirSessao } = require('../autenticacao');
const { conflito, naoEncontrado, rota } = require('../erros');
const {
  booleano,
  exigirEquipeDoUsuario,
  exigirId,
  exigirInteiro,
  exigirTexto,
  inteiroOpcional,
  textoOpcional,
} = require('../validacao');

const rotas = Router();

/** Jogador + nome da equipe + agregados da view, numa consulta. */
const SELECT_JOGADOR = `
  SELECT j.id_jogador,
         j.id_equipe,
         j.nome,
         j.numero,
         j.idade,
         j.goleiro,
         j.foto_url,
         e.nome          AS equipe_nome,
         e.id_campeonato,
         v.gols,
         v.assistencias,
         v.amarelos,
         v.vermelhos,
         v.jogos_no_gol,
         v.gols_sofridos
    FROM jogador j
    JOIN equipe e               ON e.id_equipe  = j.id_equipe
    JOIN vw_estatistica_jogador v ON v.id_jogador = j.id_jogador
`;

rotas.get(
  '/jogadores',
  rota(async (req, res) => {
    const { id_equipe: porEquipe, id_campeonato: porCampeonato } = req.query;

    if (porEquipe !== undefined) {
      const id = exigirId(porEquipe, 'A equipe');
      return res.json(
        await consultar(`${SELECT_JOGADOR} WHERE j.id_equipe = $1 ORDER BY j.numero`, [id]),
      );
    }

    const id = exigirId(porCampeonato, 'O campeonato');
    res.json(
      await consultar(
        `${SELECT_JOGADOR} WHERE e.id_campeonato = $1 ORDER BY e.nome, j.numero`,
        [id],
      ),
    );
  }),
);

rotas.get(
  '/jogadores/:id',
  rota(async (req, res) => {
    const id = exigirId(req.params.id, 'O jogador');
    const jogador = await umaLinha(`${SELECT_JOGADOR} WHERE j.id_jogador = $1`, [id]);
    if (!jogador) throw naoEncontrado('Jogador nao encontrado.');
    res.json(jogador);
  }),
);

/** UNIQUE (id_equipe, numero) e a trava; isto so da a mensagem boa. */
async function conferirCamisaLivre(idEquipe, numero, idIgnorado = null) {
  const repetido = await umaLinha(
    `SELECT 1 FROM jogador
      WHERE id_equipe = $1 AND numero = $2 AND ($3::int IS NULL OR id_jogador <> $3)`,
    [idEquipe, numero, idIgnorado],
  );
  if (repetido) {
    throw conflito(`Ja existe um jogador com a camisa ${numero} nessa equipe.`);
  }
}

rotas.post(
  '/jogadores',
  exigirSessao,
  rota(async (req, res) => {
    const idEquipe = exigirId(req.body?.id_equipe, 'A equipe');
    await exigirEquipeDoUsuario(idEquipe, req.usuario.id_usuario);

    const nome = exigirTexto(req.body?.nome, 'o nome do jogador', { min: 2, max: 60 });
    const numero = exigirInteiro(req.body?.numero, 'O numero da camisa', { min: 1, max: 99 });
    const idade = inteiroOpcional(req.body?.idade, 'A idade', { min: 1, max: 120 });

    await conferirCamisaLivre(idEquipe, numero);

    const [criado] = await consultar(
      `INSERT INTO jogador (id_equipe, nome, numero, idade, goleiro, foto_url)
            VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id_jogador`,
      [
        idEquipe,
        nome,
        numero,
        idade,
        booleano(req.body?.goleiro, false),
        textoOpcional(req.body?.foto_url, { max: 500 }),
      ],
    );

    // relê pela view para o cliente receber o mesmo shape do GET
    res.status(201).json(
      await umaLinha(`${SELECT_JOGADOR} WHERE j.id_jogador = $1`, [criado.id_jogador]),
    );
  }),
);

rotas.patch(
  '/jogadores/:id',
  exigirSessao,
  rota(async (req, res) => {
    const id = exigirId(req.params.id, 'O jogador');

    const atual = await umaLinha(
      'SELECT id_jogador, id_equipe, nome, numero, goleiro FROM jogador WHERE id_jogador = $1',
      [id],
    );
    if (!atual) throw naoEncontrado('Jogador nao encontrado.');
    await exigirEquipeDoUsuario(atual.id_equipe, req.usuario.id_usuario);

    // trocar de equipe exige que a nova tambem seja do mesmo organizador
    const idEquipe =
      req.body?.id_equipe === undefined ? atual.id_equipe : exigirId(req.body.id_equipe, 'A equipe');
    if (idEquipe !== atual.id_equipe) {
      await exigirEquipeDoUsuario(idEquipe, req.usuario.id_usuario);
    }

    const nome =
      req.body?.nome === undefined
        ? atual.nome
        : exigirTexto(req.body.nome, 'o nome do jogador', { min: 2, max: 60 });
    const numero =
      req.body?.numero === undefined
        ? atual.numero
        : exigirInteiro(req.body.numero, 'O numero da camisa', { min: 1, max: 99 });

    if (idEquipe !== atual.id_equipe || numero !== atual.numero) {
      await conferirCamisaLivre(idEquipe, numero, id);
    }

    await consultar(
      `UPDATE jogador
          SET id_equipe = $2,
              nome      = $3,
              numero    = $4,
              idade     = $5,
              goleiro   = $6,
              foto_url  = COALESCE($7, foto_url)
        WHERE id_jogador = $1`,
      [
        id,
        idEquipe,
        nome,
        numero,
        req.body?.idade === undefined
          ? null
          : inteiroOpcional(req.body.idade, 'A idade', { min: 1, max: 120 }),
        booleano(req.body?.goleiro, atual.goleiro),
        req.body?.foto_url === undefined ? null : textoOpcional(req.body.foto_url, { max: 500 }),
      ],
    );

    res.json(await umaLinha(`${SELECT_JOGADOR} WHERE j.id_jogador = $1`, [id]));
  }),
);

/**
 * Excluir jogador com evento continua barrado — mas por outro motivo que no
 * app: nao e mais para proteger contador, e para nao perder historico de
 * partida. `partida_evento -> jogador` e CASCADE, entao apagar o jogador
 * apagaria em silencio os gols dele de jogos ja realizados.
 */
rotas.delete(
  '/jogadores/:id',
  exigirSessao,
  rota(async (req, res) => {
    const id = exigirId(req.params.id, 'O jogador');

    const jogador = await umaLinha(
      'SELECT id_jogador, id_equipe, nome FROM jogador WHERE id_jogador = $1',
      [id],
    );
    if (!jogador) throw naoEncontrado('Jogador nao encontrado.');
    await exigirEquipeDoUsuario(jogador.id_equipe, req.usuario.id_usuario);

    const { n } = await umaLinha(
      `SELECT (SELECT count(*) FROM partida_evento  WHERE id_jogador = $1)
            + (SELECT count(*) FROM partida_goleiro WHERE id_jogador = $1) AS n`,
      [id],
    );
    if (Number(n) > 0) {
      throw conflito(
        `Nao e possivel excluir "${jogador.nome}": existem eventos de partida ` +
          `registrados para ele. Edite a sumula dessas partidas primeiro.`,
      );
    }

    await consultar('DELETE FROM jogador WHERE id_jogador = $1', [id]);
    res.status(204).end();
  }),
);

module.exports = rotas;
