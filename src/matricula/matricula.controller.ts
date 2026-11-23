import {
    Body,
    Controller,
    Get,
    Param,
    ParseIntPipe,
    Post,
    ForbiddenException,
    Request,
    UseGuards,
} from '@nestjs/common';
import { MatriculaService } from './matricula.service.js';
import { CreateMatriculaDto } from './dto/create-matricula.dto.js';
import { JwtAuthGuard } from '../auth/guards/jwt.guards.js';

@Controller('matricula')
export class MatriculaController {
    constructor(
        private readonly matriculaService: MatriculaService,
    ) { }

    @UseGuards(JwtAuthGuard)
    @Post()
    async createMatricula(
        @Body() body: CreateMatriculaDto,
        @Request() req,
    ) {
        console.log(req.user);

        return await this.matriculaService.createMatricula({
            cur_id: body.cur_id,
            usu_id: req.user.usu_id,
        });
    }

    @Get('usuario/:usu_id/curso/:cur_id')
    @UseGuards(JwtAuthGuard)
    async buscarMatriculaCurso(
        @Param('usu_id', ParseIntPipe) usu_id: number,
        @Param('cur_id', ParseIntPipe) cur_id: number,
        @Request() req,
    ) {
        if (usu_id !== req.user.usu_id) {
            throw new ForbiddenException('Matrícula de outro usuário');
        }
        return this.matriculaService.buscarMatriculaCurso(
            usu_id,
            cur_id,
        );
    }

    @UseGuards(JwtAuthGuard)
    @Get('professor/alunos')
    async contarAlunosProfessor(
        @Request() req,
    ) {
        return this.matriculaService
            .contarAlunosProfessor(
                req.user.usu_id
            );
    }
}
