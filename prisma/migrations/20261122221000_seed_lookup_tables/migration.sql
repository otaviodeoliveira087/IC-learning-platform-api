-- Os IDs são usados diretamente pela API e pelo frontend. Nunca renomear
-- um tipo existente: isso poderia conceder acesso de ADMIN a outro perfil.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "tiu_tipo_usuario"
    WHERE ("tiu_id" IN (1, 2, 3) AND "tiu_nome" IS DISTINCT FROM
      CASE "tiu_id" WHEN 1 THEN 'ADMIN' WHEN 2 THEN 'PROFESSOR' ELSE 'ALUNO' END)
       OR ("tiu_nome" IN ('ADMIN', 'PROFESSOR', 'ALUNO') AND "tiu_id" IS DISTINCT FROM
      CASE "tiu_nome" WHEN 'ADMIN' THEN 1 WHEN 'PROFESSOR' THEN 2 ELSE 3 END)
  ) THEN
    RAISE EXCEPTION 'IDs ou nomes de perfis incompatíveis; revisar os dados antes de aplicar esta migração';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "tim_tipo_matarial"
    WHERE ("tim_id" IN (1, 2, 3) AND "tim_nome" IS DISTINCT FROM
      CASE "tim_id" WHEN 1 THEN 'Vídeo' WHEN 2 THEN 'PDF' ELSE 'Imagem' END)
       OR ("tim_nome" IN ('Vídeo', 'PDF', 'Imagem') AND "tim_id" IS DISTINCT FROM
      CASE "tim_nome" WHEN 'Vídeo' THEN 1 WHEN 'PDF' THEN 2 ELSE 3 END)
  ) THEN
    RAISE EXCEPTION 'IDs ou nomes de materiais incompatíveis; revisar os dados antes de aplicar esta migração';
  END IF;

  INSERT INTO "tiu_tipo_usuario" ("tiu_id", "tiu_nome") VALUES
    (1, 'ADMIN'), (2, 'PROFESSOR'), (3, 'ALUNO')
  ON CONFLICT ("tiu_id") DO NOTHING;

  INSERT INTO "tim_tipo_matarial" ("tim_id", "tim_nome") VALUES
    (1, 'Vídeo'), (2, 'PDF'), (3, 'Imagem')
  ON CONFLICT ("tim_id") DO NOTHING;
END $$;

SELECT setval(
  pg_get_serial_sequence('"tiu_tipo_usuario"', 'tiu_id'),
  (SELECT MAX("tiu_id") FROM "tiu_tipo_usuario")
);

SELECT setval(
  pg_get_serial_sequence('"tim_tipo_matarial"', 'tim_id'),
  (SELECT MAX("tim_id") FROM "tim_tipo_matarial")
);
