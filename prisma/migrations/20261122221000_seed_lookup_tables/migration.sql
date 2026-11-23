-- Os IDs são usados diretamente pela API e pelo frontend.
INSERT INTO "tiu_tipo_usuario" ("tiu_id", "tiu_nome") VALUES
  (1, 'ADMIN'),
  (2, 'PROFESSOR'),
  (3, 'ALUNO')
ON CONFLICT ("tiu_id") DO UPDATE SET "tiu_nome" = EXCLUDED."tiu_nome";

INSERT INTO "tim_tipo_matarial" ("tim_id", "tim_nome") VALUES
  (1, 'Vídeo'),
  (2, 'PDF'),
  (3, 'Imagem')
ON CONFLICT ("tim_id") DO UPDATE SET "tim_nome" = EXCLUDED."tim_nome";

SELECT setval(
  pg_get_serial_sequence('"tiu_tipo_usuario"', 'tiu_id'),
  (SELECT MAX("tiu_id") FROM "tiu_tipo_usuario")
);

SELECT setval(
  pg_get_serial_sequence('"tim_tipo_matarial"', 'tim_id'),
  (SELECT MAX("tim_id") FROM "tim_tipo_matarial")
);
