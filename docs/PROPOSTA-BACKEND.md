# Proposta — backend REST do VárzeaApp (`varzea-api`)

Proposta aprovada e implementada — o quadro de fases na seção 7 diz o que
ficou pronto e como foi verificado.

Segue o padrão do `desenvweb2026` (backend da referência do professor), extraído
de `referencia-desenvmobile/MeuAppExpo/README.md` e dos serviços em
`MeuAppExpo/src/services/`.

---

## 1. Testar do celular enquanto desenvolve

Sim, funciona como qualquer projeto web. Três peças na mesma rede Wi-Fi:

```
  Celular (Expo Go)                PC
  ─────────────────                ──────────────────────────────
  app  ──── bundle JS ────────────> Metro          :8081
       ──── fetch /varzea/api/v1 ─> varzea-api     :8080
                                         │
                                         └─> Postgres :5432 (docker)
```

A API precisa escutar em `0.0.0.0`, não em `127.0.0.1` — senão só responde
para o próprio PC:

```js
app.listen(8080, '0.0.0.0');
```

E o app precisa saber o IP da máquina. O `config.js` atual já tem a estrutura,
só falta a entrada do dispositivo físico:

```js
export const API_BASE_URL = Platform.select({
  android: 'http://10.0.2.2:8080',   // emulador Android
  ios: 'http://localhost:8080',      // simulador iOS
  default: 'http://localhost:8080',
});
```

Para celular de verdade vira `http://192.168.14.152:8080` (IP atual desta
máquina, em `Ethernet 2`). Como ele muda conforme a rede, vale ler de variável
de ambiente via `expo-constants` em vez de deixar fixo no código.

### Dois detalhes que custam tempo se pegarem de surpresa

**Firewall do Windows.** Por padrão ele bloqueia conexão de entrada na 8080.
O sintoma é cruel: `localhost:8080` responde no PC, mas o celular dá timeout —
parece bug de código. Libere uma vez:

```powershell
New-NetFirewallRule -DisplayName "varzea-api 8080" -Direction Inbound `
  -LocalPort 8080 -Protocol TCP -Action Allow -Profile Private
