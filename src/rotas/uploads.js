/**
 * POST /uploads — recebe uma imagem e devolve a URL dela.
 *
 * Devolve caminho RELATIVO (`/uploads/abc.jpg`): o PC acessa por localhost e o
 * celular pelo IP da LAN, entao host no banco quebraria metade dos clientes.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const { Router } = require('express');
const multer = require('multer');

const { exigirSessao } = require('../autenticacao');
const { invalido } = require('../erros');

const PASTA = path.join(__dirname, '..', '..', 'uploads');
const LIMITE_BYTES = 5 * 1024 * 1024;

const EXTENSAO_POR_TIPO = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

fs.mkdirSync(PASTA, { recursive: true });

const armazenamento = multer.diskStorage({
  destination: (_req, _arquivo, pronto) => pronto(null, PASTA),
  filename: (_req, arquivo, pronto) => {
    // nome aleatorio: nome original pode conter ../ ou caractere que o
    // sistema de arquivos interpreta
    const aleatorio = crypto.randomBytes(16).toString('hex');
    pronto(null, `${aleatorio}${EXTENSAO_POR_TIPO[arquivo.mimetype] ?? '.bin'}`);
  },
});

const upload = multer({
  storage: armazenamento,
  limits: { fileSize: LIMITE_BYTES, files: 1 },
  fileFilter: (_req, arquivo, pronto) => {
    if (!EXTENSAO_POR_TIPO[arquivo.mimetype]) {
      // mensagem no formato que o tratarErros entende
      return pronto(invalido('Envie uma imagem JPEG, PNG ou WebP.'));
    }
    pronto(null, true);
  },
});

const rotas = Router();

rotas.post('/uploads', exigirSessao, (req, res, next) => {
  upload.single('arquivo')(req, res, erro => {
    if (erro) {
      if (erro.code === 'LIMIT_FILE_SIZE') {
        return next(invalido('Imagem grande demais: o limite e 5 MB.'));
      }
      if (erro.code === 'LIMIT_UNEXPECTED_FILE') {
        return next(invalido('Envie a imagem no campo "arquivo".'));
      }
      return next(erro);
    }

    if (!req.file) {
      return next(invalido('Nenhuma imagem recebida no campo "arquivo".'));
    }

    res.status(201).json({
      url: `/uploads/${req.file.filename}`,
      bytes: req.file.size,
      tipo: req.file.mimetype,
    });
  });
});

module.exports = { rotas, PASTA };
