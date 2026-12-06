import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

export async function assertCourseEditor(
    prisma: PrismaService,
    courseId: number,
    userId: number,
    roleId: number,
) {
    const course = await prisma.cur_curso.findUnique({
        where: { cur_id: courseId },
        select: { professor_id: true, cur_status: true },
    });

    if (!course) throw new NotFoundException('Curso não encontrado');
    if (roleId !== 1 && (roleId !== 2 || course.professor_id !== userId)) {
        throw new ForbiddenException('Sem permissão para editar este curso');
    }
    if (course.cur_status !== 'ATIVO') {
        throw new BadRequestException('A proposta precisa ser aprovada antes de preparar o conteúdo.');
    }
}
