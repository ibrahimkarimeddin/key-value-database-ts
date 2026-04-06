/**
 * Core type definitions for the B+tree storage engine
 */

// ============================================================================
// Page Types
// ============================================================================

/** Unique identifier for a page in the database file */
export type PageId = number;

/** Slot index within a page's slot array */
export type SlotId = number;

/** Log Sequence Number for WAL */
export type LSN = bigint;

/** Page size in bytes (8KB) */
export const PAGE_SIZE = 8192;

/** Size of page header in bytes */
export const PAGE_HEADER_SIZE = 32;

/** Size of each slot entry in bytes */
export const SLOT_SIZE = 2;

/** Invalid/null page ID */
export const INVALID_PAGE_ID: PageId = -1;

/** Page type enumeration */
export enum PageType {
  /** Internal B+tree node with keys and child pointers */
  INTERNAL = 1,
  /** Leaf B+tree node with keys and values */
  LEAF = 2,
  /** Overflow page for large values */
  OVERFLOW = 3,
}

// ============================================================================
// Cell Types
// ============================================================================

/** A key-value cell stored in a page */
export interface Cell {
  key: Buffer;
  value: Buffer;
}

/** Internal node cell (key + child page pointer) */
export interface InternalCell {
  key: Buffer;
  childPageId: PageId;
}

// ============================================================================
// Page Header Layout
// ============================================================================

/**
 * Page header structure (32 bytes total):
 * 
 * Offset | Size | Field
 * -------|------|------------------
 * 0      | 4    | pageId
 * 4      | 1    | pageType
 * 5      | 2    | cellCount
 * 7      | 2    | freeSpaceStart (end of slot array)
 * 9      | 2    | freeSpaceEnd (start of cell data)
 * 11     | 4    | rightSibling (for leaf nodes)
 * 15     | 4    | leftSibling (for leaf nodes)
 * 19     | 4    | parentPageId
 * 23     | 8    | pageLSN (for WAL)
 * 31     | 1    | reserved
 */
export interface PageHeader {
  pageId: PageId;
  pageType: PageType;
  cellCount: number;
  freeSpaceStart: number;
  freeSpaceEnd: number;
  rightSibling: PageId;
  leftSibling: PageId;
  parentPageId: PageId;
  pageLSN: LSN;
}

// ============================================================================
// WAL Types
// ============================================================================

/** WAL record types */
export enum WalRecordType {
  /** Insert a new key-value pair */
  INSERT = 1,
  /** Delete a key-value pair */
  DELETE = 2,
  /** Update an existing value */
  UPDATE = 3,
  /** Checkpoint marker */
  CHECKPOINT = 4,
  /** Transaction begin */
  BEGIN = 5,
  /** Transaction commit */
  COMMIT = 6,
  /** Transaction abort */
  ABORT = 7,
}

/** WAL record structure */
export interface WalRecord {
  /** Log sequence number */
  lsn: LSN;
  /** Type of operation */
  type: WalRecordType;
  /** Affected page ID */
  pageId: PageId;
  /** Key involved in the operation */
  key: Buffer;
  /** Old value (for undo) */
  oldValue?: Buffer;
  /** New value (for redo) */
  newValue?: Buffer;
  /** Timestamp of the record */
  timestamp: number;
}

// ============================================================================
// Buffer Pool Types
// ============================================================================

/** Buffer frame holding a page in memory */
export interface BufferFrame {
  /** The page data */
  page: Buffer;
  /** Page ID of the cached page */
  pageId: PageId;
  /** Reference count (pinned when > 0) */
  pinCount: number;
  /** Whether the page has been modified */
  isDirty: boolean;
  /** LSN of last modification */
  pageLSN: LSN;
}

// ============================================================================
// Storage Engine Config
// ============================================================================

/** Configuration for the storage engine */
export interface StorageConfig {
  /** Path to the database file */
  path: string;
  /** Number of pages in buffer pool (default: 1000) */
  bufferPoolSize?: number;
  /** Enable write-ahead logging (default: true) */
  walEnabled?: boolean;
  /** Sync to disk on every write (default: false) */
  syncOnWrite?: boolean;
  /** Custom key comparator */
  comparator?: (a: Buffer, b: Buffer) => number;
}

// ============================================================================
// Comparators
// ============================================================================

/** Default buffer comparator (lexicographic) */
export function defaultComparator(a: Buffer, b: Buffer): number {
  return Buffer.compare(a, b);
}
