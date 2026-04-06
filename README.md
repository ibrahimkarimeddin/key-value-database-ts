# B+Tree Storage Engine

A modular, production-quality B+tree storage engine built with TypeScript/Node.js.

## Features

- **Cell-Based Page Layout** - 8KB pages with efficient slot array and variable-length cells
- **B+Tree Index** - Fast key-value lookups with automatic node splitting
- **Buffer Pool** - LRU page cache for in-memory performance
- **Write-Ahead Log (WAL)** - Crash recovery with LSN tracking and checkpoints
- **Range Scans** - Efficient iteration via sibling pointers
- **Clean API** - Swappable components with well-defined interfaces

## Architecture

```
┌─────────────────────┐
│  StorageEngine API  │  ← Public Interface
└──────────┬──────────┘
           │
    ┌──────┴──────┬────────────┐
    │             │            │
┌───▼──┐     ┌───▼───┐   ┌───▼────┐
│BTree │     │BufferP│   │  WAL   │
└───┬──┘     └───┬───┘   └────────┘
    │            │
    └────┬───────┘
         │
    ┌────▼─────┐
    │DiskMgr   │
    └──────────┘
```

## Installation

```bash
npm install
npm run build
```

## Quick Start

```typescript
import { StorageEngine } from './dist/index.js';

// Create a new database
const engine = await StorageEngine.create({
  path: './mydb.db',
  bufferPoolSize: 1000,
  walEnabled: true
});

// Put key-value pairs
await engine.put('user:1', JSON.stringify({ name: 'Alice', age: 30 }));
await engine.put('user:2', JSON.stringify({ name: 'Bob', age: 25 }));

// Get values
const user1 = await engine.get('user:1');
console.log(JSON.parse(user1.toString())); // { name: 'Alice', age: 30 }

// Check existence
const exists = await engine.exists('user:1'); // true

// Delete
await engine.delete('user:1');

// Range scan
const cursor = await engine.scanRange('user:1', 'user:9');

for await (const { key, value } of cursor) {
  console.log(key.toString(), value.toString());
}

cursor.close();

// Close the engine
await engine.close();
```

## API Reference

### StorageEngine

#### `StorageEngine.create(config: StorageConfig): Promise<StorageEngine>`

Create a new storage engine.

**Config:**
- `path` - Database file path
- `bufferPoolSize` (optional) - Number of pages in buffer pool (default: 1000)
- `walEnabled` (optional) - Enable WAL (default: true)
- `syncOnWrite` (optional) - Sync to disk on every write (default: false)
- `comparator` (optional) - Custom key comparison function

#### `StorageEngine.open(config: StorageConfig): Promise<StorageEngine>`

Open an existing storage engine (with WAL recovery).

#### `put(key: Buffer | string, value: Buffer | string): Promise<void>`

Insert or update a key-value pair.

#### `get(key: Buffer | string): Promise<Buffer | null>`

Retrieve a value by key. Returns `null` if not found.

#### `delete(key: Buffer | string): Promise<void>`

Delete a key-value pair.

#### `exists(key: Buffer | string): Promise<boolean>`

Check if a key exists.

#### `scan(): Promise<Cursor>`

Full table scan from the first key.

#### `scanFrom(startKey): Promise<Cursor>`

Scan starting from a specific key.

#### `scanRange(startKey, endKey): Promise<Cursor>`

Range scan `[startKey, endKey)`.

#### `flush(): Promise<void>`

Flush dirty pages and WAL to disk.

#### `checkpoint(): Promise<void>`

Create a WAL checkpoint.

#### `close(): Promise<void>`

Close the engine and flush all data.

### Cursor

Cursors support async iteration:

```typescript
const cursor = await engine.scan();

while (cursor.valid()) {
  console.log(cursor.key(), cursor.value());
  await cursor.next();
}

// Or use for-await
for await (const { key, value } of cursor) {
  console.log(key, value);
}

cursor.close();
```

## Testing

```bash
npm test
```

## Implementation Details

### Page Layout (8KB)

```
+------------------------+
| Header (32 bytes)      |
+------------------------+
| Slot Array -->         |  2-byte offsets
|                        |
|     Free Space         |
|                        |
| <-- Cell Data          |  Variable-length cells
+------------------------+
```

### Cell Format

```
| keyLen (2B) | valLen (2B) | key | value |
```

### WAL Record Format

```
| length | LSN | type | pageId | timestamp | key | oldValue | newValue | CRC |
```

## Performance Considerations

- **Buffer Pool Size**: Larger pools reduce disk I/O but consume more memory
- **Sync on Write**: Enable for durability at the cost of performance
- **WAL**: Provides crash recovery with minimal performance impact
- **Page Size**: 8KB pages balance space efficiency and I/O overhead

## Future Enhancements

- [ ] B+tree node merging/redistribution on delete
- [ ] Overflow pages for large values
- [ ] Concurrent access with latching
- [ ] Background WAL checkpointing
- [ ] Compression
- [ ] Bloom filters

## License

MIT
# key-value-database-ts
