import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateUserProfessorDto } from './dto/create-user-professor.dto.js';
import { CreateUserDto } from './dto/create-user.dto.js';
import * as bcrypt from 'bcrypt';
import { uploadFile } from '../config/file-storage.js';
import { s3ObjectKey } from '../config/s3-object-key.js';
import { userSafeSelect } from './user-safe-select.js';
import { Prisma } from '@prisma/client';

@Injectable()
export class UsuarioService {

    constructor(private readonly prismaService: PrismaService) { }

    async createUser(data: CreateUserDto) {
        const usuarioExistente = await this.prismaService.usu_usuario.findUnique({
            where: { usu_email: data.usu_email }
        });

        if (usuarioExistente) {
            throw new ConflictException('Usuário já cadastrado');
        }

        const hashPassword = await bcrypt.hash(data.usu_senha, 10);

        try {
            return await this.prismaService.usu_usuario.create({
                select: userSafeSelect,
                data: {
                    usu_nome: data.usu_nome,
                    usu_email: data.usu_email,
                    usu_senha: hashPassword,

                    tiu_tipo_usuario: {
                        connect: {
                            tiu_id: 3
                        }
                    }
                }
            });
        } catch (error) {
            if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
                throw new ConflictException('Usuário já cadastrado');
            }
            throw error;
        }
    }

    async createUserProfessor(
        data: CreateUserProfessorDto,
        file: Express.Multer.File,
    ) {

        // Verifica se o currículo foi enviado
        if (!file) {
            throw new BadRequestException(
                'Currículo é obrigatório',
            );
        }

        // Aceita somente arquivos PDF
        if (file.mimetype !== 'application/pdf') {
            throw new BadRequestException(
                'Apenas arquivos PDF são permitidos',
            );
        }

        // Verifica se o usuário já existe
        const usuarioExistente =
            await this.prismaService.usu_usuario.findUnique({
                where: {
                    usu_email: data.usu_email,
                },
            });

        if (usuarioExistente) {
            throw new ConflictException(
                'Usuário já cadastrado',
            );
        }

        const fileName = s3ObjectKey('curriculos', file.originalname);
        const pdfUrl = await uploadFile(fileName, file);

        const hashPassword = await bcrypt.hash(
            data.usu_senha,
            10,
        );

        // Cadastra o professor como pendente
        try {
            return await this.prismaService.usu_usuario.create({
                select: userSafeSelect,
                data: {
                    usu_nome: data.usu_nome,
                    usu_email: data.usu_email,
                    usu_senha: hashPassword,
                    usu_proposta: data.usu_proposta,
                    usu_curriculo: pdfUrl,
                    usu_lattes: data.usu_lattes,
                    usu_status: 'PENDENTE',

                    tiu_tipo_usuario: {
                        connect: {
                            tiu_id: 2,
                        },
                    },
                },
            });
        } catch (error) {
            if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
                throw new ConflictException('Usuário já cadastrado');
            }
            throw error;
        }
    }

    async findAllUsers() {
        return this.prismaService.usu_usuario.findMany({ select: userSafeSelect })
    }

    async findOneByEmail(usu_email: string) {
        return this.prismaService.usu_usuario.findUnique({
            where: { usu_email }
        })
    }

    async buscarPendentes() {
        return this.prismaService.usu_usuario.findMany({
            where: {
                usu_status: 'PENDENTE',
            },
            select: {
                usu_id: true,
                usu_nome: true,
                usu_email: true,
                usu_proposta: true,
                usu_status: true,
                usu_curriculo: true,
                usu_lattes: true,
                tiu_tipo_usuario: {
                    select: {
                        tiu_nome: true,
                    },
                },
            },
        });
    }

    async aprovarUsuario(id: number) {
        return this.decidirUsuario(id, 'ATIVO');
    }

    async rejeitarUsuario(id: number) {
        return this.decidirUsuario(id, 'REJEITADO');
    }

    private async decidirUsuario(id: number, status: 'ATIVO' | 'REJEITADO') {
        const result = await this.prismaService.usu_usuario.updateMany({
            where: { usu_id: id, usu_status: 'PENDENTE' },
            data: { usu_status: status },
        });
        if (result.count === 0) {
            const usuario = await this.prismaService.usu_usuario.findUnique({
                where: { usu_id: id },
                select: { usu_id: true },
            });
            if (!usuario) throw new NotFoundException('Usuário não encontrado');
            throw new BadRequestException('Usuário já foi analisado');
        }
        return this.prismaService.usu_usuario.findUnique({
            where: { usu_id: id },
            select: userSafeSelect,
        });
    }

    async getEstatisticas() {
        const alunos = await this.prismaService.usu_usuario.count({
            where: {
                tiu_tipo_usuario: {
                    tiu_nome: "ALUNO"
                }
            },
        });

        const professores = await this.prismaService.usu_usuario.count({
            where: {
                tiu_tipo_usuario: {
                    tiu_nome: "PROFESSOR"
                }
            },
        });

        return {
            alunos,
            professores,
        };
    }
}
