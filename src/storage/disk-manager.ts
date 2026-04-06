/**
 * Disk Manager - Handles physical I/O operations for pages
 */

import * as fs from 'fs/promises';
import * as fsSync from 'fs';
import * as path from 'path';
import { PageId, PAGE_SIZE, INVALID_PAGE_ID } from '../types.js';
import { DiskError, PageNotFoundError } from '../errors.js';

export interface IDiskManager {
  readPage(pageId: PageId): Promise<Buffer>;
  writePage(pageId: PageId, data: Buffer): Promise<void>;
  allocatePage(): Promise<PageId>;
  sync(): Promise<void>;
  close(): Promise<void>;
}

export class DiskManager implements IDiskManager {
  private filePath: string;
  private fileHandle?: fs.FileHandle;
  private nextPageId: PageId;

  private constructor(filePath: string, fileHandle: fs.FileHandle, nextPageId: PageId) {
    this.filePath = filePath;
    this.fileHandle = fileHandle;
    this.nextPageId = nextPageId;
  }

  /**
   * Create a new database file
   */
  static async create(filePath: string): Promise<DiskManager> {
    try {
      // Ensure directory exists
      const dir = path.dirname(filePath);
      await fs.mkdir(dir, { recursive: true });

      // Create new file
      const fileHandle = await fs.open(filePath, 'w+');
      
      // Write metadata page (page 0)
      await DiskManager.writeMetadata(fileHandle, 1);

      return new DiskManager(filePath, fileHandle, 1);
    } catch (error) {
      throw new DiskError(`Failed to create database file: ${filePath}`, error as Error);
    }
  }

  /**
   * Open an existing database file
   */
  static async open(filePath: string): Promise<DiskManager> {
    try {
      // Check if file exists
      await fs.access(filePath);

      const fileHandle = await fs.open(filePath, 'r+');
      
      // Read metadata to get next page ID
      const nextPageId = await DiskManager.readMetadata(fileHandle);

      return new DiskManager(filePath, fileHandle, nextPageId);
    } catch (error) {
      throw new DiskError(`Failed to open database file: ${filePath}`, error as Error);
    }
  }

  /**
   * Read a page from disk
   */
  async readPage(pageId: PageId): Promise<Buffer> {
    if (!this.fileHandle) {
      throw new DiskError('Disk manager is closed');
    }

    if (pageId < 0 || pageId >= this.nextPageId) {
      throw new PageNotFoundError(pageId);
    }

    try {
      const offset = this.calculateOffset(pageId);
      const buffer = Buffer.alloc(PAGE_SIZE);
      const { bytesRead } = await this.fileHandle.read(buffer, 0, PAGE_SIZE, offset);

      if (bytesRead !== PAGE_SIZE) {
        throw new DiskError(`Incomplete page read: expected ${PAGE_SIZE}, got ${bytesRead}`);
      }

      return buffer;
    } catch (error) {
      throw new DiskError(`Failed to read page ${pageId}`, error as Error);
    }
  }

  /**
   * Write a page to disk
   */
  async writePage(pageId: PageId, data: Buffer): Promise<void> {
    if (!this.fileHandle) {
      throw new DiskError('Disk manager is closed');
    }

    if (data.length !== PAGE_SIZE) {
      throw new DiskError(`Invalid page size: ${data.length}`);
    }

    try {
      const offset = this.calculateOffset(pageId);
      const { bytesWritten } = await this.fileHandle.write(data, 0, PAGE_SIZE, offset);

      if (bytesWritten !== PAGE_SIZE) {
        throw new DiskError(`Incomplete page write: expected ${PAGE_SIZE}, got ${bytesWritten}`);
      }
    } catch (error) {
      throw new DiskError(`Failed to write page ${pageId}`, error as Error);
    }
  }

  /**
   * Allocate a new page
   */
  async allocatePage(): Promise<PageId> {
    if (!this.fileHandle) {
      throw new DiskError('Disk manager is closed');
    }

    const pageId = this.nextPageId++;
    
    // Update metadata
    await DiskManager.writeMetadata(this.fileHandle, this.nextPageId);

    // Extend the file
    try {
      const offset = this.calculateOffset(pageId);
      const emptyPage = Buffer.alloc(PAGE_SIZE);
      await this.fileHandle.write(emptyPage, 0, PAGE_SIZE, offset);
    } catch (error) {
      throw new DiskError(`Failed to allocate page ${pageId}`, error as Error);
    }

    return pageId;
  }

  /**
   * Sync all writes to disk
   */
  async sync(): Promise<void> {
    if (!this.fileHandle) {
      throw new DiskError('Disk manager is closed');
    }

    try {
      await this.fileHandle.sync();
    } catch (error) {
      throw new DiskError('Failed to sync to disk', error as Error);
    }
  }

  /**
   * Close the database file
   */
  async close(): Promise<void> {
    if (this.fileHandle) {
      try {
        await this.fileHandle.close();
        this.fileHandle = undefined;
      } catch (error) {
        throw new DiskError('Failed to close database file', error as Error);
      }
    }
  }

  // ============================================================================
  // Private Helper Methods
  // ============================================================================

  private calculateOffset(pageId: PageId): number {
    // Page 0 is metadata, data pages start at page 1
    return pageId * PAGE_SIZE;
  }

  /**
   * Write metadata page (page 0)
   * Format: [magic: 4 bytes] [version: 4 bytes] [nextPageId: 4 bytes]
   */
  private static async writeMetadata(fileHandle: fs.FileHandle, nextPageId: PageId): Promise<void> {
    const metadata = Buffer.alloc(PAGE_SIZE);
    metadata.write('BTRE', 0, 4); // Magic number
    metadata.writeUInt32LE(1, 4); // Version
    metadata.writeUInt32LE(nextPageId, 8); // Next page ID

    await fileHandle.write(metadata, 0, PAGE_SIZE, 0);
  }

  /**
   * Read metadata page to get next page ID
   */
  private static async readMetadata(fileHandle: fs.FileHandle): Promise<PageId> {
    const metadata = Buffer.alloc(PAGE_SIZE);
    const { bytesRead } = await fileHandle.read(metadata, 0, PAGE_SIZE, 0);

    if (bytesRead !== PAGE_SIZE) {
      throw new DiskError('Failed to read metadata page');
    }

    const magic = metadata.toString('utf8', 0, 4);
    if (magic !== 'BTRE') {
      throw new DiskError('Invalid database file: magic number mismatch');
    }

    const version = metadata.readUInt32LE(4);
    if (version !== 1) {
      throw new DiskError(`Unsupported database version: ${version}`);
    }

    return metadata.readUInt32LE(8);
  }

  /**
   * Get the current next page ID (for testing)
   */
  getNextPageId(): PageId {
    return this.nextPageId;
  }
}
