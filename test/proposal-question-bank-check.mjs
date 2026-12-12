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
const outline={cur_titulo:title,cur_carga_horaria:12.5,cur_modulos_propostos:[{resumo:'Segurança de redes locais'},{resumo:'Servidores'}]};
for(const invalid of [{...outline,cur_carga_horaria:0},{...outline,cur_carga_horaria:'12'},
 {...outline,cur_carga_horaria:1.234},{...outline,cur_modulos_propostos:[]},
 {...outline,cur_modulos_propostos:[{resumo:'   '}]},{...outline,cur_modulos_propostos:[{resumo:'x'.repeat(1001)}]},
 {...outline,cur_modulos_propostos:[{resumo:'Resumo',file:'arquivo indevido'}]},
 {...outline,cur_n_modulos:99}]) await call('POST','/curso/register',invalid,teacher,400);
const course=await call('POST','/curso/register',{cur_titulo:title,cur_carga_horaria:12.5,cur_modulos_propostos:[{resumo:'Segurança de redes locais'},{resumo:'Servidores'}]},teacher,201);
assert.equal(course.cur_capa_url,'');assert.equal(course.cur_status,'PENDENTE');assert.equal(course.cur_publicado,false);
assert.equal(course.cur_carga_horaria,12.5);assert.equal(course.cur_n_modulos,'2');assert.deepEqual(course.cur_modulos_propostos,outline.cur_modulos_propostos);
const pending=(await call('GET','/curso/pendentes',null,admin)).find(c=>c.cur_id===course.cur_id);
assert.deepEqual(pending.cur_modulos_propostos,outline.cur_modulos_propostos);
assert.equal(pending.cur_carga_horaria,12.5);
assert.equal((await call('GET',`/curso/${course.cur_id}`,null,teacher)).modulos.length,0,'A sugestão não cria módulos reais');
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
const material=await call('POST','/material/register',materialForm,teacher,201);
materialForm.set('mat_titulo','Revisão complementar');materialForm.set('mat_ordem','2');
const secondMaterial=await call('POST','/material/register',materialForm,teacher,201);
await call('PATCH',`/curso/${course.cur_id}/publicar`,null,teacher,400);
const prepared=await call('PATCH',`/curso/${course.cur_id}/capa`,cover(),teacher);
assert.equal((await fetch(prepared.cur_capa_url)).status,200);
await call('PATCH',`/curso/${course.cur_id}/publicar`,null,teacher);
assert((await call('GET','/curso/all')).some(c=>c.cur_id===course.cur_id));
const enrollment=await call('POST','/matricula',{cur_id:course.cur_id},token,201);
function questions(count){return Array.from({length:count},(_,i)=>({texto:`Qual a opção correta para o cenário ${i+1}?`,alternativas:[{texto:'Correta',correta:true},{texto:'Errada',correta:false}]}));}
const config={mod_id:module.mod_id,ava_titulo:'Banco dez, prova cinco',ava_tipo:'PROVA',ava_tempo_limite:1,proctoring:false,ava_questoes_por_tentativa:5};
await call('POST','/avaliacao/register',{...config,questoes:questions(9)},teacher,400);
const repeated=questions(20);repeated[1].texto='  '+repeated[0].texto.toUpperCase()+'  ';
await call('POST','/avaliacao/register',{...config,questoes:repeated},teacher,400);
const exam=await call('POST','/avaliacao/register',{...config,questoes:questions(10)},teacher,201);
await call('GET',`/avaliacao/${exam.ava_id}`,null,token,403);
const db=new pg.Client({connectionString:process.env.DATABASE_URL});await db.connect();
try{
 await call('POST',`/material/material/${material.mat_id}/concluir`,{mac_id:enrollment.mac_id},token,201);
 const used=new Set(),sets=[];let last;
 for(let round=0;round<4;round++){
  if(round===2){
   const blocked=await call('POST',`/avaliacao/${exam.ava_id}/iniciar`,null,token,400);assert.match(blocked.message,/reveja/);
   assert.equal(Number((await db.query('SELECT count(*) FROM ten_tentativa WHERE ava_id=$1',[exam.ava_id])).rows[0].count),2);
   const reset=await call('GET',`/avaliacao/resultado/${last}`,null,token);
   assert.equal(reset.cursoId,course.cur_id);assert.equal(reset.revisaoMateriais.obrigatoria,true);assert.equal(reset.revisaoMateriais.total,2);assert.equal(reset.revisaoMateriais.concluidos,0);
   await call('POST',`/material/material/${material.mat_id}/concluir`,{mac_id:enrollment.mac_id},admin,403);
   // Old completion dates, including legacy progress rows, cannot unlock a retake.
   await db.query('INSERT INTO pro_progresso (mac_id,mat_id,"concluidoEm") VALUES ($1,$2,$3)',[enrollment.mac_id,material.mat_id,new Date('2020-01-01')]);
   await call('POST',`/avaliacao/${exam.ava_id}/iniciar`,null,token,400);
   await call('POST',`/material/material/${material.mat_id}/concluir`,{mac_id:enrollment.mac_id},token,201);
   const partial=await call('GET',`/avaliacao/resultado/${last}`,null,token);
   assert.equal(partial.revisaoMateriais.concluidos,1);assert.equal(partial.revisaoMateriais.liberada,false);
   await call('POST',`/avaliacao/${exam.ava_id}/iniciar`,null,token,400);
   await call('POST',`/material/material/${secondMaterial.mat_id}/concluir`,{mac_id:enrollment.mac_id},token,201);
   const ready=await call('GET',`/curso/${course.cur_id}`,null,token);
   assert.equal(ready.modulos[0].avaliacao.revisaoMateriais.liberada,true);
   assert.equal(Number((await db.query('SELECT count(*) FROM rev_revisao_avaliacao WHERE ava_id=$1',[exam.ava_id])).rows[0].count),0,'Terceira tentativa não precisa de professor');
  }
  if(round===3){
   await call('POST',`/avaliacao/${exam.ava_id}/iniciar`,null,token,400);
   const review=await call('POST',`/avaliacao/tentativas/${last}/revisao`,{justificativa:'Solicito a quarta tentativa.'},token,201);
   await call('POST',`/avaliacao/revisoes/${review.rev_id}/aprovar`,null,teacher,201);
  }
  const starts=await Promise.all([1,2].map(()=>call('POST',`/avaliacao/${exam.ava_id}/iniciar`,null,token,201)));
  assert.equal(starts[0].tentativaId,starts[1].tentativaId);last=starts[0].tentativaId;
  const ids=(await db.query('SELECT que_id FROM ten_questao WHERE ten_id=$1 ORDER BY tq_id',[last])).rows.map(r=>r.que_id);
  assert.equal(ids.length,5);assert.equal(new Set(ids).size,5);
  for(const id of ids){if(round<2)assert(!used.has(id),'Questão repetida nas duas primeiras tentativas');else assert(used.has(id),'Retentativa usa o mesmo banco completo');used.add(id);}sets.push(ids);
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
  if(round===0)assert.equal(Number((await db.query('SELECT count(*) FROM pro_progresso WHERE mac_id=$1',[enrollment.mac_id])).rows[0].count),1,'Primeira reprovação conserva leitura');
  if(round===1)assert.equal(Number((await db.query('SELECT count(*) FROM pro_progresso WHERE mac_id=$1',[enrollment.mac_id])).rows[0].count),0,'Segunda reprovação solicita nova leitura');
 }
 assert.equal(used.size,10);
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
 const rejected=await call('POST','/curso/register',{cur_titulo:'Ideia recusada '+suffix,cur_carga_horaria:2,cur_modulos_propostos:[{resumo:'Resumo para testar recusa.'}]},teacher,201);
 await call('PATCH',`/curso/rejeitar/${rejected.cur_id}`,null,admin);
 await call('POST','/modulo/register',{...moduleData,cur_id:rejected.cur_id},teacher,400);
 const output=process.env.LOCAL_TEST_OUTPUT_DIR||join(tmpdir(),'otavio-integration');await mkdir(output,{recursive:true});
 await writeFile(join(output,'proposal-question-bank.json'),JSON.stringify({createdAt:new Date(),courseId:course.cur_id,assessmentId:exam.ava_id,proposalOutline:true,questionSets:sets,distinctQuestions:used.size,firstTwoDisjoint:true,thirdRequiresFreshModuleReview:true,thirdWithoutTeacher:true,configuredAlternative:{bank:8,perAttempt:2},exhaustionPreservesHistory:true,requests:evidence},null,2));
 console.log(`Proposal/publish and question bank: ${evidence.length} HTTP checks; two disjoint sets of five, mandatory module review and full-bank retakes, resume, concurrency and exhaustion: OK`);
}finally{await db.end();}
