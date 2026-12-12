-- Tentativas abertas no formato anterior não têm ordem e prazo confiáveis.
-- Interromper a implantação para decidir como tratá-las sem perder respostas.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "ten_tentativa" WHERE "ten_concluida" = false) THEN
    RAISE EXCEPTION 'Há tentativas de prova abertas; revisar antes de migrar o cronômetro';
  END IF;
END $$;

CREATE UNIQUE INDEX "ten_tentativa_aberta_usu_ava_key"
  ON "ten_tentativa"("usu_id", "ava_id")
  WHERE "ten_concluida" = false;

ALTER TABLE "ten_tentativa"
  ADD COLUMN "ten_questao_atual" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "ten_prazo_questao" TIMESTAMP(3);
