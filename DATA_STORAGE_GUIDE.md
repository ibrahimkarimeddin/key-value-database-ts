# Where Does the Data Get Stored? 📁

A beginner's guide to understanding data storage in the B+tree engine.

---

## The Simple Answer

When you use this storage engine, **all your data is saved in files on your disk**. Think of it like saving documents in folders on your computer.

---

## File Structure

When you create a database, **two files** are created:

```
your-project/
├── mydb.db          ← Your actual data (pages with key-value pairs)
└── mydb.db.wal      ← Write-ahead log (if WAL is enabled)
```

### 1. **Main Database File (.db)**

This is where ALL your data lives permanently.

```typescript
const engine = await StorageEngine.create({
  path: './mydb.db'  // ← This creates "mydb.db" file
});

await engine.put('username', 'Alice');
await engine.put('email', 'alice@example.com');

// The data is now stored in "mydb.db" file!
```

**Physical Location:** 
- If you run the code above, look in your project folder
- You'll see a file called `mydb.db`
- This file contains all your key-value pairs

---

## How Data is Organized Inside the File

The `.db` file is split into **pages** (like pages in a book):

```
mydb.db file (on your hard drive)
┌─────────────────────────────────┐
│ Page 0: Metadata                │  ← File info (magic number, version)
├─────────────────────────────────┤
│ Page 1: Root B+tree Node        │  ← Starting point of your data
├─────────────────────────────────┤
│ Page 2: Leaf Node               │  ← Contains actual key-value pairs
├─────────────────────────────────┤
│ Page 3: Leaf Node               │  ← More key-value pairs
├─────────────────────────────────┤
│ Page 4: Leaf Node               │  ← Even more data...
└─────────────────────────────────┘
```

Each page is **8,192 bytes (8 KB)** - just like a page in a book has a fixed size.

---

## Example: What Actually Happens

Let's trace what happens when you save data:

```typescript
// 1. Create engine
const engine = await StorageEngine.create({
  path: './users.db'
});

// 2. Save data
await engine.put('user:1', 'Alice');

// ✅ What happens behind the scenes:
// - Creates "users.db" file on disk
// - Allocates Page 0 (metadata)
// - Allocates Page 1 (root B+tree node)
// - Stores "user:1" → "Alice" in Page 1
// - Writes Page 1 to disk at offset 8192 bytes (second page)

await engine.put('user:2', 'Bob');
await engine.put('user:3', 'Charlie');

// ✅ More data added:
// - "user:2" → "Bob" also stored in Page 1
// - "user:3" → "Charlie" also stored in Page 1
// - All three key-value pairs are in the same page (if they fit)

await engine.close();
// ✅ All data is flushed to disk
// - "users.db" now contains all your data permanently
```

---

## Looking at the Actual Files

After running the demo, you can **see the files**:

```bash
# Run the demo
$ npm run build
$ npx tsx demo.ts

# Check what files were created
$ ls -lh *.db*

-rw-r--r--  1 user  staff   16K Jan 13 20:22 demo.db
-rw-r--r--  1 user  staff   256 Jan 13 20:22 demo.db.wal
```

**What these numbers mean:**
- `demo.db` is 16KB = 2 pages (Page 0 + Page 1)
- `demo.db.wal` is 256 bytes = WAL header + a few log records

---

## Inside a Page: Where Your Data Really Lives

Let's zoom into a single page:

```
Page 1 (8,192 bytes total)
┌────────────────────────────────────────┐
│ HEADER (32 bytes)                      │
│ - Page ID: 1                           │
│ - Page Type: LEAF                      │
│ - Cell Count: 3                        │
│ - Free Space: 8000 bytes               │
├────────────────────────────────────────┤
│ SLOT ARRAY (grows downward)            │
│ Slot 0: offset → 8100  ← points to cell│
│ Slot 1: offset → 8050  ← points to cell│
│ Slot 2: offset → 8000  ← points to cell│
├────────────────────────────────────────┤
│                                        │
│         FREE SPACE                     │
│                                        │
├────────────────────────────────────────┤
│ CELL DATA (grows upward)               │
│ Cell 0: "user:1" → "Alice"       8100 ←┤
│ Cell 1: "user:2" → "Bob"         8050 ←┤
│ Cell 2: "user:3" → "Charlie"     8000 ←┤
└────────────────────────────────────────┘
```

