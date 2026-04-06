/**
 * Storage Engine - Public API
 * 
 * High-level interface for the B+tree storage engine with clean abstractions
 */

import * as path from 'path';
import { StorageConfig, defaultComparator } from './types.js';
import { DiskManager } from './storage/disk-manager.js';
import { BufferPool } from './buffer/buffer-pool.js';
import { WriteAheadLog } from './wal/wal.js';
import { BTree } from './btree/btree.js';
import { BTreeIterator } from './btree/btree-iterator.js';
import { PageType } from './types.js';

export interface IStorageEngine {
  put(key: Buffer | string, value: Buffer | string): Promise<void>;
  get(key: Buffer | string): Promise<Buffer | null>;
  delete(key: Buffer | string): Promise<void>;
  exists(key: Buffer | string): Promise<boolean>;
  
  scan(): Promise<Cursor>;
  scanFrom(startKey: Buffer | string): Promise<Cursor>;
  scanRange(startKey: Buffer | string, endKey: Buffer | string): Promise<Cursor>;
  
  flush(): Promise<void>;
  checkpoint(): Promise<void>;
  close(): Promise<void>;
}

export interface Cursor {
  valid(): boolean;
  next(): Promise<void>;
  key(): Buffer;
  value(): Buffer;
  close(): void;
  [Symbol.asyncIterator](): AsyncIterableIterator<{ key: Buffer; value: Buffer }>;
}

export class StorageEngine implements IStorageEngine {
  private diskManager: DiskManager;
  private bufferPool: BufferPool;
  private wal?: WriteAheadLog;
  private btree: BTree;
  private config: Required<StorageConfig>;
  private isOpen: boolean;

  private constructor(
    diskManager: DiskManager,
    bufferPool: BufferPool,
    btree: BTree,
    config: Required<StorageConfig>,
    wal?: WriteAheadLog
  ) {
    this.diskManager = diskManager;
    this.bufferPool = bufferPool;
    this.btree = btree;
    this.config = config;
    this.wal = wal;
    this.isOpen = true;
  }

  /**
   * Create a new storage engine (new database)
   */
  static async create(config: StorageConfig): Promise<StorageEngine> {
    const fullConfig: Required<StorageConfig> = {
      path: config.path,
      bufferPoolSize: config.bufferPoolSize ?? 1000,
      walEnabled: config.walEnabled ?? true,
      syncOnWrite: config.syncOnWrite ?? false,
      comparator: config.comparator ?? defaultComparator,
    };

    // Create disk manager
    const diskManager = await DiskManager.create(fullConfig.path);

    // Create buffer pool
    const bufferPool = new BufferPool(diskManager, fullConfig.bufferPoolSize);

    // Create WAL if enabled
    let wal: WriteAheadLog | undefined;
    if (fullConfig.walEnabled) {
      wal = await WriteAheadLog.create(fullConfig.path);
    }

    // Create B+tree
    const btree = await BTree.create(bufferPool, fullConfig.comparator, wal);

    return new StorageEngine(diskManager, bufferPool, btree, fullConfig, wal);
  }

  /**
   * Open an existing storage engine
   */
  static async open(config: StorageConfig): Promise<StorageEngine> {
    const fullConfig: Required<StorageConfig> = {
      path: config.path,
      bufferPoolSize: config.bufferPoolSize ?? 1000,
      walEnabled: config.walEnabled ?? true,
      syncOnWrite: config.syncOnWrite ?? false,
      comparator: config.comparator ?? defaultComparator,
    };

    // Open disk manager
    const diskManager = await DiskManager.open(fullConfig.path);

    // Create buffer pool
    const bufferPool = new BufferPool(diskManager, fullConfig.bufferPoolSize);

    // Open WAL if enabled
    let wal: WriteAheadLog | undefined;
    if (fullConfig.walEnabled) {
      wal = await WriteAheadLog.open(fullConfig.path);

      // Recover from WAL
      for await (const record of wal.recover()) {
        // Apply WAL records (simplified - just for demonstration)
        // In production, you'd apply redo/undo based on record type
        console.log(`Recovered WAL record: LSN ${record.lsn}, type ${record.type}`);
      }
    }

    // Open B+tree (assumes root is page 1)
    const btree = new BTree(bufferPool, 1, fullConfig.comparator, wal);

    return new StorageEngine(diskManager, bufferPool, btree, fullConfig, wal);
  }

