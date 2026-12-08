/**
 * Sessao: POST /rpc/login, GET /rpc/me, POST /usuarios
 *
 * Mesmas rotas e mesmo shape de resposta do desenvweb2026, para o auth.js do
 * app poder trocar os seeds locais por fetch sem mudar nada nas telas.
 */
const { Router } = require('express');

const { consultar, umaLinha } = require('../db');
const {
  assinarToken,
  conferirSenha,
  exigirSessao,
  gerarHash,
} = require('../autenticacao');
const { conflito, invalido, naoAutenticado, rota } = require('../erros');

const rotas = Router();

const texto = v => String(v ?? '').trim();

/** Mesmo shape que o app espera: id_usuario, nome, login, token. */
function sessaoDe(usuario) {
  return {
    id_usuario: usuario.id_usuario,
    nome: usuario.nome,
    login: usuario.login,
    token: assinarToken(usuario),
  };
}

rotas.post(
  '/rpc/login',
  rota(async (req, res) => {
    const login = texto(req.body?.login).toLowerCase();
    const senha = String(req.body?.senha ?? '');

    if (!login || !senha) {
      throw invalido('Informe login e senha.');
    }

    const usuario = await umaLinha(
      'SELECT id_usuario, nome, login, senha_hash FROM usuario WHERE lower(login) = $1',
      [login],
    );

    // mensagem identica para login inexistente e senha errada, de proposito:
    // dizer qual dos dois falhou entrega quais logins existem
    const senhaConfere = usuario && (await conferirSenha(senha, usuario.senha_hash));
    if (!senhaConfere) {
      throw naoAutenticado('Usuario ou senha invalidos.');
    }

    res.json(sessaoDe(usuario));
  }),
);

rotas.get(
  '/rpc/me',
  exigirSessao,
  rota(async (req, res) => {
    res.json(req.usuario);
  }),
);

rotas.post(
  '/usuarios',
  rota(async (req, res) => {
    const nome = texto(req.body?.nome);
    const login = texto(req.body?.login).toLowerCase();
    const senha = String(req.body?.senha ?? '');

    if (!nome) throw invalido('Informe o nome.');
    if (nome.length < 2) throw invalido('O nome precisa ter pelo menos 2 caracteres.');
    if (!login) throw invalido('Informe o login.');
    if (senha.length < 4) throw invalido('A senha precisa ter pelo menos 4 caracteres.');

    const jaExiste = await umaLinha(
      'SELECT 1 FROM usuario WHERE lower(login) = $1',
      [login],
    );
    if (jaExiste) throw conflito('Esse login ja esta cadastrado.');

    const [usuario] = await consultar(
      `INSERT INTO usuario (nome, login, senha_hash)
            VALUES ($1, $2, $3)
         RETURNING id_usuario, nome, login`,
      [nome, login, await gerarHash(senha)],
    );

    res.status(201).json(sessaoDe(usuario));
  }),
);

module.exports = rotas;
