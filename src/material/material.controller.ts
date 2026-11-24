import {
    Body,
    Controller,
    Get,
    Param,
    ParseIntPipe,
    Post,
    Req,
    UploadedFile,
    UseGuards,
    UseInterceptors,
} from '@nestjs/common';

import { FileInterceptor } from '@nestjs/platform-express';
import { JwtAuthGuard } from '../auth/guards/jwt.guards.js';
import { AdminGuard } from '../auth/guards/admin.guard.js';

import { MaterialService } from './material.service.js';
import { CreateMaterialDto } from './dto/create-material.dto.js';

@Controller('material')
export class MaterialController {

    constructor(
        private readonly materialService: MaterialService
    ) { }

    @Get('all')
    @UseGuards(JwtAuthGuard, AdminGuard)
    async findAllMaterials() {
        return this.materialService.findAllMaterials();
    }

    @Post('register')
    @UseGuards(JwtAuthGuard)
    @UseInterceptors(FileInterceptor('file'))
    async createMaterial(
        @UploadedFile() file: Express.Multer.File,

        @Body() data: CreateMaterialDto,
        @Req() req: any,
    ) {
        return this.materialService.createMaterial(
            data,
            file,
            req.user.usu_id,
            req.user.id_tipo_usuario,
        );
    }

    @Post("material/:matId/concluir")
    @UseGuards(JwtAuthGuard)
    async concluirMaterial(
        @Param("matId", ParseIntPipe) matId: number,
        @Body("mac_id") mac_id: number,
        @Req() req: any,
    ) {

        console.log("matId:", matId);
        console.log("mac_id:", mac_id);

        return this.materialService.concluirMaterial(
            Number(mac_id),
            Number(matId),
            req.user.usu_id,
        );
    }

    @Get("matricula/:macId")
    @UseGuards(JwtAuthGuard)
    async buscarProgresso(
        @Param("macId", ParseIntPipe) macId: number,
        @Req() req: any,
    ) {
        return this.materialService.recalcularProgressoDoUsuario(
            macId,
            req.user.usu_id,
        );
    }
}
