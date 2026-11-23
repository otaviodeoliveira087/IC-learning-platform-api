import { Prisma } from '@prisma/client';

export const userSafeSelect = {
  usu_id: true,
  usu_nome: true,
  usu_email: true,
  tiu_id: true,
  usu_status: true,
  usu_proposta: true,
  usu_curriculo: true,
  usu_lattes: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.usu_usuarioSelect;
