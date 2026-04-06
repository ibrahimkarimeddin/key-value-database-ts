/**
 * Demo - Full Database System
 * 
 * This demo starts a TCP server and uses a client to interact with multiple tables.
 */

import * as net from 'net';
import { Database } from './src/db/database.js';
import { TcpServer } from './src/server/tcp-server.js';
import { CommandType, Protocol, Request, Response } from './src/server/protocol.js';

async function clientRequest(socket: net.Socket, req: Partial<Request>): Promise<Response> {
  return new Promise((resolve) => {
    const fullReq: Request = {
      id: Math.random().toString(36).substring(7),
      type: req.type!,
      ...req
    } as Request;

    const onData = (data: Buffer) => {
      const result = Protocol.parse(data);
      if (result) {
        socket.removeListener('data', onData);
        resolve(result.message as Response);
      }
    };

    socket.on('data', onData);
    socket.write(Protocol.serialize(fullReq));
  });
}

async function runDemo() {
  const DB_DIR = './demo_db_system';
  const PORT = 3001;

  // 1. Start Server
  const db = new Database(DB_DIR);
  const server = new TcpServer(db, PORT);
  await server.start();

  // 2. Client Connection
  const socket = net.connect(PORT, 'localhost');

  await new Promise((resolve) => socket.on('connect', resolve));
  console.log('✅ Client connected to server');

  try {
    // 3. Create Tables
    console.log('\n--- Creating Tables ---');
    await clientRequest(socket, { type: CommandType.CREATE_TABLE, table: 'users' });
    await clientRequest(socket, { type: CommandType.CREATE_TABLE, table: 'orders' });
    
    const listRes = await clientRequest(socket, { type: CommandType.LIST_TABLES });
    console.log('Tables:', listRes.data);

    // 4. Put Data in Different Tables
    console.log('\n--- Writing Data ---');
    await clientRequest(socket, { 
      type: CommandType.PUT, table: 'users', key: 'user:1', value: 'Alice' 
    });
    await clientRequest(socket, { 
      type: CommandType.PUT, table: 'orders', key: 'order:101', value: 'Laptop' 
    });

    // 5. Read Data
    console.log('\n--- Reading Data ---');
    const u1 = await clientRequest(socket, { type: CommandType.GET, table: 'users', key: 'user:1' });
    console.log('User 1:', u1.data);

    const o1 = await clientRequest(socket, { type: CommandType.GET, table: 'orders', key: 'order:101' });
    console.log('Order 101:', o1.data);

    // 6. Stats
    const stats = await clientRequest(socket, { type: CommandType.STATS, table: 'users' });
    console.log('\nUsers Table Stats:', JSON.stringify(stats.data, null, 2));

  } catch (err) {
    console.error('Demo Error:', err);
  } finally {
    socket.destroy();
    await server.stop();
    await db.close();
    console.log('\nDemo finished');
  }
}

runDemo().catch(console.error);
