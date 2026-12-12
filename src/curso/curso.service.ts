import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service.js';
import { createCursoDto } from './dto/create-curso.dto.js';
import { uploadFile } from '../config/file-storage.js';
import { s3ObjectKey } from '../config/s3-object-key.js';
import { assertCourseEditor } from '../auth/course-access.js';
import { moduleReviewStatus } from '../avaliacao/module-review.js';


@Injectable()
export class CursoService {
    constructor(
        private readonly prismaService: PrismaService,
    ) {}

    async createCurso(data: createCursoDto, usuarioId: number) {
        return this.prismaService.cur_curso.create({
            data: { cur_titulo: data.cur_titulo,
                cur_descricao: data.cur_modulos_propostos.map((m, i) => `Módulo ${i + 1}: ${m.resumo}`).join('\n\n'),
                cur_carga_horaria: data.cur_carga_horaria,
                cur_n_modulos: String(data.cur_modulos_propostos.length),
                cur_modulos_propostos: data.cur_modulos_propostos.map(m => ({ resumo: m.resumo })),
                professor_id: usuarioId, cur_capa_url: '', cur_publicado: false, cur_status: 'PENDENTE' },
        });
    }

    async atualizarCapa(id: number, capa: Express.Multer.File, userId: number, roleId: number) {
        await assertCourseEditor(this.prismaService, id, userId, roleId);
        const name = s3ObjectKey('cursos/capas', capa.originalname);
        const imageUrl = await uploadFile(name, capa);
        return this.prismaService.cur_curso.update({ where: { cur_id: id }, data: { cur_capa_url: imageUrl } });
    }

    async publicar(id: number, userId: number, roleId: number) {
        await assertCourseEditor(this.prismaService, id, userId, roleId);
        const curso = await this.prismaService.cur_curso.findUnique({
            where: { cur_id: id }, include: { modulos: { include: { materais: true } } },
        });
        if (!curso?.cur_capa_url || !curso.modulos.some(m => m.materais.length > 0)) {
            throw new BadRequestException('Adicione uma capa e pelo menos um material em um módulo antes de publicar.');
        }
        return this.prismaService.cur_curso.update({ where: { cur_id: id }, data: { cur_publicado: true } });
    }

    async findAllCursos() {
        return this.prismaService.cur_curso.findMany({
            where: {
                cur_status: 'ATIVO',
                cur_publicado: true,
            },
            select: {
                cur_id: true,
                cur_titulo: true,
                cur_descricao: true,
                cur_capa_url: true,
            },
        });
    }

    async findCursoById(
        id: number,
        usuarioId: number,
        tipoUsuarioId: number,
    ) {
        const curso =
            await this.prismaService.cur_curso.findUnique({
                where: {
                    cur_id: Number(id),
                },
                include: {
                    modulos: {
                        include: {
                            materais: {
                                include: {
                                    tim_tipo_matarial: true,
                                },
                                orderBy: {
                                    mat_ordem: 'asc',
                                },
                            },
                            avaliacao: {
                                include: {
                                    tenTentativas: {
                                        where: {
                                            usu_id: usuarioId,
                                            ten_concluida: true,
                                        },
                                        orderBy: {
                                            ten_dataFim: 'desc',
                                        },
                                        take: 1,
                                        select: {
                                            ten_id: true,
                                            ten_nota: true,
                                            ten_acertos: true,
                                        },
                                    },
                                },
                            },
                        },
                    },
                },
            });

        if (!curso) {
            return null;
        }

        const podeEditar = tipoUsuarioId === 1 ||
            (tipoUsuarioId === 2 && curso.professor_id === usuarioId);
        if ((curso.cur_status !== 'ATIVO' || !curso.cur_publicado) && !podeEditar) {
            throw new NotFoundException('Curso não encontrado');
        }

        const matricula = podeEditar ? null : await this.prismaService.mac_matricula.findFirst({
            where: { usu_id: usuarioId, cur_id: curso.cur_id },
            select: { mac_id: true },
        });
        const podeVerMateriais = podeEditar || !!matricula;

        return {
            ...curso,
            podeEditar,
            cur_conteudo_modulos: podeEditar ? curso.cur_conteudo_modulos : null,
            modulos: await Promise.all(curso.modulos.map(async (modulo) => {
                const materiais = modulo.materais.map((material) =>
                    podeVerMateriais ? material : { ...material, mat_url: null });
                if (!modulo.avaliacao) {
                    return { ...modulo, materais: materiais };
                }

                const tentativa =
                    modulo.avaliacao.tenTentativas[0];

                return {
                    ...modulo,
                    materais: materiais,
                    avaliacao: {
                        ava_id: modulo.avaliacao.ava_id,
                        ava_titulo: modulo.avaliacao.ava_titulo,
                        respondida: !!tentativa,
                        nota: tentativa?.ten_nota ?? null,
                        acertos: tentativa?.ten_acertos ?? null,
                        tentativa_id: tentativa?.ten_id ?? null,
                        revisaoMateriais: matricula ? await moduleReviewStatus(this.prismaService, modulo.avaliacao.ava_id, usuarioId) : null,
                    },
                };
            })),
        };
    }

    async getCursosPorUsuario(usuarioId: number) {
        return this.prismaService.cur_curso.findMany({
            where: {
                professor_id: usuarioId,
            },
            select: {
                cur_id: true,
                cur_titulo: true,
                cur_descricao: true,
                cur_capa_url: true,
                cur_status: true,
                cur_publicado: true,
            },
        });
    }

    async getCursosPendentes() {
        return this.prismaService.cur_curso.findMany({
            where: {
                cur_status: 'PENDENTE',
            },
            include: {
                usu_usuario: {
                    select: {
                        usu_nome: true,
                        usu_email: true,
                        usu_curriculo: true,
                        usu_lattes: true,
                        usu_proposta: true,
                    },
                },
            },
            orderBy: {
                cur_id: 'desc',
            },
        });
    }

    async aprovarCurso(id: number) {
        return this.decidirCurso(id, 'ATIVO');
    }

    async rejeitarCurso(id: number) {
        return this.decidirCurso(id, 'REJEITADO');
    }

    private async decidirCurso(id: number, status: 'ATIVO' | 'REJEITADO') {
        const result = await this.prismaService.cur_curso.updateMany({
            where: { cur_id: id, cur_status: 'PENDENTE' },
            data: { cur_status: status, cur_publicado: false },
        });
        if (result.count === 0) {
            const curso = await this.prismaService.cur_curso.findUnique({
                where: { cur_id: id },
                select: { cur_id: true },
            });
            if (!curso) throw new NotFoundException('Curso não encontrado');
            throw new BadRequestException('Curso já foi analisado');
        }
        return this.prismaService.cur_curso.findUnique({ where: { cur_id: id } });
    }

    findCursoByTitulo(titulo: string) {
        return this.prismaService.cur_curso.findMany({
            where: {
                cur_titulo: {
                    contains: titulo,
                    mode: 'insensitive',
                },
                cur_status: 'ATIVO',
                cur_publicado: true,
            },
            select: {
                cur_id: true,
                cur_titulo: true,
                cur_descricao: true,
                cur_capa_url: true,
            },
        });
    }
}
