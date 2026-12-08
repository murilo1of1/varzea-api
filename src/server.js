/**
 * Sobe a API.
 *
 * Escuta em HOST (0.0.0.0 por padrao) e nao em 127.0.0.1: e isso que permite
 * o celular alcancar pela LAN. Com 127.0.0.1 o app no aparelho da timeout, que
 * parece bug de codigo e nao e.
 */
const os = require('os');

const app = require('./app');
const { host, porta, prefixo } = require('./config');
const { pool } = require('./db');

/** IPs v4 da maquina, para imprimir a URL que o celular deve usar. */
function ipsDaRede() {
  return Object.entries(os.networkInterfaces())
    .flatMap(([nome, enderecos]) =>
      (enderecos || [])
        .filter(e => e.family === 'IPv4' && !e.internal)
        .map(e => `${nome}: http://${e.address}:${porta}${prefixo}`),
    );
}

async function subir() {
  // falha cedo e com mensagem clara se o Postgres nao estiver de pe
  try {
    await pool.query('SELECT 1');
  } catch (erro) {
    console.error('[fatal] nao conectou no Postgres:', erro.message);
    console.error('        confira o servico e as variaveis PG* do .env');
    process.exit(1);
  }

  const servidor = app.listen(porta, host, () => {
    console.log(`varzea-api ouvindo em ${host}:${porta}`);
    console.log(`local:    http://localhost:${porta}${prefixo}`);
    for (const linha of ipsDaRede()) {
      console.log(`LAN       ${linha}`);
    }
    console.log('(no celular use a URL de LAN; emulador Android usa 10.0.2.2)');
  });

  const encerrar = sinal => async () => {
    console.log(`\n${sinal}: encerrando...`);
    servidor.close(async () => {
      await pool.end().catch(() => {});
      process.exit(0);
    });
  };

  process.on('SIGINT', encerrar('SIGINT'));
  process.on('SIGTERM', encerrar('SIGTERM'));
}

subir();
