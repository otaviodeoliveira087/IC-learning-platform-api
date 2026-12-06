import { Body, Controller, Get, Patch, Param, ParseIntPipe, Post, UploadedFile, UseInterceptors, UseGuards, BadRequestException } from '@nestjs/common';
import { FileInterceptor, NoFilesInterceptor } from '@nestjs/platform-express';
import { CursoService } from './curso.service.js';
import { createCursoDto } from './dto/create-curso.dto.js';
import { JwtAuthGuard } from '../auth/guards/jwt.guards.js';
import { AdminGuard } from '../auth/guards/admin.guard.js';
import { EducatorGuard } from '../auth/guards/educator.guard.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';

@Controller('curso')
export class CursoController {
    constructor(private readonly cursoService: CursoService) {}

    @Post('register')
    @UseGuards(JwtAuthGuard, EducatorGuard)
    @UseInterceptors(NoFilesInterceptor())
    createCurso(@Body() data: createCursoDto, @CurrentUser() user: any) {
        return this.cursoService.createCurso(data, user.usu_id);
    }

    @Patch(':id/capa')
    @UseGuards(JwtAuthGuard, EducatorGuard)
    @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024 } }))
    atualizarCapa(@Param('id', ParseIntPipe) id: number, @UploadedFile() file: Express.Multer.File | undefined, @CurrentUser() user: any) {
        if (!file || !['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) {
            throw new BadRequestException('Envie uma capa JPG, PNG ou WebP de até 5 MB.');
        }
        return this.cursoService.atualizarCapa(id, file, user.usu_id, user.id_tipo_usuario);
    }

    @Patch(':id/publicar')
    @UseGuards(JwtAuthGuard, EducatorGuard)
    publicar(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: any) {
        return this.cursoService.publicar(id, user.usu_id, user.id_tipo_usuario);
    }

    @Get('all')
    findAllCursos() { return this.cursoService.findAllCursos(); }

    @Get('por-usuario/me')
    @UseGuards(JwtAuthGuard)
    getCursosPorUsuario(@CurrentUser() user: any) { return this.cursoService.getCursosPorUsuario(user.usu_id); }

    @Get('pendentes')
    @UseGuards(JwtAuthGuard, AdminGuard)
    getCursosPendentes() { return this.cursoService.getCursosPendentes(); }

    @Patch('aprovar/:id')
    @UseGuards(JwtAuthGuard, AdminGuard)
    aprovarCurso(@Param('id', ParseIntPipe) id: number) { return this.cursoService.aprovarCurso(id); }

    @Patch('rejeitar/:id')
    @UseGuards(JwtAuthGuard, AdminGuard)
    rejeitarCurso(@Param('id', ParseIntPipe) id: number) { return this.cursoService.rejeitarCurso(id); }

    @Get('titulo/:titulo')
    findCursoByTitulo(@Param('titulo') titulo: string) { return this.cursoService.findCursoByTitulo(titulo); }

    @Get(':id')
    @UseGuards(JwtAuthGuard)
    findById(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: any) {
        return this.cursoService.findCursoById(id, user.usu_id, user.id_tipo_usuario);
    }
}
