import { loadEnv } from './config/env.js';
import { buildApp } from './server.js';

async function main() {
  const env = loadEnv();
  const { app } = await buildApp({
    env,
    autoMigrate: true,
    autoSeed: true,
  });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'Shutting down BatchBridge backend...');
    await app.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ port: env.PORT, host: env.HOST });
}

main().catch((err) => {
  console.error('Failed to start BatchBridge backend:', err);
  process.exit(1);
});
