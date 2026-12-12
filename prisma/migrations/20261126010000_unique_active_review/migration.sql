-- Duas solicitações pendentes ou aprovadas da mesma tentativa exigem
-- análise antes da migração; solicitações rejeitadas ficam preservadas.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "rev_revisao_avaliacao"
    WHERE "rev_status" IN ('PENDENTE', 'APROVADA')
    GROUP BY "ten_id"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Revisões pendentes ou aprovadas duplicadas para a mesma tentativa; revisar antes de migrar';
  END IF;
END $$;

CREATE UNIQUE INDEX "rev_revisao_avaliacao_ten_id_ativa_key"
ON "rev_revisao_avaliacao"("ten_id")
WHERE "rev_status" IN ('PENDENTE', 'APROVADA');
