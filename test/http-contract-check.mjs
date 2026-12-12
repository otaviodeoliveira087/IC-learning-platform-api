import assert from 'node:assert/strict';
import { Test } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

const previousSecret = process.env.JWT_SECRET;
process.env.JWT_SECRET = 'http-contract-test-only-secret';
const { AppModule } = await import('../dist/src/app.module.js');
const { PrismaService } = await import('../dist/src/prisma/prisma.service.js');
const { s3 } = await import('../dist/src/config/aws.js');
const originalSend = s3.send;
const unexpected = [];
const queries = [];
const users = new Map([
  [7, { usu_id: 7, usu_nome: 'Aluno de teste', usu_email: 'aluno@example.test',
    usu_status: 'ATIVO', tiu_id: 3 }],
  [8, { usu_id: 8, usu_nome: 'Professor de teste', usu_email: 'professor@example.test',
    usu_status: 'ATIVO', tiu_id: 2 }],
  [9, { usu_id: 9, usu_nome: 'Usuário inativo', usu_email: 'inativo@example.test',
    usu_status: 'REJEITADO', tiu_id: 3 }],
]);
function unexpectedCall(label) {
  unexpected.push(label);
  throw new Error(`Acesso externo ou consulta não prevista: ${label}`);
}
const knownModels = {
  cur_curso: { create: async query => {
    queries.push('cur_curso.create');
    assert.equal(query.data.professor_id, 8);
    assert.equal(query.data.cur_publicado, false);
    assert.equal(query.data.cur_capa_url, '');
    return { cur_id: 1, ...query.data };
  } },
  usu_usuario: { findUnique: async query => {
    queries.push('usu_usuario.findUnique');
    assert.deepEqual(Object.keys(query.where), ['usu_id']);
    assert.equal(query.select.usu_senha, undefined);
    return users.get(query.where.usu_id) ?? null;
  } },
  rev_revisao_avaliacao: { findMany: async query => {
    queries.push('rev_revisao_avaliacao.findMany');
    assert.equal(query.where.rev_status, 'PENDENTE');
    assert.equal(query.where.ava_avaliacao.modulo.cur_curso.professor_id, 8);
    return [];
  } },
};
const lifecycle = new Set(['then', 'onModuleInit', 'onModuleDestroy',
  'onApplicationBootstrap', 'beforeApplicationShutdown', 'onApplicationShutdown']);
const prisma = new Proxy({}, { get: (_target, model) => {
  if (typeof model !== 'string' || lifecycle.has(model)) return undefined;
  if (model.startsWith('$')) return () => unexpectedCall(model);
  return new Proxy(knownModels[model] ?? {}, {
    get: (target, method) => target[method] ?? (() => unexpectedCall(`${model}.${String(method)}`)),
  });
} });
s3.send = async () => unexpectedCall('S3.send');

