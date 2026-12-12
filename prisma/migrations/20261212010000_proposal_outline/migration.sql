-- Campos opcionais preservam propostas e cursos existentes, sem inventar dados.
ALTER TABLE "cur_curso" ADD COLUMN "cur_carga_horaria" DOUBLE PRECISION,
  ADD COLUMN "cur_modulos_propostos" JSONB;
ALTER TABLE "cur_curso" ADD CONSTRAINT "cur_carga_horaria_range"
  CHECK ("cur_carga_horaria" IS NULL OR "cur_carga_horaria" BETWEEN 0.25 AND 10000);