```

**HTTP puro.** Só vale em desenvolvimento. Sem TLS o token JWT viaja em texto
claro na rede — qualquer um no mesmo Wi-Fi lê. Em produção, HTTPS obrigatório.

---

## 2. Stack

Espelhando o `desenvweb2026`:

| Peça | Escolha | Por quê |
|---|---|---|
| Runtime | Node 22 | mesmo `.nvmrc` do app, mesma versão do backend do professor |
| HTTP | Express | o que o padrão usa; sem camada extra de abstração |
| Banco | **Postgres 17.5 local** | já instalado e rodando na máquina; dispensa o `docker compose` que o professor usa |
| Driver | `pg` + SQL puro | o padrão usa `npm run db:migrate` / `db:seed`, não ORM |
| Auth | JWT assinado com `SECRET` do `.env` | igual à referência, que debuga 401 conferindo o `SECRET` |
| Senha | `argon2` (ou `bcrypt`) | nunca texto puro, nunca hash reversível |
| Porta | 8080 | mesma do padrão |
| Prefixo | `/varzea/api/v1` | já é o que está no `config.js` do app |

Scripts, iguais aos do padrão:

```json
{
  "start":      "node src/server.js",
  "dev":        "node --watch src/server.js",
  "db:migrate": "node scripts/migrate.js",
  "db:seed":    "node scripts/seed.js"
}
```

Repositório **separado**, irmão do app — é como o professor organiza
(`desenvweb2026` ao lado de `MeuAppExpo`):

```
projetos/
├── dev-mobile/
│   ├── varzea-app/              o app Expo (existe)
│   └── referencia-desenvmobile/ referência do professor (existe)
└── varzea-api/                  o backend (a criar)
```

---

## 3. A mudança de arquitetura que eu recomendo

Esta é a parte mais importante da proposta, e é onde eu sugiro **divergir** do
que o app faz hoje.

### Como está hoje

Os números vivem como **contadores mutáveis** espalhados:

- `jogador.gols`, `.assistencias`, `.amarelos`, `.vermelhos`, `.golsSofridos`
- a tabela de `classificacao` guarda `pontos`, `jogos`, `vitorias`, `golsPro`…

Publicar súmula **incrementa** cada um desses campos. O estado é derivado, mas
guardado como se fosse fato primário.

Isso produz problemas estruturais, não acidentais:

1. **Não dá pra corrigir erro de digitação.** Publicou 3x1 em vez de 1x3? Os
   contadores já somaram. Por isso o código hoje bloqueia excluir partida
   finalizada, excluir jogador com estatística e excluir equipe com histórico —
   três travas que existem só porque o dado não é recalculável.
2. **Os contadores derivam da verdade.** Qualquer bug de soma corrompe o número
   de forma permanente e silenciosa. É exatamente a causa do bug que achei: todo
   jogador com `posicao === 'Goleiro'` do time leva o placar adversário inteiro,
   então time com dois goleiros no elenco infla o ranking de defesa para sempre.
3. **Não existe histórico.** Não há como saber em que partida o jogador fez cada
   gol — só o total acumulado.

### Como eu proponho

**Evento é a verdade. Agregado é consulta.**

Grava-se o que aconteceu na partida; artilharia, assistências, cartões e
classificação saem de `SELECT`. Em SQL isso é barato e não duplica estado.

Ganhos concretos:

- Corrigir ou apagar súmula passa a ser trivial — apaga os eventos e pronto
- As três travas de exclusão deixam de ser necessárias
- `melhorDefesa()` ganha filtro de jogos disputados de graça (`HAVING`)
- Gol sofrido vai para **quem foi escalado no gol naquela partida**, não para
  todo goleiro do elenco — o bug desaparece por construção
- Nasce histórico por partida sem esforço extra

O app quase não sente: os serviços já são `async` e já devolvem o formato que as
telas esperam. Muda o que está atrás deles.

---

## 4. Modelo de dados

Convenções do padrão do professor: tabela no **singular**, chave `id_<tabela>`,
campos em **snake_case** e em **português** (como `id_postagem`, `id_usuario`).

```sql
CREATE TABLE usuario (
  id_usuario   SERIAL PRIMARY KEY,
  nome         TEXT NOT NULL,
  login        TEXT NOT NULL UNIQUE,
  senha_hash   TEXT NOT NULL,
  criado_em    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE campeonato (
  id_campeonato   SERIAL PRIMARY KEY,
  nome            TEXT NOT NULL,
  logo_url        TEXT,
  id_usuario_dono INT NOT NULL REFERENCES usuario(id_usuario),
  finalizado      BOOLEAN NOT NULL DEFAULT false,
  criado_em       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id_usuario_dono, nome)
);

CREATE TABLE time (
  id_time       SERIAL PRIMARY KEY,
  id_campeonato INT NOT NULL REFERENCES campeonato(id_campeonato) ON DELETE CASCADE,
  nome          TEXT NOT NULL,
  tecnico       TEXT,
  escudo_url    TEXT,
  UNIQUE (id_campeonato, nome)
);

CREATE TABLE jogador (
  id_jogador SERIAL PRIMARY KEY,
  id_time    INT NOT NULL REFERENCES time(id_time) ON DELETE CASCADE,
  nome       TEXT NOT NULL,
  numero     INT NOT NULL CHECK (numero BETWEEN 1 AND 99),
  idade      INT CHECK (idade BETWEEN 1 AND 120),
  goleiro    BOOLEAN NOT NULL DEFAULT false,
  foto_url   TEXT,
  UNIQUE (id_time, numero)        -- a trava de camisa repetida vira do banco
);

CREATE TYPE status_partida AS ENUM ('agendado', 'finalizado');

