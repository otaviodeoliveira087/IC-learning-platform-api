import assert from 'node:assert/strict';
import { assertCourseEditor } from '../dist/src/auth/course-access.js';
import { AvaliacaoService } from '../dist/src/avaliacao/avaliacao.service.js';
import { MaterialService } from '../dist/src/material/material.service.js';
import { CursoService } from '../dist/src/curso/curso.service.js';
import { MatriculaService } from '../dist/src/matricula/matricula.service.js';
import { Prisma } from '@prisma/client';
import { ModuloService } from '../dist/src/modulo/modulo.service.js';
import { JwtStrategy } from '../dist/src/auth/strategies/jwt.strategy.js';
import { ValidationPipe } from '@nestjs/common';
import { CreateUserDto } from '../dist/src/usuario/dto/create-user.dto.js';
import { CreateUserProfessorDto } from '../dist/src/usuario/dto/create-user-professor.dto.js';
import { CreateMaterialDto } from '../dist/src/material/dto/create-material.dto.js';
import { createCursoDto } from '../dist/src/curso/dto/create-curso.dto.js';
import { UsuarioService } from '../dist/src/usuario/usuario.service.js';

const prisma = {
  cur_curso: {
    findUnique: async () => ({ professor_id: 7, cur_status: 'ATIVO' }),
  },
};
await assert.doesNotReject(assertCourseEditor(prisma, 1, 7, 2));
await assert.doesNotReject(assertCourseEditor(prisma, 1, 9, 1));
await assert.rejects(assertCourseEditor(prisma, 1, 9, 2), { status: 403 });
await assert.rejects(assertCourseEditor(prisma, 1, 7, 3), { status: 403 });
const modules = new ModuloService({
  ...prisma,
  mod_modulo: { findMany: async () => [{ mod_id: 1 }] },
});
await assert.rejects(modules.findModulesByCourse(1, 9, 3), { status: 403 });
assert.equal((await modules.findModulesByCourse(1, 7, 2)).length, 1);

const previousJwtSecret = process.env.JWT_SECRET;
process.env.JWT_SECRET = 'test-only-secret';
let currentUser = {
  usu_id: 7, usu_nome: 'Aluno', usu_email: 'aluno@example.test',
  usu_status: 'ATIVO', tiu_id: 3,
};
const jwt = new JwtStrategy({
  usu_usuario: { findUnique: async () => currentUser },
});
assert.equal((await jwt.validate({ usu_id: 7, id_tipo_usuario: 1 })).id_tipo_usuario, 3);
currentUser.usu_status = 'REJEITADO';
await assert.rejects(jwt.validate({ usu_id: 7 }), { status: 401 });
await assert.rejects(jwt.validate({ usu_id: '7' }), { status: 401 });
if (previousJwtSecret === undefined) delete process.env.JWT_SECRET;
else process.env.JWT_SECRET = previousJwtSecret;

const registrationPipe = new ValidationPipe({
  whitelist: true, forbidNonWhitelisted: true, transform: true,
});
const registration = {
  usu_nome: 'Pessoa', usu_email: 'pessoa@example.test', usu_senha: 'Senha!123',
};
await assert.doesNotReject(registrationPipe.transform(registration,
  { type: 'body', metatype: CreateUserDto }));
await assert.rejects(registrationPipe.transform({ ...registration, tiu_id: 1 },
  { type: 'body', metatype: CreateUserDto }), { status: 400 });
await assert.rejects(registrationPipe.transform(registration,
  { type: 'body', metatype: CreateUserProfessorDto }), { status: 400 });
const materialFormBody = {
  mat_titulo: 'Aula de teste', mat_ordem: '1', mod_id: '2', tim_id: '3',
};
const validatedMaterial = await registrationPipe.transform(materialFormBody,
  { type: 'body', metatype: CreateMaterialDto });
assert.equal(validatedMaterial.mat_ordem, 1);
assert.equal(validatedMaterial.mod_id, 2);
assert.equal(validatedMaterial.tim_id, 3);
await assert.rejects(registrationPipe.transform({ ...materialFormBody, mat_url: 'https://example.test' },
  { type: 'body', metatype: CreateMaterialDto }), { status: 400 });
