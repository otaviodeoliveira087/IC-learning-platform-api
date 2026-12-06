import 'dotenv/config';
import pg from 'pg';
import { readdir } from 'node:fs/promises';
import { auditQuestionBanks } from './question-bank-audit.mjs';

const connectionString = process.env.DIRECT_URL;
if (!connectionString || connectionString.includes('[YOUR-PASSWORD]')) {
  console.error('Defina DIRECT_URL para o banco confirmado antes de executar a auditoria.');
  process.exitCode = 1;
} else {
  const client = new pg.Client({
    connectionString,
    connectionTimeoutMillis: 10000,
    query_timeout: 10000,
  });
  let connected = false;
  let transactionOpen = false;

  try {
    await client.connect();
    connected = true;
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    transactionOpen = true;

    const tables = [
      '_prisma_migrations', 'tiu_tipo_usuario', 'tim_tipo_matarial',
      'usu_usuario', 'cur_curso', 'mod_modulo', 'mat_material',
      'mac_matricula', 'pro_progresso', 'ava_avaliacao', 'ten_tentativa',
      'rev_revisao_avaliacao',
      'que_questao', 'ten_questao',
    ];
    const present = {};
    for (const table of tables) {
      const result = await client.query('SELECT to_regclass($1) IS NOT NULL AS present',
        [`public."${table}"`]);
      present[table] = result.rows[0].present;
    }

    const columnsResult = await client.query(
      `SELECT table_name, column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = ANY($1::text[])
       ORDER BY table_name, ordinal_position`,
      [tables],
    );
    const columns = Object.fromEntries(tables.map(table => [table, []]));
    for (const row of columnsResult.rows) columns[row.table_name].push(row.column_name);

    const counts = {};
    for (const table of tables.filter(name => name !== '_prisma_migrations' && present[name])) {
      const result = await client.query(`SELECT COUNT(*)::text AS total FROM "public"."${table}"`);
      counts[table] = Number(result.rows[0].total);
    }

    const readRows = async (table, sql) => present[table]
      ? (await client.query(sql)).rows : [];
    const roles = await readRows('tiu_tipo_usuario',
      'SELECT "tiu_id", "tiu_nome" FROM "tiu_tipo_usuario" ORDER BY "tiu_id"');
    const materialTypes = await readRows('tim_tipo_matarial',
      'SELECT "tim_id", "tim_nome" FROM "tim_tipo_matarial" ORDER BY "tim_id"');
    const expectedRoles = new Map([[1, 'ADMIN'], [2, 'PROFESSOR'], [3, 'ALUNO']]);
    const expectedMaterials = new Map([[1, 'Vídeo'], [2, 'PDF'], [3, 'Imagem']]);
    const conflicts = (rows, idKey, nameKey, expected) => rows.filter(row =>
      (expected.has(row[idKey]) && expected.get(row[idKey]) !== row[nameKey]) ||
      [...expected].some(([id, name]) => row[nameKey] === name && row[idKey] !== id));
    const missing = (rows, idKey, nameKey, expected) => [...expected]
      .filter(([id, name]) => !rows.some(row => row[idKey] === id && row[nameKey] === name))
      .map(([id, name]) => ({ id, name }));

    const duplicateGroups = async (table, groupBy) => {
      if (!present[table]) return null;
      const result = await client.query(
        `SELECT COUNT(*)::text AS total FROM (
           SELECT 1 FROM "public"."${table}"
           GROUP BY ${groupBy} HAVING COUNT(*) > 1
         ) duplicates`);
      return Number(result.rows[0].total);
    };
    const duplicateEmails = await duplicateGroups('usu_usuario', '"usu_email"');
    const duplicateEnrollments = await duplicateGroups('mac_matricula', '"usu_id", "cur_id"');
    const duplicateModuleAssessments = columns.ava_avaliacao.includes('mod_id')
      ? await duplicateGroups('ava_avaliacao', '"mod_id"') : null;
    const openAttempts = columns.ten_tentativa.includes('ten_concluida')
      ? Number((await client.query(
        'SELECT COUNT(*)::text AS total FROM "ten_tentativa" WHERE "ten_concluida" = false'
      )).rows[0].total) : null;
    const duplicateActiveReviews = columns.rev_revisao_avaliacao.includes('rev_status')
      && columns.rev_revisao_avaliacao.includes('ten_id')
      ? Number((await client.query(
        `SELECT COUNT(*)::text AS total FROM (
           SELECT 1 FROM "rev_revisao_avaliacao"
           WHERE "rev_status" IN ('PENDENTE', 'APROVADA')
           GROUP BY "ten_id" HAVING COUNT(*) > 1
         ) duplicates`
      )).rows[0].total) : null;

    const legacyProgress = present.pro_progresso && present.mat_material
      && present.mod_modulo && present.mac_matricula
      && columns.pro_progresso.includes('usu_id')
      && !columns.pro_progresso.includes('mac_id')
      ? (await client.query(`
        SELECT COUNT(*)::text AS total,
          COUNT(*) FILTER (WHERE enrollment_count = 0)::text AS "withoutEnrollment",
          COUNT(*) FILTER (WHERE enrollment_count > 1)::text AS "ambiguousEnrollment"
        FROM (
          SELECT p."pro_id", COUNT(e."mac_id") AS enrollment_count
          FROM "pro_progresso" p
          LEFT JOIN "mat_material" material ON material."mat_id" = p."mat_id"
          LEFT JOIN "mod_modulo" m ON m."mod_id" = material."mod_id"
          LEFT JOIN "mac_matricula" e
            ON e."usu_id" = p."usu_id" AND e."cur_id" = m."cur_id"
          GROUP BY p."pro_id"
        ) mapping
      `)).rows[0] : null;
    const legacyAssessments = present.ava_avaliacao && present.mod_modulo
      && columns.ava_avaliacao.includes('cur_id')
      && !columns.ava_avaliacao.includes('mod_id')
      ? (await client.query(`
        SELECT COUNT(*)::text AS total,
          COUNT(*) FILTER (WHERE module_count = 0)::text AS "withoutModule",
          COUNT(*) FILTER (WHERE module_count > 1)::text AS "ambiguousModule"
        FROM (
          SELECT a."ava_id", COUNT(m."mod_id") AS module_count
          FROM "ava_avaliacao" a
          LEFT JOIN "mod_modulo" m ON m."cur_id" = a."cur_id"
          GROUP BY a."ava_id"
        ) mapping
      `)).rows[0] : null;
    const duplicateLegacyProgress = legacyProgress
      ? await duplicateGroups('pro_progresso', '"usu_id", "mat_id"') : null;
    const duplicateLegacyAssessments = legacyAssessments
      ? await duplicateGroups('ava_avaliacao', '"cur_id"') : null;

    const applied = present._prisma_migrations
      ? (await client.query(
        `SELECT migration_name, finished_at, rolled_back_at
         FROM "_prisma_migrations" ORDER BY started_at`)).rows : [];
    const migrationDirs = await readdir(new URL('../prisma/migrations/', import.meta.url),
      { withFileTypes: true });
    const localMigrations = migrationDirs.filter(item => item.isDirectory())
      .map(item => item.name).sort();
    const finished = new Set(applied.filter(row => row.finished_at && !row.rolled_back_at)
      .map(row => row.migration_name));

    const activeAdmins = present.usu_usuario &&
      columns.usu_usuario.includes('usu_status') && columns.usu_usuario.includes('tiu_id')
      ? Number((await client.query(
        `SELECT COUNT(*)::text AS total FROM "usu_usuario"
         WHERE "tiu_id" = 1 AND "usu_status" = 'ATIVO'`)).rows[0].total)
      : null;

    const database = (await client.query('SELECT current_database() AS name')).rows[0].name;
    console.log(JSON.stringify({
      database,
      tables: present,
      counts,
      columns,
      roles,
      materialTypes,
      conflicts: {
        roles: conflicts(roles, 'tiu_id', 'tiu_nome', expectedRoles),
        materials: conflicts(materialTypes, 'tim_id', 'tim_nome', expectedMaterials),
      },
      missing: {
        roles: missing(roles, 'tiu_id', 'tiu_nome', expectedRoles),
        materials: missing(materialTypes, 'tim_id', 'tim_nome', expectedMaterials),
      },
      activeAdmins,
      openAttempts,
      questionBanks: await auditQuestionBanks(client, columns),
      duplicateGroups: {
        emails: duplicateEmails,
        enrollments: duplicateEnrollments,
        assessmentsPerModule: duplicateModuleAssessments,
        activeReviewsPerAttempt: duplicateActiveReviews,
      },
      legacyDataMapping: {
        progress: legacyProgress ? {
          ...Object.fromEntries(Object.entries(legacyProgress)
            .map(([key, value]) => [key, Number(value)])),
          duplicateUserMaterialPairs: duplicateLegacyProgress,
        } : null,
        assessments: legacyAssessments ? {
          ...Object.fromEntries(Object.entries(legacyAssessments)
            .map(([key, value]) => [key, Number(value)])),
          coursesWithMultipleAssessments: duplicateLegacyAssessments,
        } : null,
      },
      migrations: {
        applied: [...finished].sort(),
        unfinished: applied.filter(row => !row.finished_at && !row.rolled_back_at)
          .map(row => row.migration_name),
        rolledBack: applied.filter(row => row.rolled_back_at)
          .map(row => row.migration_name),
        remoteOnly: [...finished].filter(name => !localMigrations.includes(name)).sort(),
        pendingLocal: localMigrations.filter(name => !finished.has(name)),
      },
    }, null, 2));
  } catch (error) {
    const code = typeof error?.code === 'string' ? error.code : 'sem código';
    console.error(`Auditoria não concluída (${code}). Confira o endereço, as credenciais e o estado do banco.`);
    process.exitCode = 1;
  } finally {
    if (transactionOpen) await client.query('ROLLBACK').catch(() => {});
    if (connected) await client.end().catch(() => {});
  }
}
