import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { requireJwtSecret } from '../jwt-secret.js';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
    constructor() {
        super({
            jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
            ignoreExpiration: false,
            secretOrKey: requireJwtSecret(process.env.JWT_SECRET),
        });
    }

    async validate(payload: any) {
        return {
            usu_id:
                payload.usu_id,

            id_tipo_usuario:
                payload.id_tipo_usuario,

            usu_email:
                payload.usu_email,

            usu_nome:
                payload.usu_nome
        };
    }
}
