/**
 * Page implementation with cell-based layout
 * 
 * Page Layout (8KB):
 * +------------------------+
 * | Header (32 bytes)      |  pageId, type, cellCount, free space pointers, siblings
 * +------------------------+
 * | Slot Array -->         |  Grows down: 2-byte offsets to cells
 * |                        |
 * |     Free Space         |
 * |                        |
 * | <-- Cell Data          |  Grows up: variable-size cells
 * +------------------------+
 */

import {
  PageId,
  PageType,
  PageHeader,
  Cell,
  InternalCell,
  PAGE_SIZE,
  PAGE_HEADER_SIZE,
  SLOT_SIZE,
  INVALID_PAGE_ID,
  LSN,
} from '../types.js';
import { PageFullError, PageCorruptionError } from '../errors.js';

export class Page {
  private buffer: Buffer;
  private header: PageHeader;

  private constructor(buffer: Buffer, header: PageHeader) {
    this.buffer = buffer;
    this.header = header;
  }

  /**
   * Create a new empty page
   */
  static create(pageId: PageId, pageType: PageType): Page {
    const buffer = Buffer.alloc(PAGE_SIZE);
    const header: PageHeader = {
      pageId,
      pageType,
      cellCount: 0,
      freeSpaceStart: PAGE_HEADER_SIZE,
      freeSpaceEnd: PAGE_SIZE,
      rightSibling: INVALID_PAGE_ID,
      leftSibling: INVALID_PAGE_ID,
      parentPageId: INVALID_PAGE_ID,
      pageLSN: 0n,
    };

    const page = new Page(buffer, header);
    page.writeHeader();
    return page;
  }

  /**
   * Deserialize a page from a buffer
   */
  static deserialize(buffer: Buffer): Page {
    if (buffer.length !== PAGE_SIZE) {
      throw new PageCorruptionError(-1, `Invalid page size: ${buffer.length}`);
    }

    const header = Page.readHeader(buffer);
    return new Page(buffer, header);
  }

  /**
   * Serialize the page to a buffer
   */
  serialize(): Buffer {
    this.writeHeader();
    return this.buffer;
  }

  // ============================================================================
  // Header Operations
  // ============================================================================

  private static readHeader(buffer: Buffer): PageHeader {
    let offset = 0;
    const pageId = buffer.readInt32LE(offset); offset += 4;
    const pageType = buffer.readUInt8(offset) as PageType; offset += 1;
    const cellCount = buffer.readUInt16LE(offset); offset += 2;
    const freeSpaceStart = buffer.readUInt16LE(offset); offset += 2;
    const freeSpaceEnd = buffer.readUInt16LE(offset); offset += 2;
    const rightSibling = buffer.readInt32LE(offset); offset += 4;
    const leftSibling = buffer.readInt32LE(offset); offset += 4;
    const parentPageId = buffer.readInt32LE(offset); offset += 4;
    const pageLSN = buffer.readBigInt64LE(offset); offset += 8;

    return {
      pageId,
      pageType,
      cellCount,
      freeSpaceStart,
      freeSpaceEnd,
      rightSibling,
      leftSibling,
      parentPageId,
      pageLSN,
    };
  }

  private writeHeader(): void {
    let offset = 0;
    this.buffer.writeInt32LE(this.header.pageId, offset); offset += 4;
    this.buffer.writeUInt8(this.header.pageType, offset); offset += 1;
    this.buffer.writeUInt16LE(this.header.cellCount, offset); offset += 2;
    this.buffer.writeUInt16LE(this.header.freeSpaceStart, offset); offset += 2;
    this.buffer.writeUInt16LE(this.header.freeSpaceEnd, offset); offset += 2;
    this.buffer.writeInt32LE(this.header.rightSibling, offset); offset += 4;
    this.buffer.writeInt32LE(this.header.leftSibling, offset); offset += 4;
    this.buffer.writeInt32LE(this.header.parentPageId, offset); offset += 4;
    this.buffer.writeBigInt64LE(this.header.pageLSN, offset); offset += 8;
  }

  // ============================================================================
  // Cell Operations
  // ============================================================================

  /**
   * Insert a cell into the page
   * @returns The slot ID of the inserted cell
   */
  insertCell(key: Buffer, value: Buffer): number {
    const cellSize = this.calculateCellSize(key.length, value.length);
    const requiredSpace = cellSize + SLOT_SIZE;

    if (this.getFreeSpace() < requiredSpace) {
      throw new PageFullError(this.header.pageId, requiredSpace, this.getFreeSpace());
    }

    // Allocate space for cell data (grows up from the end)
    this.header.freeSpaceEnd -= cellSize;
    const cellOffset = this.header.freeSpaceEnd;

    // Write cell data
    this.writeCell(cellOffset, key, value);

    // Add slot entry (grows down from the header)
    const slotId = this.header.cellCount;
    this.buffer.writeUInt16LE(cellOffset, PAGE_HEADER_SIZE + slotId * SLOT_SIZE);

    this.header.cellCount++;
    this.header.freeSpaceStart += SLOT_SIZE;

    return slotId;
  }

