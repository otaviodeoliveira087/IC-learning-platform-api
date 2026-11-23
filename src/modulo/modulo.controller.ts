import {
    Body,
    Controller,
    Get,
    Param,
    Post,
    Req,
    UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt.guards.js';

import { ModuloService } from './modulo.service.js';
import { CreateModuloDto } from './dto/create-modulo.dto.js';

@Controller('modulo')
export class ModuloController {

    constructor(
        private readonly moduloService: ModuloService
    ) { }

    @Get('all')
    async findAllModules() {
        return this.moduloService.findAllModules();
    }

    @Get('curso/:cur_id')
    async findModulesByCourse(
        @Param('cur_id') cur_id: string
    ) {
        return this.moduloService.findModulesByCourse(
            Number(cur_id)
        );
    }

    @Post('register')
    @UseGuards(JwtAuthGuard)
    async createModule(
        @Body() data: CreateModuloDto,
        @Req() req: any,
    ) {
        return this.moduloService.createModule(data, req.user.usu_id, req.user.id_tipo_usuario);
    }
}
