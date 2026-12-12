-- Existing published courses stay published; new proposals explicitly start false.
ALTER TABLE "cur_curso" ADD COLUMN "cur_publicado" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "ava_avaliacao" ADD COLUMN "ava_questoes_por_tentativa" INTEGER NOT NULL DEFAULT 5;
-- Preserve the size of legacy quizzes, including banks smaller than five.
UPDATE "ava_avaliacao" a SET "ava_questoes_por_tentativa" =
  GREATEST(1, LEAST(5, (SELECT COUNT(*)::integer FROM "que_questao" q WHERE q.ava_id = a.ava_id)));
ALTER TABLE "ava_avaliacao" ADD CONSTRAINT "ava_question_count_range"
  CHECK ("ava_questoes_por_tentativa" BETWEEN 1 AND 100);
