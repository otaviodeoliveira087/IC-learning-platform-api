import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { requireJwtSecret } from '../jwt-secret.js';
import { PrismaService } from '../../prisma/prisma.service.js';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
    constructor(private readonly prisma: PrismaService) {
        super({
            jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
            ignoreExpiration: false,
            secretOrKey: requireJwtSecret(process.env.JWT_SECRET),
        });
    }

    async validate(payload: any) {
        if (!Number.isInteger(payload?.usu_id) || payload.usu_id < 1) {
            throw new UnauthorizedException('Sessão inválida');
        }

        const usuario = await this.prisma.usu_usuario.findUnique({
            where: { usu_id: payload.usu_id },
            select: {
                usu_id: true,
                usu_email: true,
                usu_nome: true,
                usu_status: true,
                tiu_id: true,
            },
        });
        if (!usuario || usuario.usu_status !== 'ATIVO') {
            throw new UnauthorizedException('Sessão inválida');
        }

        return {
            usu_id: usuario.usu_id,
            id_tipo_usuario: usuario.tiu_id,
            usu_email: usuario.usu_email,
            usu_nome: usuario.usu_nome,
        };
    }
}
