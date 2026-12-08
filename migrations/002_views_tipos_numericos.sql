-- varzea-api · migration 002 — agregados como int, nao como string
--
-- Motivo: COUNT() e SUM() no Postgres devolvem bigint/numeric, e o driver `pg`
-- entrega esses tipos como STRING em JavaScript (bigint nao cabe em Number
-- com seguranca, entao o driver nao arrisca converter).
--
-- Sem cast explicito, a API devolveria {"pontos":"3","gols":"2"} e o app
-- faria concatenacao em vez de soma: "2" + 1 = "21". Nenhum numero de
-- campeonato chega perto do limite de int, entao ::int e seguro aqui.

BEGIN;

DROP VIEW IF EXISTS vw_classificacao;
DROP VIEW IF EXISTS vw_estatistica_jogador;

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
  COUNT(l.id_equipe)::int                                          AS jogos,
  (COUNT(*) FILTER (WHERE l.gols_pro >  l.gols_contra))::int        AS vitorias,
  (COUNT(*) FILTER (WHERE l.gols_pro =  l.gols_contra))::int        AS empates,
  (COUNT(*) FILTER (WHERE l.gols_pro <  l.gols_contra))::int        AS derrotas,
  COALESCE(SUM(l.gols_pro), 0)::int                                 AS gols_pro,
  COALESCE(SUM(l.gols_contra), 0)::int                              AS gols_contra,
  COALESCE(SUM(l.gols_pro) - SUM(l.gols_contra), 0)::int            AS saldo,
  (COUNT(*) FILTER (WHERE l.gols_pro >  l.gols_contra) * 3
    + COUNT(*) FILTER (WHERE l.gols_pro = l.gols_contra))::int      AS pontos
FROM equipe e
LEFT JOIN lado l ON l.id_equipe = e.id_equipe
GROUP BY e.id_campeonato, e.id_equipe, e.nome, e.escudo_url;

CREATE VIEW vw_estatistica_jogador AS
SELECT
  j.id_jogador, j.nome, j.foto_url, j.goleiro,
  e.id_equipe, e.nome AS equipe_nome, e.id_campeonato,
  COALESCE(SUM(ev.quantidade) FILTER (WHERE ev.tipo = 'gol'),         0)::int AS gols,
  COALESCE(SUM(ev.quantidade) FILTER (WHERE ev.tipo = 'assistencia'), 0)::int AS assistencias,
  COALESCE(SUM(ev.quantidade) FILTER (WHERE ev.tipo = 'amarelo'),     0)::int AS amarelos,
  COALESCE(SUM(ev.quantidade) FILTER (WHERE ev.tipo = 'vermelho'),    0)::int AS vermelhos,
  (SELECT COUNT(*)
     FROM partida_goleiro g
     JOIN partida p ON p.id_partida = g.id_partida
    WHERE g.id_jogador = j.id_jogador
      AND p.status = 'finalizado')::int                                      AS jogos_no_gol,
  (SELECT COALESCE(SUM(CASE WHEN p.id_equipe_mandante = j.id_equipe
                            THEN p.placar_visitante ELSE p.placar_mandante END), 0)
     FROM partida_goleiro g
     JOIN partida p ON p.id_partida = g.id_partida
    WHERE g.id_jogador = j.id_jogador
      AND p.status = 'finalizado')::int                                      AS gols_sofridos
FROM jogador j
JOIN equipe e ON e.id_equipe = j.id_equipe
LEFT JOIN partida_evento ev ON ev.id_jogador = j.id_jogador
GROUP BY j.id_jogador, j.nome, j.foto_url, j.goleiro,
         e.id_equipe, e.nome, e.id_campeonato;

COMMIT;
