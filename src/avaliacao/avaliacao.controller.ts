import {
    BadRequestException,
    Body,
    Controller,
    Get,
    Param,
    ParseIntPipe,
    Post,
    Req,
    UseGuards,
} from '@nestjs/common';

import { AvaliacaoService } from './avaliacao.service.js';
import {
    CreateAvaliacaoDto,
} from './dto/create-avaliacao.dto.js';

import { JwtAuthGuard } from '../auth/guards/jwt.guards.js';

@Controller('avaliacao')
export class AvaliacaoController {

    constructor(
        private readonly service: AvaliacaoService
    ) { }

    // CRIAR AVALIAÇÃO
    @Post('register')
    @UseGuards(JwtAuthGuard)
    create(
        @Body() dto: CreateAvaliacaoDto,
        @Req() req: any,
    ) {
        return this.service.createAvaliacao(dto, req.user.usu_id, req.user.id_tipo_usuario);
    }

    // BUSCAR AVALIAÇÃO
    @Get(':id')
    @UseGuards(JwtAuthGuard)
    findOne(
        @Param('id', ParseIntPipe) id: number,
        @Req() req: any,
    ) {
        return this.service.findAvaliacaoById(id, req.user.usu_id, req.user.id_tipo_usuario);
    }

    // INICIAR PROVA
    @Post(':avaId/iniciar')
    @UseGuards(JwtAuthGuard)
    iniciarProva(
        @Param('avaId', ParseIntPipe) avaId: number,
        @Req() req: any,
    ) {

        return this.service.iniciarProva(
            avaId,
            req.user.usu_id,
        );

    }

    // BUSCAR TENTATIVA
    @Get('tentativa/:id')
    @UseGuards(JwtAuthGuard)
    async buscarTentativa(
        @Param('id', ParseIntPipe) id: number,
        @Req() req: any,
    ) {

        return this.service.buscarTentativa(id, req.user.usu_id);

    }

    @Post('tentativa/:id/abrir')
    @UseGuards(JwtAuthGuard)
    abrirTentativa(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
        return this.service.abrirTentativa(id, req.user.usu_id);
    }

    @Post('tentativa/:id/responder')
    @UseGuards(JwtAuthGuard)
    responderQuestao(
        @Param('id', ParseIntPipe) id: number,
        @Body() body: { que_id: number; alt_id: number },
        @Req() req: any,
    ) {
        return this.service.responderQuestao(id, req.user.usu_id, body?.que_id, body?.alt_id);
    }

    @Get('tentativa/:id/qtd-tentativas')
    @UseGuards(JwtAuthGuard)
    async qtdTentativas(
        @Param('id', ParseIntPipe) id: number,
        @Req() req: any,
    ) {

        const usuarioId = req.user.usu_id;
        return this.service.qtdTentativas(usuarioId, id);

    }
    // RESULTADO DA TENTATIVA
    @Get('resultado/:id')
    @UseGuards(JwtAuthGuard)
    async buscarResultado(
        @Param('id', ParseIntPipe) id: number,
        @Req() req: any,
    ) {

        return this.service.buscarResultadoTentativa(id, req.user.usu_id);

    }

    // SOLICITAR REVISÃO
    @Post('tentativas/:tentativaId/revisao')
    @UseGuards(JwtAuthGuard)
    async solicitarRevisao(@Param('tentativaId', ParseIntPipe) tentativaId: number, @Req() req: any,
    ) {

        const usuarioId = req.user.usu_id;
        const justificativa = req.body.justificativa;

        return this.service.solicitarRevisao(
            tentativaId,
            usuarioId,
            justificativa
        );

    }

    // FINALIZAR PROVA
    @Post('tentativa/:id/finalizar')
    @UseGuards(JwtAuthGuard)
    finalizar(
        @Param('id', ParseIntPipe) id: number,
        @Req() req: any,
    ) {
        return this.service.finalizarTentativa(id, req.user.usu_id);

    }

    @UseGuards(JwtAuthGuard)
    @Get("revisoes/professor")
    async buscarSolicitacoesProfessor(@Req() req: any) {

        const professorId = req.user.usu_id;

        return this.service.buscarSolicitacoesRevisaoProfessor(
            professorId
        );
    }

    @UseGuards(JwtAuthGuard)
    @Post("revisoes/:id/aprovar")
    async aprovarSolicitacao(@Param("id", ParseIntPipe) id: number, @Req() req: any) {

        const professorId = req.user.usu_id;

        return this.service.aprovarSolicitacaoRevisao(id, professorId);

    }

    @UseGuards(JwtAuthGuard)
    @Post("revisoes/:id/rejeitar")
    async rejeitarSolicitacao(@Param("id", ParseIntPipe) id: number, @Req() req: any) {

        const professorId = req.user.usu_id;

        return this.service.rejeitarSolicitacaoRevisao(id, professorId);

    }

}