await assert.rejects(registrationPipe.transform({ ...materialFormBody, mat_ordem: 'abc' },
  { type: 'body', metatype: CreateMaterialDto }), { status: 400 });
await assert.rejects(registrationPipe.transform({ ...materialFormBody, mod_id: '0' },
  { type: 'body', metatype: CreateMaterialDto }), { status: 400 });
const courseFormBody = {
  cur_titulo: 'Curso de teste', cur_carga_horaria: 12, cur_modulos_propostos: [{ resumo: 'Descrição de teste' }],
};
await assert.doesNotReject(registrationPipe.transform(courseFormBody,
  { type: 'body', metatype: createCursoDto }));
await assert.rejects(registrationPipe.transform({ ...courseFormBody, cur_conteudo_modulos: 'url indevida' },
  { type: 'body', metatype: createCursoDto }), { status: 400 });
const duplicateRegistration = new UsuarioService({
  usu_usuario: {
    findUnique: async () => null,
    create: async () => {
      throw new Prisma.PrismaClientKnownRequestError('Duplicado', {
        code: 'P2002', clientVersion: '7.8.0',
      });
    },
  },
});
await assert.rejects(duplicateRegistration.createUser(registration), { status: 409 });

let decisionUserStatus = 'PENDENTE';
const userDecisions = new UsuarioService({
  usu_usuario: {
    updateMany: async ({ where, data }) => {
      assert.equal(where.usu_status, 'PENDENTE');
      if (where.usu_id !== 1 || decisionUserStatus !== 'PENDENTE') return { count: 0 };
      decisionUserStatus = data.usu_status;
      return { count: 1 };
    },
    findUnique: async ({ where, select }) => {
      assert.equal(select.usu_senha, undefined);
      return where.usu_id === 1 ? { usu_id: 1, usu_status: decisionUserStatus } : null;
    },
  },
});
const userDecisionResults = await Promise.allSettled([
  userDecisions.aprovarUsuario(1), userDecisions.rejeitarUsuario(1),
]);
assert.equal(userDecisionResults.filter(result => result.status === 'fulfilled').length, 1);
assert.equal(userDecisionResults.filter(result => result.status === 'rejected').length, 1);
assert.equal(decisionUserStatus, 'ATIVO');
await assert.rejects(userDecisions.rejeitarUsuario(1), { status: 400 });
await assert.rejects(userDecisions.aprovarUsuario(2), { status: 404 });

const attempt = {
  usu_id: 7,
  ten_concluida: false,
  ten_questao_atual: 0,
  ten_prazo_questao: null,
  tenQuestaos: [{
    que_id: 1,
    questao: { alternativa: [{ alt_id: 10, alt_correta: true }] },
  }],
};
const tx = {
  $queryRaw: async () => [],
  ten_tentativa: { findUnique: async () => attempt },
  res_resposta: {
    findFirst: async () => null,
    create: async () => ({}),
  },
};
const assessmentPrisma = {
  $transaction: async (callback) => callback(tx),
  ten_tentativa: { findUnique: async () => attempt },
  ava_avaliacao: {
    findUnique: async () => ({ modulo: { cur_curso: { cur_id: 1 } } }),
  },
};
const assessment = new AvaliacaoService(assessmentPrisma);
await assert.rejects(assessment.createAvaliacao({ questoes: [] }, 7, 2), { status: 400 });
await assert.rejects(assessment.createAvaliacao({
  questoes: [{ texto: 'Questão', alternativas: [
    { texto: 'A', correta: true }, { texto: 'B', correta: true },
  ] }],
}, 7, 2), { status: 400 });
let assessmentErrorCode = 'P2002';
const duplicateAssessment = new AvaliacaoService({
  mod_modulo: { findUnique: async () => ({ cur_id: 1 }) },
  cur_curso: { findUnique: async () => ({ professor_id: 7, cur_status: 'ATIVO' }) },
  $transaction: async callback => callback({
    ava_avaliacao: {
      findUnique: async () => null,
      create: async () => {
        throw new Prisma.PrismaClientKnownRequestError('Falha simulada', {
          code: assessmentErrorCode, clientVersion: '7.8.0',
        });
      },
    },
  }),
});
const validAssessment = {
  mod_id: 1, ava_titulo: 'Prova', ava_tipo: 'QUIZ', ava_tempo_limite: 2,
  proctoring: false, questoes: [{ texto: 'Questão', alternativas: [
    { texto: 'A', correta: true }, { texto: 'B', correta: false },
  ] }],
};
validAssessment.ava_questoes_por_tentativa = 1;
validAssessment.questoes = Array.from({ length: 4 }, (_, i) => ({ ...validAssessment.questoes[0], texto: 'Questao ' + i }));
await assert.rejects(duplicateAssessment.createAvaliacao(validAssessment, 7, 2), { status: 400 });
assessmentErrorCode = 'P2024';
await assert.rejects(duplicateAssessment.createAvaliacao(validAssessment, 7, 2), { code: 'P2024' });
await assert.rejects(assessment.buscarTentativa(1, 9), { status: 403 });
await assert.rejects(assessment.buscarResultadoTentativa(1, 9), { status: 403 });
await assert.rejects(assessment.buscarResultadoTentativa(1, 7), { status: 403 });
await assert.rejects(assessment.abrirTentativa(1, 9), { status: 403 });
await assert.rejects(assessment.responderQuestao(1, 9, 1, 10), { status: 403 });
await assert.rejects(assessment.finalizarTentativa(1, 9), { status: 403 });
await assert.rejects(assessment.finalizarTentativa(1, 7), { status: 400 });

