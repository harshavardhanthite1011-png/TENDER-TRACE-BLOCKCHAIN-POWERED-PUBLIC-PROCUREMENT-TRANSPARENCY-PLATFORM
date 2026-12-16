import { createApp } from './app';
import { config } from './config/env';

const app = createApp();

const server = app.listen(config.port, () => {
  console.log(`=================================================`);
  console.log(`🏛️  TENDERTRACE REST API SERVER RUNNING          `);
  console.log(`📡 Listening on: http://localhost:${config.port}/api/v1 `);
  console.log(`🛡️  Environment: ${config.env}                       `);
  console.log(`🗄️  Persistence: ${config.usePostgres ? 'PostgreSQL (PrismaPersistenceStore)' : 'In-Memory (ResilientDbStore)'}`);
  console.log(`🌐 Public Portal: ${config.frontendUrl}            `);
  console.log(`=================================================`);
});

// Handle graceful shutdown
process.on('SIGTERM', () => {
  console.log('SIGTERM received. Shutting down gracefully...');
  server.close(() => process.exit(0));
});

export default server;
