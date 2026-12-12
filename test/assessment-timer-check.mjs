import assert from 'node:assert/strict';
import { AvaliacaoService } from '../dist/src/avaliacao/avaliacao.service.js';

const NativeDate = Date;
let now = NativeDate.parse('2026-11-25T12:00:00.000Z');
class ClockDate extends NativeDate {
  constructor(...args) { super(...(args.length ? args : [now])); }
  static now() { return now; }
}
globalThis.Date = ClockDate;

try {
  const attempt = {
    ten_id: 1, usu_id: 7, ava_id: 3, ten_concluida: false,
    ten_questao_atual: 0, ten_prazo_questao: null,
    ten_total_questoes: 2, ten_nota: 0, ten_acertos: 0,
    ava_avaliacao: {
      ava_titulo: 'Prova', ava_tempo_limite: 1,
      modulo: { mod_id: 5, mod_titulo: 'Módulo', cur_id: 9, cur_curso: { cur_id: 9 } },
    },
    tenQuestaos: [
      { tq_id: 1, que_id: 11, questao: {
        que_id: 11, que_texto: 'Primeira',
        alternativa: [
          { alt_id: 111, alt_texto: 'Correta', alt_correta: true },
          { alt_id: 112, alt_texto: 'Errada', alt_correta: false },
        ],
      } },
      { tq_id: 2, que_id: 12, questao: {
        que_id: 12, que_texto: 'Segunda',
        alternativa: [
          { alt_id: 121, alt_texto: 'Correta', alt_correta: true },
          { alt_id: 122, alt_texto: 'Errada', alt_correta: false },
        ],
      } },
    ],
  };
  const savedAnswers = [];
  let questionQuery;
  const tx = {
    $queryRaw: async () => [{ ten_id: 1 }],
    ten_tentativa: {
      count: async () => 0,
      findUnique: async query => {
        if (query.include.tenQuestaos?.include.questao.select) questionQuery = query;
        return structuredClone(attempt);
      },
      update: async ({ data }) => Object.assign(attempt, data),
    },
    res_resposta: {
      create: async ({ data }) => { savedAnswers.push(data); return data; },
      findMany: async () => structuredClone(savedAnswers),
    },
    mac_matricula: {
      findFirst: async () => ({ mac_id: 20, cur_id: 9 }),
    },
    mat_material: { findMany: async () => [] },
  };
  const service = new AvaliacaoService({
    $transaction: async callback => callback(tx),
  });
  service.recalcularProgressoCurso = async () => ({ mac_progresso: 0 });

  const before = await service.buscarTentativa(1, 7);
  assert.equal(before.iniciada, false);
  assert.equal(before.questao, null);
  assert.equal(questionQuery.include.tenQuestaos.include.questao.select.alternativa.select.alt_correta,
    undefined);
  await assert.rejects(service.abrirTentativa(1, 8), { status: 403 });
  await assert.rejects(service.responderQuestao(1, 7, 11, 111), { status: 400 });

  const opened = await service.abrirTentativa(1, 7);
  assert.equal(opened.questao.que_id, 11);
  const firstDeadline = opened.prazo.getTime();
  assert.equal(firstDeadline, now + 60_000);
  now += 20_000;
  assert.equal((await service.abrirTentativa(1, 7)).prazo.getTime(), firstDeadline);
  await assert.rejects(service.finalizarTentativa(1, 7), { status: 400 });
  await assert.rejects(service.responderQuestao(1, 7, 11, 121), { status: 400 });

  const answered = await service.responderQuestao(1, 7, 11, 111);
  assert.equal(answered.respostaAceita, true);
  assert.equal(answered.questao.que_id, 12);
  assert.equal(savedAnswers.length, 1);
  const secondDeadline = answered.prazo.getTime();
  now += 10_000;
  const resumed = await service.buscarTentativa(1, 7);
  assert.equal(resumed.questao.que_id, 12);
  assert.equal(resumed.prazo.getTime(), secondDeadline);

  now = secondDeadline + 1;
  const late = await service.responderQuestao(1, 7, 12, 121);
  assert.equal(late.respostaAceita, false);
  assert.equal(late.prontaParaFinalizar, true);
  assert.equal(savedAnswers.length, 1);
  const result = await service.finalizarTentativa(1, 7);
  assert.equal(result.acertos, 1);
  assert.equal(result.total, 2);
  assert.equal(attempt.ten_concluida, true);
  await assert.rejects(service.finalizarTentativa(1, 7), { status: 400 });

  attempt.ten_concluida = false;
  attempt.ten_questao_atual = 0;
  attempt.ten_prazo_questao = null;
  savedAnswers.length = 0;
  now += 60_000;
  await service.abrirTentativa(1, 7);
  now += 120_001;
  const fullyExpired = await service.buscarTentativa(1, 7);
  assert.equal(fullyExpired.prontaParaFinalizar, true);
  assert.equal(fullyExpired.questao, null);
  const blankResult = await service.finalizarTentativa(1, 7);
  assert.equal(blankResult.acertos, 0);
  console.log('Prazo, retomada, resposta tardia, expiração total e nota: OK');
} finally {
  globalThis.Date = NativeDate;
}