tx.ava_avaliacao = {
  findUnique: async () => ({
    modulo: { cur_curso: { cur_id: 1 } },
    questoes: [{ que_id: 1 }],
    ava_tempo_limite: 1,
  }),
};
tx.mac_matricula = { findFirst: async () => null };
await assert.rejects(assessment.iniciarProva(1, 7), { status: 403 });

let completedAttempts = 4;
let unfinishedAttempt = null;
let approvedReview = null;
let createdAttempts = 0;
const startTx = {
  $queryRaw: async () => [],
  ava_avaliacao: { findUnique: async () => ({
    ava_titulo: 'Prova', ava_tempo_limite: 2, ava_questoes_por_tentativa: 1,
    modulo: { mod_id: 1, mod_titulo: 'Módulo', cur_curso: { cur_id: 1 } },
    questoes: [{ que_id: 11, alternativa: [] }],
  }) },
  mac_matricula: { findFirst: async () => ({ mac_id: 1 }) },
  ten_tentativa: {
    count: async () => completedAttempts,
    findFirst: async () => unfinishedAttempt,
    create: async () => { createdAttempts++; return { ten_id: 56 }; },
  },
  rev_revisao_avaliacao: { findFirst: async () => approvedReview },
  ten_questao: { findMany: async () => [], createMany: async () => ({ count: 1 }) },
};
const startPrisma = {
  $transaction: async (callback) => callback(startTx),
  ten_tentativa: { count: async (query) => {
    assert.equal(query.where.ten_concluida, true);
    return completedAttempts;
  } },
};
const starts = new AvaliacaoService(startPrisma);
await assert.rejects(starts.iniciarProva(1, 7), { status: 400 });
completedAttempts = 2;
unfinishedAttempt = { ten_id: 55, tenQuestaos: [{ que_id: 11 }] };
assert.equal((await starts.iniciarProva(1, 7)).tentativaId, 55);
assert.equal(createdAttempts, 0);
unfinishedAttempt = null;
completedAttempts = 3;
await assert.rejects(starts.iniciarProva(1, 7), { status: 400 });
approvedReview = { rev_id: 1 };
assert.equal((await starts.iniciarProva(1, 7)).tentativaId, 56);
assert.equal(createdAttempts, 1);
assert.equal(await starts.qtdTentativas(7, 1), 3);
const reviewPrisma = {
  ten_tentativa: {
    findUnique: async () => ({
      ten_id: 55, usu_id: 7, ava_id: 1, ten_concluida: true,
      ten_nota: 5, ava_avaliacao: { ava_id: 1 },
    }),
    count: async () => completedAttempts,
  },
  rev_revisao_avaliacao: {
    findFirst: async () => null,
    create: async () => ({ rev_id: 1 }),
  },
};
const reviews = new AvaliacaoService(reviewPrisma);
completedAttempts = 2;
await assert.rejects(reviews.solicitarRevisao(55, 7), { status: 400 });
completedAttempts = 3;
assert.equal((await reviews.solicitarRevisao(55, 7)).rev_id, 1);
reviewPrisma.rev_revisao_avaliacao.create = async () => {
  throw new Prisma.PrismaClientKnownRequestError('Solicitação duplicada', {
    code: 'P2002', clientVersion: '7.8.0',
  });
};
await assert.rejects(reviews.solicitarRevisao(55, 7), { status: 400 });
completedAttempts = 4;
await assert.rejects(reviews.solicitarRevisao(55, 7), { status: 400 });

