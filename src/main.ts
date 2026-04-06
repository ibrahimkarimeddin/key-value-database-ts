/**
 * Database Server Entry Point
 * 
 * Starts the standalone database server.
 */

import { Database } from './db/database.js';
import { TcpServer } from './server/tcp-server.js';
import * as path from 'path';

async function main() {
  // Configuration
  const DB_DIR = process.env.DB_DIR || './data';
  const PORT = parseInt(process.env.DB_PORT || '3000', 10);

  console.log('--- Database System Starting ---');
  console.log(`Directory: ${path.resolve(DB_DIR)}`);
  console.log(`Port:      ${PORT}`);
  console.log('--------------------------------');

  try {
    const db = new Database(DB_DIR);
    const server = new TcpServer(db, PORT);

    // Handle graceful shutdown
    const shutdown = async () => {
      console.log('\nShutting down...');
      await server.stop();
      await db.close();
      console.log('Goodbye!');
      process.exit(0);
    };

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);

    await server.start();
    
  } catch (err) {
    console.error('Failed to start server:', err);
    process.exit(1);
  }
}

main().catch(console.error);