  /**
   * Put a key-value pair
   */
  async put(key: Buffer | string, value: Buffer | string): Promise<void> {
    this.ensureOpen();

    const keyBuf = typeof key === 'string' ? Buffer.from(key) : key;
    const valueBuf = typeof value === 'string' ? Buffer.from(value) : value;

    await this.btree.insert(keyBuf, valueBuf);

    if (this.config.syncOnWrite) {
      await this.flush();
    }
  }

  /**
   * Get a value by key
   */
  async get(key: Buffer | string): Promise<Buffer | null> {
    this.ensureOpen();

    const keyBuf = typeof key === 'string' ? Buffer.from(key) : key;
    return await this.btree.get(keyBuf);
  }

  /**
   * Delete a key
   */
  async delete(key: Buffer | string): Promise<void> {
    this.ensureOpen();

    const keyBuf = typeof key === 'string' ? Buffer.from(key) : key;
    await this.btree.delete(keyBuf);

    if (this.config.syncOnWrite) {
      await this.flush();
    }
  }

  /**
   * Check if a key exists
   */
  async exists(key: Buffer | string): Promise<boolean> {
    this.ensureOpen();

    const keyBuf = typeof key === 'string' ? Buffer.from(key) : key;
    return await this.btree.contains(keyBuf);
  }

  /**
   * Full table scan
   */
  async scan(): Promise<Cursor> {
    this.ensureOpen();

    const iterator = await BTreeIterator.createFromRoot(
      this.bufferPool,
      this.btree.getRootPageId(),
      this.config.comparator
    );

    return new CursorImpl(iterator);
  }

  /**
   * Scan starting from a specific key
   */
  async scanFrom(startKey: Buffer | string): Promise<Cursor> {
    this.ensureOpen();

    const startKeyBuf = typeof startKey === 'string' ? Buffer.from(startKey) : startKey;

    const iterator = await BTreeIterator.seek(
      this.bufferPool,
      this.btree.getRootPageId(),
      startKeyBuf,
      this.config.comparator
    );

    return new CursorImpl(iterator);
  }

  /**
   * Range scan [startKey, endKey)
   */
  async scanRange(startKey: Buffer | string, endKey: Buffer | string): Promise<Cursor> {
    this.ensureOpen();

    const startKeyBuf = typeof startKey === 'string' ? Buffer.from(startKey) : startKey;
    const endKeyBuf = typeof endKey === 'string' ? Buffer.from(endKey) : endKey;

    const iterator = await BTreeIterator.seek(
      this.bufferPool,
      this.btree.getRootPageId(),
      startKeyBuf,
      this.config.comparator,
      endKeyBuf
    );

    return new CursorImpl(iterator);
  }

  /**
   * Flush all dirty pages and WAL to disk
   */
  async flush(): Promise<void> {
    this.ensureOpen();

    if (this.wal) {
      await this.wal.flush();
    }

    await this.bufferPool.flushAll();
    await this.diskManager.sync();
  }

  /**
   * Create a WAL checkpoint
   */
  async checkpoint(): Promise<void> {
    this.ensureOpen();

    await this.flush();

    if (this.wal) {
      await this.wal.checkpoint();
    }
  }

  /**
   * Close the storage engine
   */
  async close(): Promise<void> {
    if (!this.isOpen) return;

    await this.flush();

    if (this.wal) {
      await this.wal.close();
    }

    await this.diskManager.close();
    this.isOpen = false;
  }

  // ============================================================================
  // Private Helpers
  // ============================================================================

  private ensureOpen(): void {
    if (!this.isOpen) {
      throw new Error('Storage engine is closed');
    }
  }

  /**
   * Get engine statistics (for debugging)
   */
  getStats() {
    return {
      ...this.bufferPool.getStats(),
      rootPageId: this.btree.getRootPageId(),
      walEnabled: this.config.walEnabled,
    };
  }
}

/**
 * Cursor implementation wrapping BTreeIterator
 */
class CursorImpl implements Cursor {
  constructor(private iterator: BTreeIterator) {}

  valid(): boolean {
    return this.iterator.valid();
  }

  async next(): Promise<void> {
    await this.iterator.next();
  }

  key(): Buffer {
    return this.iterator.key();
  }

  value(): Buffer {
    return this.iterator.value();
  }

  close(): void {
    this.iterator.close();
  }

  [Symbol.asyncIterator](): AsyncIterableIterator<{ key: Buffer; value: Buffer }> {
    return this.iterator[Symbol.asyncIterator]();
  }
}
