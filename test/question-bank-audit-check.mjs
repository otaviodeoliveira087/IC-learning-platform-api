import 'dotenv/config';
import assert from 'node:assert/strict';
import pg from 'pg';
import { auditQuestionBanks } from '../scripts/question-bank-audit.mjs';

const url = new URL(process.env.DATABASE_URL);
assert.equal(process.env.NODE_ENV, 'development');
assert.equal(url.hostname, '127.0.0.1'); assert.equal(url.pathname, '/otavio_dev');
const client = new pg.Client({ connectionString: url.href });
await client.connect();
try {
  await client.query('BEGIN');
  // Temporary tables shadow the public tables; no user rows are modified.
  await client.query(`CREATE TEMP TABLE ava_avaliacao (ava_id int PRIMARY KEY, ava_questoes_por_tentativa int);
    CREATE TEMP TABLE que_questao (que_id int PRIMARY KEY, ava_id int);
    CREATE TEMP TABLE ten_tentativa (ten_id int, ava_id int, usu_id int, ten_concluida boolean);
    CREATE TEMP TABLE ten_questao (ten_id int, que_id int);
    INSERT INTO ava_avaliacao VALUES (1,5),(2,2),(3,1),(4,5);
    INSERT INTO que_questao SELECT i,1 FROM generate_series(1,20) i;
    INSERT INTO que_questao VALUES (21,2),(22,2),(23,3),(24,3),(25,3),(26,3);
    INSERT INTO ten_tentativa VALUES (1,2,7,true),(2,2,8,false);
    INSERT INTO ten_questao VALUES (1,21),(1,22),(2,21),(2,22);`);
  const columns = { ava_avaliacao: ['ava_id','ava_questoes_por_tentativa'],
    que_questao: ['que_id','ava_id'], ten_tentativa: ['ten_id','ava_id','usu_id','ten_concluida'],
    ten_questao: ['ten_id','que_id'] };
  const current = await auditQuestionBanks(client, columns);
  assert.equal(current.assessments[0].fullAttemptsAvailable,4);
  assert.equal(current.assessments[1].meetsTwoAttemptsMinimum,false);
  assert.equal(current.assessments[2].meetsTwoAttemptsMinimum,true);
  assert.equal(current.assessments[3].bankSize,0);
  assert.equal(current.studentAssessmentPairsLackingNextSet,1,'An open attempt must resume, not be counted as blocked');
  await client.query(`INSERT INTO ten_tentativa VALUES (6,2,9,true),(7,2,9,true);
    INSERT INTO ten_questao VALUES (6,21),(7,22)`);
  assert.equal((await auditQuestionBanks(client,columns)).studentAssessmentPairsLackingNextSet,1,'After two completed attempts, the full bank may be reused');
  await client.query('UPDATE ten_tentativa SET ten_concluida=true WHERE ten_id=2; INSERT INTO ten_tentativa VALUES (3,2,8,true),(4,2,8,true),(5,2,8,true)');
  assert.equal((await auditQuestionBanks(client,columns)).studentAssessmentPairsLackingNextSet,1,'Four finished attempts must not be counted as a missing fifth set');
  await client.query('ALTER TABLE ava_avaliacao DROP COLUMN ava_questoes_por_tentativa');
  const legacy = await auditQuestionBanks(client,{...columns,ava_avaliacao:['ava_id']});
  assert.equal(legacy.configurationPresent,false);
  assert.equal(legacy.assessments[1].questionsPerAttempt,2);
  const partial = await auditQuestionBanks(client,{ava_avaliacao:['ava_id'],que_questao:['que_id','ava_id']});
  assert.equal(partial.studentAssessmentPairsLackingNextSet,null);
  assert.equal(await auditQuestionBanks(client,{}),null);
  console.log('Read-only question-bank audit: current/legacy schema, empty banks, open attempts and attempt limit: OK');
} finally { await client.query('ROLLBACK').catch(()=>{}); await client.end(); }
