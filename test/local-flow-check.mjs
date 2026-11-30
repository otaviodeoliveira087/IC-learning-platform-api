import 'dotenv/config';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
const base = 'http://127.0.0.1:3000';
if (process.env.NODE_ENV !== 'development' || new URL(process.env.DATABASE_URL).pathname !== '/otavio_dev' || new URL(process.env.DATABASE_URL).hostname !== '127.0.0.1') throw new Error('Local database only');
const accounts = JSON.parse(await readFile(process.env.LOCAL_ACCOUNTS_FILE, 'utf8'));
const evidence = [];
async function call(method, path, body, token, expected = 200) {
 const response = await fetch(base + path, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}) }, body: body ? (body instanceof FormData ? body : JSON.stringify(body)) : undefined });
 const text = await response.text(); let result; try { result = JSON.parse(text); } catch { result = text; }
 assert.equal(response.status, expected, `${method} ${path}: ${text}`);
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
const courseForm=new FormData();
for(const [k,v] of Object.entries({cur_titulo:'Curso local '+suffix,cur_descricao:'Curso para testes com banco e arquivos locais',cur_publico:'Estudantes',cur_n_modulos:'1',cur_forma_avaliacao:'Prova',cur_carga_horaria_modulos:'1'}))courseForm.set(k,v);
courseForm.set('file',new Blob([png],{type:'image/png'}),'capa.png');courseForm.set('conteudoModulo',new Blob([pdf],{type:'application/pdf'}),'plano.pdf');
const course=await call('POST','/curso/register',courseForm,teacherToken,201);
await call('PATCH',`/curso/aprovar/${course.cur_id}`,null,tokens.admin);
const catalog=await call('GET','/curso/all');assert(catalog.some(c=>c.cur_id===course.cur_id));
assert.equal((await fetch(course.cur_capa_url)).status,200);
const module=await call('POST','/modulo/register',{mod_titulo:'Modulo de teste',mod_descricao:'Primeiro modulo',cur_id:course.cur_id},teacherToken,201);
const materials=[];
for(let i=1;i<=2;i++){
 const materialForm=new FormData(); for(const [k,v] of Object.entries({mat_titulo:`Material ${i}`,mat_ordem:String(i),mod_id:String(module.mod_id),tim_id:'2'}))materialForm.set(k,v);
 materialForm.set('file',new Blob([pdf],{type:'application/pdf'}),`material-${i}.pdf`);
 const material=await call('POST','/material/register',materialForm,teacherToken,201);
 assert.deepEqual(new Uint8Array(await (await fetch(material.mat_url)).arrayBuffer()),pdf);materials.push(material);
}
const enrollment=await call('POST','/matricula',{cur_id:course.cur_id},studentToken,201);
await Promise.all(materials.map(m=>call('POST',`/material/material/${m.mat_id}/concluir`,{mac_id:enrollment.mac_id},studentToken,201)));
const progress=await call('GET',`/material/matricula/${enrollment.mac_id}`,null,studentToken);
assert.equal(progress.progresso,100); assert.equal(progress.itensConcluidos,2);
console.log('Progress after concurrent completion:',JSON.stringify(progress));
const exam=await call('POST','/avaliacao/register',{ava_titulo:'Prova local',ava_tipo:'PROVA',ava_tempo_limite:2,proctoring:false,mod_id:module.mod_id,questoes:[{texto:'Quanto e 1 + 1?',alternativas:[{texto:'2',correta:true},{texto:'3',correta:false}]}]},teacherToken,201);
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
await writeFile('D:/OTAVIO-local/logs/local-flow.json',JSON.stringify({createdAt:new Date(),courseId:course.cur_id,moduleId:module.mod_id,enrollmentId:enrollment.mac_id,attemptId:attempt.tentativaId,progress,result,requests:evidence},null,2));
console.log(`Local flow passed: ${evidence.length} HTTP checks.`);
