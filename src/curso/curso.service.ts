import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service.js';
import { createCursoDto } from './dto/create-curso.dto.js';
import { s3 } from '../config/aws.js';

import { PutObjectCommand } from '@aws-sdk/client-s3';
import { v4 as uuidv4 } from 'uuid';

@Injectable()
export class CursoService {
    constructor(
        private readonly prismaService: PrismaService,
    ) {}

    async createCurso(
        data: createCursoDto,
        capa: Express.Multer.File,
        conteudoModulo: Express.Multer.File | undefined,
        usuarioId: number,
    ) {
        const bucket = process.env.AWS_BUCKET_NAME;
        const region = process.env.AWS_REGION;

        if (!bucket || !region) {
            throw new Error(
                'AWS_BUCKET_NAME e AWS_REGION devem estar configurados.',
            );
        }

        // Upload da capa do curso
        const capaName =
            `cursos/capas/${uuidv4()}-${capa.originalname}`;

        await s3.send(
            new PutObjectCommand({
                Bucket: bucket,
                Key: capaName,
                Body: capa.buffer,
                ContentType: capa.mimetype,
            }),
        );

        const imageUrl =
            `https://${bucket}.s3.${region}.amazonaws.com/${capaName}`;

        // Upload do conteúdo do módulo
        let moduloUrl = '';

        if (conteudoModulo) {
            const moduloName =
                `cursos/modulos/${uuidv4()}-${conteudoModulo.originalname}`;

            await s3.send(
                new PutObjectCommand({
                    Bucket: bucket,
                    Key: moduloName,
                    Body: conteudoModulo.buffer,
                    ContentType: conteudoModulo.mimetype,
                }),
            );

            moduloUrl =
                `https://${bucket}.s3.${region}.amazonaws.com/${moduloName}`;
        }

        // Criação do curso no banco de dados
        return this.prismaService.cur_curso.create({
            data: {
                cur_titulo: data.cur_titulo,
                cur_descricao: data.cur_descricao,
                professor_id: usuarioId,

                cur_capa_url: imageUrl,
                cur_conteudo_modulos: moduloUrl,

                cur_publico: data.cur_publico,
                cur_n_modulos: data.cur_n_modulos,

                cur_carga_horaria_modulos:
                    data.cur_carga_horaria_modulos ?? '',

                cur_forma_avaliacao:
                    data.cur_forma_avaliacao,

                cur_status: 'PENDENTE',
            },
        });
    }

    async findAllCursos() {
        return this.prismaService.cur_curso.findMany({
            where: {
                cur_status: 'ATIVO',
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
        if (curso.cur_status !== 'ATIVO' && !podeEditar) {
            throw new NotFoundException('Curso não encontrado');
        }

        const matricula = podeEditar ? null : await this.prismaService.mac_matricula.findFirst({
            where: { usu_id: usuarioId, cur_id: curso.cur_id },
            select: { mac_id: true },
        });
        const podeVerMateriais = podeEditar || !!matricula;

        return {
            ...curso,
            cur_conteudo_modulos: podeEditar ? curso.cur_conteudo_modulos : null,
            modulos: curso.modulos.map((modulo) => {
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
                    },
                };
            }),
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
            data: { cur_status: status },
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
