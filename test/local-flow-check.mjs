import 'dotenv/config';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
const base = process.env.LOCAL_TEST_API_URL || 'http://127.0.0.1:3000';
const endpoint = new URL(base);
if (endpoint.protocol !== 'http:' || endpoint.hostname !== '127.0.0.1' || endpoint.username || endpoint.password || endpoint.pathname !== '/') throw new Error('Loopback API only');
const outputDirectory = process.env.LOCAL_TEST_OUTPUT_DIR || join(tmpdir(), 'otavio-integration');
await mkdir(outputDirectory, { recursive: true });
if (process.env.NODE_ENV !== 'development' || new URL(process.env.DATABASE_URL).pathname !== '/otavio_dev' || new URL(process.env.DATABASE_URL).hostname !== '127.0.0.1') throw new Error('Local database only');
const accounts = JSON.parse(await readFile(process.env.LOCAL_ACCOUNTS_FILE, 'utf8'));
const evidence = [];
async function call(method, path, body, token, expected = 200) {
 const response = await fetch(base + path, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}) }, body: body ? (body instanceof FormData ? body : JSON.stringify(body)) : undefined });
 const text = await response.text(); let result; try { result = JSON.parse(text); } catch { result = text; }
 if (Array.isArray(expected)) assert(expected.includes(response.status), `${method} ${path}: ${text}`);
 else assert.equal(response.status, expected, `${method} ${path}: ${text}`);
 evidence.push({ method, path, status: response.status });
 return result;
}
async function login(email, password, expected=201) { return call('POST','/auth/login',{usu_email:email,usu_senha:password},null,expected); }
const tokens = {};
for (const account of accounts) {
 const result = await login(account.email,account.password);
 assert.equal(result.user.tiu_id,account.role); tokens[account.profile] = result.access_token;
 await call('GET','/auth/me',null,result.access_token);
}
await call('GET','/usuario/all',null,tokens.aluno,403);
const suffix=randomUUID().slice(0,8), password='Local-test!'+suffix;
const student=await call('POST','/auth/register',{usu_nome:'Aluno fluxo '+suffix,usu_email:`aluno-${suffix}@otavio.test`,usu_senha:password},null,201);
const studentToken=(await login(student.usu_email,password)).access_token;
const pdf=new TextEncoder().encode('%PDF-1.4\n% Arquivo de teste local\n%%EOF');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5p8AAAAASUVORK5CYII=','base64');
const form=new FormData();
for(const [k,v] of Object.entries({usu_nome:'Professor fluxo '+suffix,usu_email:`professor-${suffix}@otavio.test`,usu_senha:password,usu_proposta:'Curso para validar o ambiente local'}))form.set(k,v);
form.set('file',new Blob([pdf],{type:'application/pdf'}),'curriculo.pdf');
const teacher=await call('POST','/usuario/register-professor',form,null,201);
await login(teacher.usu_email,password,401);
await call('PATCH',`/usuario/aprovar/${teacher.usu_id}`,null,tokens.admin);
const teacherToken=(await login(teacher.usu_email,password)).access_token;
const course=await call('POST','/curso/register',{cur_titulo:'Curso local '+suffix,cur_carga_horaria:12,cur_modulos_propostos:[{resumo:'Resumo de proposta para teste local'}]},teacherToken,201);
await call('PATCH',`/curso/aprovar/${course.cur_id}`,null,tokens.admin);
const catalog=await call('GET','/curso/all');assert(!catalog.some(c=>c.cur_id===course.cur_id));
const cover=new FormData();cover.set('file',new Blob([png],{type:'image/png'}),'capa.png');
const prepared=await call('PATCH',`/curso/${course.cur_id}/capa`,cover,teacherToken);
assert.equal((await fetch(prepared.cur_capa_url)).status,200);
const module=await call('POST','/modulo/register',{mod_titulo:'Modulo de teste',mod_descricao:'Primeiro modulo',cur_id:course.cur_id},teacherToken,201);
const materials=[];
for(let i=1;i<=2;i++){
 const materialForm=new FormData(); for(const [k,v] of Object.entries({mat_titulo:`Material ${i}`,mat_ordem:String(i),mod_id:String(module.mod_id),tim_id:'2'}))materialForm.set(k,v);
 materialForm.set('file',new Blob([pdf],{type:'application/pdf'}),`material-${i}.pdf`);
 const material=await call('POST','/material/register',materialForm,teacherToken,201);
 assert.deepEqual(new Uint8Array(await (await fetch(material.mat_url)).arrayBuffer()),pdf);materials.push(material);
}
await call('PATCH',`/curso/${course.cur_id}/publicar`,null,teacherToken);
const editorView=await call('GET',`/curso/${course.cur_id}`,null,teacherToken);
assert.equal(editorView.podeEditar,true);assert(editorView.modulos[0].materais.every(m=>m.mat_url));
const adminView=await call('GET',`/curso/${course.cur_id}`,null,tokens.admin);assert.equal(adminView.podeEditar,true);
const otherTeacherView=await call('GET',`/curso/${course.cur_id}`,null,tokens.professor);
assert.equal(otherTeacherView.podeEditar,false);assert(otherTeacherView.modulos[0].materais.every(m=>m.mat_url===null));
const beforeEnrollment=await call('GET',`/curso/${course.cur_id}`,null,studentToken);
assert.equal(beforeEnrollment.podeEditar,false);assert(beforeEnrollment.modulos[0].materais.every(m=>m.mat_url===null));
const enrollment=await call('POST','/matricula',{cur_id:course.cur_id},studentToken,201);
await Promise.all(materials.map(m=>call('POST',`/material/material/${m.mat_id}/concluir`,{mac_id:enrollment.mac_id},studentToken,201)));
const progress=await call('GET',`/material/matricula/${enrollment.mac_id}`,null,studentToken);
assert.equal(progress.progresso,100); assert.equal(progress.itensConcluidos,2);
console.log('Progress after concurrent completion:',JSON.stringify(progress));
const exam=await call('POST','/avaliacao/register',{ava_titulo:'Prova local',ava_tipo:'PROVA',ava_tempo_limite:2,proctoring:false,mod_id:module.mod_id,ava_questoes_por_tentativa:1,questoes:Array.from({length:4},(_,i)=>({texto:'Quanto e 1 + 1? Item '+i,alternativas:[{texto:'2',correta:true},{texto:'3',correta:false}]}))},teacherToken,201);
const progressAfterExam=await call('GET',`/matricula/usuario/${student.usu_id}/curso/${course.cur_id}`,null,studentToken);
assert.equal(progressAfterExam.progresso,66.67,'New assessment must reduce cached completion');
const areaAfterExam=await call('GET','/area-candidato/me',null,studentToken);
assert.equal(areaAfterExam.cursos.find(c=>c.id===course.cur_id).progresso,66.67);
const attempt=await call('POST',`/avaliacao/${exam.ava_id}/iniciar`,null,studentToken,201);
let state=await call('POST',`/avaliacao/tentativa/${attempt.tentativaId}/abrir`,null,studentToken,201);
const resumed=await call('GET',`/avaliacao/tentativa/${attempt.tentativaId}`,null,studentToken);assert.equal(resumed.prazo,state.prazo);
assert(!JSON.stringify(state.questao).includes('alt_correta'));
const answer=state.questao.alternativa.find(a=>a.alt_texto==='2');assert(answer);
state=await call('POST',`/avaliacao/tentativa/${attempt.tentativaId}/responder`,{que_id:state.questao.que_id,alt_id:answer.alt_id},studentToken,201);assert.equal(state.respostaAceita,true);
await call('POST',`/avaliacao/tentativa/${attempt.tentativaId}/finalizar`,null,studentToken,201);
const result=await call('GET',`/avaliacao/resultado/${attempt.tentativaId}`,null,studentToken);
assert.equal(result.nota,10); assert.equal(result.aprovado,true);
console.log('Exam result:',JSON.stringify(result));
// Exercise PostgreSQL locks, deadlines and review limits on this run's fixtures.
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
 await call('GET',`/avaliacao/resultado/${attempt.tentativaId}`,null,tokens.aluno,403);
 await call('GET',`/material/matricula/${enrollment.mac_id}`,null,tokens.aluno,403);
 await call('POST',`/material/material/${materials[0].mat_id}/concluir`,{mac_id:enrollment.mac_id},tokens.aluno,403);
 await call('POST','/modulo/register',{mod_titulo:'Forbidden',mod_descricao:'Forbidden',cur_id:course.cur_id},tokens.professor,403);
 await call('POST',`/matricula`,{cur_id:course.cur_id},studentToken,400);
 const module2=await call('POST','/modulo/register',{mod_titulo:'Retentativas',mod_descricao:'Teste de limites e concorrencia',cur_id:course.cur_id},teacherToken,201);
 const exam2=await call('POST','/avaliacao/register',{ava_titulo:'Limites e prazo',ava_tipo:'PROVA',ava_tempo_limite:1,proctoring:false,mod_id:module2.mod_id,ava_questoes_por_tentativa:1,questoes:Array.from({length:4},(_,i)=>({texto:'Escolha correto, item '+i,alternativas:[{texto:'Certo',correta:true},{texto:'Errado',correta:false}]}))},teacherToken,201);
 await call('POST',`/avaliacao/${exam2.ava_id}/iniciar`,null,tokens.aluno,403);
 let lastAttempt;
 for(let round=0;round<3;round++) {
  const started=await Promise.all([1,2].map(()=>call('POST',`/avaliacao/${exam2.ava_id}/iniciar`,null,studentToken,201)));
  assert.equal(started[0].tentativaId,started[1].tentativaId); lastAttempt=started[0].tentativaId;
  assert.equal(Number((await db.query('SELECT count(*) FROM ten_tentativa WHERE ava_id=$1 AND ten_concluida=false',[exam2.ava_id])).rows[0].count),1);
  await call('GET',`/avaliacao/resultado/${lastAttempt}`,null,studentToken,403);
  const opened=await call('POST',`/avaliacao/tentativa/${lastAttempt}/abrir`,null,studentToken,201);
  if(round===0) {
   await call('POST',`/avaliacao/tentativa/${lastAttempt}/finalizar`,null,studentToken,400);
   // Move only this fixture's deadline into the past; no wall-clock sleep required.
   await db.query('UPDATE ten_tentativa SET ten_prazo_questao=$1 WHERE ten_id=$2',[new Date(Date.now()-2000),lastAttempt]);
   const late=await call('POST',`/avaliacao/tentativa/${lastAttempt}/responder`,{que_id:opened.questao.que_id,alt_id:opened.questao.alternativa[0].alt_id},studentToken,201);
   assert.equal(late.respostaAceita,false);assert.equal(late.prontaParaFinalizar,true);
   assert.equal(Number((await db.query('SELECT count(*) FROM res_resposta WHERE ten_id=$1',[lastAttempt])).rows[0].count),0);
  } else {
   const wrong=opened.questao.alternativa.find(a=>a.alt_texto==='Errado');
   const replies=await Promise.all([1,2].map(()=>call('POST',`/avaliacao/tentativa/${lastAttempt}/responder`,{que_id:opened.questao.que_id,alt_id:wrong.alt_id},studentToken,201)));
   assert.equal(replies.filter(r=>r.respostaAceita).length,1);
   assert.equal(Number((await db.query('SELECT count(*) FROM res_resposta WHERE ten_id=$1',[lastAttempt])).rows[0].count),1);
  }
  const finalized=await Promise.all([1,2].map(()=>call('POST',`/avaliacao/tentativa/${lastAttempt}/finalizar`,null,studentToken,[201,400])));
  assert.equal(finalized.filter(r=>r.nota===0).length,1);
  assert.equal((await call('GET',`/avaliacao/resultado/${lastAttempt}`,null,studentToken)).nota,0);
  if(round===0) await call('POST',`/avaliacao/tentativas/${lastAttempt}/revisao`,{justificativa:'Antes do limite'},studentToken,400);
 }
 await call('POST',`/avaliacao/${exam2.ava_id}/iniciar`,null,studentToken,400);
 const reviews=await Promise.all([1,2].map(()=>call('POST',`/avaliacao/tentativas/${lastAttempt}/revisao`,{justificativa:'Teste de nova tentativa'},studentToken,[201,400])));
 const review=reviews.find(r=>r.rev_id);assert(review);
 assert.equal(Number((await db.query('SELECT count(*) FROM rev_revisao_avaliacao WHERE ten_id=$1',[lastAttempt])).rows[0].count),1);
 await call('POST',`/avaliacao/revisoes/${review.rev_id}/aprovar`,null,tokens.professor,400);
 await call('POST',`/avaliacao/revisoes/${review.rev_id}/rejeitar`,null,teacherToken,201);
 const resubmitted=await call('POST',`/avaliacao/tentativas/${lastAttempt}/revisao`,{justificativa:'Nova solicitacao fundamentada apos recusa'},studentToken,201);
 const decisions=await Promise.all(['aprovar','rejeitar'].map(action=>call('POST',`/avaliacao/revisoes/${resubmitted.rev_id}/${action}`,null,teacherToken,[201,400])));
 assert.equal(decisions.filter(r=>r.rev_id).length,1);
 let resolved=(await db.query('SELECT rev_status FROM rev_revisao_avaliacao WHERE rev_id=$1',[resubmitted.rev_id])).rows[0];
 if(resolved.rev_status==='REJEITADA') {
  const renewed=await call('POST',`/avaliacao/tentativas/${lastAttempt}/revisao`,{justificativa:'Segunda solicitacao fundamentada'},studentToken,201);
  await call('POST',`/avaliacao/revisoes/${renewed.rev_id}/aprovar`,null,teacherToken,201);
 }
 const fourth=await call('POST',`/avaliacao/${exam2.ava_id}/iniciar`,null,studentToken,201);
 const fourthState=await call('POST',`/avaliacao/tentativa/${fourth.tentativaId}/abrir`,null,studentToken,201);
 const right=fourthState.questao.alternativa.find(a=>a.alt_texto==='Certo');
 await call('POST',`/avaliacao/tentativa/${fourth.tentativaId}/responder`,{que_id:fourthState.questao.que_id,alt_id:right.alt_id},studentToken,201);
 const extraForm=new FormData(); for(const [k,v] of Object.entries({mat_titulo:'Material concorrente novo',mat_ordem:'3',mod_id:String(module.mod_id),tim_id:'2'}))extraForm.set(k,v);
 extraForm.set('file',new Blob([pdf],{type:'application/pdf'}),'extra.pdf');
 const extraMaterial=await call('POST','/material/register',extraForm,teacherToken,201);
 const afterNewMaterial=await call('GET',`/matricula/usuario/${student.usu_id}/curso/${course.cur_id}`,null,studentToken);assert.equal(afterNewMaterial.progresso,60);
 const beforeMixed=await call('GET',`/material/matricula/${enrollment.mac_id}`,null,studentToken);assert.equal(beforeMixed.progresso,60);
 const mixed=await Promise.all([
  call('POST',`/avaliacao/tentativa/${fourth.tentativaId}/finalizar`,null,studentToken,201),
  call('POST',`/material/material/${extraMaterial.mat_id}/concluir`,{mac_id:enrollment.mac_id},studentToken,201),
  call('GET',`/material/matricula/${enrollment.mac_id}`,null,studentToken),
 ]);
 assert.equal(mixed[0].aprovado,true);
 const finalProgress=(await db.query('SELECT mac_progresso FROM mac_matricula WHERE mac_id=$1',[enrollment.mac_id])).rows[0].mac_progresso;
 assert.equal(finalProgress,100);
 await call('POST',`/avaliacao/${exam2.ava_id}/iniciar`,null,studentToken,400);
 console.log('PostgreSQL: concurrent starts/responses/finalizations/reviews, deadline, ownership, fourth attempt and mixed progress: OK');
} finally { await db.end(); }
await writeFile(join(outputDirectory, 'local-flow.json'),JSON.stringify({createdAt:new Date(),courseId:course.cur_id,moduleId:module.mod_id,enrollmentId:enrollment.mac_id,attemptId:attempt.tentativaId,progress,result,requests:evidence},null,2));
console.log(`Local flow passed: ${evidence.length} HTTP checks.`);
