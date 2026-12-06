import {
    Injectable,
    BadRequestException,
    NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { Prisma } from '@prisma/client';
import { MaterialService } from '../material/material.service.js';

@Injectable()
export class MatriculaService {
    constructor(
        private readonly prismaService: PrismaService,
        private readonly materialService: MaterialService,
    ) { }

    async createMatricula(data: {
        cur_id: number;
        usu_id: number;
    }) {

        const curso = await this.prismaService.cur_curso.findUnique({
            where: { cur_id: data.cur_id },
            select: { cur_status: true, cur_publicado: true },
        });
        if (!curso) throw new NotFoundException('Curso não encontrado');
        if (curso.cur_status !== 'ATIVO' || !curso.cur_publicado) {
            throw new BadRequestException('Este curso não aceita matrículas');
        }

        const matriculaExistente =
            await this.prismaService.mac_matricula.findFirst({
                where: {
                    usu_id: data.usu_id,
                    cur_id: data.cur_id,
                },
            });

        if (matriculaExistente) {
            throw new BadRequestException(
                'Usuário já matriculado nesse curso',
            );
        }

        try {
            return await this.prismaService.mac_matricula.create({
                data: {
                    cur_id: data.cur_id,
                    usu_id: data.usu_id,
                    mac_progresso: 0,
                },
            });
        } catch (error) {
            if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
                throw new BadRequestException('Usuário já matriculado nesse curso');
            }
            throw error;
        }
    }

    async buscarMatriculaCurso(
        usu_id: number,
        cur_id: number
    ) {
        const matricula = await this.prismaService.mac_matricula.findFirst({
            where: {
                usu_id: usu_id,
                cur_id: cur_id,
            },
        });

        if (!matricula) {
            return null;
        }

        const { progresso } = await this.materialService.recalcularProgressoDoUsuario(
            matricula.mac_id,
            usu_id,
        );
        return {
            matriculado: true,
            progresso,
            mac_id: matricula.mac_id,
        };
    }

    async contarAlunosProfessor(professorId: number) {
        const total = await this.prismaService.mac_matricula.count({
            where: {
                cur_curso: {
                    professor_id: professorId, // id do professor dono do curso
                },
            },
        });

        return {
            totalAlunos: total,
        };
    }
}