CREATE TABLE partida (
  id_partida         SERIAL PRIMARY KEY,
  id_campeonato      INT NOT NULL REFERENCES campeonato(id_campeonato) ON DELETE CASCADE,
  id_time_mandante   INT NOT NULL REFERENCES time(id_time),
  id_time_visitante  INT NOT NULL REFERENCES time(id_time),
  data               DATE NOT NULL,
  hora               TIME NOT NULL,
  local              TEXT,
  latitude           NUMERIC(10,7),
  longitude          NUMERIC(10,7),
  placar_mandante    INT CHECK (placar_mandante >= 0),
  placar_visitante   INT CHECK (placar_visitante >= 0),
  status             status_partida NOT NULL DEFAULT 'agendado',
  CHECK (id_time_mandante <> id_time_visitante)
);

CREATE TYPE tipo_evento AS ENUM ('gol', 'assistencia', 'amarelo', 'vermelho');

-- a verdade da súmula
CREATE TABLE partida_evento (
  id_evento  SERIAL PRIMARY KEY,
  id_partida INT NOT NULL REFERENCES partida(id_partida) ON DELETE CASCADE,
  id_jogador INT NOT NULL REFERENCES jogador(id_jogador),
  tipo       tipo_evento NOT NULL,
  quantidade INT NOT NULL DEFAULT 1 CHECK (quantidade > 0),
  UNIQUE (id_partida, id_jogador, tipo)
);

-- quem pegou gol: resolve o bug do goleiro duplicado
CREATE TABLE partida_goleiro (
  id_partida INT NOT NULL REFERENCES partida(id_partida) ON DELETE CASCADE,
  id_jogador INT NOT NULL REFERENCES jogador(id_jogador),
  PRIMARY KEY (id_partida, id_jogador)
);
```

> **Sobre o nome `time`.** Em Postgres `TIME` é palavra-chave *não reservada*,
> então `CREATE TABLE time` é legal e funciona sem aspas. Mas conviver com
> `partida.hora TIME` na mesma migration dá leitura ruim, e ferramenta externa
> às vezes engasga. Alternativa: chamar de `equipe` / `id_equipe` — que aliás é
> o termo que a própria interface do app usa (`AdminEquipesScreen`,
> `FormEquipe`), embora a camada de serviço diga `time`. Mantive `time` aqui
> para ficar colado ao vocabulário do código atual; é a decisão nº 7 lá no fim.

Note que `classificacao` **não existe como tabela**. É uma view:

```sql
CREATE VIEW vw_classificacao AS
WITH lado AS (
  SELECT id_campeonato, id_time_mandante  AS id_time,
         placar_mandante AS gols_pro, placar_visitante AS gols_contra
    FROM partida WHERE status = 'finalizado'
  UNION ALL
  SELECT id_campeonato, id_time_visitante AS id_time,
         placar_visitante AS gols_pro, placar_mandante AS gols_contra
    FROM partida WHERE status = 'finalizado'
)
SELECT
  t.id_campeonato,
  t.id_time,
  t.nome,
  t.escudo_url,
  COUNT(l.id_time)                                            AS jogos,
  COUNT(*) FILTER (WHERE l.gols_pro >  l.gols_contra)          AS vitorias,
  COUNT(*) FILTER (WHERE l.gols_pro =  l.gols_contra)          AS empates,
  COUNT(*) FILTER (WHERE l.gols_pro <  l.gols_contra)          AS derrotas,
  COALESCE(SUM(l.gols_pro), 0)                                 AS gols_pro,
  COALESCE(SUM(l.gols_contra), 0)                              AS gols_contra,
  COALESCE(SUM(l.gols_pro) - SUM(l.gols_contra), 0)            AS saldo,
  COUNT(*) FILTER (WHERE l.gols_pro >  l.gols_contra) * 3
    + COUNT(*) FILTER (WHERE l.gols_pro = l.gols_contra)       AS pontos