Your actual data (`"user:1" → "Alice"`) is stored in **cells** at the bottom of the page!

---

## Code Location: Where Files Get Created

Look at [disk-manager.ts](file:///Applications/projects/database_internal/test_1/src/storage/disk-manager.ts#L45-L83):

```typescript
// This is where the .db file is created
static async create(filePath: string): Promise<DiskManager> {
  // filePath = './mydb.db' (example)
  
  const fileHandle = await fs.open(filePath, 'w+');  // ← Creates the file!
  
  // Write metadata page (page 0)
  await DiskManager.writeMetadata(fileHandle, 1);
  
  return new DiskManager(filePath, fileHandle, 1);
}
```

When you call `await engine.put('key', 'value')`, the data flows like this:

```
Your Code
    ↓
StorageEngine.put()
    ↓
BTree.insert()
    ↓
Page.insertCell()  ← Data added to in-memory page
    ↓
BufferPool (LRU cache)  ← Page cached in memory
    ↓
DiskManager.writePage()  ← Page written to .db file
    ↓
fs.write() → disk  ← Operating system writes to physical disk
```

---

## Example: Real File Check

Try this to see your data files:

```typescript
// Create a database
const engine = await StorageEngine.create({
  path: './test.db'
});

await engine.put('name', 'John');
await engine.close();

// Now check the file system:
// You'll see: test.db (contains your data!)
```

**On your computer:**
```bash
# macOS/Linux
$ ls -l test.db
$ hexdump -C test.db | head -20  # See raw bytes!

# Windows
$ dir test.db
```

---

## Data Persistence

**Question:** When is data actually saved to disk?

**Answer:** In several situations:

1. **When buffer pool is full** → Evicts old pages to disk
2. **When you call `flush()`** → Forces all dirty pages to disk
3. **When you call `close()`** → Saves everything before closing
4. **When a page is evicted** → LRU eviction writes dirty pages

```typescript
await engine.put('key', 'value');
// ↑ Data is in memory (BufferPool)

await engine.flush();
// ↑ NOW it's guaranteed to be on disk!

// OR

await engine.close();
// ↑ Also guarantees disk persistence
```

---

## Summary for Beginners

| Question | Answer |
|----------|--------|
| Where is data stored? | In `.db` files on your hard drive |
| What format? | Pages (8KB each) containing cells (key-value pairs) |
| Where's the file location? | Whatever path you specify in `create()` |
| Is it permanent? | Yes! Data persists across restarts |
| Can I delete it? | Yes, just delete the `.db` file |
| Can I copy it? | Yes, copy the `.db` file to backup data |

---

## Try It Yourself!

Run this simple example:

```typescript
import { StorageEngine } from './src/storage-engine.js';

const engine = await StorageEngine.create({
  path: './my-first-db.db'  // ← Look for this file!
});

await engine.put('hello', 'world');
await engine.close();

// Now check: ls -l my-first-db.db
// The file exists and contains "hello" → "world"!

// Reopen and read:
const engine2 = await StorageEngine.open({
  path: './my-first-db.db'
});

const value = await engine2.get('hello');
console.log(value.toString());  // "world" - it persisted!
```

---

## Visual Summary

```
┌─────────────────────────────────────────┐
│  Your Application Code                  │
│  engine.put('key', 'value')             │
└──────────────┬──────────────────────────┘
               ↓
┌─────────────────────────────────────────┐
│  RAM (Memory)                           │
│  BufferPool caches pages                │
│  (fast but temporary)                   │
└──────────────┬──────────────────────────┘
               ↓ (on flush/evict)
┌─────────────────────────────────────────┐
│  Disk (Hard Drive)                      │
│  mydb.db file with pages                │
│  (slower but permanent)                 │
│                                         │
│  Page 0: [metadata]                     │
│  Page 1: [key1→val1, key2→val2, ...]    │
│  Page 2: [key99→val99, ...]             │
└─────────────────────────────────────────┘
```

**The key insight:** Your computer's RAM is fast but temporary. The `.db` file on disk is slower but permanent. The storage engine manages moving data between them!
