-- varzea-api · migration 001 — schema inicial
--
-- Convenção do padrão desenvweb2026: tabela no singular, chave id_<tabela>,
-- campos snake_case em português.
--
-- "equipe" em vez de "time" porque TIME é palavra-chave de tipo no SQL e
-- conviveria mal com partida.hora TIME na mesma migration.

BEGIN;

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

CREATE TABLE equipe (
  id_equipe     SERIAL PRIMARY KEY,
  id_campeonato INT NOT NULL REFERENCES campeonato(id_campeonato) ON DELETE CASCADE,
  nome          TEXT NOT NULL,
  tecnico       TEXT,
  escudo_url    TEXT,
  UNIQUE (id_campeonato, nome)
);

CREATE TABLE jogador (
  id_jogador SERIAL PRIMARY KEY,
  id_equipe  INT NOT NULL REFERENCES equipe(id_equipe) ON DELETE CASCADE,
  nome       TEXT NOT NULL,
  numero     INT NOT NULL CHECK (numero BETWEEN 1 AND 99),
  idade      INT CHECK (idade BETWEEN 1 AND 120),
  goleiro    BOOLEAN NOT NULL DEFAULT false,
  foto_url   TEXT,
  UNIQUE (id_equipe, numero)
);

CREATE TYPE status_partida AS ENUM ('agendado', 'finalizado');

CREATE TABLE partida (
  id_partida          SERIAL PRIMARY KEY,
  id_campeonato       INT NOT NULL REFERENCES campeonato(id_campeonato) ON DELETE CASCADE,
  id_equipe_mandante  INT NOT NULL REFERENCES equipe(id_equipe),
  id_equipe_visitante INT NOT NULL REFERENCES equipe(id_equipe),
  data                DATE NOT NULL,
  hora                TIME NOT NULL,
  local               TEXT,
  latitude            NUMERIC(10,7),
  longitude           NUMERIC(10,7),
  placar_mandante     INT CHECK (placar_mandante >= 0),
  placar_visitante    INT CHECK (placar_visitante >= 0),
  status              status_partida NOT NULL DEFAULT 'agendado',
  CHECK (id_equipe_mandante <> id_equipe_visitante),
  -- placar só existe em partida finalizada, e aí é obrigatório
  CHECK (
    (status = 'agendado'   AND placar_mandante IS NULL AND placar_visitante IS NULL)
    OR
    (status = 'finalizado' AND placar_mandante IS NOT NULL AND placar_visitante IS NOT NULL)
  )
);

CREATE TYPE tipo_evento AS ENUM ('gol', 'assistencia', 'amarelo', 'vermelho');

-- a verdade da súmula: evento, não contador
CREATE TABLE partida_evento (
  id_evento  SERIAL PRIMARY KEY,
  id_partida INT NOT NULL REFERENCES partida(id_partida) ON DELETE CASCADE,
  id_jogador INT NOT NULL REFERENCES jogador(id_jogador) ON DELETE CASCADE,
  tipo       tipo_evento NOT NULL,
  quantidade INT NOT NULL DEFAULT 1 CHECK (quantidade > 0),
  UNIQUE (id_partida, id_jogador, tipo)
);

-- quem efetivamente pegou jogo no gol
CREATE TABLE partida_goleiro (
  id_partida INT NOT NULL REFERENCES partida(id_partida) ON DELETE CASCADE,
  id_jogador INT NOT NULL REFERENCES jogador(id_jogador) ON DELETE CASCADE,
  PRIMARY KEY (id_partida, id_jogador)
);

CREATE INDEX idx_equipe_campeonato   ON equipe (id_campeonato);
CREATE INDEX idx_jogador_equipe      ON jogador (id_equipe);
CREATE INDEX idx_partida_campeonato  ON partida (id_campeonato, status);
CREATE INDEX idx_evento_partida      ON partida_evento (id_partida);
CREATE INDEX idx_evento_jogador      ON partida_evento (id_jogador);

-- ---------------------------------------------------------------------------
-- agregados derivados
-- ---------------------------------------------------------------------------

CREATE VIEW vw_classificacao AS
WITH lado AS (
  SELECT id_campeonato, id_equipe_mandante AS id_equipe,
         placar_mandante AS gols_pro, placar_visitante AS gols_contra
    FROM partida WHERE status = 'finalizado'
  UNION ALL
  SELECT id_campeonato, id_equipe_visitante AS id_equipe,
         placar_visitante AS gols_pro, placar_mandante AS gols_contra
    FROM partida WHERE status = 'finalizado'
)
SELECT
  e.id_campeonato,
  e.id_equipe,
  e.nome,
  e.escudo_url,
  COUNT(l.id_equipe)                                          AS jogos,
  COUNT(*) FILTER (WHERE l.gols_pro >  l.gols_contra)          AS vitorias,
  COUNT(*) FILTER (WHERE l.gols_pro =  l.gols_contra)          AS empates,
  COUNT(*) FILTER (WHERE l.gols_pro <  l.gols_contra)          AS derrotas,
  COALESCE(SUM(l.gols_pro), 0)                                 AS gols_pro,
  COALESCE(SUM(l.gols_contra), 0)                              AS gols_contra,
  COALESCE(SUM(l.gols_pro) - SUM(l.gols_contra), 0)            AS saldo,
  COUNT(*) FILTER (WHERE l.gols_pro >  l.gols_contra) * 3
    + COUNT(*) FILTER (WHERE l.gols_pro = l.gols_contra)       AS pontos
FROM equipe e
LEFT JOIN lado l ON l.id_equipe = e.id_equipe
GROUP BY e.id_campeonato, e.id_equipe, e.nome, e.escudo_url;

CREATE VIEW vw_estatistica_jogador AS
SELECT
  j.id_jogador, j.nome, j.foto_url, j.goleiro,
  e.id_equipe, e.nome AS equipe_nome, e.id_campeonato,
  COALESCE(SUM(ev.quantidade) FILTER (WHERE ev.tipo = 'gol'),         0) AS gols,
  COALESCE(SUM(ev.quantidade) FILTER (WHERE ev.tipo = 'assistencia'), 0) AS assistencias,
  COALESCE(SUM(ev.quantidade) FILTER (WHERE ev.tipo = 'amarelo'),     0) AS amarelos,
  COALESCE(SUM(ev.quantidade) FILTER (WHERE ev.tipo = 'vermelho'),    0) AS vermelhos,
  (SELECT COUNT(*)
     FROM partida_goleiro g
     JOIN partida p ON p.id_partida = g.id_partida
    WHERE g.id_jogador = j.id_jogador
      AND p.status = 'finalizado')                                      AS jogos_no_gol,
  (SELECT COALESCE(SUM(CASE WHEN p.id_equipe_mandante = j.id_equipe
                            THEN p.placar_visitante ELSE p.placar_mandante END), 0)
     FROM partida_goleiro g
     JOIN partida p ON p.id_partida = g.id_partida
    WHERE g.id_jogador = j.id_jogador
      AND p.status = 'finalizado')                                      AS gols_sofridos
FROM jogador j
JOIN equipe e ON e.id_equipe = j.id_equipe
LEFT JOIN partida_evento ev ON ev.id_jogador = j.id_jogador
GROUP BY j.id_jogador, j.nome, j.foto_url, j.goleiro,
         e.id_equipe, e.nome, e.id_campeonato;

COMMIT;
