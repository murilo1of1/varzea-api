/**
 * Recurso /campeonatos
 * GET lista | GET :id | POST cria | PATCH altera | DELETE remove
 *
 * Leitura e publica. Escrita exige sessao, e so o dono mexe no proprio.
 */
const { Router } = require('express');

const { consultar, umaLinha } = require('../db');
const { exigirSessao } = require('../autenticacao');
const { conflito, naoEncontrado, rota } = require('../erros');
const {
  booleano,
  exigirCampeonatoDoUsuario,
  exigirId,
  exigirTexto,
  textoOpcional,
} = require('../validacao');

const rotas = Router();

/** As contagens vem do banco, nao de duas consultas somadas em JS. */
const SELECT_LISTA = `
  SELECT c.id_campeonato,
         c.nome,
         c.logo_url,
         c.finalizado,
         c.id_usuario_dono,
         (SELECT count(*)::int FROM equipe  e WHERE e.id_campeonato = c.id_campeonato) AS quantidade_equipes,
         (SELECT count(*)::int FROM partida p WHERE p.id_campeonato = c.id_campeonato) AS quantidade_jogos
    FROM campeonato c
`;

rotas.get(
  '/campeonatos',
  rota(async (_req, res) => {
    res.json(await consultar(`${SELECT_LISTA} ORDER BY c.criado_em, c.id_campeonato`));
  }),
);

rotas.get(
  '/campeonatos/:id',
  rota(async (req, res) => {
    const id = exigirId(req.params.id, 'O campeonato');
    const campeonato = await umaLinha(`${SELECT_LISTA} WHERE c.id_campeonato = $1`, [id]);
    if (!campeonato) throw naoEncontrado('Campeonato nao encontrado.');
    res.json(campeonato);
  }),
);

rotas.post(
  '/campeonatos',
  exigirSessao,
  rota(async (req, res) => {
    const nome = exigirTexto(req.body?.nome, 'o nome do campeonato', { min: 2, max: 60 });
    const logoUrl = textoOpcional(req.body?.logo_url, { max: 500 });

    // UNIQUE (id_usuario_dono, nome) no banco e a trava real; isto so da a
    // mensagem certa em vez de "Esse registro ja existe."
    const repetido = await umaLinha(
      `SELECT 1 FROM campeonato
        WHERE id_usuario_dono = $1 AND lower(nome) = lower($2)`,
      [req.usuario.id_usuario, nome],
    );
    if (repetido) throw conflito('Ja existe um campeonato com esse nome.');

    const [criado] = await consultar(
      `INSERT INTO campeonato (nome, logo_url, id_usuario_dono)
            VALUES ($1, $2, $3)
         RETURNING id_campeonato, nome, logo_url, finalizado, id_usuario_dono,
                   0 AS quantidade_equipes, 0 AS quantidade_jogos`,
      [nome, logoUrl, req.usuario.id_usuario],
    );

    res.status(201).json(criado);
  }),
);

rotas.patch(
  '/campeonatos/:id',
  exigirSessao,
  rota(async (req, res) => {
    const id = exigirId(req.params.id, 'O campeonato');
    const atual = await exigirCampeonatoDoUsuario(id, req.usuario.id_usuario);

    const nome =
      req.body?.nome === undefined
        ? atual.nome
        : exigirTexto(req.body.nome, 'o nome do campeonato', { min: 2, max: 60 });

    const [atualizado] = await consultar(
      `UPDATE campeonato
          SET nome       = $2,
              logo_url   = COALESCE($3, logo_url),
              finalizado = $4
        WHERE id_campeonato = $1
     RETURNING id_campeonato, nome, logo_url, finalizado, id_usuario_dono`,
      [
        id,
        nome,
        req.body?.logo_url === undefined ? null : textoOpcional(req.body.logo_url, { max: 500 }),
        booleano(req.body?.finalizado, atual.finalizado ?? false),
      ],
    );

    res.json(atualizado);
  }),
);

/**
 * Apaga o campeonato inteiro. Equipe, jogador, partida e evento saem por
 * ON DELETE CASCADE — nao precisa apagar na mao nem na ordem certa.
 */
rotas.delete(
  '/campeonatos/:id',
  exigirSessao,
  rota(async (req, res) => {
    const id = exigirId(req.params.id, 'O campeonato');
    await exigirCampeonatoDoUsuario(id, req.usuario.id_usuario);
    await consultar('DELETE FROM campeonato WHERE id_campeonato = $1', [id]);
    res.status(204).end();
  }),
);

module.exports = rotas;
