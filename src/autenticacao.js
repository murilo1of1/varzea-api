/**
 * Senha e token.
 *
 * A senha nunca e guardada, nem logada, nem devolvida: so o hash bcrypt vai
 * para a coluna senha_hash. O token e assinado com SECRET do .env — o mesmo
 * detalhe que o README da referencia manda conferir quando o app toma 401.
 */
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const { jwt: cfgJwt } = require('./config');
const { naoAutenticado, rota } = require('./erros');
const { umaLinha } = require('./db');

const RODADAS = 12;

function gerarHash(senha) {
  return bcrypt.hash(senha, RODADAS);
}

function conferirSenha(senha, hash) {
  return bcrypt.compare(senha, hash);
}

function assinarToken(usuario) {
  return jwt.sign({ sub: usuario.id_usuario }, cfgJwt.secret, {
    expiresIn: cfgJwt.expiraEm,
  });
}

function lerToken(cabecalho) {
  if (!cabecalho || !cabecalho.startsWith('Bearer ')) return null;
  const token = cabecalho.slice('Bearer '.length).trim();
  if (!token) return null;
  try {
    return jwt.verify(token, cfgJwt.secret);
  } catch {
    return null; // expirado, assinatura errada ou lixo: tudo vira 401
  }
}

/**
 * Exige sessao valida e carrega o usuario em req.usuario.
 *
 * Confere no banco, nao so no token: usuario apagado nao continua entrando
 * ate o token vencer.
 */
const exigirSessao = rota(async (req, _res, next) => {
  const carga = lerToken(req.get('authorization'));
  if (!carga) throw naoAutenticado();

  const usuario = await umaLinha(
    'SELECT id_usuario, nome, login FROM usuario WHERE id_usuario = $1',
    [carga.sub],
  );
  if (!usuario) throw naoAutenticado();

  req.usuario = usuario;
  next();
});

module.exports = {
  gerarHash,
  conferirSenha,
  assinarToken,
  lerToken,
  exigirSessao,
};
