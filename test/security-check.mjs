import assert from 'node:assert/strict';
import { assertCourseEditor } from '../dist/src/auth/course-access.js';
import { AvaliacaoService } from '../dist/src/avaliacao/avaliacao.service.js';
import { MaterialService } from '../dist/src/material/material.service.js';

const prisma = {
  cur_curso: {
    findUnique: async () => ({ professor_id: 7 }),
  },
};
await assert.doesNotReject(assertCourseEditor(prisma, 1, 7, 2));
await assert.doesNotReject(assertCourseEditor(prisma, 1, 9, 1));
await assert.rejects(assertCourseEditor(prisma, 1, 9, 2), { status: 403 });
await assert.rejects(assertCourseEditor(prisma, 1, 7, 3), { status: 403 });

const attempt = {
  usu_id: 7,
  ten_concluida: false,
  tenQuestaos: [{
    que_id: 1,
    questao: { alternativa: [{ alt_id: 10, alt_correta: true }] },
  }],
};
const tx = {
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
await assert.rejects(assessment.buscarTentativa(1, 9), { status: 403 });
await assert.rejects(assessment.buscarResultadoTentativa(1, 9), { status: 403 });
await assert.rejects(assessment.finalizarTentativa(1, [], 9), { status: 403 });
await assert.rejects(assessment.finalizarTentativa(1, [
  { que_id: 1, alt_id: 10 },
  { que_id: 1, alt_id: 10 },
], 7), { status: 400 });
await assert.rejects(assessment.finalizarTentativa(1, [
  { que_id: 1, alt_id: 11 },
], 7), { status: 400 });

tx.ava_avaliacao = assessmentPrisma.ava_avaliacao;
tx.mac_matricula = { findFirst: async () => null };
await assert.rejects(assessment.iniciarProva(1, 7), { status: 403 });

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
  mac_matricula: {
    findUnique: async () => ({ usu_id: 7, cur_id: 1 }),
  },
};
const material = new MaterialService(materialPrisma);
await assert.rejects(material.recalcularProgressoDoUsuario(1, 9), { status: 403 });
await assert.rejects(material.concluirMaterial(1, 1, 9), { status: 403 });

console.log('Verificações de acesso e respostas inválidas: OK');
