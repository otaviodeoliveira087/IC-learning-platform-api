import { Injectable, OnModuleInit } from '@nestjs/common'
import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import * as dotenv from 'dotenv'

dotenv.config()

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit {
  constructor() {
    const connectionString = process.env.DATABASE_URL

    if (!connectionString) {
      throw new Error('DATABASE_URL não está definida no .env')
    }

    const adapter = new PrismaPg({
      connectionString,
    })

    super({ adapter })
  }

  async onModuleInit() {
    await this.$connect()
    await this.$queryRaw`SELECT 1`
    console.log("Conectado ao banco de dados com sucesso")
  }
}
