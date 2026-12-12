import { BadRequestException } from '@nestjs/common';
import { randomInt } from 'node:crypto';

export function selectUnseenQuestions<T extends { que_id: number }>(bank: T[], usedIds: number[], count: number): T[] {
    const used = new Set(usedIds);
    const available = bank.filter(question => !used.has(question.que_id));
    if (!Number.isSafeInteger(count) || count < 1 || available.length < count) {
        throw new BadRequestException('Não há questões inéditas suficientes para outra prova. O banco de questões precisa ser ampliado pelo responsável.');
    }
    // Fisher–Yates: every remaining question has the same chance of selection.
    for (let i = available.length - 1; i > 0; i--) {
        const j = randomInt(i + 1);
        [available[i], available[j]] = [available[j], available[i]];
    }
    return available.slice(0, count);
}
