/**
 * Protocol Definitions
 * 
 * Defines the wire protocol and message structure for the database server.
 */

export enum CommandType {
  PUT = 'PUT',
  GET = 'GET',
  DELETE = 'DELETE',
  EXISTS = 'EXISTS',
  SCAN = 'SCAN',
  CREATE_TABLE = 'CREATE_TABLE',
  DROP_TABLE = 'DROP_TABLE',
  LIST_TABLES = 'LIST_TABLES',
  STATS = 'STATS',
}

export interface Request {
  id: string;
  type: CommandType;
  table?: string;
  key?: string;
  value?: string;
  options?: any;
}

export interface Response {
  id: string;
  success: boolean;
  data?: any;
  error?: string;
}

/**
 * Basic wire protocol helpers:
 * Messages are [4 bytes length][JSON payload]
 */
export class Protocol {
  static serialize(msg: any): Buffer {
    const payload = Buffer.from(JSON.stringify(msg));
    const header = Buffer.alloc(4);
    header.writeUInt32BE(payload.length, 0);
    return Buffer.concat([header, payload]);
  }

  static parse(buffer: Buffer): { message: any; remaining: Buffer } | null {
    if (buffer.length < 4) return null;
    
    const length = buffer.readUInt32BE(0);
    if (buffer.length < 4 + length) return null;
    
    const payload = buffer.subarray(4, 4 + length);
    const message = JSON.parse(payload.toString());
    const remaining = buffer.subarray(4 + length);
    
    return { message, remaining };
  }
}
