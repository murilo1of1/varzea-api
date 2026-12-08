/**
 * Leitura e conferencia de entrada, e a checagem de dono.
 *
 * As travas de formato moram no banco (CHECK, UNIQUE, FK). Aqui so se garante
 * que o valor chega no tipo certo e com mensagem boa — erro de constraint
 * vira mensagem generica, e "Informe o nome do campeonato" ajuda mais.
 */
const { invalido, naoEncontrado, semPermissao } = require('./erros');

const texto = v => String(v ?? '').trim();

/** Texto obrigatorio, com limites. */
function exigirTexto(valor, rotulo, { min = 1, max = 120 } = {}) {
  const t = texto(valor);
  if (!t) throw invalido(`Informe ${rotulo}.`);
  if (t.length < min) {
    throw invalido(`${rotulo} precisa ter pelo menos ${min} caracteres.`);
  }
  if (t.length > max) {
    throw invalido(`${rotulo} pode ter no maximo ${max} caracteres.`);
  }
  return t;
}

/** Texto que pode vir vazio: devolve null em vez de ''. */
function textoOpcional(valor, { max = 200 } = {}) {
  const t = texto(valor);
  if (!t) return null;
  if (t.length > max) throw invalido(`Texto longo demais (maximo ${max}).`);
  return t;
}

/** Inteiro obrigatorio dentro de faixa. */
function exigirInteiro(valor, rotulo, { min, max } = {}) {
  const t = texto(valor);
  if (!t) throw invalido(`Informe ${rotulo}.`);
  const n = Number(t);
  if (!Number.isInteger(n)) throw invalido(`${rotulo} deve ser um numero inteiro.`);
  if (min !== undefined && n < min) throw invalido(`${rotulo} nao pode ser menor que ${min}.`);
  if (max !== undefined && n > max) throw invalido(`${rotulo} nao pode passar de ${max}.`);
  return n;
}

function inteiroOpcional(valor, rotulo, faixa) {
  if (valor === undefined || valor === null || texto(valor) === '') return null;
  return exigirInteiro(valor, rotulo, faixa);
}

/** Id de rota ou query. Rejeita "abc" antes de chegar no banco. */
function exigirId(valor, rotulo = 'o identificador') {
  const n = Number(texto(valor));
  if (!Number.isInteger(n) || n < 1) throw invalido(`${rotulo} invalido.`);
  return n;
}

function booleano(valor, padrao = false) {
  if (valor === undefined || valor === null) return padrao;
  if (typeof valor === 'boolean') return valor;
  const t = texto(valor).toLowerCase();
  if (['1', 'true', 'sim'].includes(t)) return true;
  if (['0', 'false', 'nao'].includes(t)) return false;
  return padrao;
}

/** Aceita DD/MM/AAAA (o que o app manda) e ISO, devolve ISO para o banco. */
function exigirData(valor) {
  const t = texto(valor);
  if (!t) throw invalido('Informe a data.');

  const br = t.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  const iso = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!br && !iso) throw invalido('Use a data no formato DD/MM/AAAA.');

  const [ano, mes, dia] = br
    ? [Number(br[3]), Number(br[2]), Number(br[1])]
    : [Number(iso[1]), Number(iso[2]), Number(iso[3])];

  // Date valida o calendario de verdade (31/02 nao passa)
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  if (d.getUTCFullYear() !== ano || d.getUTCMonth() !== mes - 1 || d.getUTCDate() !== dia) {
    throw invalido('Data inexistente no calendario.');
  }
  return `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

/** HH:MM em 24h. */
function exigirHora(valor) {
  const t = texto(valor);
  if (!t) throw invalido('Informe o horario.');
  const m = t.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) throw invalido('Use o horario no formato HH:MM.');
  const [h, min] = [Number(m[1]), Number(m[2])];
  if (h > 23) throw invalido('Hora invalida.');
  if (min > 59) throw invalido('Minuto invalido.');
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

/**
 * Carrega o campeonato e confere que pertence ao usuario da sessao.
 * Toda escrita passa por aqui: leitura e publica, escrita e do dono.
 *
 * `cliente` so e passado quando a checagem precisa rodar dentro de uma
 * transacao ja aberta (a sumula faz isso); fora dela usa o pool.
 */
async function exigirCampeonatoDoUsuario(idCampeonato, idUsuario, cliente = null) {
  const executor = cliente ?? require('./db').pool;
  const { rows } = await executor.query(
    `SELECT id_campeonato, nome, finalizado, id_usuario_dono
       FROM campeonato WHERE id_campeonato = $1`,
    [idCampeonato],
  );
  const campeonato = rows[0];
  if (!campeonato) throw naoEncontrado('Campeonato nao encontrado.');
  if (campeonato.id_usuario_dono !== idUsuario) {
    throw semPermissao('Esse campeonato e de outro organizador.');
  }
  return campeonato;
}

/**
 * Carrega a equipe e confere que o campeonato dela e do usuario da sessao.
 * Equipe nao tem dono proprio: o dono e o do campeonato.
 */
async function exigirEquipeDoUsuario(idEquipe, idUsuario, cliente = null) {
  const executor = cliente ?? require('./db').pool;
  const { rows } = await executor.query(
    'SELECT id_equipe, id_campeonato, nome FROM equipe WHERE id_equipe = $1',
    [idEquipe],
  );
  const equipe = rows[0];
  if (!equipe) throw naoEncontrado('Equipe nao encontrada.');
  await exigirCampeonatoDoUsuario(equipe.id_campeonato, idUsuario, cliente);
  return equipe;
}

module.exports = {
  texto,
  exigirTexto,
  textoOpcional,
  exigirInteiro,
  inteiroOpcional,
  exigirId,
  booleano,
  exigirData,
  exigirHora,
  exigirCampeonatoDoUsuario,
  exigirEquipeDoUsuario,
};
