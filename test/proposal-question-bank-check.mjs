import 'dotenv/config';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import pg from 'pg';

const base=process.env.LOCAL_TEST_API_URL||'http://127.0.0.1:3000';
const url=new URL(base),database=new URL(process.env.DATABASE_URL);
assert.equal(url.hostname,'127.0.0.1');assert.equal(url.protocol,'http:');
assert.equal(process.env.NODE_ENV,'development');assert.equal(database.hostname,'127.0.0.1');assert.equal(database.pathname,'/otavio_dev');
const accounts=JSON.parse(await readFile(process.env.LOCAL_ACCOUNTS_FILE,'utf8'));
const evidence=[];
async function call(method,path,body,token,expected=200){
 const multipart=body instanceof FormData;
 const r=await fetch(base+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body&&!multipart?{'Content-Type':'application/json'}:{})},body:body?multipart?body:JSON.stringify(body):undefined});
 const data=await r.json();assert.equal(r.status,expected,`${path}: ${JSON.stringify(data)}`);evidence.push({method,path,status:r.status});return data;
}
async function login(profile){const a=accounts.find(a=>a.profile===profile);return(await call('POST','/auth/login',{usu_email:a.email,usu_senha:a.password},null,201)).access_token;}
const admin=await login('admin'),teacher=await login('professor');
const suffix=randomUUID(),password='Question-bank!'+suffix;
const student=await call('POST','/usuario/register',{usu_nome:'Aluno banco de questões',usu_email:`bank-${suffix}@otavio.test`,usu_senha:password},null,201);
const token=(await call('POST','/auth/login',{usu_email:student.usu_email,usu_senha:password},null,201)).access_token;
const title='Proposta textual '+suffix;
await call('POST','/curso/register',{cur_titulo:'  ',cur_descricao:'Resumo'},teacher,400);
const course=await call('POST','/curso/register',{cur_titulo:title,cur_descricao:'Quero ensinar segurança de redes locais e servidores.'},teacher,201);
assert.equal(course.cur_capa_url,'');assert.equal(course.cur_status,'PENDENTE');assert.equal(course.cur_publicado,false);
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5p8AAAAASUVORK5CYII=','base64');
const pdf=new TextEncoder().encode('%PDF-1.4\n% Teste local\n%%EOF');
function cover(){const form=new FormData();form.set('file',new Blob([png],{type:'image/png'}),'capa.png');return form;}
const moduleData={cur_id:course.cur_id,mod_titulo:'Redes e servidores',mod_descricao:'Módulo inicial'};
await call('POST','/modulo/register',moduleData,teacher,400);
await call('PATCH',`/curso/${course.cur_id}/capa`,cover(),teacher,400);
await call('PATCH',`/curso/${course.cur_id}/publicar`,null,teacher,400);
await call('PATCH',`/curso/aprovar/${course.cur_id}`,null,admin);
assert(!(await call('GET','/curso/all')).some(c=>c.cur_id===course.cur_id));
await call('GET',`/curso/${course.cur_id}`,null,token,404);
await call('POST','/matricula',{cur_id:course.cur_id},token,400);
await call('PATCH',`/curso/${course.cur_id}/publicar`,null,teacher,400);
await call('PATCH',`/curso/${course.cur_id}/capa`,cover(),token,403);
const module=await call('POST','/modulo/register',moduleData,teacher,201);
const materialForm=new FormData();for(const[k,v]of Object.entries({mod_id:String(module.mod_id),mat_titulo:'Leitura inicial',mat_ordem:'1',tim_id:'2'}))materialForm.set(k,v);
materialForm.set('file',new Blob([pdf],{type:'application/pdf'}),'apoio.pdf');
await call('POST','/material/register',materialForm,teacher,201);
await call('PATCH',`/curso/${course.cur_id}/publicar`,null,teacher,400);
const prepared=await call('PATCH',`/curso/${course.cur_id}/capa`,cover(),teacher);
assert.equal((await fetch(prepared.cur_capa_url)).status,200);
await call('PATCH',`/curso/${course.cur_id}/publicar`,null,teacher);
assert((await call('GET','/curso/all')).some(c=>c.cur_id===course.cur_id));
await call('POST','/matricula',{cur_id:course.cur_id},token,201);
function questions(count){return Array.from({length:count},(_,i)=>({texto:`Qual a opção correta para o cenário ${i+1}?`,alternativas:[{texto:'Correta',correta:true},{texto:'Errada',correta:false}]}));}
const config={mod_id:module.mod_id,ava_titulo:'Banco vinte, prova cinco',ava_tipo:'PROVA',ava_tempo_limite:1,proctoring:false,ava_questoes_por_tentativa:5};
await call('POST','/avaliacao/register',{...config,questoes:questions(19)},teacher,400);
const repeated=questions(20);repeated[1].texto='  '+repeated[0].texto.toUpperCase()+'  ';
await call('POST','/avaliacao/register',{...config,questoes:repeated},teacher,400);
const exam=await call('POST','/avaliacao/register',{...config,questoes:questions(20)},teacher,201);
await call('GET',`/avaliacao/${exam.ava_id}`,null,token,403);
const db=new pg.Client({connectionString:process.env.DATABASE_URL});await db.connect();
try{
 const used=new Set(),sets=[];let last;
 for(let round=0;round<4;round++){
  if(round===3){
   await call('POST',`/avaliacao/${exam.ava_id}/iniciar`,null,token,400);
   const review=await call('POST',`/avaliacao/tentativas/${last}/revisao`,{justificativa:'Solicito a quarta tentativa com questões inéditas.'},token,201);
   await call('POST',`/avaliacao/revisoes/${review.rev_id}/aprovar`,null,teacher,201);
  }
  const starts=await Promise.all([1,2].map(()=>call('POST',`/avaliacao/${exam.ava_id}/iniciar`,null,token,201)));
  assert.equal(starts[0].tentativaId,starts[1].tentativaId);last=starts[0].tentativaId;
  const ids=(await db.query('SELECT que_id FROM ten_questao WHERE ten_id=$1 ORDER BY tq_id',[last])).rows.map(r=>r.que_id);
  assert.equal(ids.length,5);assert.equal(new Set(ids).size,5);
  for(const id of ids){assert(!used.has(id),'Questão repetida entre tentativas');used.add(id);}sets.push(ids);
  let state=await call('POST',`/avaliacao/tentativa/${last}/abrir`,null,token,201);
  const resumed=await call('GET',`/avaliacao/tentativa/${last}`,null,token);
  assert.equal(resumed.prazo,state.prazo);assert.equal(state.total,5);
  assert.equal(state.questao.que_id,ids[0]);assert(!JSON.stringify(state).includes('alt_correta'));
  const afterResume=(await db.query('SELECT que_id FROM ten_questao WHERE ten_id=$1 ORDER BY tq_id',[last])).rows.map(r=>r.que_id);assert.deepEqual(afterResume,ids);
  for(let i=0;i<5;i++){
   assert.equal(state.questao.que_id,ids[i]);
   state=await call('POST',`/avaliacao/tentativa/${last}/responder`,{que_id:state.questao.que_id,alt_id:state.questao.alternativa.find(a=>a.alt_texto==='Errada').alt_id},token,201);
   assert.equal(state.respostaAceita,true);
  }
  const result=await call('POST',`/avaliacao/tentativa/${last}/finalizar`,null,token,201);assert.equal(result.nota,0);
 }
 assert.equal(used.size,20);
 await call('POST',`/avaliacao/${exam.ava_id}/iniciar`,null,token,400);
 const customModule=await call('POST','/modulo/register',{...moduleData,mod_titulo:'Configuração alternativa'},teacher,201);
 const custom=await call('POST','/avaliacao/register',{...config,mod_id:customModule.mod_id,ava_questoes_por_tentativa:2,questoes:questions(8)},teacher,201);
 const customStart=await call('POST',`/avaliacao/${custom.ava_id}/iniciar`,null,token,201);
 const customState=await call('POST',`/avaliacao/tentativa/${customStart.tentativaId}/abrir`,null,token,201);assert.equal(customState.total,2);
 // Simulate a legacy, insufficient bank without deleting questions or history.
 await db.query('UPDATE ten_tentativa SET ten_concluida=true WHERE ten_id=$1',[customStart.tentativaId]);
 await db.query('UPDATE ava_avaliacao SET ava_questoes_por_tentativa=8 WHERE ava_id=$1',[custom.ava_id]);
 const exhausted=await call('POST',`/avaliacao/${custom.ava_id}/iniciar`,null,token,400);assert.match(exhausted.message,/inéditas/);
 assert.equal(Number((await db.query('SELECT count(*) FROM ten_tentativa WHERE ava_id=$1',[custom.ava_id])).rows[0].count),1);
 const rejected=await call('POST','/curso/register',{cur_titulo:'Ideia recusada '+suffix,cur_descricao:'Resumo para testar recusa.'},teacher,201);
 await call('PATCH',`/curso/rejeitar/${rejected.cur_id}`,null,admin);
 await call('POST','/modulo/register',{...moduleData,cur_id:rejected.cur_id},teacher,400);
 const output=process.env.LOCAL_TEST_OUTPUT_DIR||join(tmpdir(),'otavio-integration');await mkdir(output,{recursive:true});
 await writeFile(join(output,'proposal-question-bank.json'),JSON.stringify({createdAt:new Date(),courseId:course.cur_id,assessmentId:exam.ava_id,questionSets:sets,distinctQuestions:used.size,configuredAlternative:{bank:8,perAttempt:2},exhaustionPreservesHistory:true,requests:evidence},null,2));
 console.log(`Proposal/publish and question bank: ${evidence.length} HTTP checks; four disjoint sets of five, resume, concurrency and exhaustion: OK`);
}finally{await db.end();}
