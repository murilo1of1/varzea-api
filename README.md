# varzea-api

Backend REST do [VárzeaApp](../varzea-app). Node + Express + Postgres, seguindo
o padrão do `desenvweb2026` (backend da referência da disciplina).

Projeto **separado** do app, como na referência: o repo mobile não versiona
backend. Ver [`PROPOSTA-BACKEND.md`](../PROPOSTA-BACKEND.md) para o desenho
completo e as decisões em aberto.

## Requisitos

- Node 22 (`node -v`)
- PostgreSQL 17 rodando em `127.0.0.1:5432`

Não precisa Docker — o Postgres local resolve. (A referência usa
`docker compose up -d db` só porque é ambiente de aula descartável.)

## Instalação

```bash
npm install
cp .env.example .env     # e ajuste PGPASSWORD e SECRET
npm run db:migrate
npm run db:seed
npm start
```

Gere um `SECRET` de verdade:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

A API sobe em `http://localhost:8080/varzea/api/v1` e imprime também a URL de
LAN, que é a que o celular usa.

## Scripts

| Script | O que faz |
|---|---|
| `npm start` | sobe a API |
| `npm run dev` | sobe com `--watch` (reinicia ao salvar) |
| `npm run db:migrate` | aplica `migrations/*.sql` pendentes · idempotente |
| `npm run db:seed` | cria o usuário organizador · idempotente |
| `npm run db:seed -- --exemplo` | adiciona campeonato de demonstração |
| `npm test` | teste de fumaça contra a API no ar |

O `db:migrate` registra o que já rodou na tabela `_migracao`, então rodar duas
vezes não repete nada.

## Testar do celular

As três peças na mesma Wi-Fi:

```
  Celular (Expo Go)                PC
  ─────────────────                ──────────────────────────────
  app  ──── bundle JS ────────────> Metro          :8081
       ──── fetch /varzea/api/v1 ─> varzea-api     :8080
                                         └──────> Postgres :5432
```

1. `HOST=0.0.0.0` no `.env` — com `127.0.0.1` a API só responde ao próprio PC,
   e o celular dá timeout (parece bug de código, não é).
2. Libere a porta no firewall do Windows, uma vez:

```powershell
New-NetFirewallRule -DisplayName "varzea-api 8080" -Direction Inbound `
  -LocalPort 8080 -Protocol TCP -Action Allow -Profile Private