let reviewStatus = 'PENDENTE';
let reviewUpdates = 0;
const reviewDecisions = new AvaliacaoService({
  rev_revisao_avaliacao: {
    findUnique: async () => ({
      rev_id: 1, rev_status: reviewStatus,
      ava_avaliacao: { modulo: { cur_curso: { professor_id: 7 } } },
    }),
    updateMany: async ({ where, data }) => {
      assert.equal(where.rev_status, 'PENDENTE');
      if (reviewStatus !== where.rev_status) return { count: 0 };
      reviewStatus = data.rev_status;
      reviewUpdates += 1;
      return { count: 1 };
    },
  },
});
await assert.rejects(reviewDecisions.aprovarSolicitacaoRevisao(1, 9), { status: 400 });
const decisionResults = await Promise.allSettled([
  reviewDecisions.aprovarSolicitacaoRevisao(1, 7),
  reviewDecisions.rejeitarSolicitacaoRevisao(1, 7),
]);
assert.equal(decisionResults.filter(result => result.status === 'fulfilled').length, 1);
assert.equal(decisionResults.filter(result => result.status === 'rejected' && result.reason.status === 400).length, 1);
assert.equal(reviewUpdates, 1);

let assessmentQuery;
assessmentPrisma.ava_avaliacao.findUnique = async (query) => {
  assessmentQuery = query;
  return {
    modulo: { cur_id: 1, cur_curso: { professor_id: 7 } },
    questoes: [],
  };
};
await assert.rejects(assessment.findAvaliacaoById(1, 9, 3), { status: 403 });
await assert.doesNotReject(assessment.findAvaliacaoById(1, 7, 2));
await assert.doesNotReject(assessment.findAvaliacaoById(1, 9, 1));
assert.equal(assessmentQuery.include.questoes.include.alternativa.select.alt_correta, undefined);

const materialPrisma = {
  $transaction: async callback => callback(materialPrisma),
  mac_matricula: {
    findUnique: async () => ({ usu_id: 7, cur_id: 1 }),
  },
};
const material = new MaterialService(materialPrisma);
await assert.rejects(material.recalcularProgressoDoUsuario(1, 9), { status: 403 });
await assert.rejects(material.concluirMaterial(1, 1, 9), { status: 403 });

let progressErrorCode = null;
const progressPrisma = {
  $transaction: async callback => callback(progressPrisma),
  $queryRaw: async () => [{ mac_id: 1 }],
  mac_matricula: {
    findUnique: async () => ({ usu_id: 7, cur_id: 1 }),
    update: async () => ({}),
  },
  mat_material: { findUnique: async () => ({ mod_modulo: { cur_id: 1 } }) },
  pro_progresso: {
    upsert: async query => {
      assert.deepEqual(query.where.mac_id_mat_id, { mac_id: 1, mat_id: 1 });
      assert(query.update.concluidoEm instanceof Date);
      if (progressErrorCode) {
        throw new Prisma.PrismaClientKnownRequestError('Falha simulada', {
          code: progressErrorCode, clientVersion: '7.8.0',
        });
      }
      return { count: 0 }; // Uma conclusão duplicada não aborta a transação.
    },
    findMany: async () => [{ mat_id: 1 }],
  },
  mod_modulo: { findMany: async () => [{ materais: [{ mat_id: 1 }], avaliacao: null }] },
  ten_tentativa: { findMany: async () => [] },
};
const concurrentProgress = new MaterialService(progressPrisma);
assert.deepEqual(await concurrentProgress.concluirMaterial(1, 1, 7),
  { progresso: 100, itensConcluidos: 1, totalItens: 1 });
