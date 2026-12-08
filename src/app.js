/**
 * Monta o Express. Separado do server.js para poder ser carregado em teste
 * sem abrir porta.
 */
const express = require('express');

const { prefixo } = require('./config');
const { consultar } = require('./db');
const { naoEncontrado, rota, tratarErros } = require('./erros');
const campeonatos = require('./rotas/campeonatos');
const equipes = require('./rotas/equipes');
const estatisticas = require('./rotas/estatisticas');
const jogadores = require('./rotas/jogadores');
const partidas = require('./rotas/partidas');
const sessao = require('./rotas/sessao');
const { rotas: uploads, PASTA: PASTA_UPLOADS } = require('./rotas/uploads');

const app = express();

app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

// Log de uma linha. Nunca logar o header Authorization: o token vale como senha.
app.use((req, _res, next) => {
  console.log(`${req.method} ${req.originalUrl}`);
  next();
});

const api = express.Router();

/**
 * Checagem de vida. E a primeira coisa a chamar do celular: se isso responde
 * pela LAN, rede e firewall estao certos, e qualquer falha seguinte e codigo.
 */
api.get(
  '/health',
  rota(async (_req, res) => {
    const [linha] = await consultar('SELECT now() AS agora');
    res.json({ ok: true, banco: 'conectado', agora: linha.agora });
  }),
);

api.use(sessao);
api.use(campeonatos);
api.use(equipes);
api.use(jogadores);
api.use(partidas);
api.use(estatisticas);
api.use(uploads);

app.use(prefixo, api);

/**
 * Serve as imagens enviadas. Fora do prefixo da API de proposito: e arquivo
 * estatico, nao recurso REST, e a URL guardada no banco fica curta.
 * `fallthrough: false` faz arquivo inexistente virar 404 aqui, em vez de
 * seguir e cair no handler de rota nao encontrada com mensagem errada.
 */
app.use(
  '/uploads',
  express.static(PASTA_UPLOADS, {
    fallthrough: false,
    index: false,
    maxAge: '7d',
    dotfiles: 'deny',
  }),
);

app.use((req, _res, next) => {
  next(naoEncontrado(`Rota ${req.method} ${req.originalUrl} nao existe.`));
});

app.use(tratarErros);

module.exports = app;
