/**
 * Buffer Pool Manager - LRU page cache
 */

import { PageId, PAGE_SIZE, LSN } from '../types.js';
import { Page } from '../storage/page.js';
import { IDiskManager } from '../storage/disk-manager.js';
import { BufferPoolExhaustedError } from '../errors.js';

interface BufferFrame {
  page: Page | null;
  pageId: PageId;
  pinCount: number;
  isDirty: boolean;
  lastAccess: number; // For LRU
}

export interface IBufferPool {
  fetchPage(pageId: PageId): Promise<Page>;
  unpinPage(pageId: PageId, isDirty: boolean): void;
  flushPage(pageId: PageId): Promise<void>;
  flushAll(): Promise<void>;
  newPage(): Promise<Page>;
}

export class BufferPool implements IBufferPool {
  private frames: BufferFrame[];
  private pageTable: Map<PageId, number>; // pageId -> frame index
  private freeList: number[]; // Indices of free frames
  private diskManager: IDiskManager;
  private poolSize: number;

  constructor(diskManager: IDiskManager, poolSize: number = 1000) {
    this.diskManager = diskManager;
    this.poolSize = poolSize;
    this.frames = [];
    this.pageTable = new Map();
    this.freeList = [];

    // Initialize frames
    for (let i = 0; i < poolSize; i++) {
      this.frames.push({
        page: null,
        pageId: -1,
        pinCount: 0,
        isDirty: false,
        lastAccess: 0,
      });
      this.freeList.push(i);
    }
  }

  /**
   * Fetch a page from the buffer pool (or load from disk if not cached)
   */
  async fetchPage(pageId: PageId): Promise<Page> {
    // Check if page is already in buffer pool
    let frameIndex = this.pageTable.get(pageId);

    if (frameIndex !== undefined) {
      // Page is in buffer pool
      const frame = this.frames[frameIndex];
      frame.pinCount++;
      frame.lastAccess = Date.now();
      return frame.page!;
    }

    // Page not in buffer pool, need to load from disk
    frameIndex = await this.findVictimFrame();
    const frame = this.frames[frameIndex];

    // Load page from disk
    const buffer = await this.diskManager.readPage(pageId);
    const page = Page.deserialize(buffer);

    // Update frame
    frame.page = page;
    frame.pageId = pageId;
    frame.pinCount = 1;
    frame.isDirty = false;
    frame.lastAccess = Date.now();

    // Update page table
    this.pageTable.set(pageId, frameIndex);

    return page;
  }

  /**
   * Unpin a page from the buffer pool
   */
  unpinPage(pageId: PageId, isDirty: boolean): void {
    const frameIndex = this.pageTable.get(pageId);
    if (frameIndex === undefined) {
      return; // Page not in buffer pool
    }

    const frame = this.frames[frameIndex];
    if (frame.pinCount > 0) {
      frame.pinCount--;
    }

    if (isDirty) {
      frame.isDirty = true;
    }
  }

  /**
   * Flush a specific page to disk
   */
  async flushPage(pageId: PageId): Promise<void> {
    const frameIndex = this.pageTable.get(pageId);
    if (frameIndex === undefined) {
      return; // Page not in buffer pool
    }

    const frame = this.frames[frameIndex];
    if (frame.isDirty && frame.page) {
      await this.diskManager.writePage(pageId, frame.page.serialize());
      frame.isDirty = false;
    }
  }

  /**
   * Flush all dirty pages to disk
   */
  async flushAll(): Promise<void> {
    const flushPromises: Promise<void>[] = [];

    for (const [pageId, frameIndex] of this.pageTable.entries()) {
      const frame = this.frames[frameIndex];
      if (frame.isDirty && frame.page) {
        flushPromises.push(
          this.diskManager.writePage(pageId, frame.page.serialize()).then(() => {
            frame.isDirty = false;
          })
        );
      }
    }

    await Promise.all(flushPromises);
  }

  /**
   * Allocate a new page
   */
  async newPage(): Promise<Page> {
    const pageId = await this.diskManager.allocatePage();
    const frameIndex = await this.findVictimFrame();
    const frame = this.frames[frameIndex];

    // Create new empty page (will be determined by caller)
    const page = Page.create(pageId, 2); // Default to leaf page

    // Update frame
    frame.page = page;
    frame.pageId = pageId;
    frame.pinCount = 1;
    frame.isDirty = true; // New page is dirty
    frame.lastAccess = Date.now();

    // Update page table
    this.pageTable.set(pageId, frameIndex);

    return page;
  }

  // ============================================================================
  // Private Helper Methods
  // ============================================================================

  /**
   * Find a victim frame for eviction using LRU policy
   */
  private async findVictimFrame(): Promise<number> {
    // First, check if there are any free frames
    if (this.freeList.length > 0) {
      return this.freeList.pop()!;
    }

    // Find the least recently used unpinned page
    let victimIndex = -1;
    let oldestAccess = Infinity;

    for (let i = 0; i < this.frames.length; i++) {
      const frame = this.frames[i];
      if (frame.pinCount === 0 && frame.lastAccess < oldestAccess) {
        victimIndex = i;
        oldestAccess = frame.lastAccess;
      }
    }

    if (victimIndex === -1) {
      throw new BufferPoolExhaustedError();
    }

    const victimFrame = this.frames[victimIndex];

    // Flush victim page if dirty
    if (victimFrame.isDirty && victimFrame.page) {
      await this.diskManager.writePage(victimFrame.pageId, victimFrame.page.serialize());
    }

    // Remove from page table
    this.pageTable.delete(victimFrame.pageId);

    // Reset frame
    victimFrame.page = null;
    victimFrame.pageId = -1;
    victimFrame.pinCount = 0;
    victimFrame.isDirty = false;
    victimFrame.lastAccess = 0;

    return victimIndex;
  }

  /**
   * Get buffer pool statistics (for testing/debugging)
   */
  getStats() {
    let pinnedPages = 0;
    let dirtyPages = 0;
    let occupiedFrames = 0;

    for (const frame of this.frames) {
      if (frame.page !== null) {
        occupiedFrames++;
        if (frame.pinCount > 0) pinnedPages++;
        if (frame.isDirty) dirtyPages++;
      }
    }

    return {
      poolSize: this.poolSize,
      occupiedFrames,
      freeFrames: this.freeList.length,
      pinnedPages,
      dirtyPages,
    };
  }
}