  /**
   * Get a cell by slot ID
   */
  getCell(slotId: number): Cell {
    if (slotId >= this.header.cellCount) {
      throw new PageCorruptionError(this.header.pageId, `Invalid slot ID: ${slotId}`);
    }

    const cellOffset = this.buffer.readUInt16LE(PAGE_HEADER_SIZE + slotId * SLOT_SIZE);
    return this.readCell(cellOffset);
  }

  /**
   * Update a cell at the given slot ID
   */
  updateCell(slotId: number, key: Buffer, value: Buffer): void {
    // For simplicity, delete and insert
    // In production, you might optimize for in-place updates
    this.deleteCell(slotId);
    this.insertCell(key, value);
  }

  /**
   * Delete a cell by slot ID and compact the page
   */
  deleteCell(slotId: number): void {
    if (slotId >= this.header.cellCount) {
      throw new PageCorruptionError(this.header.pageId, `Invalid slot ID: ${slotId}`);
    }

    // Get the offset of the cell to delete
    const cellOffset = this.buffer.readUInt16LE(PAGE_HEADER_SIZE + slotId * SLOT_SIZE);
    const cell = this.readCell(cellOffset);
    const cellSize = this.calculateCellSize(cell.key.length, cell.value.length);

    // Shift all cells that come after this one
    const shiftStart = this.header.freeSpaceEnd;
    const shiftEnd = cellOffset;
    const shiftSize = shiftEnd - shiftStart;

    if (shiftSize > 0) {
      this.buffer.copy(this.buffer, shiftStart + cellSize, shiftStart, shiftEnd);
    }

    // Update all slot offsets that point to shifted cells
    for (let i = 0; i < this.header.cellCount; i++) {
      const offset = this.buffer.readUInt16LE(PAGE_HEADER_SIZE + i * SLOT_SIZE);
      if (offset < cellOffset) {
        this.buffer.writeUInt16LE(offset + cellSize, PAGE_HEADER_SIZE + i * SLOT_SIZE);
      }
    }

    // Remove the slot by shifting remaining slots
    for (let i = slotId; i < this.header.cellCount - 1; i++) {
      const nextOffset = this.buffer.readUInt16LE(PAGE_HEADER_SIZE + (i + 1) * SLOT_SIZE);
      this.buffer.writeUInt16LE(nextOffset, PAGE_HEADER_SIZE + i * SLOT_SIZE);
    }

    this.header.cellCount--;
    this.header.freeSpaceStart -= SLOT_SIZE;
    this.header.freeSpaceEnd += cellSize;
  }

  /**
   * Get all cells in the page
   */
  getAllCells(): Cell[] {
    const cells: Cell[] = [];
    for (let i = 0; i < this.header.cellCount; i++) {
      cells.push(this.getCell(i));
    }
    return cells;
  }

  // ============================================================================
  // Internal Cell I/O
  // ============================================================================

  private writeCell(offset: number, key: Buffer, value: Buffer): void {
    let pos = offset;
    this.buffer.writeUInt16LE(key.length, pos); pos += 2;
    this.buffer.writeUInt16LE(value.length, pos); pos += 2;
    key.copy(this.buffer, pos); pos += key.length;
    value.copy(this.buffer, pos);
  }

  private readCell(offset: number): Cell {
    let pos = offset;
    const keyLen = this.buffer.readUInt16LE(pos); pos += 2;
    const valLen = this.buffer.readUInt16LE(pos); pos += 2;
    const key = Buffer.alloc(keyLen);
    const value = Buffer.alloc(valLen);
    this.buffer.copy(key, 0, pos, pos + keyLen); pos += keyLen;
    this.buffer.copy(value, 0, pos, pos + valLen);

    return { key, value };
  }

  private calculateCellSize(keyLen: number, valLen: number): number {
    return 2 + 2 + keyLen + valLen; // keyLen + valLen + key + value
  }

  // ============================================================================
  // Space Management
  // ============================================================================

  /**
   * Get available free space in bytes
   */
  getFreeSpace(): number {
    return this.header.freeSpaceEnd - this.header.freeSpaceStart;
  }

  /**
   * Check if the page can fit a cell of the given size
   */
  canFit(keyLen: number, valLen: number): boolean {
    const cellSize = this.calculateCellSize(keyLen, valLen);
    return this.getFreeSpace() >= cellSize + SLOT_SIZE;
  }

  // ============================================================================
  // Getters and Setters
  // ============================================================================

  get pageId(): PageId {
    return this.header.pageId;
  }

  get pageType(): PageType {
    return this.header.pageType;
  }

  get cellCount(): number {
    return this.header.cellCount;
  }

  get rightSibling(): PageId {
    return this.header.rightSibling;
  }

  set rightSibling(pageId: PageId) {
    this.header.rightSibling = pageId;
  }

  get leftSibling(): PageId {
    return this.header.leftSibling;
  }

  set leftSibling(pageId: PageId) {
    this.header.leftSibling = pageId;
  }

  get parentPageId(): PageId {
    return this.header.parentPageId;
  }

  set parentPageId(pageId: PageId) {
    this.header.parentPageId = pageId;
  }

  get pageLSN(): LSN {
    return this.header.pageLSN;
  }

  set pageLSN(lsn: LSN) {
    this.header.pageLSN = lsn;
  }

  /**
   * Get the raw buffer (for disk I/O)
   */
  getBuffer(): Buffer {
    return this.buffer;
  }
}
