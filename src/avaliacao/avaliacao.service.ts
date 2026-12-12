import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockEnrollmentProgress } from '../prisma/enrollment-progress-lock.js';
import { assertCourseEditor } from '../auth/course-access.js';
import { CreateAvaliacaoDto, FinalizarProvaDto } from './dto/create-avaliacao.dto.js';
import { Prisma } from '@prisma/client';
import { selectUnseenQuestions } from './question-bank.js';
import { moduleReviewStatus } from './module-review.js';

@Injectable()
export class AvaliacaoService {

    constructor(
        private prisma: PrismaService,

    ) { }

    async createAvaliacao(
        dto: CreateAvaliacaoDto,
        userId: number,
        roleId: number,
    ) {
        if (!Array.isArray(dto.questoes) || !dto.questoes.length || dto.questoes.some(questao =>
            !questao?.texto?.trim() ||
            !Array.isArray(questao.alternativas) || questao.alternativas.length < 2 ||
            questao.alternativas.some(alternativa => !alternativa?.texto?.trim()) ||
            questao.alternativas.filter(alternativa => alternativa.correta).length !== 1
        )) {
            throw new BadRequestException('Cada questão precisa de enunciado, duas alternativas e exatamente uma resposta correta');
        }

        const module = await this.prisma.mod_modulo.findUnique({
            where: { mod_id: Number(dto.mod_id) },
            select: { cur_id: true },
        });
        if (!module) throw new NotFoundException('Módulo não encontrado');
        await assertCourseEditor(this.prisma, module.cur_id, userId, roleId);

        const quantidade = dto.ava_questoes_por_tentativa ?? 5;
        if (!Number.isSafeInteger(quantidade) || quantidade < 1 || quantidade > 100 || dto.questoes.length < quantidade * 2) {
            throw new BadRequestException('O banco precisa ter pelo menos o dobro de questões por prova, para as duas primeiras tentativas sem repetição. Exemplo: 10 no banco e 5 por prova.');
        }
        const enunciados = dto.questoes.map(q => q.texto.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR'));
        if (new Set(enunciados).size !== enunciados.length) {
            throw new BadRequestException('O banco não pode conter enunciados repetidos.');
        }

        try {
            return await this.prisma.$transaction(
            async (tx) => {

                const existe =
                    await tx.ava_avaliacao.findUnique({

                        where: {
                            mod_id: dto.mod_id
                        }

                    });

                if (existe) {

                    throw new BadRequestException(
                        "Este módulo já possui uma avaliação."
                    );

                }

                const avaliacao =
                    await tx.ava_avaliacao.create({

                        data: {

                            ava_titulo: dto.ava_titulo,

                            ava_tipo: dto.ava_tipo,
                            ava_questoes_por_tentativa: quantidade,

                            ava_tempo_limite:
                                dto.ava_tempo_limite,

                            proctoring:
                                dto.proctoring,

                            mod_id:
                                dto.mod_id
                        }

                    });

                await Promise.all(

                    dto.questoes.map(async (questao) => {

                        const novaQuestao =
                            await tx.que_questao.create({

                                data: {
                                    que_texto: questao.texto,
                                    que_tipo: "OBJETIVA",
                                    ava_id: avaliacao.ava_id
                                }

                            });

                        await tx.alt_alternativa.createMany({

                            data:
                                questao.alternativas.map(a => ({
                                    alt_texto: a.texto,
                                    alt_correta: a.correta,
                                    que_id: novaQuestao.que_id
                                }))

                        });

                    })

                );

                return avaliacao;

            },

            {
                timeout: 20000
            }
            );
        } catch (error) {
            if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
                throw new BadRequestException('Este módulo já possui uma avaliação.');
            }
            throw error;
        }
    }


