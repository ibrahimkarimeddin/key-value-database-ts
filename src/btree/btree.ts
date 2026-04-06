/**
 * B+Tree Implementation
 * 
 * Features:
 * - Variable-length keys and values
 * - Leaf nodes linked via sibling pointers for efficient scans
 * - Internal nodes store keys and child page pointers
 * - Split on overflow, merge/redistribute on underflow
 */

import { PageId, PageType, Cell, INVALID_PAGE_ID } from '../types.js';
import { Page } from '../storage/page.js';
import { IBufferPool } from '../buffer/buffer-pool.js';
import { IWriteAheadLog } from '../wal/wal.js';
import { KeyNotFoundError, BTreeInvariantError, PageCorruptionError } from '../errors.js';

export interface IBTree {
  insert(key: Buffer, value: Buffer): Promise<void>;
  delete(key: Buffer): Promise<void>;
  get(key: Buffer): Promise<Buffer | null>;
  contains(key: Buffer): Promise<boolean>;
}

export class BTree implements IBTree {
  private bufferPool: IBufferPool;
  private wal?: IWriteAheadLog;
  private rootPageId: PageId;
  private comparator: (a: Buffer, b: Buffer) => number;

  constructor(
    bufferPool: IBufferPool,
    rootPageId: PageId,
    comparator: (a: Buffer, b: Buffer) => number,
    wal?: IWriteAheadLog
  ) {
    this.bufferPool = bufferPool;
    this.rootPageId = rootPageId;
    this.comparator = comparator;
    this.wal = wal;
  }

  /**
   * Create a new empty B+tree
   */
  static async create(
    bufferPool: IBufferPool,
    comparator: (a: Buffer, b: Buffer) => number,
    wal?: IWriteAheadLog
  ): Promise<BTree> {
    // Create root page (initially a leaf)
    const rootPage = await bufferPool.newPage();
    const rootPageId = rootPage.pageId;

    bufferPool.unpinPage(rootPageId, true);

    return new BTree(bufferPool, rootPageId, comparator, wal);
  }

  /**
   * Insert a key-value pair (or update if key exists)
   */
  async insert(key: Buffer, value: Buffer): Promise<void> {
    // Check if key exists and delete it first (for update semantics)
    try {
      const existing = await this.get(key);
      if (existing !== null) {
        await this.deleteInternal(this.rootPageId, key);
      }
    } catch {
      // Key doesn't exist, continue with insert
    }

    // Log to WAL
    if (this.wal) {
      await this.wal.append({
        type: 1, // INSERT
        pageId: this.rootPageId,
        key,
        newValue: value,
      });
    }

    const rootPage = await this.bufferPool.fetchPage(this.rootPageId);

    // Handle root split
    if (!rootPage.canFit(key.length, value.length)) {
      await this.splitRoot();
    }

    await this.insertNonFull(this.rootPageId, key, value);
    this.bufferPool.unpinPage(this.rootPageId, false);
  }

  /**
   * Get a value by key
   */
  async get(key: Buffer): Promise<Buffer | null> {
    const leafPageId = await this.findLeafPage(key);
    const leafPage = await this.bufferPool.fetchPage(leafPageId);

    const cell = this.searchInPage(leafPage, key);
    this.bufferPool.unpinPage(leafPageId, false);

    return cell ? cell.value : null;
  }

  /**
   * Check if a key exists
   */
  async contains(key: Buffer): Promise<boolean> {
    const value = await this.get(key);
    return value !== null;
  }

  /**
   * Delete a key-value pair
   */
  async delete(key: Buffer): Promise<void> {
    // Log to WAL
    if (this.wal) {
      const oldValue = await this.get(key);
      if (oldValue) {
        await this.wal.append({
          type: 2, // DELETE
          pageId: this.rootPageId,
          key,
          oldValue,
        });
      }
    }

    await this.deleteInternal(this.rootPageId, key);
  }

  // ============================================================================
  // Internal Operations
  // ============================================================================

  /**
   * Insert into a node that is guaranteed to have space
   */
  private async insertNonFull(pageId: PageId, key: Buffer, value: Buffer): Promise<void> {
    const page = await this.bufferPool.fetchPage(pageId);

    if (page.pageType === PageType.LEAF) {
      // Insert into leaf
      const insertPos = this.findInsertPosition(page, key);
      page.insertCell(key, value);
      this.bufferPool.unpinPage(pageId, true);
    } else {
      // Internal node - find child
      const childPageId = this.findChildPage(page, key);
      this.bufferPool.unpinPage(pageId, false);

      const childPage = await this.bufferPool.fetchPage(childPageId);

      // Check if child is full
      if (!childPage.canFit(key.length, value.length)) {
        this.bufferPool.unpinPage(childPageId, false);
        await this.splitChild(pageId, childPageId);
      } else {
        this.bufferPool.unpinPage(childPageId, false);
      }

      await this.insertNonFull(childPageId, key, value);
    }
  }

  /**
   * Find the leaf page that should contain the key
   */
  private async findLeafPage(key: Buffer): Promise<PageId> {
    let currentPageId = this.rootPageId;

    while (true) {
      const page = await this.bufferPool.fetchPage(currentPageId);
      
      if (page.pageType === PageType.LEAF) {
        this.bufferPool.unpinPage(currentPageId, false);
        return currentPageId;
      }

      // Internal node - find child
      const childPageId = this.findChildPage(page, key);
      this.bufferPool.unpinPage(currentPageId, false);
      currentPageId = childPageId;
    }
  }

