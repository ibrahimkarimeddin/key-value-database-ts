/**
 * Write-Ahead Log (WAL) for durability and crash recovery
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import * as crypto from 'crypto';
import { PageId, LSN, WalRecord, WalRecordType } from '../types.js';
import { WalRecoveryError, WalCorruptionError, DiskError } from '../errors.js';

export interface IWriteAheadLog {
  append(record: Omit<WalRecord, 'lsn' | 'timestamp'>): Promise<LSN>;
  flush(): Promise<void>;
  recover(): AsyncIterableIterator<WalRecord>;
  checkpoint(): Promise<void>;
  getLastLSN(): LSN;
  close(): Promise<void>;
}

export class WriteAheadLog implements IWriteAheadLog {
  private filePath: string;
  private fileHandle?: fs.FileHandle;
  private currentLSN: LSN;
  private lastCheckpoint: LSN;
  private bufferedRecords: Buffer[];
  private bufferSize: number;
  private writeOffset: number;

  private constructor(
    filePath: string,
    fileHandle: fs.FileHandle,
    currentLSN: LSN,
    lastCheckpoint: LSN,
    writeOffset: number
  ) {
    this.filePath = filePath;
    this.fileHandle = fileHandle;
    this.currentLSN = currentLSN;
    this.lastCheckpoint = lastCheckpoint;
    this.bufferedRecords = [];
    this.bufferSize = 0;
    this.writeOffset = writeOffset;
  }

  /**
   * Create a new WAL file
   */
  static async create(dbPath: string): Promise<WriteAheadLog> {
    const walPath = `${dbPath}.wal`;

    try {
      const dir = path.dirname(walPath);
      await fs.mkdir(dir, { recursive: true});

      const fileHandle = await fs.open(walPath, 'w+');
      
      // Write WAL header
      await WriteAheadLog.writeHeader(fileHandle);
      await fileHandle.sync(); // Ensure header is written

      return new WriteAheadLog(walPath, fileHandle, 0n, 0n, 32);
    } catch (error) {
      throw new DiskError(`Failed to create WAL file: ${walPath}`, error as Error);
    }
  }

  /**
   * Open an existing WAL file
   */
  static async open(dbPath: string): Promise<WriteAheadLog> {
    const walPath = `${dbPath}.wal`;

    try {
      await fs.access(walPath);
      const fileHandle = await fs.open(walPath, 'r+');
      
      const { currentLSN, lastCheckpoint } = await WriteAheadLog.readHeader(fileHandle);
      const stats = await fileHandle.stat();

      return new WriteAheadLog(walPath, fileHandle, currentLSN, lastCheckpoint, stats.size);
    } catch (error) {
      throw new DiskError(`Failed to open WAL file: ${walPath}`, error as Error);
    }
  }

  /**
   * Append a record to the WAL
   */
  async append(record: Omit<WalRecord, 'lsn' | 'timestamp'>): Promise<LSN> {
    if (!this.fileHandle) {
      throw new DiskError('WAL is closed');
    }

    // Assign LSN and timestamp
    const lsn = ++this.currentLSN;
    const fullRecord: WalRecord = {
      ...record,
      lsn,
      timestamp: Date.now(),
    };

    // Serialize record
    const serialized = this.serializeRecord(fullRecord);

    // Buffer the record
    this.bufferedRecords.push(serialized);
    this.bufferSize += serialized.length;

    // Flush if buffer exceeds 64KB
    if (this.bufferSize > 65536) {
      await this.flush();
    }

    return lsn;
  }

  /**
   * Flush buffered records to disk
   */
  async flush(): Promise<void> {
    if (!this.fileHandle || this.bufferedRecords.length === 0) {
      return;
    }

    try {
      const buffer = Buffer.concat(this.bufferedRecords);
      await this.fileHandle.write(buffer, 0, buffer.length, this.writeOffset);
      this.writeOffset += buffer.length;
      await this.fileHandle.sync();

      // Update header with new LSN
      await WriteAheadLog.updateHeader(this.fileHandle, this.currentLSN, this.lastCheckpoint);

      // Clear buffer
      this.bufferedRecords = [];
      this.bufferSize = 0;
    } catch (error) {
      throw new DiskError('Failed to flush WAL', error as Error);
    }
  }

  /**
   * Create a checkpoint marker
   */
  async checkpoint(): Promise<void> {
    await this.flush();
    this.lastCheckpoint = this.currentLSN;
    
    if (this.fileHandle) {
      await WriteAheadLog.updateHeader(this.fileHandle, this.currentLSN, this.lastCheckpoint);
    }
  }

  /**
   * Recover records from WAL (starting from last checkpoint)
   */
  async *recover(): AsyncIterableIterator<WalRecord> {
    if (!this.fileHandle) {
      throw new DiskError('WAL is closed');
    }

    try {
      const stats = await this.fileHandle.stat();
      const fileSize = stats.size;

      // Start reading from after the header (32 bytes)
      let offset = 32;

      while (offset < fileSize) {
        // Read record length
        const lengthBuffer = Buffer.alloc(4);
        const { bytesRead } = await this.fileHandle.read(lengthBuffer, 0, 4, offset);
        
        if (bytesRead === 0) break; // End of file
        if (bytesRead !== 4) {
          throw new WalCorruptionError(offset);
        }

        const recordLength = lengthBuffer.readUInt32LE(0);
        
        // Read the full record
        const recordBuffer = Buffer.alloc(recordLength);
        const { bytesRead: recordBytesRead } = await this.fileHandle.read(
          recordBuffer,
          0,
          recordLength,
          offset
        );

        if (recordBytesRead !== recordLength) {
          throw new WalCorruptionError(offset);
        }

        // Verify checksum and deserialize
        const record = this.deserializeRecord(recordBuffer);
        
        // Only yield records after the last checkpoint
        if (record.lsn >= this.lastCheckpoint) {
          yield record;
        }

        offset += recordLength;
      }
    } catch (error) {
      if (error instanceof WalCorruptionError) {
        throw error;
      }
      throw new WalRecoveryError('Failed to recover from WAL');
    }
  }

  /**
   * Get the last LSN
   */
  getLastLSN(): LSN {
    return this.currentLSN;
  }

  /**
   * Close the WAL
   */
  async close(): Promise<void> {
    await this.flush();
    
    if (this.fileHandle) {
      await this.fileHandle.close();
      this.fileHandle = undefined;
    }
  }

  // ============================================================================
  // Serialization
  // ============================================================================

  /**
   * Serialize a WAL record
   * Format: [length: 4] [lsn: 8] [type: 1] [pageId: 4] [timestamp: 8] 
   *         [keyLen: 2] [key: var] [oldValLen: 2] [oldVal: var] 
   *         [newValLen: 2] [newVal: var] [crc: 4]
   */
  private serializeRecord(record: WalRecord): Buffer {
    const keyLen = record.key.length;
    const oldValLen = record.oldValue?.length ?? 0;
    const newValLen = record.newValue?.length ?? 0;

    const dataSize = 8 + 1 + 4 + 8 + 2 + keyLen + 2 + oldValLen + 2 + newValLen;
    const totalSize = 4 + dataSize + 4; // length + data + crc

    const buffer = Buffer.alloc(totalSize);
    let offset = 0;

    // Write record length
    buffer.writeUInt32LE(totalSize, offset); offset += 4;

    // Write data
    const dataStart = offset;
    buffer.writeBigInt64LE(record.lsn, offset); offset += 8;
    buffer.writeUInt8(record.type, offset); offset += 1;
    buffer.writeInt32LE(record.pageId, offset); offset += 4;
    buffer.writeBigInt64LE(BigInt(record.timestamp), offset); offset += 8;

    buffer.writeUInt16LE(keyLen, offset); offset += 2;
    record.key.copy(buffer, offset); offset += keyLen;

    buffer.writeUInt16LE(oldValLen, offset); offset += 2;
    if (record.oldValue) {
      record.oldValue.copy(buffer, offset);
      offset += oldValLen;
    }

    buffer.writeUInt16LE(newValLen, offset); offset += 2;
    if (record.newValue) {
      record.newValue.copy(buffer, offset);
      offset += newValLen;
    }

    // Calculate and write CRC
    const crc = this.calculateCRC(buffer.subarray(dataStart, offset));
    buffer.writeUInt32LE(crc, offset);

    return buffer;
  }

  /**
   * Deserialize a WAL record
   */
  private deserializeRecord(buffer: Buffer): WalRecord {
    let offset = 4; // Skip length

    const lsn = buffer.readBigInt64LE(offset); offset += 8;
    const type = buffer.readUInt8(offset) as WalRecordType; offset += 1;
    const pageId = buffer.readInt32LE(offset); offset += 4;
    const timestamp = Number(buffer.readBigInt64LE(offset)); offset += 8;

    const keyLen = buffer.readUInt16LE(offset); offset += 2;
    const key = Buffer.alloc(keyLen);
    buffer.copy(key, 0, offset, offset + keyLen); offset += keyLen;

    const oldValLen = buffer.readUInt16LE(offset); offset += 2;
    let oldValue: Buffer | undefined;
    if (oldValLen > 0) {
      oldValue = Buffer.alloc(oldValLen);
      buffer.copy(oldValue, 0, offset, offset + oldValLen);
      offset += oldValLen;
    }

    const newValLen = buffer.readUInt16LE(offset); offset += 2;
    let newValue: Buffer | undefined;
    if (newValLen > 0) {
      newValue = Buffer.alloc(newValLen);
      buffer.copy(newValue, 0, offset, offset + newValLen);
      offset += newValLen;
    }

    // Verify CRC
    const storedCRC = buffer.readUInt32LE(offset);
    const calculatedCRC = this.calculateCRC(buffer.subarray(4, offset));
    
    if (storedCRC !== calculatedCRC) {
      throw new WalCorruptionError(0);
    }

    return { lsn, type, pageId, key, oldValue, newValue, timestamp };
  }

  /**
   * Calculate checksum (using SHA256 truncated to 32 bits)
   */
  private calculateCRC(data: Buffer): number {
    const hash = crypto.createHash('sha256').update(data).digest();
    return hash.readUInt32LE(0);
  }

  // ============================================================================
  // Header Management
  // ============================================================================

  /**
   * Write WAL header
   * Format: [magic: 4] [version: 4] [currentLSN: 8] [lastCheckpoint: 8] [reserved: 8]
   */
  private static async writeHeader(fileHandle: fs.FileHandle): Promise<void> {
    const header = Buffer.alloc(32);
    header.write('WLOG', 0, 4);
    header.writeUInt32LE(1, 4);
    header.writeBigInt64LE(0n, 8);
    header.writeBigInt64LE(0n, 16);

    await fileHandle.write(header, 0, 32, 0);
  }

  /**
   * Read WAL header
   */
  private static async readHeader(fileHandle: fs.FileHandle): Promise<{
    currentLSN: LSN;
    lastCheckpoint: LSN;
  }> {
    const header = Buffer.alloc(32);
    await fileHandle.read(header, 0, 32, 0);

    const magic = header.toString('utf8', 0, 4);
    if (magic !== 'WLOG') {
      throw new DiskError('Invalid WAL file: magic number mismatch');
    }

    const version = header.readUInt32LE(4);
    if (version !== 1) {
      throw new DiskError(`Unsupported WAL version: ${version}`);
    }

    const currentLSN = header.readBigInt64LE(8);
    const lastCheckpoint = header.readBigInt64LE(16);

    return { currentLSN, lastCheckpoint };
  }

  /**
   * Update WAL header with new LSN values
   */
  private static async updateHeader(
    fileHandle: fs.FileHandle,
    currentLSN: LSN,
    lastCheckpoint: LSN
  ): Promise<void> {
    const buffer = Buffer.alloc(16);
    buffer.writeBigInt64LE(currentLSN, 0);
    buffer.writeBigInt64LE(lastCheckpoint, 8);

    await fileHandle.write(buffer, 0, 16, 8);
  }
}
