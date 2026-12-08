/**
 * Semeia o minimo indispensavel: o usuario organizador. Sem ele nao existe
 * como entrar no painel.
 *
 * Nada de time, jogador ou partida de enfeite — o app vai ler do banco, e
 * banco com dado inventado e a mesma doenca do mock, so que mais longe.
 *
 *   npm run db:seed              -> so o organizador
 *   npm run db:seed -- --exemplo -> + um campeonato de demonstracao
 *
 * Idempotente: rodar duas vezes nao duplica nem quebra.
 */
const { gerarHash } = require('../src/autenticacao');
const { seed } = require('../src/config');
const { emTransacao, pool, umaLinha } = require('../src/db');

const comExemplo = process.argv.includes('--exemplo');

async function semearOrganizador(cliente) {
  const login = seed.login.trim().toLowerCase();

  const existente = await cliente.query(
    'SELECT id_usuario FROM usuario WHERE lower(login) = $1',
    [login],
  );
  if (existente.rows.length > 0) {
    console.log(`[seed] organizador ja existe: ${login}`);
    return existente.rows[0].id_usuario;
  }

  const { rows } = await cliente.query(
    `INSERT INTO usuario (nome, login, senha_hash)
          VALUES ($1, $2, $3)
       RETURNING id_usuario`,
    [seed.nome, login, await gerarHash(seed.senha)],
  );
  console.log(`[seed] organizador criado: ${login}`);
  return rows[0].id_usuario;
}

async function semearExemplo(cliente, idUsuario) {
  const existente = await cliente.query(
    'SELECT id_campeonato FROM campeonato WHERE id_usuario_dono = $1 LIMIT 1',
    [idUsuario],
  );
  if (existente.rows.length > 0) {
    console.log('[seed] exemplo ignorado: ja existe campeonato para esse usuario.');
    return;
  }

  const { rows: camp } = await cliente.query(
    `INSERT INTO campeonato (nome, id_usuario_dono)
          VALUES ($1, $2) RETURNING id_campeonato`,
    ['Campeonato Municipal', idUsuario],
  );
  const idCampeonato = camp[0].id_campeonato;

  const equipes = [];
  for (const nome of ['Time A', 'Time B', 'Time C', 'Time D']) {
    const { rows } = await cliente.query(
      `INSERT INTO equipe (id_campeonato, nome) VALUES ($1, $2) RETURNING id_equipe`,
      [idCampeonato, nome],
    );
    equipes.push(rows[0].id_equipe);
  }

  // dois jogadores por equipe: um de linha e um goleiro
  for (const [indice, idEquipe] of equipes.entries()) {
    await cliente.query(
      `INSERT INTO jogador (id_equipe, nome, numero, goleiro)
            VALUES ($1, $2, 10, false), ($1, $3, 1, true)`,
      [idEquipe, `Atacante ${indice + 1}`, `Goleiro ${indice + 1}`],
    );
  }

  // uma partida agendada, sem placar — quem publica sumula e o app
  await cliente.query(
    `INSERT INTO partida (id_campeonato, id_equipe_mandante, id_equipe_visitante,
                          data, hora, local)
          VALUES ($1, $2, $3, CURRENT_DATE + 7, '15:00', 'Campo do Bairro')`,
    [idCampeonato, equipes[0], equipes[1]],
  );

  console.log('[seed] exemplo criado: 1 campeonato, 4 equipes, 8 jogadores, 1 partida');
}

async function main() {
  await emTransacao(async cliente => {
    const idUsuario = await semearOrganizador(cliente);
    if (comExemplo) await semearExemplo(cliente, idUsuario);
  });

  const total = await umaLinha('SELECT count(*)::int AS n FROM usuario');
  console.log(`[seed] pronto. usuarios no banco: ${total.n}`);

  if (!comExemplo) {
    console.log('[seed] (para dados de demonstracao: npm run db:seed -- --exemplo)');
  }
}

main()
  .catch(erro => {
    console.error('[seed] falhou:', erro.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
