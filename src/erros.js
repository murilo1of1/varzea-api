/**
 * Erro e resposta de erro.
 *
 * O formato do corpo e `{ message }` de proposito: o `api.js` do app le
 * exatamente `data.message` para montar a mensagem na tela. Mudar a chave
 * aqui faz o app mostrar "Erro HTTP 400" em vez do motivo real.
 */
class ErroHttp extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'ErroHttp';
    this.status = status;
  }
}

const erroHttp = (status, mensagem) => new ErroHttp(status, mensagem);

/** Atalhos para os status que o app ja sabe traduzir. */
const invalido = m => erroHttp(400, m);
const naoAutenticado = (m = 'Sessao expirada. Faca login novamente.') => erroHttp(401, m);
const semPermissao = (m = 'Voce nao tem permissao para isso.') => erroHttp(403, m);
const naoEncontrado = m => erroHttp(404, m);
const conflito = m => erroHttp(409, m);

/**
 * Traduz violacao de constraint do Postgres para status HTTP.
 * As travas moram no banco; aqui so viram mensagem.
 */
function dePostgres(erro) {
  switch (erro.code) {
    case '23505': // unique_violation
      return conflito('Esse registro ja existe.');
    case '23503': // foreign_key_violation
      return invalido('Registro relacionado nao existe.');
    case '23514': // check_violation
      return invalido('Dado fora do formato aceito.');
    case '22P02': // invalid_text_representation
      return invalido('Valor em formato invalido.');
    default:
      return null;
  }
}

/** Middleware final do Express. Precisa dos 4 argumentos para ser reconhecido. */
// eslint-disable-next-line no-unused-vars
function tratarErros(erro, req, res, next) {
  const traduzido = erro instanceof ErroHttp ? erro : dePostgres(erro);

  if (traduzido) {
    return res.status(traduzido.status).json({ message: traduzido.message });
  }

  /**
   * Erro de middleware que ja sabe o proprio status — o caso real e o
   * `express.json()` com corpo malformado, que lanca SyntaxError com
   * status 400. Sem isto viraria 500, e o app diria "Erro no servidor"
   * para um problema que e do cliente.
   */
  const status = erro.status ?? erro.statusCode;
  if (Number.isInteger(status) && status >= 400 && status < 500) {
    const corpoInvalido = erro.type === 'entity.parse.failed';
    return res.status(status).json({
      message: corpoInvalido ? 'Corpo da requisicao nao e JSON valido.' : 'Pedido invalido.',
    });
  }

  // nao previsto: loga inteiro no servidor, devolve generico para o cliente
  console.error('[erro]', req.method, req.originalUrl, erro);
  return res.status(500).json({ message: 'Erro no servidor. Tente mais tarde.' });
}

/** Embrulha rota async para que throw chegue no tratarErros sem try/catch solto. */
const rota = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

module.exports = {
  ErroHttp,
  erroHttp,
  invalido,
  naoAutenticado,
  semPermissao,
  naoEncontrado,
  conflito,
  tratarErros,
  rota,
};
