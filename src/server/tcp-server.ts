/**
 * TCP Server
 * 
 * Handles client connections and routes commands to the Database.
 */

import * as net from 'net';
import { Database } from '../db/database.js';
import { Protocol, CommandType, Request, Response } from './protocol.js';

export class TcpServer {
  private server: net.Server;
  private db: Database;
  private port: number;

  constructor(db: Database, port: number = 3000) {
    this.db = db;
    this.port = port;
    this.server = net.createServer((socket) => this.handleConnection(socket));
  }

  async start(): Promise<void> {
    await this.db.init();
    return new Promise((resolve) => {
      this.server.listen(this.port, '0.0.0.0', () => {
        console.log(`🚀 Database server running on port ${this.port}`);
        resolve();
      });
    });
  }

  private handleConnection(socket: net.Socket) {
    console.log(`New connection from ${socket.remoteAddress}:${socket.remotePort}`);
    let buffer: Buffer = Buffer.alloc(0);

    socket.on('data', async (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);

      while (true) {
        const result = Protocol.parse(buffer);
        if (!result) break;

        const { message, remaining } = result;
        buffer = remaining as Buffer;

        const response = await this.processRequest(message as Request);
        socket.write(Protocol.serialize(response));
      }
    });

    socket.on('error', (err) => {
      console.error('Socket error:', err);
    });

    socket.on('close', () => {
      console.log('Client disconnected');
    });
  }

  private async processRequest(req: Request): Promise<Response> {
    const res: Response = { id: req.id, success: true };

    try {
      switch (req.type) {
        case CommandType.CREATE_TABLE:
          await this.db.createTable(req.table!);
          break;

        case CommandType.LIST_TABLES:
          res.data = this.db.listTables();
          break;

        case CommandType.PUT: {
          const table = this.db.getTable(req.table!);
          await table.put(req.key!, req.value!);
          break;
        }

        case CommandType.GET: {
          const table = this.db.getTable(req.table!);
          const val = await table.get(req.key!);
          res.data = val ? val.toString() : null;
          break;
        }

        case CommandType.DELETE: {
          const table = this.db.getTable(req.table!);
          await table.delete(req.key!);
          break;
        }

        case CommandType.STATS: {
          const table = this.db.getTable(req.table!);
          res.data = table.getStats();
          break;
        }

        default:
          throw new Error(`Unknown command type: ${req.type}`);
      }
    } catch (err: any) {
      res.success = false;
      res.error = err.message;
    }

    return res;
  }

  async stop(): Promise<void> {
    return new Promise((resolve) => {
      this.server.close(() => {
        console.log('Server stopped');
        resolve();
      });
    });
  }
}