progressErrorCode = 'P2003';
await assert.rejects(concurrentProgress.concluirMaterial(1, 1, 7), { code: 'P2003' });

const course = {
  cur_id: 1,
  professor_id: 7,
  cur_status: 'ATIVO', cur_publicado: true,
  cur_conteudo_modulos: 'https://example.test/proposta.pdf',
  modulos: [{ materais: [{ mat_id: 1, mat_url: 'https://example.test/material.pdf' }], avaliacao: null }],
};
let enrollment = null;
const coursePrisma = {
  cur_curso: { findUnique: async () => course },
  mac_matricula: { findFirst: async () => enrollment },
};
const courses = new CursoService(coursePrisma);
const coursePreview = await courses.findCursoById(1, 9, 3);
assert.equal(coursePreview.modulos[0].materais[0].mat_url, null);
assert.equal(coursePreview.cur_conteudo_modulos, null);
enrollment = { mac_id: 1 };
assert.equal((await courses.findCursoById(1, 9, 3)).modulos[0].materais[0].mat_url,
  'https://example.test/material.pdf');
course.cur_status = 'PENDENTE';
await assert.rejects(courses.findCursoById(1, 9, 3), { status: 404 });
assert.equal((await courses.findCursoById(1, 7, 2)).modulos[0].materais[0].mat_url,
  'https://example.test/material.pdf');
assert.equal((await courses.findCursoById(1, 7, 2)).cur_conteudo_modulos,
  'https://example.test/proposta.pdf');

let publicCourseQuery;
coursePrisma.cur_curso.findMany = async (query) => {
  publicCourseQuery = query;
  return [];
};
await courses.findAllCursos();
assert.equal(publicCourseQuery.select.cur_conteudo_modulos, undefined);
await courses.findCursoByTitulo('teste');
assert.equal(publicCourseQuery.select.cur_conteudo_modulos, undefined);

let decisionStatus = 'PENDENTE';
const courseDecisions = new CursoService({
  cur_curso: {
    updateMany: async ({ where, data }) => {
      assert.equal(where.cur_status, 'PENDENTE');
      if (where.cur_id !== 1 || decisionStatus !== 'PENDENTE') return { count: 0 };
      decisionStatus = data.cur_status;
      assert.equal(data.cur_publicado, false);
      return { count: 1 };
    },
    findUnique: async ({ where }) => where.cur_id === 1
      ? { cur_id: 1, cur_status: decisionStatus } : null,
  },
});
const courseDecisionResults = await Promise.allSettled([
  courseDecisions.aprovarCurso(1), courseDecisions.rejeitarCurso(1),
]);
assert.equal(courseDecisionResults.filter(result => result.status === 'fulfilled').length, 1);
assert.equal(courseDecisionResults.filter(result => result.status === 'rejected').length, 1);
assert.equal(decisionStatus, 'ATIVO');
await assert.rejects(courseDecisions.rejeitarCurso(1), { status: 400 });
await assert.rejects(courseDecisions.aprovarCurso(2), { status: 404 });

const enrollments = new MatriculaService({
  cur_curso: { findUnique: async () => ({ cur_status: course.cur_status, cur_publicado: true }) },
  mac_matricula: {
    findFirst: async () => null,
    create: async () => ({ mac_id: 2 }),
  },
});
await assert.rejects(enrollments.createMatricula({ cur_id: 1, usu_id: 9 }), { status: 400 });
course.cur_status = 'ATIVO';
assert.equal((await enrollments.createMatricula({ cur_id: 1, usu_id: 9 })).mac_id, 2);
const concurrentEnrollments = new MatriculaService({
  cur_curso: { findUnique: async () => ({ cur_status: 'ATIVO', cur_publicado: true }) },
  mac_matricula: {
    findFirst: async () => null,
    create: async () => {
      throw new Prisma.PrismaClientKnownRequestError('Duplicada', {
        code: 'P2002', clientVersion: '7.8.0',
      });
    },
  },
});
await assert.rejects(concurrentEnrollments.createMatricula({ cur_id: 1, usu_id: 9 }), { status: 400 });

console.log('Verificações de acesso e respostas inválidas: OK');
