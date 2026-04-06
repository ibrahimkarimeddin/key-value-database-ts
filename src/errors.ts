/**
 * Error classes for the storage engine
 */

/** Base error class for storage engine errors */
export class StorageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageError';
  }
}

/** Error when a page is not found */
export class PageNotFoundError extends StorageError {
  constructor(public pageId: number) {
    super(`Page not found: ${pageId}`);
    this.name = 'PageNotFoundError';
  }
}

/** Error when a page is full and cannot accept more data */
export class PageFullError extends StorageError {
  constructor(public pageId: number, public requiredSpace: number, public availableSpace: number) {
    super(`Page ${pageId} is full: required ${requiredSpace} bytes, available ${availableSpace} bytes`);
    this.name = 'PageFullError';
  }
}

/** Error when a key is not found */
export class KeyNotFoundError extends StorageError {
  constructor(public key: Buffer) {
    super(`Key not found: ${key.toString('hex')}`);
    this.name = 'KeyNotFoundError';
  }
}

/** Error when a key already exists (for unique constraint) */
export class DuplicateKeyError extends StorageError {
  constructor(public key: Buffer) {
    super(`Duplicate key: ${key.toString('hex')}`);
    this.name = 'DuplicateKeyError';
  }
}

/** Error when buffer pool is exhausted */
export class BufferPoolExhaustedError extends StorageError {
  constructor() {
    super('Buffer pool exhausted: all pages are pinned');
    this.name = 'BufferPoolExhaustedError';
  }
}

/** Error when WAL recovery fails */
export class WalRecoveryError extends StorageError {
  constructor(message: string, public lsn?: bigint) {
    super(`WAL recovery failed: ${message}${lsn !== undefined ? ` at LSN ${lsn}` : ''}`);
    this.name = 'WalRecoveryError';
  }
}

/** Error when WAL checksum doesn't match */
export class WalCorruptionError extends StorageError {
  constructor(public offset: number) {
    super(`WAL corruption detected at offset ${offset}`);
    this.name = 'WalCorruptionError';
  }
}

/** Error when disk I/O fails */
export class DiskError extends StorageError {
  constructor(message: string, public cause?: Error) {
    super(`Disk error: ${message}`);
    this.name = 'DiskError';
    if (cause) {
      this.stack = `${this.stack}\nCaused by: ${cause.stack}`;
    }
  }
}

/** Error when page data is corrupted */
export class PageCorruptionError extends StorageError {
  constructor(public pageId: number, message: string) {
    super(`Page ${pageId} corruption: ${message}`);
    this.name = 'PageCorruptionError';
  }
}

/** Error when B+tree invariant is violated */
export class BTreeInvariantError extends StorageError {
  constructor(message: string) {
    super(`B+tree invariant violated: ${message}`);
    this.name = 'BTreeInvariantError';
  }
}
