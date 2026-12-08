/**
 * Pool unico de conexao. Nenhuma rota abre conexao por conta propria.
 */
const { Pool } = require('pg');
const { banco } = require('./config');

const pool = new Pool({ ...banco, max: 10 });

pool.on('error', erro => {
  console.error('[db] erro em cliente idle:', erro.message);
});

/** Consulta simples. Devolve o array de linhas, que e o que as rotas querem. */
async function consultar(sql, valores = []) {
  const { rows } = await pool.query(sql, valores);
  return rows;
}

/** Primeira linha, ou null. */
async function umaLinha(sql, valores = []) {
  const linhas = await consultar(sql, valores);
  return linhas[0] ?? null;
}

/**
 * Roda a funcao dentro de uma transacao, com BEGIN/COMMIT/ROLLBACK.
 * A sumula depende disso: ou grava placar, eventos e goleiros juntos, ou nada.
 */
async function emTransacao(fn) {
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    const resultado = await fn(cliente);
    await cliente.query('COMMIT');
    return resultado;
  } catch (erro) {
    await cliente.query('ROLLBACK').catch(() => {});
    throw erro;
  } finally {
    cliente.release();
  }
}

module.exports = { pool, consultar, umaLinha, emTransacao };
