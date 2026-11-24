import {
    Body,
    Controller,
    Get,
    Param,
    ParseIntPipe,
    Post,
    Req,
    UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt.guards.js';
import { AdminGuard } from '../auth/guards/admin.guard.js';

import { ModuloService } from './modulo.service.js';
import { CreateModuloDto } from './dto/create-modulo.dto.js';

@Controller('modulo')
export class ModuloController {

    constructor(
        private readonly moduloService: ModuloService
    ) { }

    @Get('all')
    @UseGuards(JwtAuthGuard, AdminGuard)
    async findAllModules() {
        return this.moduloService.findAllModules();
    }

    @Get('curso/:cur_id')
    @UseGuards(JwtAuthGuard)
    async findModulesByCourse(
        @Param('cur_id', ParseIntPipe) cur_id: number,
        @Req() req: any,
    ) {
        return this.moduloService.findModulesByCourse(
            cur_id,
            req.user.usu_id,
            req.user.id_tipo_usuario,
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