FROM time t
LEFT JOIN lado l ON l.id_time = t.id_time
GROUP BY t.id_campeonato, t.id_time, t.nome, t.escudo_url;
```

E a estatística por jogador:

```sql
CREATE VIEW vw_estatistica_jogador AS
SELECT
  j.id_jogador, j.nome, j.foto_url, j.goleiro,
  t.id_time, t.nome AS time_nome, t.id_campeonato,
  COALESCE(SUM(e.quantidade) FILTER (WHERE e.tipo = 'gol'),         0) AS gols,
  COALESCE(SUM(e.quantidade) FILTER (WHERE e.tipo = 'assistencia'), 0) AS assistencias,
  COALESCE(SUM(e.quantidade) FILTER (WHERE e.tipo = 'amarelo'),     0) AS amarelos,
  COALESCE(SUM(e.quantidade) FILTER (WHERE e.tipo = 'vermelho'),    0) AS vermelhos,
  (SELECT COUNT(*)
     FROM partida_goleiro g
     JOIN partida p ON p.id_partida = g.id_partida
    WHERE g.id_jogador = j.id_jogador
      AND p.status = 'finalizado')                                    AS jogos_no_gol,
  (SELECT COALESCE(SUM(CASE WHEN p.id_time_mandante = j.id_time
                            THEN p.placar_visitante ELSE p.placar_mandante END), 0)
     FROM partida_goleiro g
     JOIN partida p ON p.id_partida = g.id_partida
    WHERE g.id_jogador = j.id_jogador
      AND p.status = 'finalizado')                                    AS gols_sofridos
FROM jogador j
JOIN time t ON t.id_time = j.id_time
LEFT JOIN partida_evento e ON e.id_jogador = j.id_jogador
GROUP BY j.id_jogador, j.nome, j.foto_url, j.goleiro,
         t.id_time, t.nome, t.id_campeonato;
```

Com isso, "melhor defesa" fica honesto — só entra quem realmente pegou jogo:

```sql
SELECT * FROM vw_estatistica_jogador
WHERE id_campeonato = $1 AND jogos_no_gol > 0
ORDER BY gols_sofridos::numeric / jogos_no_gol ASC
LIMIT 1;
```

---

## 5. Contrato de endpoints

Convenções lidas da referência: recurso no **plural**, filtro por **query
string**, ação que não é substantivo vira `/rpc/`.

### Sessão

| Método | Rota | Corpo / retorno |
|---|---|---|
| `POST` | `/rpc/login` | `{login, senha}` → `{id_usuario, nome, login, token}` |
| `GET` | `/rpc/me` | → `{id_usuario, nome, login}` · valida o token |
| `POST` | `/usuarios` | `{nome, login, senha}` → igual ao login · `409` se já existe |

### Campeonato

| Método | Rota |
|---|---|
| `GET` | `/campeonatos` — lista com `quantidade_equipes` e `quantidade_jogos` |
| `POST` | `/campeonatos` — `{nome, logo_url}` |
| `PATCH` | `/campeonatos/:id` — renomear, marcar `finalizado` |
| `DELETE` | `/campeonatos/:id` — cascata apaga times, jogadores e partidas |

### Time e jogador

| Método | Rota |
|---|---|
| `GET` | `/times?id_campeonato=1` |
| `POST` | `/times` — `{id_campeonato, nome, tecnico, escudo_url}` |
| `PATCH` · `DELETE` | `/times/:id` |
| `GET` | `/jogadores?id_campeonato=1` · `?id_time=3` |
| `POST` | `/jogadores` — `{id_time, nome, numero, idade, goleiro, foto_url}` |
| `PATCH` · `DELETE` | `/jogadores/:id` |

### Partida e súmula

| Método | Rota |
|---|---|
| `GET` | `/partidas?id_campeonato=1&status=agendado` |
| `GET` | `/partidas/:id` |
| `POST` | `/partidas` |
| `PATCH` · `DELETE` | `/partidas/:id` |
| `GET` | `/partidas/:id/sumula` — placar + eventos + goleiros |
| `PUT` | `/partidas/:id/sumula` — publica **ou corrige** (idempotente) |
| `DELETE` | `/partidas/:id/sumula` — despublica, volta a `agendado` |

`PUT` em vez de `POST` é deliberado: a súmula é um recurso único da partida, e
reenviar substitui. É isso que torna a correção possível.

```jsonc
// PUT /partidas/7/sumula
{
  "placar_mandante": 2,
  "placar_visitante": 1,
  "goleiros": [12, 25],
  "eventos": [
    { "id_jogador": 3,  "tipo": "gol",         "quantidade": 2 },
    { "id_jogador": 8,  "tipo": "assistencia", "quantidade": 1 },
    { "id_jogador": 19, "tipo": "amarelo",     "quantidade": 1 }
  ]
}
```

O servidor valida numa transação: soma de gols por time não passa do placar,
jogador pertence a um dos dois times, goleiro escalado é goleiro de um dos dois
times. Erro → `400` com `{message}`, que o `apiRequest` já sabe exibir.

### Tabela e estatística

| Método | Rota |
|---|---|
| `GET` | `/classificacao?id_campeonato=1` |
| `GET` | `/estatisticas/artilheiros?id_campeonato=1&limite=3` |
| `GET` | `/estatisticas/assistencias?id_campeonato=1&limite=3` |
| `GET` | `/estatisticas/lideres?id_campeonato=1` — artilheiro, defesa, ataque, disciplina |

### Status HTTP

Os mesmos que o `api.js` do app já traduz para português — não precisa tocar no
cliente: `200`, `201`, `204`, `400`, `401`, `403`, `404`, `409`, `5xx`.

---

## 6. Imagens: o ponto que precisa decisão

Hoje escudo e foto de jogador vêm da câmera ou galeria e são guardados como
**URI local do aparelho** (`file:///data/user/0/...`). Isso funciona porque o
dado nunca sai do celular.

