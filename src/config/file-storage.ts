import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { s3 } from './aws.js';
import { ServiceUnavailableException } from '@nestjs/common';

function uploadUnavailable(cause: unknown): never {
    throw new ServiceUnavailableException(
        'Não foi possível enviar o arquivo. Tente novamente em instantes.',
        { cause },
    );
}

export function localStorageConfig() {
    const driver = process.env.STORAGE_DRIVER || 's3';
    if (driver === 's3') return null;
    if (driver !== 'local' || process.env.NODE_ENV !== 'development') {
        throw new Error('STORAGE_DRIVER local exige NODE_ENV=development.');
    }
    if (!process.env.LOCAL_UPLOAD_DIR) throw new Error('Defina LOCAL_UPLOAD_DIR.');
    const base = new URL(process.env.LOCAL_UPLOAD_URL || '');
    if (base.protocol !== 'http:' || base.hostname !== '127.0.0.1' || base.username || base.password || base.search || base.hash) {
        throw new Error('LOCAL_UPLOAD_URL deve usar http://127.0.0.1 para desenvolvimento.');
    }
    return { directory: resolve(process.env.LOCAL_UPLOAD_DIR), baseUrl: base.href.replace(/\/$/, '') };
}

export async function uploadFile(key: string, file: Express.Multer.File): Promise<string> {
    const local = localStorageConfig();
    if (local) {
        const target = resolve(local.directory, key);
        if (!target.startsWith(local.directory + sep)) throw new Error('Caminho de arquivo inválido.');
        await mkdir(dirname(target), { recursive: true }).catch(uploadUnavailable);
        await writeFile(target, file.buffer, { flag: 'wx' }).catch(uploadUnavailable);
        return `${local.baseUrl}/${key.split('/').map(encodeURIComponent).join('/')}`;
    }
    const bucket = process.env.AWS_BUCKET_NAME;
    const region = process.env.AWS_REGION;
    if (!bucket || !region) throw new Error('AWS_BUCKET_NAME e AWS_REGION devem estar configurados.');
    await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: file.buffer, ContentType: file.mimetype })).catch(uploadUnavailable);
    return `https://${bucket}.s3.${region}.amazonaws.com/${key}`;
}
