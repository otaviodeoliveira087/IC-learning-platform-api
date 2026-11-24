import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateModuloDto } from './dto/create-modulo.dto.js';
import { assertCourseEditor } from '../auth/course-access.js';

@Injectable()
export class ModuloService {

    constructor(private readonly prismaService: PrismaService) { }

    async createModule(data: CreateModuloDto, userId: number, roleId: number) {
        await assertCourseEditor(this.prismaService, Number(data.cur_id), userId, roleId);
        return this.prismaService.mod_modulo.create({
            data,
        });
    }

    async findAllModules() {
        return this.prismaService.mod_modulo.findMany();
    }
    
    async findModulesByCourse(
        cur_id: number,
        userId: number,
        roleId: number,
    ) {

        await assertCourseEditor(this.prismaService, cur_id, userId, roleId);

        return this.prismaService.mod_modulo.findMany({
            where: {
                cur_id,
            },
            orderBy: {
                mod_id: 'asc',
            },
        });
    }
}
