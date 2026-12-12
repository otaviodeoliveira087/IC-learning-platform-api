import type { Prisma } from '@prisma/client';

// A segunda reprovação marca a nova leitura. Conclusões anteriores não liberam
// outra tentativa. O histórico de provas permanece intacto.
export async function moduleReviewStatus(tx: Prisma.TransactionClient, avaliacaoId: number, userId: number) {
    const tentativas = await tx.ten_tentativa.findMany({
        where: { ava_id: avaliacaoId, usu_id: userId, ten_concluida: true },
        orderBy: { ten_id: 'asc' }, take: 3,
        select: { ten_nota: true, ten_dataFim: true, ava_avaliacao: { select: { mod_id: true, modulo: { select: { cur_id: true } } } } },
    });
    const obrigatoria = tentativas.length === 2 && tentativas.every(t => t.ten_nota < 7.5);
    if (!obrigatoria) return { obrigatoria: false, liberada: true, total: 0, concluidos: 0, pendentes: [] as number[] };
    const segunda = tentativas[1];
    const materiais = await tx.mat_material.findMany({ where: { mod_id: segunda.ava_avaliacao.mod_id }, select: { mat_id: true } });
    const vistos = await tx.pro_progresso.findMany({
        where: { matricula: { usu_id: userId, cur_id: segunda.ava_avaliacao.modulo.cur_id },
            mat_id: { in: materiais.map(m => m.mat_id) }, concluidoEm: { gte: segunda.ten_dataFim } },
        select: { mat_id: true },
    });
    const ids = new Set(vistos.map(m => m.mat_id));
    const pendentes = materiais.filter(m => !ids.has(m.mat_id)).map(m => m.mat_id);
    return { obrigatoria, liberada: pendentes.length === 0, total: materiais.length, concluidos: materiais.length - pendentes.length, pendentes };
}
