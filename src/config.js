/**
 * Carrega e valida o ambiente. Falhar aqui, na subida, e melhor do que
 * descobrir que falta SECRET no primeiro login.
 */
require('dotenv').config();

function obrigatorio(chave) {
  const valor = process.env[chave];
  if (!valor) {
    throw new Error(
      `Variavel de ambiente ${chave} nao definida. Copie .env.example para .env.`,
    );
  }
  return valor;
}

const SECRET = obrigatorio('SECRET');

if (SECRET.length < 32) {
  throw new Error('SECRET curto demais: use ao menos 32 caracteres aleatorios.');
}

module.exports = {
  banco: {
    host: process.env.PGHOST || '127.0.0.1',
    port: Number(process.env.PGPORT || 5432),
    database: obrigatorio('PGDATABASE'),
    user: obrigatorio('PGUSER'),
    password: obrigatorio('PGPASSWORD'),
  },
  porta: Number(process.env.PORT || 8080),
  host: process.env.HOST || '0.0.0.0',
  prefixo: '/varzea/api/v1',
  jwt: {
    secret: SECRET,
    expiraEm: process.env.TOKEN_EXPIRA || '7d',
  },
  seed: {
    login: process.env.SEED_LOGIN || 'organizador@varzea.com',
    senha: process.env.SEED_SENHA || 'varzea2026',
    nome: process.env.SEED_NOME || 'Organizador',
  },
};
