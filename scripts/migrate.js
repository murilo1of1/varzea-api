/**
 * Aplica as migrations de migrations/*.sql em ordem de nome.
 *
 * Idempotente: o que ja rodou fica registrado em _migracao e nao roda de novo.
 * Cada arquivo roda numa transacao — se falhar no meio, nao deixa metade.
 */
const fs = require('fs');
const path = require('path');

const { pool } = require('../src/db');

const PASTA = path.join(__dirname, '..', 'migrations');

async function garantirTabelaDeControle(cliente) {
  await cliente.query(`
    CREATE TABLE IF NOT EXISTS _migracao (
      nome        TEXT PRIMARY KEY,
      aplicada_em TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
}

async function main() {
  if (!fs.existsSync(PASTA)) {
    console.error(`[migrate] pasta nao encontrada: ${PASTA}`);
    process.exit(1);
  }

  const arquivos = fs
    .readdirSync(PASTA)
    .filter(nome => nome.endsWith('.sql'))
    .sort();

  if (arquivos.length === 0) {
    console.log('[migrate] nenhuma migration encontrada.');
    return;
  }

  const cliente = await pool.connect();
  try {
    await garantirTabelaDeControle(cliente);

    const { rows } = await cliente.query('SELECT nome FROM _migracao');
    const jaAplicadas = new Set(rows.map(r => r.nome));

    let aplicou = 0;
    for (const nome of arquivos) {
      if (jaAplicadas.has(nome)) {
        console.log(`[migrate] ja aplicada  ${nome}`);
        continue;
      }

      const sql = fs.readFileSync(path.join(PASTA, nome), 'utf8');
      process.stdout.write(`[migrate] aplicando   ${nome} ... `);

      try {
        // o proprio .sql tem BEGIN/COMMIT; roda como enviado
        await cliente.query(sql);
        await cliente.query('INSERT INTO _migracao (nome) VALUES ($1)', [nome]);
        console.log('ok');
        aplicou += 1;
      } catch (erro) {
        console.log('FALHOU');
        console.error(`\n[migrate] erro em ${nome}:\n  ${erro.message}`);
        if (erro.hint) console.error(`  dica: ${erro.hint}`);
        process.exitCode = 1;
        return;
      }
    }

    console.log(
      aplicou === 0
        ? '[migrate] nada a fazer, banco atualizado.'
        : `[migrate] ${aplicou} migration(s) aplicada(s).`,
    );
  } finally {
    cliente.release();
    await pool.end();
  }
}

main().catch(erro => {
  console.error('[migrate] falhou:', erro.message);
  process.exit(1);
});
