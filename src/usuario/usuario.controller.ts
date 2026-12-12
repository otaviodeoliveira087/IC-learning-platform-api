import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, UseGuards, UseInterceptors, UploadedFile } from '@nestjs/common';
import { UsuarioService } from './usuario.service.js';
import { CreateUserDto } from './dto/create-user.dto.js';
import { FileInterceptor } from '@nestjs/platform-express';
import { CreateUserProfessorDto } from './dto/create-user-professor.dto.js'
import { JwtAuthGuard } from '../auth/guards/jwt.guards.js';
import { AdminGuard } from '../auth/guards/admin.guard.js';

@Controller('usuario')
export class UsuarioController {

    constructor(private readonly usuarioService: UsuarioService) { }

    @Get('all')
    @UseGuards(JwtAuthGuard, AdminGuard)
    async findAllUsers() {
        return this.usuarioService.findAllUsers()
    }

    @Post('register')
    async createUser(@Body() createUserDto: CreateUserDto) {
        return this.usuarioService.createUser(createUserDto)
    }

    @Post('register-professor')
    @UseInterceptors(FileInterceptor('file'))
    async createUserProfessor(
        @UploadedFile() file: Express.Multer.File,
        @Body() data: CreateUserProfessorDto,
    ) {
        return this.usuarioService.createUserProfessor(
            data,
            file,
        );
    }

    @Get('/pendentes')
    @UseGuards(JwtAuthGuard, AdminGuard)
    buscarPendentes() {
        return this.usuarioService.buscarPendentes();
    }

    @Patch('/aprovar/:id')
    @UseGuards(JwtAuthGuard, AdminGuard)
    aprovar(@Param('id', ParseIntPipe) id: number) {
        return this.usuarioService.aprovarUsuario(id);
    }

    @Patch('/rejeitar/:id')
    @UseGuards(JwtAuthGuard, AdminGuard)
    rejeitar(@Param('id', ParseIntPipe) id: number) {
        return this.usuarioService.rejeitarUsuario(id);
    }

    @Get("estatisticas")
    @UseGuards(JwtAuthGuard, AdminGuard)
    getEstatisticas() {
        return this.usuarioService.getEstatisticas();
    }
}