let app;
let module;
let requests = 0;
try {
  module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PrismaService).useValue(prisma).compile();
  app = module.createNestApplication({ logger: false });
  app.enableCors();
  app.useGlobalPipes(new ValidationPipe({
    whitelist: true, forbidNonWhitelisted: true, transform: true,
  }));
  await app.listen(0, '127.0.0.1');
  const address = app.getHttpServer().address();
  const origin = `http://127.0.0.1:${address.port}`;
  const jwt = app.get(JwtService);
  // Assinatura válida de teste; o papel do aluno diverge propositalmente do banco.
  const student = jwt.sign({ usu_id: 7, id_tipo_usuario: 1 });
  const teacher = jwt.sign({ usu_id: 8, id_tipo_usuario: 2 });
  const inactive = jwt.sign({ usu_id: 9, id_tipo_usuario: 1 });
  async function request(method, path, expected, { token, body } = {}) {
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    let payload = body;
    if (body && !(body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const response = await fetch(`${origin}${path}`, {
      method, headers, body: payload, signal: AbortSignal.timeout(5_000),
    });
    const data = await response.json();
    assert.equal(response.status, expected,
      `${method} ${path}: ${response.status} ${JSON.stringify(data)}`);
    requests++;
    return data;
  }
  const adminAndTeacherRoutes = [
    ['GET', '/usuario/all'], ['GET', '/usuario/pendentes'],
    ['GET', '/usuario/estatisticas'], ['PATCH', '/usuario/aprovar/1'],
    ['PATCH', '/usuario/rejeitar/1'], ['GET', '/modulo/all'],
    ['GET', '/material/all'], ['GET', '/curso/pendentes'],
    ['PATCH', '/curso/aprovar/1'], ['PATCH', '/curso/rejeitar/1'],
    ['POST', '/curso/register'],
  ];
  const otherProtectedRoutes = [
    ['GET', '/auth/me'], ['GET', '/curso/por-usuario/me'], ['GET', '/curso/1'],
    ['POST', '/modulo/register'], ['GET', '/modulo/curso/1'],
    ['POST', '/material/register'], ['POST', '/material/material/1/concluir'],
    ['GET', '/material/matricula/1'], ['POST', '/matricula'],
    ['GET', '/matricula/usuario/7/curso/1'], ['GET', '/matricula/professor/alunos'],
    ['GET', '/area-candidato/me'], ['POST', '/avaliacao/register'],
    ['GET', '/avaliacao/1'], ['POST', '/avaliacao/1/iniciar'],
    ['GET', '/avaliacao/tentativa/1'], ['POST', '/avaliacao/tentativa/1/abrir'],
    ['POST', '/avaliacao/tentativa/1/responder'], ['POST', '/avaliacao/tentativa/1/finalizar'],
    ['GET', '/avaliacao/tentativa/1/qtd-tentativas'], ['GET', '/avaliacao/resultado/1'],
    ['GET', '/avaliacao/revisoes/professor'], ['POST', '/avaliacao/tentativas/1/revisao'],
    ['POST', '/avaliacao/revisoes/1/aprovar'], ['POST', '/avaliacao/revisoes/1/rejeitar'],
  ];
  for (const [method, path] of [...adminAndTeacherRoutes, ...otherProtectedRoutes]) {
    await request(method, path, 401);
  }
  assert.equal(queries.length, 0, 'Sem token, nenhuma consulta deve chegar ao banco');
  for (const [method, path] of adminAndTeacherRoutes) {
    await request(method, path, 403, { token: student });
  }
  const profile = await request('GET', '/auth/me', 200, { token: student });
  assert.equal(profile.id_tipo_usuario, 3, 'O papel real deve vir do banco');
  await request('GET', '/auth/me', 401, { token: inactive });
  await request('GET', '/usuario/all', 401, { token: inactive });
  await request('GET', '/auth/me', 401, { token: 'token-invalido' });
  await request('GET', '/auth/me', 401, {
    token: jwt.sign({ usu_id: 7 }, { secret: 'outra-chave-de-teste' }),
  });
  const beforeExpired = queries.length;
  await request('GET', '/auth/me', 401, {
    token: jwt.sign({ usu_id: 7 }, { expiresIn: -1 }),
  });
  assert.equal(queries.length, beforeExpired, 'Token vencido deve falhar antes de consultar o banco');
  const course = { cur_titulo: 'Curso de teste', cur_carga_horaria: 12, cur_modulos_propostos: [{ resumo: 'Resumo da proposta' }] };
  const proposal = await request('POST', '/curso/register', 201, { token: teacher, body: course });
  assert.equal(proposal.cur_status, 'PENDENTE');
  const withFile = new FormData();
  for (const [key, value] of Object.entries(course)) withFile.append(key, value);
  withFile.append('file', new Blob(['imagem-de-teste'], { type: 'image/png' }), 'capa.png');
  await request('POST', '/curso/register', 400, { token: teacher, body: withFile });
  for (const path of ['/curso/abc', '/modulo/curso/abc', '/avaliacao/abc',
    '/avaliacao/tentativa/abc', '/avaliacao/resultado/abc', '/matricula/usuario/7/curso/abc']) {
    const invalidId = await request('GET', path, 400, { token: student });
    assert.match(invalidId.message, /numeric string/);
  }
  const registration = { usu_nome: 'Pessoa de teste', usu_email: 'pessoa@example.test',
    usu_senha: 'Senha!123', tiu_id: 1 };
  const beforeRegistration = queries.length;
  for (const path of ['/usuario/register', '/auth/register']) {
    const invalidRegistration = await request('POST', path, 400, { body: registration });
    assert(invalidRegistration.message.some(message => message.includes('tiu_id')));
  }
  assert.equal(queries.length, beforeRegistration, 'DTO indevido deve falhar antes de consultar/gravar');
  assert.deepEqual(await request('GET', '/avaliacao/revisoes/professor', 200, { token: teacher }), []);
  assert.equal(queries.filter(query => query === 'rev_revisao_avaliacao.findMany').length, 1);
  assert.deepEqual(unexpected, []);
  console.log(`HTTP local: ${requests} requisições; JWT, guards, rotas, validação e multipart: OK`);
} finally {
  if (app) await app.close();
  else if (module) await module.close();
  s3.send = originalSend;
  if (previousSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = previousSecret;
}
