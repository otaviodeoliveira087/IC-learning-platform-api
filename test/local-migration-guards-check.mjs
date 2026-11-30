import 'dotenv/config';
import assert from 'node:assert/strict';
import pg from 'pg';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const url = new URL(process.env.DIRECT_URL || '');
if (process.env.NODE_ENV !== 'development' || url.hostname !== '127.0.0.1' || url.pathname !== '/otavio_dev') throw new Error('Local development database only');
const cases = [
 { name: 'role conflict', migration: '20261122221000_seed_lookup_tables', table: 'tiu_tipo_usuario', message: 'perfis incompat', setup: `CREATE TEMP TABLE tiu_tipo_usuario(tiu_id serial, tiu_nome text); CREATE TEMP TABLE tim_tipo_matarial(tim_id serial, tim_nome text); INSERT INTO tiu_tipo_usuario VALUES(1,'ALUNO');` },
 { name: 'material type conflict', migration: '20261122221000_seed_lookup_tables', table: 'tim_tipo_matarial', message: 'materiais incompat', setup: `CREATE TEMP TABLE tiu_tipo_usuario(tiu_id serial, tiu_nome text); CREATE TEMP TABLE tim_tipo_matarial(tim_id serial, tim_nome text); INSERT INTO tim_tipo_matarial VALUES(2,'Imagem');` },
 { name: 'duplicate enrollment', migration: '20261124225800_unique_enrollment', table: 'mac_matricula', message: 'duplicadas', setup: `CREATE TEMP TABLE mac_matricula(mac_id serial,usu_id integer,cur_id integer); INSERT INTO mac_matricula(usu_id,cur_id) VALUES(1,2),(1,2);` },
 { name: 'open legacy attempt', migration: '20261125010000_server_assessment_timer', table: 'ten_tentativa', message: 'abertas', setup: `CREATE TEMP TABLE ten_tentativa(ten_id serial,usu_id integer,ava_id integer,ten_concluida boolean); INSERT INTO ten_tentativa(usu_id,ava_id,ten_concluida) VALUES(1,1,false);` },
 { name: 'duplicate active review', migration: '20261126010000_unique_active_review', table: 'rev_revisao_avaliacao', message: 'duplicadas', setup: `CREATE TEMP TABLE rev_revisao_avaliacao(rev_id serial,ten_id integer,rev_status text); INSERT INTO rev_revisao_avaliacao(ten_id,rev_status) VALUES(1,'PENDENTE'),(1,'APROVADA');` },
];
const db = new pg.Client({connectionString:url.href});await db.connect();const evidence=[];
try {
 for(const scenario of cases) {
  await db.query('BEGIN');
  try {
   await db.query(scenario.setup);
   const relation=(await db.query('SELECT relnamespace=pg_my_temp_schema() AS temporary FROM pg_class WHERE oid=$1::regclass',[scenario.table])).rows[0];assert.equal(relation.temporary,true);
   const before=(await db.query(`SELECT * FROM pg_temp.${scenario.table}`)).rows;
   await db.query('SAVEPOINT migration_guard');
   let failure;
   try { await db.query(await readFile(`prisma/migrations/${scenario.migration}/migration.sql`,'utf8')); }
   catch(error) {failure=error;}
   assert(failure,scenario.name+' should stop');assert.equal(failure.code,'P0001');assert(failure.message.includes(scenario.message));
   await db.query('ROLLBACK TO SAVEPOINT migration_guard');
   assert.deepEqual((await db.query(`SELECT * FROM pg_temp.${scenario.table}`)).rows,before);
   evidence.push({name:scenario.name,stopped:true,rowsPreserved:before.length,sqlState:failure.code});
  } finally {await db.query('ROLLBACK');}
 }
} finally {await db.end();}
const outputDirectory = process.env.LOCAL_TEST_OUTPUT_DIR || join(tmpdir(), 'otavio-integration');
await mkdir(outputDirectory, { recursive: true });
await writeFile(join(outputDirectory, 'migration-guards.json'),JSON.stringify(evidence,null,2));
console.log('PostgreSQL migration guards: '+evidence.length+' conflict scenarios stopped; fixture rows preserved.');