Com servidor, **quebra na hora**: esse caminho não existe em outro aparelho nem
no servidor. É o único lugar onde a migração não é só trocar a origem do dado.

Três saídas, da mais simples à mais correta:

| Opção | Como | Custo |
|---|---|---|
| **A** · base64 na coluna | manda a imagem embutida no JSON | simples, mas incha o banco e as respostas; ruim acima de ~100 KB |
| **B** · upload em disco | `POST /uploads` multipart → devolve `{url}`; servidor serve `/uploads/arquivo.jpg` estático | pouco código, resolve de verdade, é o que eu recomendo |
| **C** · S3 / Cloudinary | upload direto do app para serviço externo | melhor em produção, dependência e conta a mais |

Recomendo **B** para começar — `multer` + pasta `uploads/` + `express.static`.
Migrar para C depois só muda de onde vem a URL.

---

## 7. Fases

Cada fase deixa o app funcionando. Nada de big bang.

> **Fase 0 já está feita e validada** (07/12/2026). O schema foi aplicado num
> Postgres 17.5 local — não precisou de Docker. Versão autoritativa do SQL:
> [`varzea-api/migrations/001_schema.sql`](varzea-api/migrations/001_schema.sql),
> que é a que rodou. O DDL da seção 4 abaixo ficou como explicação do raciocínio
> e usa `time`; a migration real usa `equipe` (decisão nº 7, resolvida).
>
> Validado empiricamente com cenário de dois goleiros no elenco: gol sofrido vai
> só para quem foi escalado, "melhor defesa" ignora quem não pegou jogo, e
> corrigir súmula publicada recalcula a classificação inteira. Os dois bugs do
> app morrem por construção.

| Fase | Entrega | Status |
|---|---|---|
| **0** | Postgres, migrations, seeds | feita — Postgres 17.5 local, sem Docker |
| **1** | `usuario`, `/rpc/login`, `/rpc/me`, JWT, hash de senha | feita |
| **2** | Leitura: `GET` de campeonatos, equipes, jogadores, partidas, classificação, estatísticas | feita |
| **3** | Escrita: `POST` / `PATCH` / `DELETE` dos recursos | feita |
| **4** | Súmula: `PUT` e `DELETE`, views de agregação | feita |
| **5** | Upload de imagem | feita — `POST /uploads`, caminho relativo |
| **6** | Limpeza do modo local | feita — removido, ver abaixo |

