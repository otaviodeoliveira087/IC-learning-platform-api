import { extname } from 'node:path';
import { v4 as uuidv4 } from 'uuid';

export function s3ObjectKey(prefix: string, originalName: string): string {
    const extension = extname(originalName).toLowerCase();
    const safeExtension = /^\.[a-z0-9]{1,10}$/.test(extension) ? extension : '';
    return `${prefix}/${uuidv4()}${safeExtension}`;
}
