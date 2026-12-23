import { defineConfig } from 'prisma/config';
import { existsSync } from 'node:fs';
import process from 'node:process';

if (existsSync('.env.local')) {
  process.loadEnvFile('.env.local');
}

const migrationUrl =
  process.env.DIRECT_URL ||
  process.env.DATABASE_URL ||
  'postgresql://mestre:mestre@127.0.0.1:5432/mestre_de_bolso?schema=public';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: migrationUrl,
  },
});
