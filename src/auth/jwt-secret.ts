export function requireJwtSecret(secret: string | undefined): string {
  if (!secret) throw new Error('JWT_SECRET deve estar configurado');
  return secret;
}
