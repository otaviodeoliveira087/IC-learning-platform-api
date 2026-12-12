// This helper only reads. Missing schema means unknown, never a zero count.
export async function auditQuestionBanks(client, columns) {
  const has = (table, ...names) => names.every(name => columns[table]?.includes(name));
  if (!has('ava_avaliacao', 'ava_id') || !has('que_questao', 'que_id', 'ava_id')) return null;
  const configured = has('ava_avaliacao', 'ava_questoes_por_tentativa');
  const bankQuery = `SELECT a.ava_id AS "assessmentId", COUNT(q.que_id)::integer AS "bankSize",
    ${configured ? 'a.ava_questoes_por_tentativa' : 'GREATEST(1, LEAST(5, COUNT(q.que_id)::integer))'} AS "questionsPerAttempt"
    FROM ava_avaliacao a LEFT JOIN que_questao q ON q.ava_id = a.ava_id
    GROUP BY a.ava_id${configured ? ', a.ava_questoes_por_tentativa' : ''}`;
  const assessments = (await client.query(bankQuery + ' ORDER BY a.ava_id')).rows.map(row => ({
    ...row,
    fullAttemptsAvailable: row.questionsPerAttempt > 0 ? Math.floor(row.bankSize / row.questionsPerAttempt) : 0,
    meetsTwoAttemptsMinimum: row.questionsPerAttempt > 0 && row.bankSize >= 2 * row.questionsPerAttempt,
  }));
  let studentAssessmentPairsLackingNextSet = null;
  if (has('ten_tentativa', 'ten_id', 'ava_id', 'usu_id', 'ten_concluida') && has('ten_questao', 'ten_id', 'que_id')) {
    const result = await client.query(`WITH banks AS (${bankQuery}), history AS (
      SELECT t.ava_id, t.usu_id, COUNT(DISTINCT q.que_id)::integer AS used
      FROM ten_tentativa t JOIN ten_questao tq ON tq.ten_id = t.ten_id
      JOIN que_questao q ON q.que_id = tq.que_id AND q.ava_id = t.ava_id
      GROUP BY t.ava_id, t.usu_id
    ), attempts AS (
      SELECT ava_id, usu_id, COUNT(*) FILTER (WHERE ten_concluida)::integer AS completed,
        COUNT(*) FILTER (WHERE NOT ten_concluida)::integer AS open
      FROM ten_tentativa GROUP BY ava_id, usu_id
    ) SELECT COUNT(*)::integer AS total FROM history h
      JOIN attempts t ON t.ava_id=h.ava_id AND t.usu_id=h.usu_id
      JOIN banks b ON b."assessmentId"=h.ava_id
      WHERE t.completed < 4 AND t.open=0 AND
        CASE WHEN t.completed < 2 THEN b."bankSize"-h.used ELSE b."bankSize" END < b."questionsPerAttempt"`);
    studentAssessmentPairsLackingNextSet = result.rows[0].total;
  }
  return { configurationPresent: configured, assessments, studentAssessmentPairsLackingNextSet };
}
