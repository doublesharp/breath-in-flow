import 'dotenv/config';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';

// Singleton pattern for Prisma client
const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

const defaultDatabaseUrl = `file:${resolve(dirname(fileURLToPath(import.meta.url)), '../prisma/dev.db')}`;

function createPrismaClient(): PrismaClient {
  const adapter = new PrismaBetterSqlite3(
    { url: process.env.DATABASE_URL?.trim() || defaultDatabaseUrl },
    { timestampFormat: 'unixepoch-ms' }
  );

  return new PrismaClient({ adapter });
}

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}

export { PrismaClient };
export * from '@prisma/client';
