import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertCourseEditor } from '../auth/course-access.js';
import { CreateMaterialDto } from './dto/create-material.dto.js';
import { s3 } from '../config/aws.js';
import { s3ObjectKey } from '../config/s3-object-key.js';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { Prisma } from '@prisma/client';
import { lockEnrollmentProgress } from '../prisma/enrollment-progress-lock.js';

@Injectable()
export class MaterialService {

    constructor(
        private readonly prismaService: PrismaService
    ) { }


    async createMaterial(
        data: CreateMaterialDto,
        file: Express.Multer.File,
        userId: number,
        roleId: number,
    ) {
        if (!file) throw new BadRequestException('Arquivo obrigatório');
        const module = await this.prismaService.mod_modulo.findUnique({
            where: { mod_id: Number(data.mod_id) },
            select: { cur_id: true },
        });
        if (!module) throw new NotFoundException('Módulo não encontrado');
        await assertCourseEditor(this.prismaService, module.cur_id, userId, roleId);

        const fileName = s3ObjectKey('cursos/materiais', file.originalname);

        await s3.send(
            new PutObjectCommand({

                Bucket:
                    process.env.AWS_BUCKET_NAME,

                Key:
                    fileName,

                Body:
                    file.buffer,

                ContentType:
                    file.mimetype,

            }),
        );

        const fileUrl =
            `https://${process.env.AWS_BUCKET_NAME}.s3.${process.env.AWS_REGION}.amazonaws.com/${fileName}`;


        return this.prismaService.mat_material.create({

            data: {

                mat_titulo:
                    data.mat_titulo,

                mat_ordem:
                    Number(data.mat_ordem),

                mod_id:
                    Number(data.mod_id),

                tim_id:
                    Number(data.tim_id),

                mat_url:
                    fileUrl,

            },

        });

    }


    async findAllMaterials() {

        return this.prismaService
            .mat_material
            .findMany();

    }


    /*
     * =====================================================
     * CONCLUIR MATERIAL
     * =====================================================
     */

    async concluirMaterial(
        mac_id: number,
        mat_id: number,
        userId: number,
    ) {
        return this.prismaService.$transaction(async tx => {
            const matricula = await this.assertMatriculaOwner(tx, mac_id, userId);
            await lockEnrollmentProgress(tx, mac_id);
            const material = await tx.mat_material.findUnique({
                where: { mat_id },
                select: { mod_modulo: { select: { cur_id: true } } },
            });
            if (!material) throw new NotFoundException('Material não encontrado');
            if (material.mod_modulo.cur_id !== matricula.cur_id) {
                throw new BadRequestException('Material não pertence ao curso da matrícula');
            }
            // ON CONFLICT preserva a transação quando o material já foi concluído.
            await tx.pro_progresso.createMany({
                data: [{ mac_id, mat_id }],
                skipDuplicates: true,
            });
            return this.recalcularProgressoNaTransacao(tx, mac_id);
        });
    }

    private async assertMatriculaOwner(tx: Prisma.TransactionClient, macId: number, userId: number) {
        const matricula = await tx.mac_matricula.findUnique({
            where: { mac_id: macId },
            select: { usu_id: true, cur_id: true },
        });
        if (!matricula) throw new NotFoundException('Matrícula não encontrada');
        if (matricula.usu_id !== userId) {
            throw new ForbiddenException('Matrícula de outro usuário');
        }
        return matricula;
    }

    async recalcularProgressoDoUsuario(macId: number, userId: number) {
        return this.prismaService.$transaction(async tx => {
            await this.assertMatriculaOwner(tx, macId, userId);
            await lockEnrollmentProgress(tx, macId);
            return this.recalcularProgressoNaTransacao(tx, macId);
        });
    }


    /*
     * =====================================================
     * RECALCULAR PROGRESSO
     * =====================================================
     */

    async recalcularProgresso(
        mac_id: number,
    ) {
        return this.prismaService.$transaction(async tx => {
            await lockEnrollmentProgress(tx, mac_id);
            return this.recalcularProgressoNaTransacao(tx, mac_id);
        });
    }

    private async recalcularProgressoNaTransacao(tx: Prisma.TransactionClient, mac_id: number) {

        const matricula =
            await tx.mac_matricula.findUnique({

                where: {
                    mac_id,
                },

                select: {

                    mac_id: true,

                    usu_id: true,

                    cur_id: true,

                },

            });


        if (!matricula) {

            throw new BadRequestException(
                "Matrícula não encontrada",
            );

        }


        /*
         * Busca todos os módulos do curso
         */
        const modulos =
            await tx.mod_modulo.findMany({

                where: {
                    cur_id: matricula.cur_id,
                },

                include: {

                    materais: {
                        select: {
                            mat_id: true,
                        },
                    },

                    avaliacao: {
                        select: {
                            ava_id: true,
                        },
                    },

                },

            });


        /*
         * Materiais concluídos
         */
        const materiaisConcluidos =
            await tx.pro_progresso.findMany({

                where: {
                    mac_id,
                },

                select: {
                    mat_id: true,
                },

            });


        const materiaisConcluidosIds =
            new Set(
                materiaisConcluidos.map(
                    item => item.mat_id
                )
            );


        /*
         * Avaliações aprovadas
         */
        const avaliacoesAprovadas =
            await tx.ten_tentativa.findMany({

                where: {

                    usu_id:
                        matricula.usu_id,

                    ten_concluida:
                        true,

                    ten_nota: {
                        gte: 7.5,
                    },

                    ava_avaliacao: {
                        modulo: {
                            cur_id:
                                matricula.cur_id,
                        },
                    },

                },

                select: {

                    ava_id: true,

                },

            });


        const avaliacoesAprovadasIds =
            new Set(
                avaliacoesAprovadas.map(
                    item => item.ava_id
                )
            );


        /*
         * Calcula materiais + avaliações
         */
        let totalItens = 0;

        let itensConcluidos = 0;


        for (const modulo of modulos) {

            /*
             * MATERIAIS
             */

            totalItens +=
                modulo.materais.length;


            const materiaisModuloConcluidos =
                modulo.materais.filter(
                    material =>
                        materiaisConcluidosIds.has(
                            material.mat_id
                        )
                ).length;


            itensConcluidos +=
                materiaisModuloConcluidos;


            /*
             * AVALIAÇÃO
             */

            if (modulo.avaliacao) {

                totalItens++;


                if (
                    avaliacoesAprovadasIds.has(
                        modulo.avaliacao.ava_id
                    )
                ) {

                    itensConcluidos++;

                }

            }

        }


        /*
         * Calcula progresso
         */
        const progresso =
            totalItens === 0
                ? 0
                : Number(

                    (
                        (itensConcluidos /
                            totalItens) *
                        100

                    ).toFixed(2)

                );


        /*
         * Atualiza matrícula
         */
        await tx.mac_matricula.update({

            where: {
                mac_id,
            },

            data: {

                mac_progresso:
                    progresso,

            },

        });


        return {

            progresso,

            itensConcluidos,

            totalItens,

        };

    }


    /*
     * =====================================================
     * REMOVER PROGRESSO DO MÓDULO
     * =====================================================
     */

    async removerProgressoModulo(
        mac_id: number,
        mod_id: number,
    ) {
        return this.prismaService.$transaction(async tx => {
            await lockEnrollmentProgress(tx, mac_id);
            await tx.pro_progresso.deleteMany({
                where: {
                    mac_id,
                    material: { mod_id },
                },
            });
            return this.recalcularProgressoNaTransacao(tx, mac_id);
        });
    }

}
