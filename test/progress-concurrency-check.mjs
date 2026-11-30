import assert from 'node:assert/strict';
import { MaterialService } from '../dist/src/material/material.service.js';
import { AvaliacaoService } from '../dist/src/avaliacao/avaliacao.service.js';

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

// Simula a fila de FOR UPDATE por matrícula. Não substitui teste em PostgreSQL.
function fixture({ withAssessment = false, approved = true, completed = [] } = {}) {
  const state = { completed: new Set(completed), progress: 0 };
  const firstRead = deferred();
  const continueFirst = deferred();
  const secondWaiting = deferred();
  let reads = 0;
  let queue = Promise.resolve();
  let activeEnrollment = false;
  const attempt = {
    ten_id: 21, usu_id: 7, ava_id: 3, ten_concluida: false,
    ten_questao_atual: 1, ten_prazo_questao: null, ten_total_questoes: 1,
    ten_nota: 0, ten_acertos: 0,
    ava_avaliacao: { modulo: { mod_id: 5, cur_id: 9 } },
    tenQuestaos: [{ que_id: 31, questao: {
      alternativa: [{ alt_id: 41, alt_correta: true }],
    } }],
  };
  const prisma = {
    $transaction: async callback => {
      let unlock;
      let ownsEnrollment = false;
      let ownsAttempt = false;
      const requireEnrollment = () => assert(ownsEnrollment, 'Progresso exige trava da matrícula');
      const tx = {
        $queryRaw: async (sql, id) => {
          const text = sql.join('?');
          assert.match(text, /FOR UPDATE/);
          if (text.includes('ten_tentativa')) {
            assert.equal(ownsEnrollment, false, 'A tentativa deve ser travada antes da matrícula');
            ownsAttempt = true;
            return [{ ten_id: id }];
          }
          assert.match(text, /mac_matricula/);
          assert.equal(id, 1);
          const previous = queue;
          const released = deferred();
          queue = released.promise;
          if (activeEnrollment) secondWaiting.resolve();
          await previous;
          activeEnrollment = true;
          ownsEnrollment = true;
          unlock = () => {
            activeEnrollment = false;
            released.resolve();
          };
          return [{ mac_id: id }];
        },
        mac_matricula: {
          findUnique: async () => ({ mac_id: 1, usu_id: 7, cur_id: 9 }),
          findFirst: async () => ({ mac_id: 1, usu_id: 7, cur_id: 9 }),
          update: async ({ data }) => { requireEnrollment(); state.progress = data.mac_progresso; },
        },
        mat_material: {
          findUnique: async () => ({ mod_modulo: { cur_id: 9 } }),
          findMany: async () => [{ mat_id: 11 }, { mat_id: 12 }],
        },
        mod_modulo: {
          findMany: async () => [{ materais: [{ mat_id: 11 }, { mat_id: 12 }],
            avaliacao: withAssessment ? { ava_id: 3 } : null }],
        },
        pro_progresso: {
          createMany: async ({ data, skipDuplicates }) => {
            requireEnrollment();
            assert.equal(skipDuplicates, true);
            let count = 0;
            for (const row of data) {
              if (!state.completed.has(row.mat_id)) count++;
              state.completed.add(row.mat_id);
            }
            return { count };
          },
          deleteMany: async () => { requireEnrollment(); state.completed.clear(); },
          findMany: async () => {
            requireEnrollment();
            const snapshot = [...state.completed].map(mat_id => ({ mat_id }));
            if (++reads === 1) { firstRead.resolve(); await continueFirst.promise; }
            return snapshot;
          },
        },
        ten_tentativa: {
          findUnique: async () => { assert(ownsAttempt); return structuredClone(attempt); },
          update: async ({ data }) => {
            assert(ownsAttempt);
            requireEnrollment();
            Object.assign(attempt, data);
          },
          findMany: async () => attempt.ten_concluida && attempt.ten_nota >= 7.5 ? [{ ava_id: 3 }] : [],
        },
        res_resposta: { findMany: async () => approved ? [{ que_id: 31, alt_id: 41 }] : [] },
      };
      try { return await callback(tx); }
      finally { if (unlock) unlock(); }
    },
  };
  return { state, firstRead, continueFirst, secondWaiting,
    material: new MaterialService(prisma), assessment: new AvaliacaoService(prisma) };
}

const materials = fixture();
const firstMaterial = materials.material.concluirMaterial(1, 11, 7);
await materials.firstRead.promise;
const secondMaterial = materials.material.concluirMaterial(1, 12, 7);
await materials.secondWaiting.promise;
materials.continueFirst.resolve();
await Promise.all([firstMaterial, secondMaterial]);
assert.equal(materials.state.completed.size, 2);
assert.equal(materials.state.progress, 100);
await materials.material.concluirMaterial(1, 12, 7);
assert.equal(materials.state.completed.size, 2, 'Repetir conclusão continua idempotente');

for (const method of ['recalcularProgresso', 'recalcularProgressoDoUsuario']) {
  const recalculation = fixture();
  const initial = method === 'recalcularProgresso'
    ? recalculation.material[method](1) : recalculation.material[method](1, 7);
  await recalculation.firstRead.promise;
  const completion = recalculation.material.concluirMaterial(1, 11, 7);
  await recalculation.secondWaiting.promise;
  recalculation.continueFirst.resolve();
  await Promise.all([initial, completion]);
  assert.equal(recalculation.state.progress, 50);
}

for (const approved of [true, false]) {
  const mixed = fixture({ withAssessment: true, approved, completed: [11] });
  const finalization = mixed.assessment.finalizarTentativa(21, 7);
  await mixed.firstRead.promise;
  const completion = mixed.material.concluirMaterial(1, 12, 7);
  await mixed.secondWaiting.promise;
  mixed.continueFirst.resolve();
  await Promise.all([finalization, completion]);
  assert.equal(mixed.state.progress, approved ? 100 : 33.33);
  assert.equal(mixed.state.completed.has(11), approved);
}

console.log('Conclusões simultâneas, recálculo, aprovação/reprovação concorrente e idempotência: OK');