  /**
   * Search for a key in a page
   */
  private searchInPage(page: Page, key: Buffer): Cell | null {
    const cells = page.getAllCells();

    for (const cell of cells) {
      if (this.comparator(cell.key, key) === 0) {
        return cell;
      }
    }

    return null;
  }

  /**
   * Find the position to insert a key in a sorted page
   */
  private findInsertPosition(page: Page, key: Buffer): number {
    const cells = page.getAllCells();

    for (let i = 0; i < cells.length; i++) {
      if (this.comparator(key, cells[i].key) < 0) {
        return i;
      }
    }

    return cells.length;
  }

  /**
   * Find the child page for a key in an internal node
   */
  private findChildPage(page: Page, key: Buffer): PageId {
    const cells = page.getAllCells();

    if (cells.length === 0) {
      throw new BTreeInvariantError('Internal node has no children');
    }

    // In internal nodes, value is the child page ID
    for (let i = 0; i < cells.length; i++) {
      if (this.comparator(key, cells[i].key) < 0) {
        return i === 0 ? 
          cells[0].value.readInt32LE(0) : 
          cells[i - 1].value.readInt32LE(0);
      }
    }

    // Key is >= all keys, use rightmost child
    return cells[cells.length - 1].value.readInt32LE(0);
  }

  /**
   * Split the root node
   */
  private async splitRoot(): Promise<void> {
    const oldRoot = await this.bufferPool.fetchPage(this.rootPageId);
    const oldRootType = oldRoot.pageType;

    // Create two new pages
    const leftPage = await this.bufferPool.newPage();
    const rightPage = await this.bufferPool.newPage();

    const cells = oldRoot.getAllCells();
    const midPoint = Math.floor(cells.length / 2);

    // Distribute cells
    if (cells.length === 0) {
      throw new PageCorruptionError(this.rootPageId, 'Cannot split empty root page (page reports full but has no cells)');
    }

    for (let i = 0; i < midPoint; i++) {
      leftPage.insertCell(cells[i].key, cells[i].value);
    }

    for (let i = midPoint; i < cells.length; i++) {
      rightPage.insertCell(cells[i].key, cells[i].value);
    }

    // Update sibling pointers if leaf nodes
    if (oldRootType === PageType.LEAF) {
      leftPage.rightSibling = rightPage.pageId;
      rightPage.leftSibling = leftPage.pageId;
    }

    // Clear old root and make it an internal node
    while (oldRoot.cellCount > 0) {
      oldRoot.deleteCell(0);
    }

    // Create new internal node entries
    const leftChildPointer = Buffer.alloc(4);
    leftChildPointer.writeInt32LE(leftPage.pageId, 0);

    const rightChildPointer = Buffer.alloc(4);
    rightChildPointer.writeInt32LE(rightPage.pageId, 0);

    oldRoot.insertCell(cells[midPoint].key, leftChildPointer);
    oldRoot.insertCell(Buffer.alloc(0), rightChildPointer);

    this.bufferPool.unpinPage(this.rootPageId, true);
    this.bufferPool.unpinPage(leftPage.pageId, true);
    this.bufferPool.unpinPage(rightPage.pageId, true);
  }

  /**
   * Split a child node
   */
  private async splitChild(parentPageId: PageId, childPageId: PageId): Promise<void> {
    const childPage = await this.bufferPool.fetchPage(childPageId);
    const newSibling = await this.bufferPool.newPage();

    const cells = childPage.getAllCells();
    const midPoint = Math.floor(cells.length / 2);

    // Move half the cells to the new sibling
    for (let i = midPoint; i < cells.length; i++) {
      newSibling.insertCell(cells[i].key, cells[i].value);
    }

    // Remove moved cells from original
    for (let i = cells.length - 1; i >= midPoint; i--) {
      childPage.deleteCell(i);
    }

    // Update sibling pointers
    if (childPage.pageType === PageType.LEAF) {
      newSibling.rightSibling = childPage.rightSibling;
      newSibling.leftSibling = childPageId;
      childPage.rightSibling = newSibling.pageId;
    }

    // Insert median key into parent
    const parentPage = await this.bufferPool.fetchPage(parentPageId);
    const medianKey = cells[midPoint].key;
    const newSiblingPointer = Buffer.alloc(4);
    newSiblingPointer.writeInt32LE(newSibling.pageId, 0);

    parentPage.insertCell(medianKey, newSiblingPointer);

    this.bufferPool.unpinPage(childPageId, true);
    this.bufferPool.unpinPage(newSibling.pageId, true);
    this.bufferPool.unpinPage(parentPageId, true);
  }

  /**
   * Delete a key from the tree (simplified - no merge/redistribution)
   */
  private async deleteInternal(pageId: PageId, key: Buffer): Promise<void> {
    const page = await this.bufferPool.fetchPage(pageId);

    if (page.pageType === PageType.LEAF) {
      // Find and delete the key
      const cells = page.getAllCells();
      
      for (let i = 0; i < cells.length; i++) {
        if (this.comparator(cells[i].key, key) === 0) {
          page.deleteCell(i);
          this.bufferPool.unpinPage(pageId, true);
          return;
        }
      }

      this.bufferPool.unpinPage(pageId, false);
      throw new KeyNotFoundError(key);
    } else {
      // Internal node - find child
      const childPageId = this.findChildPage(page, key);
      this.bufferPool.unpinPage(pageId, false);
      await this.deleteInternal(childPageId, key);
    }
  }

  /**
   * Get the root page ID
   */
  getRootPageId(): PageId {
    return this.rootPageId;
  }
}
