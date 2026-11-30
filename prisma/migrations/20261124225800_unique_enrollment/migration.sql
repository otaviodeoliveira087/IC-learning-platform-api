-- Preservar dados existentes: duplicatas precisam ser analisadas antes de
-- criar a restrição, pois podem ter progresso e tentativas diferentes.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "mac_matricula"
    GROUP BY "usu_id", "cur_id"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Matrículas duplicadas para o mesmo usuário e curso; revisar antes de migrar';
  END IF;
END $$;

CREATE UNIQUE INDEX "mac_matricula_usu_id_cur_id_key"
ON "mac_matricula"("usu_id", "cur_id");
