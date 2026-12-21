import { createApp } from './app';
import { config } from './config/env';
import { dbStore } from './db/prisma';
import { tenderBlockchainIndexer } from './services/blockchainIndexer';
import { isDesignatedSuperAdminUser } from '@tendertrace/shared';

const app = createApp();

const server = app.listen(config.port, () => {
  console.log(`=================================================`);
  console.log(`🏛️  TENDERTRACE REST API SERVER RUNNING          `);
  console.log(`📡 Listening on: http://localhost:${config.port}/api/v1 `);
  console.log(`🛡️  Environment: ${config.env}                       `);
  console.log(`🗄️  Persistence: ${config.usePostgres ? 'PostgreSQL (PrismaPersistenceStore)' : 'In-Memory (ResilientDbStore)'}`);
  console.log(`🌐 Public Portal: ${config.frontendUrl}            `);
  console.log(`🔐 Admin Portal:  ${config.adminUrl}               `);
  console.log(`=================================================`);

  if (config.usePostgres) {
    void Promise.resolve(dbStore.findUserByEmail(config.superAdmin.designatedEmail))
      .then((user) => {
        if (!user || !isDesignatedSuperAdminUser(user) || !user.isActive) {
          console.warn(
            `⚠️  Designated SUPER_ADMIN (${config.superAdmin.designatedEmail}) is not yet active/bootstrapped in PostgreSQL.`
          );
          console.warn(
            `👉 To create it safely with hidden password entry, run: cd backend && npm run superadmin:setup`
          );
        }
      })
      .catch(() => {
        // Non-fatal startup check
      });
  }

  if (config.env !== 'test') {
    tenderBlockchainIndexer.start();
  }
});

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(
      `❌ Port ${config.port} is already in use. Stop the existing server on port ${config.port} (e.g. kill the terminal or run: lsof -ti :${config.port} | xargs kill) or set PORT=<other> in .env.`
    );
    process.exit(1);
  }
  console.error('❌ Failed to start backend server:', err.message);
  process.exit(1);
});

const shutdown = (signal: string) => {
  console.log(`${signal} received. Shutting down gracefully...`);
  tenderBlockchainIndexer.stop();
  server.close(() => process.exit(0));
};

// Handle graceful shutdown
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

export default server;
