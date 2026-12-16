import { newDb, DataType } from 'pg-mem';

async function startServer() {
  const db = newDb();
  
  db.public.registerFunction({
    name: 'version',
    args: [],
    returns: DataType.text,
    implementation: () => 'PostgreSQL 16.0 (pg-mem in-process)',
  });

  const server = await db.adapters.bindServer({ port: 5432, host: '127.0.0.1' });
  console.log(`🚀 PostgreSQL server listening on ${server.postgresConnectionString}`);
  
  return server;
}

startServer().catch(console.error);
