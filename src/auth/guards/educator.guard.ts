import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';

@Injectable()
export class EducatorGuard implements CanActivate {
    canActivate(context: ExecutionContext): boolean {
        const roleId = context.switchToHttp().getRequest().user?.id_tipo_usuario;
        if (roleId !== 1 && roleId !== 2) {
            throw new ForbiddenException('Acesso restrito a professores e administradores');
        }
        return true;
    }
}
