/**
 * Recurso /equipes
 * GET ?id_campeonato= | GET :id | POST | PATCH | DELETE
 *
 * Sobre excluir equipe com historico: a trava continua, mas por outro motivo.
 * No app ela existia porque a classificacao era contador acumulado e apagar
 * corrompia o numero — esse problema morreu com a view. O que sobra e que a
 * partida guarda o placar, e `partida -> equipe` e NO ACTION de proposito:
 * apagar a equipe apagaria tambem o resultado do adversario. Entao aqui se
 * devolve 409 com o motivo, em vez de deixar o banco cuspir FK violation.
 *
 * Jogador, ao contrario, sai por CASCADE da equipe — e dependente dela.
 */
const { Router } = require('express');

const { consultar, umaLinha } = require('../db');
const { exigirSessao } = require('../autenticacao');
const { conflito, naoEncontrado, rota } = require('../erros');
const {
  exigirCampeonatoDoUsuario,
  exigirEquipeDoUsuario,
  exigirId,
  exigirTexto,
  textoOpcional,
} = require('../validacao');

const rotas = Router();

const SELECT_EQUIPE = `
  SELECT e.id_equipe, e.id_campeonato, e.nome, e.tecnico, e.escudo_url,
         (SELECT count(*)::int FROM jogador j WHERE j.id_equipe = e.id_equipe) AS quantidade_jogadores
    FROM equipe e
`;

rotas.get(
  '/equipes',
  rota(async (req, res) => {
    const idCampeonato = exigirId(req.query.id_campeonato, 'O campeonato');
    res.json(
      await consultar(`${SELECT_EQUIPE} WHERE e.id_campeonato = $1 ORDER BY e.nome`, [
        idCampeonato,
      ]),
    );
  }),
);

rotas.get(
  '/equipes/:id',
  rota(async (req, res) => {
    const id = exigirId(req.params.id, 'A equipe');
    const equipe = await umaLinha(`${SELECT_EQUIPE} WHERE e.id_equipe = $1`, [id]);
    if (!equipe) throw naoEncontrado('Equipe nao encontrada.');
    res.json(equipe);
  }),
);

rotas.post(
  '/equipes',
  exigirSessao,
  rota(async (req, res) => {
    const idCampeonato = exigirId(req.body?.id_campeonato, 'O campeonato');
    await exigirCampeonatoDoUsuario(idCampeonato, req.usuario.id_usuario);

    const nome = exigirTexto(req.body?.nome, 'o nome da equipe', { min: 2, max: 60 });

    const repetido = await umaLinha(
      'SELECT 1 FROM equipe WHERE id_campeonato = $1 AND lower(nome) = lower($2)',
      [idCampeonato, nome],
    );
    if (repetido) throw conflito('Ja existe uma equipe com esse nome no campeonato.');

    const [criada] = await consultar(
      `INSERT INTO equipe (id_campeonato, nome, tecnico, escudo_url)
            VALUES ($1, $2, $3, $4)
         RETURNING id_equipe, id_campeonato, nome, tecnico, escudo_url,
                   0 AS quantidade_jogadores`,
      [
        idCampeonato,
        nome,
        textoOpcional(req.body?.tecnico, { max: 60 }),
        textoOpcional(req.body?.escudo_url, { max: 500 }),
      ],
    );

    res.status(201).json(criada);
  }),
);

rotas.patch(
  '/equipes/:id',
  exigirSessao,
  rota(async (req, res) => {
    const id = exigirId(req.params.id, 'A equipe');
    const atual = await exigirEquipeDoUsuario(id, req.usuario.id_usuario);

    const nome =
      req.body?.nome === undefined
        ? atual.nome
        : exigirTexto(req.body.nome, 'o nome da equipe', { min: 2, max: 60 });

    if (nome.toLowerCase() !== atual.nome.toLowerCase()) {
      const repetido = await umaLinha(
        `SELECT 1 FROM equipe
          WHERE id_campeonato = $1 AND lower(nome) = lower($2) AND id_equipe <> $3`,
        [atual.id_campeonato, nome, id],
      );
      if (repetido) throw conflito('Ja existe uma equipe com esse nome no campeonato.');
    }

    // COALESCE mantem o valor atual quando o campo nao vem no corpo
    const [atualizada] = await consultar(
      `UPDATE equipe
          SET nome       = $2,
              tecnico    = COALESCE($3, tecnico),
              escudo_url = COALESCE($4, escudo_url)
        WHERE id_equipe = $1
     RETURNING id_equipe, id_campeonato, nome, tecnico, escudo_url`,
      [
        id,
        nome,
        req.body?.tecnico === undefined ? null : textoOpcional(req.body.tecnico, { max: 60 }),
        req.body?.escudo_url === undefined
          ? null
          : textoOpcional(req.body.escudo_url, { max: 500 }),
      ],
    );

    res.json(atualizada);
  }),
);

rotas.delete(
  '/equipes/:id',
  exigirSessao,
  rota(async (req, res) => {
    const id = exigirId(req.params.id, 'A equipe');
    const equipe = await exigirEquipeDoUsuario(id, req.usuario.id_usuario);

    const { n: partidas } = await umaLinha(
      `SELECT count(*)::int AS n FROM partida
        WHERE id_equipe_mandante = $1 OR id_equipe_visitante = $1`,
      [id],
    );
    if (partidas > 0) {
      throw conflito(
        `Nao e possivel excluir "${equipe.nome}": a equipe tem ${partidas} ` +
          `partida(s) na tabela. Exclua as partidas primeiro.`,
      );
    }

    await consultar('DELETE FROM equipe WHERE id_equipe = $1', [id]);
    res.status(204).end();
  }),
);

module.exports = rotas;
