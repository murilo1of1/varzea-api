-- varzea-api · migration 003 — rodada da partida
--
-- Nulavel de proposito: partida avulsa, amistoso e tudo que ja existe no banco
-- continuam validos sem rodada. So o gerador de tabela preenche a coluna.

BEGIN;

ALTER TABLE partida
  ADD COLUMN rodada INT CHECK (rodada IS NULL OR rodada > 0);

CREATE INDEX idx_partida_rodada ON partida (id_campeonato, rodada);

COMMIT;
