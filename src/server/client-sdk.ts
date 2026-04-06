/**
 * Database Client SDK
 * 
 * A simple, user-friendly client to interact with the database server.
 */

import * as net from 'net';
import { Protocol, CommandType, Request, Response } from './protocol.js';

export class DatabaseClient {
  private socket: net.Socket | null = null;
  private port: number;
  private host: string;

  constructor(port: number = 3000, host: string = 'localhost') {
    this.port = port;
    this.host = host;
  }

  async connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.socket = net.connect(this.port, this.host);
      this.socket.on('connect', resolve);
      this.socket.on('error', reject);
    });
  }

  async createTable(name: string): Promise<void> {
    await this.request({ type: CommandType.CREATE_TABLE, table: name });
  }

  async listTables(): Promise<string[]> {
    const res = await this.request({ type: CommandType.LIST_TABLES });
    return res.data;
  }

  async put(table: string, key: string, value: string): Promise<void> {
    await this.request({ type: CommandType.PUT, table, key, value });
  }

  async get(table: string, key: string): Promise<string | null> {
    const res = await this.request({ type: CommandType.GET, table, key });
    return res.data;
  }

  async delete(table: string, key: string): Promise<void> {
    await this.request({ type: CommandType.DELETE, table, key });
  }

  async stats(table: string): Promise<any> {
    const res = await this.request({ type: CommandType.STATS, table });
    return res.data;
  }

  private async request(req: Partial<Request>): Promise<Response> {
    if (!this.socket) throw new Error('Client not connected');

    return new Promise((resolve, reject) => {
      const fullReq: Request = {
        id: Math.random().toString(36).substring(7),
        ...req
      } as Request;

      const onData = (data: Buffer) => {
        const result = Protocol.parse(data);
        if (result) {
          this.socket?.removeListener('data', onData);
          if (result.message.success) {
            resolve(result.message);
          } else {
            reject(new Error(result.message.error));
          }
        }
      };

      this.socket?.on('data', onData);
      this.socket?.write(Protocol.serialize(fullReq));
    });
  }

  close(): void {
    this.socket?.destroy();
  }
}
