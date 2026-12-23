import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const missingPublicVariables = [
    'VITE_SUPABASE_URL',
    'VITE_SUPABASE_PUBLISHABLE_KEY',
  ].filter((name) => !env[name]);

  if (command === 'build' && missingPublicVariables.length > 0) {
    console.warn(
      `Build sem configuração completa do Supabase no cliente. Defina ${missingPublicVariables.join(', ')} no .env.local da raiz ou no ambiente de build.`,
    );
  }

  return {
    plugins: [react()],
    build: {
      outDir: 'dist/client',
      emptyOutDir: true,
    },
  };
});