```

3. Aponte o app para o IP de LAN que o `npm start` imprimiu.

Antes de culpar o código, chame o `/health` **do navegador do celular**. Se ele
responde, rede e firewall estão certos.

## Endpoints

Prefixo: `/varzea/api/v1`. Leitura é pública; escrita exige `Bearer` e só o
dono do campeonato altera o que é dele.

### Sessão

| Método | Rota | Auth |
|---|---|---|
| `GET` | `/health` | — |
| `POST` | `/rpc/login` | — |
| `GET` | `/rpc/me` | sim |
| `POST` | `/usuarios` | — |

### Campeonato

| Método | Rota | Auth |
|---|---|---|
| `GET` | `/campeonatos` | — |
| `GET` | `/campeonatos/:id` | — |
| `POST` | `/campeonatos` | sim |
| `PATCH` | `/campeonatos/:id` | dono |
| `DELETE` | `/campeonatos/:id` | dono |

Lista já traz `quantidade_equipes` e `quantidade_jogos` — subconsulta no banco,
não duas chamadas somadas no cliente.

### Equipe e jogador

| Método | Rota | Auth |
|---|---|---|
| `GET` | `/equipes?id_campeonato=1` | — |
| `GET` | `/equipes/:id` | — |
| `POST` · `PATCH` · `DELETE` | `/equipes` · `/equipes/:id` | dono |
| `GET` | `/jogadores?id_campeonato=1` ou `?id_equipe=3` | — |
| `GET` | `/jogadores/:id` | — |
| `POST` · `PATCH` · `DELETE` | `/jogadores` · `/jogadores/:id` | dono |

Jogador vem com os agregados da view (`gols`, `assistencias`, `amarelos`,
`vermelhos`, `jogos_no_gol`, `gols_sofridos`) — não existe coluna de contador.

### Partida e súmula

| Método | Rota | Auth |
|---|---|---|
| `GET` | `/partidas?id_campeonato=1&status=agendado` | — |
| `GET` | `/partidas/proxima?id_campeonato=1` | — |
| `GET` | `/partidas/:id` | — |
| `POST` · `PATCH` · `DELETE` | `/partidas` · `/partidas/:id` | dono |
| `POST` | `/campeonatos/:id/rodadas` | dono |
| `GET` | `/partidas/:id/sumula` | — |
| `PUT` | `/partidas/:id/sumula` | dono |
| `DELETE` | `/partidas/:id/sumula` | dono |

`POST /campeonatos/:id/rodadas` monta a tabela inteira de todos contra todos
(método do círculo), numerando as rodadas e espaçando as datas:

```jsonc
// POST /campeonatos/3/rodadas
{
  "data_inicio": "2026-03-07",
  "hora": "15:00",            // opcional, padrão 15:00
  "local": "Campo do Zé",     // opcional
  "dias_entre_rodadas": 7,    // opcional, padrão 7
  "turno_e_returno": true,    // opcional, padrão false
  "substituir": false         // troca a agenda atual
}
// 201 -> { "rodadas": 14, "partidas": 56 }
```

Recusa com `409` se houver súmula publicada (regerar apagaria resultado) e,
sem `substituir`, se já houver agenda. `PATCH /partidas/:id` corrige data,
horário e local a qualquer momento; trocar de equipe só enquanto a partida
está agendada, porque a súmula aponta para os jogadores dessas equipes.

`PUT` e não `POST` porque a súmula é recurso único da partida: reenviar
substitui. É isso que permite corrigir placar errado. `DELETE` despublica e
volta para `agendado`.

```jsonc
// PUT /partidas/7/sumula
{
  "placar_mandante": 2,
  "placar_visitante": 1,
  "goleiros": [12, 25],          // quem pegou jogo no gol
  "eventos": [
    { "id_jogador": 3,  "tipo": "gol",         "quantidade": 2 },
    { "id_jogador": 8,  "tipo": "assistencia", "quantidade": 1 },
    { "id_jogador": 19, "tipo": "amarelo",     "quantidade": 1 }
  ]
}
```

Valida numa transação: soma de gols por equipe não passa do placar, jogador
pertence a uma das duas equipes, goleiro escalado está cadastrado como goleiro.

### Classificação e estatística

| Método | Rota | Auth |
|---|---|---|
| `GET` | `/classificacao?id_campeonato=1` | — |
| `GET` | `/estatisticas/artilheiros?id_campeonato=1&limite=3` | — |
| `GET` | `/estatisticas/assistencias?id_campeonato=1&limite=3` | — |
| `GET` | `/estatisticas/destaques?id_campeonato=1` | — |
| `GET` | `/estatisticas/lideres?id_campeonato=1` | — |

`/lideres` devolve artilheiros, assistências, melhor defesa, pior ataque e pior
disciplina **numa resposta**. No app isso era 5 chamadas locais paralelas;
virar 5 round-trips HTTP seria piorar.

Melhor defesa só considera goleiro com `jogos_no_gol > 0` e ordena por média de
gols sofridos — sem esse filtro, goleiro recém-cadastrado tem 0 sofridos e
ganharia sempre (era o bug do app).

## Teste

```bash
npm start     # num terminal
npm test      # noutro
```

52 verificações: sessão, CRUD, permissão entre organizadores, validação de
súmula, correção de placar publicado, travas de exclusão e CASCADE. Cria um
campeonato próprio e apaga no fim — não encosta em dado existente, e rodar
várias vezes não acumula nada.

## Convenções

Herdadas do padrão do professor:

- recurso no **plural** (`/usuarios`), ação que não é substantivo em `/rpc/`
- filtro por query string (`?id_campeonato=1`)
- tabela no **singular**, chave `id_<tabela>`, campos snake_case em português
- corpo de erro **sempre** `{ message }` — é a chave que o
  [`api.js`](../varzea-app/src/services/api.js) do app lê para montar a
  mensagem na tela; mudar isso faz o app dizer "Erro HTTP 400" sem o motivo
- status: `200` `201` `204` `400` `401` `403` `404` `409` `5xx`

## Decisões de segurança

- Senha nunca é guardada nem logada: só o hash **bcrypt** (12 rodadas) vai para
  `usuario.senha_hash`.
- O log de requisição imprime método e URL, **nunca** o header `Authorization`
  — o token vale como senha enquanto não expira.
- Login inexistente e senha errada devolvem a **mesma** mensagem e o mesmo
  status. Dizer qual dos dois falhou entrega quais logins existem.
- `/rpc/me` confere o usuário **no banco**, não só a assinatura do token: conta
  apagada para de entrar na hora, sem esperar o token vencer.
- `SECRET` curto é rejeitado na subida, com mensagem — não na primeira falha
  de login.
- HTTP puro só vale em desenvolvimento. Em produção, HTTPS: sem TLS o token
  viaja em texto claro na rede.

## Estrutura

```
varzea-api/
├── migrations/
│   ├── 001_schema.sql       7 tabelas, 2 views, 2 enums
│   └── 002_views_*.sql      agregados como int, não string
├── scripts/
│   ├── migrate.js           aplica migrations pendentes
│   ├── seed.js              usuário organizador
│   └── testar-api.js        teste de fumaça (52 verificações)
└── src/
    ├── config.js            lê e valida o .env
    ├── db.js                pool do pg, consultar/umaLinha/emTransacao
    ├── erros.js             ErroHttp, tradução de erro do Postgres, handler
    ├── autenticacao.js      bcrypt, JWT, middleware exigirSessao
    ├── app.js               monta o Express
    ├── server.js            abre a porta
    ├── validacao.js         leitura de entrada e checagem de dono
    └── rotas/
        ├── sessao.js        /rpc/login, /rpc/me, /usuarios
        ├── campeonatos.js
        ├── equipes.js
        ├── jogadores.js
        ├── partidas.js      inclui a súmula (PUT/DELETE) e o gerador de tabela
        └── estatisticas.js  /classificacao, /estatisticas/*
```

Nenhuma rota abre conexão própria — tudo passa pelo pool de `db.js`. A súmula
vai depender de `emTransacao`: ou grava placar, eventos e goleiros juntos, ou
nada.

## Modelo de dados

Agregado é **derivado**, não guardado. Não existe tabela de classificação nem
coluna de contador de gols: `vw_classificacao` e `vw_estatistica_jogador`
calculam a partir de `partida` e `partida_evento`.

Isso é o oposto do que o app faz hoje, e é de propósito — ver a seção 3 da
[proposta](../PROPOSTA-BACKEND.md). Em resumo: dá para corrigir súmula
publicada, e gol sofrido vai só para o goleiro escalado naquela partida
(`partida_goleiro`), não para todo goleiro do elenco.
