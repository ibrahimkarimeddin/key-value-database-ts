/**
 * B+Tree Iterator for scanning
 * 
 * Supports:
 * - Full table scan
 * - Range scans (seek to start key)
 * - Bidirectional traversal using sibling pointers
 */

import { PageId, Cell, PageType } from '../types.js';
import { Page } from '../storage/page.js';
import { IBufferPool } from '../buffer/buffer-pool.js';

export interface IBTreeIterator {
  valid(): boolean;
  next(): Promise<void>;
  prev(): Promise<void>;
  key(): Buffer;
  value(): Buffer;
  close(): void;
}

export class BTreeIterator implements IBTreeIterator {
  private bufferPool: IBufferPool;
  private comparator: (a: Buffer, b: Buffer) => number;
  private currentPageId: PageId;
  private currentSlot: number;
  private currentCell: Cell | null;
  private isValid: boolean;
  private endKey?: Buffer;

  constructor(
    bufferPool: IBufferPool,
    startPageId: PageId,
    startSlot: number,
    comparator: (a: Buffer, b: Buffer) => number,
    endKey?: Buffer
  ) {
    this.bufferPool = bufferPool;
    this.currentPageId = startPageId;
    this.currentSlot = startSlot;
    this.comparator = comparator;
    this.currentCell = null;
    this.isValid = true;
    this.endKey = endKey;
  }

  /**
   * Create an iterator starting from the first leaf
   */
  static async createFromRoot(
    bufferPool: IBufferPool,
    rootPageId: PageId,
    comparator: (a: Buffer, b: Buffer) => number
  ): Promise<BTreeIterator> {
    // Find the leftmost leaf
    let currentPageId = rootPageId;

    while (true) {
      const page = await bufferPool.fetchPage(currentPageId);
      
      if (page.pageType === PageType.LEAF) {
        bufferPool.unpinPage(currentPageId, false);
        const iterator = new BTreeIterator(bufferPool, currentPageId, 0, comparator);
        await iterator.loadCurrentCell();
        return iterator;
      }

      // Get first child of internal node
      if (page.cellCount === 0) {
        bufferPool.unpinPage(currentPageId, false);
        const iterator = new BTreeIterator(bufferPool, -1, 0, comparator);
        iterator.isValid = false;
        return iterator;
      }

      const firstCell = page.getCell(0);
      const childPageId = firstCell.value.readInt32LE(0);
      bufferPool.unpinPage(currentPageId, false);
      currentPageId = childPageId;
    }
  }

  /**
   * Create an iterator starting from a specific key
   */
  static async seek(
    bufferPool: IBufferPool,
    rootPageId: PageId,
    startKey: Buffer,
    comparator: (a: Buffer, b: Buffer) => number,
    endKey?: Buffer
  ): Promise<BTreeIterator> {
    // Find the leaf page containing or after the start key
    let currentPageId = rootPageId;

    while (true) {
      const page = await bufferPool.fetchPage(currentPageId);
      
      if (page.pageType === PageType.LEAF) {
        // Find the slot with key >= startKey
        const cells = page.getAllCells();
        let slot = 0;
        
        for (let i = 0; i < cells.length; i++) {
          if (comparator(cells[i].key, startKey) >= 0) {
            slot = i;
            break;
          }
          slot = i + 1;
        }

        bufferPool.unpinPage(currentPageId, false);
        const iterator = new BTreeIterator(bufferPool, currentPageId, slot, comparator, endKey);
        await iterator.loadCurrentCell();
        return iterator;
      }

      // Internal node - find child
      const cells = page.getAllCells();
      let childPageId = -1;

      for (let i = 0; i < cells.length; i++) {
        if (comparator(startKey, cells[i].key) < 0) {
          childPageId = i === 0 ?
            cells[0].value.readInt32LE(0) :
            cells[i - 1].value.readInt32LE(0);
          break;
        }
      }

      if (childPageId === -1) {
        childPageId = cells[cells.length - 1].value.readInt32LE(0);
      }

      bufferPool.unpinPage(currentPageId, false);
      currentPageId = childPageId;
    }
  }

  /**
   * Check if the iterator is valid
   */
  valid(): boolean {
    if (!this.isValid) return false;
    if (!this.currentCell) return false;
    
    // Check if we've exceeded the end key
    if (this.endKey && this.currentCell) {
      return this.comparator(this.currentCell.key, this.endKey) < 0;
    }

    return true;
  }

  /**
   * Move to the next entry
   */
  async next(): Promise<void> {
    if (!this.isValid) return;

    const page = await this.bufferPool.fetchPage(this.currentPageId);
    
    // Try next slot in current page
    if (this.currentSlot + 1 < page.cellCount) {
      this.currentSlot++;
      this.bufferPool.unpinPage(this.currentPageId, false);
      await this.loadCurrentCell();
      return;
    }

    // Move to next page via sibling pointer
    const nextPageId = page.rightSibling;
    this.bufferPool.unpinPage(this.currentPageId, false);

    if (nextPageId === -1) {
      // No more pages
      this.isValid = false;
      this.currentCell = null;
      return;
    }

    this.currentPageId = nextPageId;
    this.currentSlot = 0;
    await this.loadCurrentCell();
  }

  /**
   * Move to the previous entry
   */
  async prev(): Promise<void> {
    if (!this.isValid) return;

    // Try previous slot in current page
    if (this.currentSlot > 0) {
      this.currentSlot--;
      await this.loadCurrentCell();
      return;
    }

    // Move to previous page via sibling pointer
    const page = await this.bufferPool.fetchPage(this.currentPageId);
    const prevPageId = page.leftSibling;
    this.bufferPool.unpinPage(this.currentPageId, false);

    if (prevPageId === -1) {
      // No more pages
      this.isValid = false;
      this.currentCell = null;
      return;
    }

    this.currentPageId = prevPageId;
    
    // Go to last slot of previous page
    const prevPage = await this.bufferPool.fetchPage(this.currentPageId);
    this.currentSlot = prevPage.cellCount - 1;
    this.bufferPool.unpinPage(this.currentPageId, false);

    await this.loadCurrentCell();
  }

  /**
   * Get the current key
   */
  key(): Buffer {
    if (!this.currentCell) {
      throw new Error('Iterator is not valid');
    }
    return this.currentCell.key;
  }

  /**
   * Get the current value
   */
  value(): Buffer {
    if (!this.currentCell) {
      throw new Error('Iterator is not valid');
    }
    return this.currentCell.value;
  }

  /**
   * Close the iterator
   */
  close(): void {
    this.isValid = false;
    this.currentCell = null;
  }

  /**
   * Make iterator async iterable
   */
  async *[Symbol.asyncIterator](): AsyncIterableIterator<{ key: Buffer; value: Buffer }> {
    while (this.valid()) {
      yield { key: this.key(), value: this.value() };
      await this.next();
    }
  }

  // ============================================================================
  // Private Helpers
  // ============================================================================

  /**
   * Load the cell at the current position
   */
  private async loadCurrentCell(): Promise<void> {
    if (this.currentPageId === -1) {
      this.isValid = false;
      this.currentCell = null;
      return;
    }

    const page = await this.bufferPool.fetchPage(this.currentPageId);
    
    if (this.currentSlot >= page.cellCount) {
      this.bufferPool.unpinPage(this.currentPageId, false);
      this.isValid = false;
      this.currentCell = null;
      return;
    }

    this.currentCell = page.getCell(this.currentSlot);
    this.bufferPool.unpinPage(this.currentPageId, false);
  }
}
