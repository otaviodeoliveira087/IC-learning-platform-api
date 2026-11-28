import {
    Body,
    Controller,
    Get,
    Patch,
    Param,
    ParseIntPipe,
    Post,
    UploadedFile,
    UseInterceptors,
    UseGuards,
    BadRequestException,
    Req,
} from '@nestjs/common';

import {
    FileFieldsInterceptor
} from "@nestjs/platform-express";
import { UploadedFiles } from "@nestjs/common";
import { CursoService } from './curso.service.js';
import { createCursoDto } from './dto/create-curso.dto.js';

import { JwtAuthGuard } from '../auth/guards/jwt.guards.js';
import { AdminGuard } from '../auth/guards/admin.guard.js';
import { EducatorGuard } from '../auth/guards/educator.guard.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';

@Controller('curso')
export class CursoController {

    constructor(
        private readonly cursoService:
            CursoService
    ) { }

    @Post("register")
    @UseGuards(JwtAuthGuard, EducatorGuard)
    @UseInterceptors(
        FileFieldsInterceptor([
            {
                name: "file",
                maxCount: 1,
            },
            {
                name: "conteudoModulo",
                maxCount: 1,
            },
        ]),
    )
    async createCurso(

        @UploadedFiles()
        files: {
            file?: Express.Multer.File[];
            conteudoModulo?: Express.Multer.File[];
        } | undefined,

        @Body()
        data: createCursoDto,

        @CurrentUser()
        user: any,
    ) {
        const capa = files?.file?.[0];
        const conteudoModulo = files?.conteudoModulo?.[0];

        if (!capa) {
            throw new BadRequestException("A capa é obrigatória");
        }

        if (!conteudoModulo) {
            throw new BadRequestException("O conteúdo do módulo é obrigatório");
        }

        return this.cursoService.createCurso(

            data,

            capa,

            conteudoModulo,

            user.usu_id,

        );

    }
    @Get('all')
    async findAllCursos() {

        return this.cursoService
            .findAllCursos();
    }

    @Get('por-usuario/me')
    @UseGuards(
        JwtAuthGuard
    )
    async getCursosPorUsuario(
        @CurrentUser()
        user: any
    ) {

        return this.cursoService
            .getCursosPorUsuario(
                user.usu_id
            );
    }

    @Get('pendentes')
    @UseGuards(
        JwtAuthGuard,
        AdminGuard
    )
    async getCursosPendentes() {

        return this.cursoService
            .getCursosPendentes();
    }

    @Patch(
        'aprovar/:id'
    )
    @UseGuards(
        JwtAuthGuard,
        AdminGuard
    )
    async aprovarCurso(
        @Param(
            'id',
            ParseIntPipe
        )
        id: number
    ) {

        return this.cursoService
            .aprovarCurso(
                id
            );
    }

    @Patch(
        'rejeitar/:id'
    )
    @UseGuards(
        JwtAuthGuard,
        AdminGuard
    )
    async rejeitarCurso(
        @Param(
            'id',
            ParseIntPipe
        )
        id: number
    ) {

        return this.cursoService
            .rejeitarCurso(
                id
            );
    }

    @Get('/titulo/:titulo')
    async findCursoByTitulo(
        @Param('titulo') titulo: string) {
        return this.cursoService.findCursoByTitulo(titulo);
    }

    @Get(":id")
    @UseGuards(JwtAuthGuard)
    findById(
        @Param("id", ParseIntPipe) id: number,
        @CurrentUser() user: any,
    ) {
        return this.cursoService.findCursoById(
            id,
            user.usu_id,
            user.id_tipo_usuario,
        );
    }

}