    async iniciarProva(
        avaId: number,
        usuarioId: number,
    ) {

        return this.prisma.$transaction(async tx => {
            // Duas chamadas simultâneas não podem criar tentativas abertas distintas.
            await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(CAST(${avaId} AS integer), CAST(${usuarioId} AS integer))`;

            /*
             * Busca a avaliação
             */
            const avaliacao =
                await tx.ava_avaliacao.findUnique({

                    where: {
                        ava_id: avaId,
                    },

                    include: {

                        modulo: {
                            select: {
                                mod_id: true,
                                mod_titulo: true,

                                cur_curso: {
                                    select: {
                                        cur_id: true,
                                        cur_titulo: true,
                                    },
                                },
                            },
                        },

                        questoes: {
                            include: {
                                alternativa: {
                                    select: {
                                        alt_id: true,
                                        alt_texto: true,
                                    },
                                },
                            },
                        },

                    },

                });


            if (!avaliacao) {
                throw new NotFoundException(
                    "Avaliação não encontrada."
                );
            }
            if (!avaliacao.questoes.length || avaliacao.ava_tempo_limite < 1) {
                throw new BadRequestException('Avaliação sem questões ou prazo válido');
            }

            const matricula = await tx.mac_matricula.findFirst({
                where: {
                    usu_id: usuarioId,
                    cur_id: avaliacao.modulo.cur_curso.cur_id,
                },
                select: { mac_id: true },
            });
            if (!matricula) {
                throw new ForbiddenException('É necessário estar matriculado no curso');
            }


            /*
 * Busca quantidade de tentativas concluídas
 */
            const qtdTentativas =
                await tx.ten_tentativa.count({
                    where: {
                        usu_id: usuarioId,
                        ava_id: avaId,
                        ten_concluida: true,
                    },
                });

            if (qtdTentativas >= 4) {
                throw new BadRequestException('Você já realizou todas as tentativas disponíveis.');
            }

            /*
             * ==========================================
             * REGRA DE TENTATIVAS
             * ==========================================
             *
             * 0 ou 1 tentativa: iniciar com questões inéditas.
             * 2 reprovações: rever os materiais antes da terceira.
             *
             * 3 tentativas:
             * precisa de autorização do professor.
             *
             * Mais de 3:
             * não pode realizar novamente.
             */

            if (qtdTentativas >= 3) {

                /*
                 * Busca autorização aprovada
                 */
                const revisao =
                    await tx.rev_revisao_avaliacao.findFirst({

                        where: {

                            usu_id: usuarioId,

                            ava_id: avaId,

                            rev_status: "APROVADA",

                        },

                        orderBy: {

                            rev_id: "desc",

                        },

                    });


                /*
                 * Não possui autorização
                 */
                if (!revisao) {

                    throw new BadRequestException(
                        qtdTentativas === 3
                            ? "Você atingiu o limite de 3 tentativas. Solicite autorização ao professor para realizar uma nova tentativa."
                            : "Você não possui autorização para realizar uma nova tentativa."
                    );

                }

            }

            const tentativaEmAndamento = await tx.ten_tentativa.findFirst({
                where: { usu_id: usuarioId, ava_id: avaId, ten_concluida: false },
                orderBy: { ten_id: 'desc' },
                select: {
                    ten_id: true,
                },
            });
            if (tentativaEmAndamento) {
                return {
                    tentativaId: tentativaEmAndamento.ten_id,
                };
            }


            /*
             * Seleciona as questões
             */
            const historico = await tx.ten_questao.findMany({
                where: { tentativa: { ava_id: avaId, usu_id: usuarioId } },
                select: { que_id: true },
            });
            if (qtdTentativas === 2) {
                await lockEnrollmentProgress(tx, matricula.mac_id);
                const revisao = await moduleReviewStatus(tx, avaId, usuarioId);
                if (revisao.obrigatoria && !revisao.liberada) {
                    throw new BadRequestException('Antes da terceira tentativa, reveja e conclua novamente todos os materiais deste módulo.');
                }
            }
            // As duas primeiras provas são disjuntas. Após a revisão, o sorteio
            // volta ao banco completo; retomadas conservam a seleção persistida.
            const questoes = selectUnseenQuestions(avaliacao.questoes,
                qtdTentativas < 2 ? historico.map(q => q.que_id) : [], avaliacao.ava_questoes_por_tentativa);


            /*
             * Cria nova tentativa
             */
            const tentativa =
                await tx.ten_tentativa.create({

                    data: {

                        usu_id:
                            usuarioId,

                        ava_id:
                            avaId,

                        ten_nota:
                            0,

                        ten_acertos:
                            0,

                        ten_total_questoes:
                            questoes.length,

                        ten_concluida:
                            false,

                        ten_dataInicio:
                            new Date(),

                        ten_dataFim:
                            new Date(),

                    },

                });


            /*
             * Relaciona questões
             */
            await tx.ten_questao.createMany({

                data:
                    questoes.map(q => ({

                        ten_id:
                            tentativa.ten_id,

                        que_id:
                            q.que_id,

                    })),

            });


            return {

                tentativaId:
                    tentativa.ten_id,

                titulo:
                    avaliacao.ava_titulo,

                modulo:
                    avaliacao.modulo.mod_id,

                modulo_titulo:
                    avaliacao.modulo.mod_titulo,

                curso:
                    avaliacao.modulo.cur_curso.cur_id,

                tempo:
                    avaliacao.ava_tempo_limite,
                total: questoes.length,

            };

        });

    }

    async findAvaliacaoById(
        id: number,
        userId: number,
        roleId: number,
    ) {
        const avaliacao = await this.prisma.ava_avaliacao.findUnique({

            where: {
                ava_id: id
            },

            include: {
                modulo: {
                    select: {
                        cur_curso: { select: { professor_id: true } },
                    },
                },
                questoes: {
                    include: {
                        alternativa: {
                            select: { alt_id: true, alt_texto: true, que_id: true },
                        }
                    }
                }
            }
        });

        if (!avaliacao) {
            return null;
        }

        const podeEditar = roleId === 1 ||
            (roleId === 2 && avaliacao.modulo.cur_curso.professor_id === userId);
        if (!podeEditar) throw new ForbiddenException('Sem permissão para visualizar esta avaliação');

        return {
            ...avaliacao,
            questoes: avaliacao.questoes,
        };
    }

    private async carregarTentativa(tx: any, id: number, userId: number) {
        // Serializa respostas, recargas e expirações da mesma tentativa.
        await tx.$queryRaw`SELECT "ten_id" FROM "ten_tentativa" WHERE "ten_id" = ${id} FOR UPDATE`;
        const tentativa = await tx.ten_tentativa.findUnique({
            where: { ten_id: id },
            include: {
                ava_avaliacao: {
                    include: {
                        modulo: {
                            select: {
                                mod_id: true,
                                mod_titulo: true,
                                cur_curso: { select: { cur_id: true } },
                            },
                        },
                    },
                },
                tenQuestaos: {
                    orderBy: { tq_id: 'asc' },
                    include: {
                        questao: {
                            select: {
                                que_id: true,
                                que_texto: true,
                                alternativa: {
                                    select: { alt_id: true, alt_texto: true },
                                },
                            },
                        },
                    },
                },
            },
        });
        if (!tentativa) throw new NotFoundException('Tentativa não encontrada');
        if (tentativa.usu_id !== userId)
            throw new ForbiddenException('Tentativa de outro usuário');
        return tentativa;
    }

    private async avancarQuestoesExpiradas(tx: any, tentativa: any) {
        if (tentativa.ten_concluida || !tentativa.ten_prazo_questao) return;
        const duracao = tentativa.ava_avaliacao.ava_tempo_limite * 60_000;
        const agora = Date.now();
        let indice = tentativa.ten_questao_atual;
        let prazo = tentativa.ten_prazo_questao.getTime();
        while (indice < tentativa.tenQuestaos.length && prazo <= agora) {
            indice++;
            prazo += duracao;
        }
        if (indice === tentativa.ten_questao_atual) return;
        tentativa.ten_questao_atual = indice;
        tentativa.ten_prazo_questao = indice < tentativa.tenQuestaos.length
            ? new Date(prazo) : null;
        await tx.ten_tentativa.update({
            where: { ten_id: tentativa.ten_id },
            data: {
                ten_questao_atual: tentativa.ten_questao_atual,
                ten_prazo_questao: tentativa.ten_prazo_questao,
            },
        });
    }

    private estadoTentativa(tentativa: any) {
        const iniciada = tentativa.ten_prazo_questao !== null ||
            tentativa.ten_questao_atual > 0;
        const prontaParaFinalizar = !tentativa.ten_concluida &&
            tentativa.ten_questao_atual >= tentativa.tenQuestaos.length && iniciada;
        return {
            tentativaId: tentativa.ten_id,
            titulo: tentativa.ava_avaliacao.ava_titulo,
            tempo: tentativa.ava_avaliacao.ava_tempo_limite,
            modulo_titulo: tentativa.ava_avaliacao.modulo.mod_titulo,
            curso: tentativa.ava_avaliacao.modulo.cur_curso.cur_id,
            total: tentativa.tenQuestaos.length,
            indiceAtual: tentativa.ten_questao_atual,
            prazo: tentativa.ten_prazo_questao,
            agora: new Date(),
            questao: iniciada && !prontaParaFinalizar && !tentativa.ten_concluida
                ? tentativa.tenQuestaos[tentativa.ten_questao_atual]?.questao ?? null
                : null,
            iniciada,
            prontaParaFinalizar,
            concluida: tentativa.ten_concluida,
        };
    }

    async buscarTentativa(id: number, userId: number) {
        return this.prisma.$transaction(async tx => {
            const tentativa = await this.carregarTentativa(tx, id, userId);
            await this.avancarQuestoesExpiradas(tx, tentativa);
            return this.estadoTentativa(tentativa);
        });
    }

    async abrirTentativa(id: number, userId: number) {
        return this.prisma.$transaction(async tx => {
            const tentativa = await this.carregarTentativa(tx, id, userId);
            if (tentativa.ten_concluida)
                throw new BadRequestException('Essa prova já foi finalizada');
            if (!tentativa.ten_prazo_questao && tentativa.ten_questao_atual === 0) {
                const agora = new Date();
                tentativa.ten_dataInicio = agora;
                tentativa.ten_prazo_questao = new Date(
                    agora.getTime() + tentativa.ava_avaliacao.ava_tempo_limite * 60_000);
                await tx.ten_tentativa.update({
                    where: { ten_id: id },
                    data: {
                        ten_dataInicio: tentativa.ten_dataInicio,
                        ten_prazo_questao: tentativa.ten_prazo_questao,
                    },
                });
            }
            await this.avancarQuestoesExpiradas(tx, tentativa);
            return this.estadoTentativa(tentativa);
        });
    }

    async responderQuestao(id: number, userId: number, queId: number, altId: number) {
        if (!Number.isSafeInteger(queId) || !Number.isSafeInteger(altId))
            throw new BadRequestException('Resposta inválida');
        return this.prisma.$transaction(async tx => {
            const tentativa = await this.carregarTentativa(tx, id, userId);
            if (tentativa.ten_concluida)
                throw new BadRequestException('Essa prova já foi finalizada');
            if (!tentativa.ten_prazo_questao && tentativa.ten_questao_atual === 0)
                throw new BadRequestException('Inicie a prova antes de responder');
            await this.avancarQuestoesExpiradas(tx, tentativa);
            const atual = tentativa.tenQuestaos[tentativa.ten_questao_atual]?.questao;
            if (!atual || !tentativa.ten_prazo_questao || atual.que_id !== queId)
                return { ...this.estadoTentativa(tentativa), respostaAceita: false };
            if (!atual.alternativa.some((alt: any) => alt.alt_id === altId))
                throw new BadRequestException('Alternativa não pertence à questão');

            await tx.res_resposta.create({
                data: { ten_id: id, que_id: queId, alt_id: altId },
            });
            tentativa.ten_questao_atual++;
            tentativa.ten_prazo_questao = tentativa.ten_questao_atual < tentativa.tenQuestaos.length
                ? new Date(Date.now() + tentativa.ava_avaliacao.ava_tempo_limite * 60_000)
                : null;
            await tx.ten_tentativa.update({
                where: { ten_id: id },
                data: {
                    ten_questao_atual: tentativa.ten_questao_atual,
                    ten_prazo_questao: tentativa.ten_prazo_questao,
                },
            });
            return { ...this.estadoTentativa(tentativa), respostaAceita: true };
        });
    }

    private async recalcularProgressoCurso(
        tx: any,
        matriculaId: number,
        usuarioId: number,
        cursoId: number,
    ) {

        const modulos = await tx.mod_modulo.findMany({

            where: {
                cur_id: cursoId,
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
         * Materiais concluídos pelo aluno
         */

        const materiaisConcluidos =
            await tx.pro_progresso.findMany({

                where: {
                    mac_id: matriculaId,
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
         * Avaliações aprovadas pelo aluno
         */

        const avaliacoesAprovadas =
            await tx.ten_tentativa.findMany({

                where: {

                    usu_id: usuarioId,

                    ten_concluida: true,

                    ten_nota: {
                        gte: 7.5,
                    },

                    ava_avaliacao: {
                        modulo: {
                            cur_id: cursoId,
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


        let totalItens = 0;

        let itensConcluidos = 0;


        /*
         * Calcula materiais + avaliações
         */

        for (const modulo of modulos) {

            /*
             * =========================
             * MATERIAIS
             * =========================
             */

            totalItens += modulo.materais.length;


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
             * =========================
             * AVALIAÇÃO
             * =========================
             */

            if (modulo.avaliacao) {

                /*
                 * A avaliação conta como
                 * mais um item do curso.
                 */

                totalItens++;


                /*
                 * Só conta como concluída
                 * se tiver nota >= 7.5
                 */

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
         * Calcula percentual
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
                mac_id: matriculaId,
            },

            data: {
                mac_progresso: progresso,
            },

        });


        return progresso;
    }

    async finalizarTentativa(
        tentativaId: number,
        userId: number,
    ) {

        return this.prisma.$transaction(async tx => {
            await tx.$queryRaw`SELECT "ten_id" FROM "ten_tentativa" WHERE "ten_id" = ${tentativaId} FOR UPDATE`;

            /*
             * ==========================================
             * 1. BUSCA A TENTATIVA
             * ==========================================
             */

            const tentativa =
                await tx.ten_tentativa.findUnique({

                    where: {
                        ten_id: tentativaId,
                    },

                    include: {

                        ava_avaliacao: {
                            include: {
                                modulo: true,
                            },
                        },

                        tenQuestaos: {
                            include: {
                                questao: {
                                    include: {
                                        alternativa: true,
                                    },
                                },
                            },
                        },

                    },

                });


            if (!tentativa) {

                throw new NotFoundException(
                    "Tentativa não encontrada."
                );

            }

            if (tentativa.usu_id !== userId) {
                throw new ForbiddenException('Tentativa de outro usuário');
            }


            /*
             * Impede finalizar duas vezes
             */

            if (tentativa.ten_concluida) {

                throw new BadRequestException(
                    "Essa prova já foi finalizada."
                );

            }

            await this.avancarQuestoesExpiradas(tx, tentativa);
            if (tentativa.ten_questao_atual < tentativa.tenQuestaos.length) {
                throw new BadRequestException('Ainda há questões com tempo disponível');
            }


            /*
             * ==========================================
             * 2. CORRIGE AS RESPOSTAS
             * ==========================================
             */

            const respostasSalvas = await tx.res_resposta.findMany({
                where: { ten_id: tentativa.ten_id },
                select: { que_id: true, alt_id: true },
            });
            let acertos = 0;
            for (const item of tentativa.tenQuestaos) {
                const resposta = respostasSalvas.find(r => r.que_id === item.que_id);
                const correta = item.questao.alternativa.find(a => a.alt_correta);
                if (resposta && correta?.alt_id === resposta.alt_id) acertos++;
            }


            /*
             * ==========================================
             * 3. CALCULA NOTA
             * ==========================================
             */

            const totalQuestoes =
                tentativa.ten_total_questoes;


            const nota =
                totalQuestoes === 0
                    ? 0
                    : Number(
                        (
                            (acertos /
                                totalQuestoes) *
                            10
                        ).toFixed(2)
                    );


            /*
             * >= 7.5 = aprovado
             */

            const aprovado =
                nota >= 7.5;


            /*
             * ==========================================
             * 4. BUSCA MATRÍCULA
             * ==========================================
             */

            const matricula =
                await tx.mac_matricula.findFirst({

                    where: {

                        usu_id:
                            tentativa.usu_id,

                        cur_id:
                            tentativa
                                .ava_avaliacao
                                .modulo
                                .cur_id,

                    },

                });


            if (!matricula) {

                throw new NotFoundException(
                    "Matrícula não encontrada."
                );

            }


            /*
             * ==========================================
             * 5. SE REPROVOU
             * ==========================================
             *
             * Após a segunda reprovação:
             *
             * - Remove progresso dos materiais
             *   daquele módulo.
             *
             * - A avaliação também NÃO conta
             *   para o progresso.
             *
             */

            await lockEnrollmentProgress(tx, matricula.mac_id);

            const concluidas = await tx.ten_tentativa.count({
                where: { ava_id: tentativa.ava_id, usu_id: userId, ten_concluida: true },
            });
            if (!aprovado && concluidas === 1 && await tx.ten_tentativa.count({
                where: { ava_id: tentativa.ava_id, usu_id: userId, ten_concluida: true, ten_nota: { lt: 7.5 } },
            }) === 1) {

                const materiaisModulo =
                    await tx.mat_material.findMany({

                        where: {

                            mod_id:
                                tentativa
                                    .ava_avaliacao
                                    .modulo
                                    .mod_id,

                        },

                        select: {

                            mat_id: true,

                        },

                    });


                const materialIds =
                    materiaisModulo.map(
                        material =>
                            material.mat_id
                    );


                /*
                 * Remove progresso dos materiais
                 * pertencentes ao módulo.
                 */

                if (materialIds.length > 0) {

                    await tx.pro_progresso.deleteMany({

                        where: {

                            mac_id:
                                matricula.mac_id,

                            mat_id: {
                                in: materialIds,
                            },

                        },

                    });

                }

            }


            /*
             * ==========================================
             * 6. FINALIZA A TENTATIVA
             * ==========================================
             */

            await tx.ten_tentativa.update({

                where: {

                    ten_id:
                        tentativa.ten_id,

                },

                data: {

                    ten_concluida:
                        true,

                    ten_acertos:
                        acertos,

                    ten_nota:
                        nota,

                    ten_dataFim:
                        new Date(),

                },

            });


            /*
             * ==========================================
             * 7. RECALCULA PROGRESSO
             * ==========================================
             *
             * Aqui está a parte importante.
             *
             * A função considera:
             *
             * - materiais concluídos
             * - avaliações aprovadas
             *
             */

            const progresso =
                await this.recalcularProgressoCurso(

                    tx,

                    matricula.mac_id,

                    tentativa.usu_id,

                    matricula.cur_id,

                );


            /*
             * ==========================================
             * 8. RETORNO
             * ==========================================
             */

            return {

                nota,

                acertos,

                total:
                    totalQuestoes,

                progresso,

                aprovado,

            };

        });

    }
    async finalizarProva(
        dto: FinalizarProvaDto,
    ) {

        return this.prisma.$transaction(async tx => {
            await tx.$queryRaw`SELECT "ten_id" FROM "ten_tentativa" WHERE "ten_id" = ${dto.tentativaId} FOR UPDATE`;

            /*
             * 1. Busca a tentativa
             */

            const tentativa =
                await tx.ten_tentativa.findUnique({

                    where: {
                        ten_id: dto.tentativaId
                    },

                    include: {
                        ava_avaliacao: {
                            include: {
                                modulo: true
                            }
                        }
                    }

                });

            if (!tentativa) {
                throw new NotFoundException(
                    "Tentativa não encontrada."
                );
            }

            if (tentativa.ten_concluida) {
                throw new BadRequestException(
                    "Essa prova já foi finalizada."
                );
            }


            /*
             * 2. Busca as questões da tentativa
             */

            const questoesTentativa =
                await tx.ten_questao.findMany({

                    where: {
                        ten_id: tentativa.ten_id
                    },

                    include: {
                        questao: {
                            include: {
                                alternativa: true
                            }
                        }
                    }

                });


            /*
             * 3. Corrige as respostas
             */

            let acertos = 0;

            for (const resposta of dto.respostas) {

                const questao =
                    questoesTentativa.find(
                        q => q.que_id === resposta.que_id
                    );

                if (!questao) {
                    continue;
                }


                const correta =
                    questao.questao.alternativa.find(
                        a => a.alt_correta
                    );


                if (correta?.alt_id === resposta.alt_id) {
                    acertos++;
                }


                /*
                 * Evita duplicar respostas
                 */

                const existe =
                    await tx.res_resposta.findFirst({

                        where: {
                            ten_id: tentativa.ten_id,
                            que_id: resposta.que_id
                        }

                    });


                if (!existe) {

                    await tx.res_resposta.create({

                        data: {

                            ten_id: tentativa.ten_id,

                            que_id: resposta.que_id,

                            alt_id: resposta.alt_id

                        }

                    });

                }

            }


            /*
             * 4. Calcula a nota
             */

            const nota =
                Number(
                    (
                        (acertos / questoesTentativa.length) * 10
                    ).toFixed(2)
                );


            const aprovado = nota >= 7.5;


            /*
             * 5. Busca a matrícula do aluno
             */

            const matricula =
                await tx.mac_matricula.findFirst({

                    where: {

                        usu_id: tentativa.usu_id,

                        cur_id:
                            tentativa.ava_avaliacao.modulo.cur_id

                    }

                });


            if (!matricula) {

                throw new NotFoundException(
                    "Matrícula não encontrada."
                );

            }


            /*
             * 6. Se REPROVOU:
             *
             * Remove o progresso dos materiais
             * pertencentes ao módulo da avaliação.
             */

            await lockEnrollmentProgress(tx, matricula.mac_id);

            if (!aprovado) {

                const materiaisModulo =
                    await tx.mat_material.findMany({

                        where: {

                            mod_id:
                                tentativa.ava_avaliacao.modulo.mod_id

                        },

                        select: {

                            mat_id: true

                        }

                    });


                const materialIds =
                    materiaisModulo.map(
                        material => material.mat_id
                    );


                /*
                 * Remove somente os materiais desse módulo
                 * da matrícula desse aluno.
                 */

                if (materialIds.length > 0) {

                    await tx.pro_progresso.deleteMany({

                        where: {

                            mac_id: matricula.mac_id,

                            mat_id: {
                                in: materialIds
                            }

                        }

                    });

                }


                /*
                 * 7. Recalcula o progresso geral do curso
                 */

                const totalMateriais =
                    await tx.mat_material.count({

                        where: {

                            mod_modulo: {
                                cur_id: matricula.cur_id
                            }

                        }

                    });


                const materiaisConcluidos =
                    await tx.pro_progresso.count({

                        where: {

                            mac_id: matricula.mac_id

                        }

                    });


                const progresso =
                    totalMateriais === 0
                        ? 0
                        : Number(
                            (
                                (materiaisConcluidos /
                                    totalMateriais) *
                                100
                            ).toFixed(2)
                        );


                /*
                 * 8. Salva o novo progresso na matrícula
                 */

                await tx.mac_matricula.update({

                    where: {

                        mac_id: matricula.mac_id

                    },

                    data: {

                        mac_progresso: progresso

                    }

                });


                /*
                 * 9. Finaliza a tentativa
                 */

                await tx.ten_tentativa.update({

                    where: {

                        ten_id: tentativa.ten_id

                    },

                    data: {

                        ten_concluida: true,

                        ten_acertos: acertos,

                        ten_nota: nota,

                        ten_dataFim: new Date()

                    }

                });


                return {

                    nota,

                    acertos,

                    total: questoesTentativa.length,

                    progresso,

                    aprovado: false

                };

            }


            /*
             * 10. Se foi aprovado:
             *
             * Mantém os materiais e o progresso atual.
             */

            await tx.ten_tentativa.update({

                where: {

                    ten_id: tentativa.ten_id

                },

                data: {

                    ten_concluida: true,

                    ten_acertos: acertos,

                    ten_nota: nota,

                    ten_dataFim: new Date()

                }

            });


            return {

                nota,

                acertos,

                total: questoesTentativa.length,

                progresso: matricula.mac_progresso,

                aprovado: true

            };

        });

    }

    async buscarResultadoTentativa(tentativaId: number, userId: number) {

        const tentativa =
            await this.prisma.ten_tentativa.findUnique({

                where: {
                    ten_id: tentativaId,
                },

                include: {

                    ava_avaliacao: {

                        include: {

                            modulo: {

                                select: {
                                    mod_id: true,
                                    mod_titulo: true,
                                    cur_id: true,
                                },

                            },

                        },

                    },

                    tenQuestaos: {

                        include: {

                            questao: {

                                include: {

                                    alternativa: true,

                                },

                            },

                        },

                    },

                    resRespostas: true,

                },

            });


        if (!tentativa) {

            throw new NotFoundException(
                "Tentativa não encontrada."
            );

        }

        if (tentativa.usu_id !== userId) {
            throw new ForbiddenException('Tentativa de outro usuário');
        }

        if (!tentativa.ten_concluida) {
            throw new ForbiddenException('O resultado só pode ser consultado após finalizar a prova');
        }


        /*
         * Busca a solicitação de revisão dessa tentativa
         */
        const solicitacaoRevisao =
            await this.prisma.rev_revisao_avaliacao.findFirst({

                where: {
                    ten_id: tentativaId,
                },

                orderBy: {
                    rev_data: "desc",
                },

                select: {

                    rev_id: true,

                    rev_status: true,

                    rev_motivo: true,

                    rev_resposta: true,

                    rev_data: true,

                    rev_data_analise: true,

                },

            });


        /*
         * Monta o resultado de cada questão
         */
        const respostas =
            tentativa.tenQuestaos.map((item) => {

                /*
                 * Procura a resposta dada pelo aluno
                 */
                const respostaAluno =
                    tentativa.resRespostas.find(
                        (resposta) =>
                            resposta.que_id === item.que_id
                    );


                /*
                 * Encontra a alternativa correta
                 */
                const alternativaCorreta =
                    item.questao.alternativa.find(
                        (alternativa) =>
                            alternativa.alt_correta === true
                    );


                /*
                 * Encontra a alternativa escolhida
                 */
                const alternativaSelecionada =
                    respostaAluno
                        ? item.questao.alternativa.find(
                            (alternativa) =>
                                alternativa.alt_id ===
                                respostaAluno.alt_id
                        )
                        : null;


                /*
                 * Verifica se acertou
                 */
                const correta =
                    !!respostaAluno &&
                    respostaAluno.alt_id ===
                    alternativaCorreta?.alt_id;


                return {

                    questaoId:
                        item.questao.que_id,

                    pergunta:
                        item.questao.que_texto,

                    alternativaSelecionada:
                        alternativaSelecionada
                            ? {

                                id:
                                    alternativaSelecionada.alt_id,

                                texto:
                                    alternativaSelecionada.alt_texto,

                            }
                            : null,

                    alternativaCorreta:
                        alternativaCorreta
                            ? {

                                id:
                                    alternativaCorreta.alt_id,

                                texto:
                                    alternativaCorreta.alt_texto,

                            }
                            : null,

                    correta,

                };

            });


        /*
         * Retorno utilizado pelo frontend
         */
        return {

            tentativaId:
                tentativa.ten_id,


            avaliacao: {

                id:
                    tentativa.ava_avaliacao.ava_id,

                titulo:
                    tentativa.ava_avaliacao.ava_titulo,

            },


            modulo: {

                id:
                    tentativa.ava_avaliacao.modulo.mod_id,

                titulo:
                    tentativa.ava_avaliacao.modulo.mod_titulo,

            },


            nota:
                tentativa.ten_nota,


            acertos:
                tentativa.ten_acertos,


            total:
                tentativa.ten_total_questoes,


            aprovado:
                tentativa.ten_nota >= 7.5,


            dataInicio:
                tentativa.ten_dataInicio,


            dataFim:
                tentativa.ten_dataFim,


            cursoId: tentativa.ava_avaliacao.modulo.cur_id,
            respostas,
            revisaoMateriais: await moduleReviewStatus(this.prisma, tentativa.ava_id, userId),


            /*
             * Solicitação de revisão
             */
            solicitacaoRevisao:
                solicitacaoRevisao
                    ? {

                        id:
                            solicitacaoRevisao.rev_id,

                        status:
                            solicitacaoRevisao.rev_status,

                        motivo:
                            solicitacaoRevisao.rev_motivo,

                        resposta:
                            solicitacaoRevisao.rev_resposta,

                        data:
                            solicitacaoRevisao.rev_data,

                        dataAnalise:
                            solicitacaoRevisao.rev_data_analise,

                    }
                    : null,

        };

    }

    async solicitarRevisao(tentativaId: number, usuarioId: number, justificativa?: string) {

        const tentativa =
            await this.prisma.ten_tentativa.findUnique({

                where: {
                    ten_id: tentativaId,
                },

                include: {

                    ava_avaliacao: true,

                },

            });


        if (!tentativa) {

            throw new NotFoundException(
                "Tentativa não encontrada."
            );

        }


        /*
         * Verifica se pertence ao aluno
         */
        if (tentativa.usu_id !== usuarioId) {

            throw new BadRequestException(
                "Essa tentativa não pertence ao usuário."
            );

        }


        /*
         * Só pode solicitar depois de finalizar
         */
        if (!tentativa.ten_concluida) {

            throw new BadRequestException(
                "A tentativa ainda não foi finalizada."
            );

        }


        /*
         * Só pode solicitar se reprovado
         */
        if (tentativa.ten_nota >= 7.5) {

            throw new BadRequestException(
                "Não é possível solicitar uma nova tentativa após aprovação."
            );

        }

        const concluidas = await this.prisma.ten_tentativa.count({
            where: {
                usu_id: usuarioId,
                ava_id: tentativa.ava_id,
                ten_concluida: true,
            },
        });
        if (concluidas < 3 || concluidas >= 4) {
            throw new BadRequestException('Solicitação disponível após três tentativas reprovadas.');
        }


        /*
         * Verifica se já existe solicitação
         */
        const existente =
            await this.prisma.rev_revisao_avaliacao.findFirst({

                where: {

                    ten_id:
                        tentativaId,

                    rev_status: {
                        in: [
                            "PENDENTE",
                            "APROVADA",
                        ],
                    },

                },

            });


        if (existente) {

            throw new BadRequestException(
                existente.rev_status === "PENDENTE"
                    ? "Já existe uma solicitação pendente."
                    : "Essa tentativa já possui autorização para uma nova realização."
            );

        }


        /*
         * Cria solicitação
         */
        try {
            return await this.prisma.rev_revisao_avaliacao.create({

            data: {

                ten_id:
                    tentativa.ten_id,

                usu_id:
                    tentativa.usu_id,

                ava_id:
                    tentativa.ava_avaliacao.ava_id,

                rev_motivo:
                    justificativa || null,

                rev_status:
                    "PENDENTE",

            },

            });
        } catch (error) {
            if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
                throw new BadRequestException('Já existe uma solicitação pendente ou aprovada para esta tentativa.');
            }
            throw error;
        }

    }

    async buscarSolicitacoesRevisaoProfessor(
        professorId: number
    ) {

        const solicitacoes =
            await this.prisma.rev_revisao_avaliacao.findMany({

                where: {

                    rev_status: "PENDENTE",

                    ava_avaliacao: {

                        modulo: {

                            cur_curso: {

                                professor_id: professorId,

                            },

                        },

                    },

                },

                orderBy: {

                    rev_data: "asc",

                },

                include: {

                    usu_usuario: {

                        select: {

                            usu_id: true,
                            usu_nome: true,
                            usu_email: true,

                        },

                    },

                    ava_avaliacao: {

                        select: {

                            ava_id: true,
                            ava_titulo: true,

                            modulo: {

                                select: {

                                    mod_id: true,
                                    mod_titulo: true,

                                    cur_curso: {

                                        select: {

                                            cur_id: true,
                                            cur_titulo: true,

                                        },

                                    },

                                },

                            },

                        },

                    },

                    ten_tentativa: {

                        select: {

                            ten_id: true,
                            ten_nota: true,
                            ten_acertos: true,
                            ten_total_questoes: true,
                            ten_dataInicio: true,
                            ten_dataFim: true,
                            ten_concluida: true,

                        },

                    },

                },

            });

        return solicitacoes;
    }

    async aprovarSolicitacaoRevisao(revisaoId: number, professorId: number) {

        const revisao =
            await this.prisma.rev_revisao_avaliacao.findUnique({

                where: {
                    rev_id: revisaoId,
                },

                include: {

                    ava_avaliacao: {

                        include: {

                            modulo: {

                                include: {

                                    cur_curso: true,

                                },

                            },

                        },

                    },

                },

            });


        if (!revisao) {

            throw new NotFoundException(
                "Solicitação não encontrada."
            );

        }


        /*
         * Verifica se a solicitação
         * pertence a um curso do professor.
         */

        if (revisao.ava_avaliacao.modulo.cur_curso.professor_id !== professorId) {

            throw new BadRequestException(
                "Você não possui permissão para analisar esta solicitação."
            );

        }


        if (revisao.rev_status !== "PENDENTE") {

            throw new BadRequestException(
                "Esta solicitação já foi analisada."
            );

        }


        const atualizacao = await this.prisma.rev_revisao_avaliacao.updateMany({

            where: {

                rev_id: revisaoId,
                rev_status: "PENDENTE",

            },

            data: {

                rev_status: "APROVADA",

                rev_data_analise: new Date(),

            },

        });

        if (atualizacao.count !== 1) {
            throw new BadRequestException("Esta solicitação já foi analisada.");
        }

        return this.prisma.rev_revisao_avaliacao.findUnique({ where: { rev_id: revisaoId } });

    }

    async rejeitarSolicitacaoRevisao(revisaoId: number, professorId: number) {

        const revisao =
            await this.prisma.rev_revisao_avaliacao.findUnique({

                where: {
                    rev_id: revisaoId,
                },

                include: {

                    ava_avaliacao: {

                        include: {

                            modulo: {

                                include: {

                                    cur_curso: true,

                                },

                            },

                        },

                    },

                },

            });


        if (!revisao) {

            throw new NotFoundException(
                "Solicitação não encontrada."
            );

        }


        /*
         * Segurança:
         * verifica se o professor é dono do curso.
         */

        if (revisao.ava_avaliacao.modulo.cur_curso.professor_id !== professorId) {

            throw new BadRequestException(
                "Você não possui permissão para analisar esta solicitação."
            );

        }


        if (revisao.rev_status !== "PENDENTE") {

            throw new BadRequestException(
                "Esta solicitação já foi analisada."
            );

        }


        const atualizacao = await this.prisma.rev_revisao_avaliacao.updateMany({

            where: {

                rev_id: revisaoId,
                rev_status: "PENDENTE",

            },

            data: {

                rev_status: "REJEITADA",

                rev_data_analise: new Date(),

            },

        });

        if (atualizacao.count !== 1) {
            throw new BadRequestException("Esta solicitação já foi analisada.");
        }

        return this.prisma.rev_revisao_avaliacao.findUnique({ where: { rev_id: revisaoId } });

    }

    async qtdTentativas(usuarioId: number, avaliacaoId: number) {

        const qtd =
            await this.prisma.ten_tentativa.count({
                where: {
                    usu_id: usuarioId,
                    ava_id: avaliacaoId,
                    ten_concluida: true,
                },
            });
        return qtd;

    }
}