Verificação, em 07/12/2026, com a API no ar:

| O quê | Resultado |
|---|---|
| `varzea-api/scripts/testar-api.js` | 52 de 52 |
| `varzea-app/scripts/verificar-contrato.js` | 29 de 29 |
| Compilação do app com o preset do Expo | 96 de 96 arquivos |
| Bundle Android pelo Metro | HTTP 200, ~14 MB |

Falta só o que depende de aparelho na mão: abrir no Expo Go e percorrer as telas.

### O que aconteceu com o modo local

A proposta sugeria manter a flag `USAR_DADOS_LOCAIS` viva até a fase 5, como
rede de segurança. **Não foi o caminho escolhido**: a orientação foi não deixar
nada mockado além do estritamente necessário, e as fases saíram juntas, então a
flag nunca teve utilidade. O que foi removido:

- `src/services/mock/dados.js` — apagado;
- as coleções que viviam no `AsyncStorage` — `limparDadosLegados()` apaga uma
  vez, no start, o que ficou no aparelho de quem já usava a versão anterior;
- `validarGols` / `validarAssistencias` — validavam campo de formulário que
  deixou de existir.

Continua local **só o que é do aparelho, não do campeonato**: preferência de
aviso, foto do organizador, último campo marcado no GPS e qual campeonato está
selecionado. Nada disso é dado do campeonato, e nenhum é mock.

Se um dia o app precisar funcionar na beira do campo sem sinal, a conversa é
cache offline e sincronização — outro projeto, e agora com um servidor de
verdade para sincronizar contra.

---

## 8. O que muda no app

Pouco, e só em `src/services/`:

| Arquivo | Mudança |
|---|---|
| `config.js` | URL via variável de ambiente; flag passa a valer de verdade |
| `api.js` | **nada** — já está pronto e correto |
| `auth.js` | `login` vira `POST /rpc/login`; `sessaoAtiva` vira `GET /rpc/me` |
| `campeonato.js` | perde a lógica de escopo e migração; vira `?id_campeonato=` |
| `time.js` · `jogador.js` · `partida.js` · `estatistica.js` | viram casca sobre `apiRequest` |
| `mock/dados.js` | deixa de ser seed do app e vira seed do **banco** (`db:seed`) |
| `storage.js` | fica — token, perfil e preferências continuam locais |
| telas, componentes, navegação, tema | **nenhuma mudança** |

As travas de exclusão em `jogador.js`, `time.js` e `partida.js` podem cair: com
agregado derivado, apagar não corrompe mais nada.

Vale conferir dois pontos de contrato na virada: o app hoje usa `id` em string
(`j1`, `p2`, `campeonato-municipal`) e o banco devolve `SERIAL` inteiro; e os
nomes de campo viram snake_case. Decidir se a tradução acontece no serviço do
app ou se o backend já devolve no formato que a tela espera — eu faria no
serviço, para manter o backend fiel à convenção do professor.

---

## 9. Decisões que preciso de vocês

| # | Pergunta | Minha sugestão |
|---|---|---|
| 1 | Vários organizadores com login próprio, ou um só compartilhado? | vários — `usuario` + `campeonato.id_usuario_dono`; leitura pública, escrita só do dono |
| 2 | Torcedor precisa de login pra ver? | não — `GET` liberado, `POST`/`PATCH`/`DELETE` com token |
| 3 | Imagens: A, B ou C da seção 6? | **B** (upload em disco) |
| 4 | Agregado derivado por view, ou manter contador como hoje? | **view** — é o coração desta proposta |
| 5 | Manter o modo local durante a migração? | sim, até a fase 5 |
| 6 | A API vai ser hospedada em algum lugar, ou só roda na LAN? | muda a resposta da 5 — e se for hospedar, HTTPS deixa de ser opcional |
| 7 | ~~Tabela `time` ou `equipe`?~~ | **resolvida: `equipe`** — já aplicado na migration |
