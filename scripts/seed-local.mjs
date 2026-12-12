import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import bcrypt from 'bcrypt';
import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

const url = new URL(process.env.DATABASE_URL || '');
if (process.env.NODE_ENV !== 'development' || url.hostname !== '127.0.0.1' || url.pathname !== '/otavio_dev') {
  throw new Error('Este script exige o banco local otavio_dev em modo development.');
}
const credentialFile = process.env.LOCAL_ACCOUNTS_FILE;
if (!credentialFile) throw new Error('Defina LOCAL_ACCOUNTS_FILE fora do Git.');
let accounts;
try { accounts = JSON.parse(await readFile(credentialFile, 'utf8')); }
catch (error) {
  if (error.code !== 'ENOENT') throw error;
  accounts = ['admin', 'professor', 'aluno'].map((profile, i) => ({
    profile, email: `${profile}@otavio.test`, password: randomBytes(12).toString('base64url'), role: i + 1,
  }));
  await writeFile(credentialFile, JSON.stringify(accounts, null, 2), { flag: 'wx' });
}
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.href }) });
try {
  for (const account of accounts) {
    await prisma.usu_usuario.upsert({
      where: { usu_email: account.email }, update: {},
      create: { usu_nome: `Teste ${account.profile}`, usu_email: account.email,
        usu_senha: await bcrypt.hash(account.password, 10), tiu_id: account.role, usu_status: 'ATIVO' },
    });
  }
  console.log('Tres contas locais preparadas. Credenciais no arquivo local indicado.');
} finally { await prisma.$disconnect(); }
