/**
 * Integration tests for the StorageEngine
 */

import { describe, test, expect, beforeEach, afterEach } from 'vitest';
import { StorageEngine } from '../src/storage-engine.js';
import * as fs from 'fs/promises';

const TEST_DB_PATH = './test_storage.db';
const TEST_WAL_PATH = './test_storage.db.wal';

async function cleanup() {
  try {
    await fs.unlink(TEST_DB_PATH);
  } catch {}
  try {
    await fs.unlink(TEST_WAL_PATH);
  } catch {}
}

describe('StorageEngine Integration Tests', () => {
  beforeEach(async () => {
    await cleanup();
  });

  afterEach(async () => {
    await cleanup();
  });

  test('should create and open a database', async () => {
    const engine = await StorageEngine.create({
      path: TEST_DB_PATH,
      bufferPoolSize: 10,
      walEnabled: false  // Disable WAL for simplicity
    });

    await engine.put('test', 'value');
    const result = await engine.get('test');
    expect(result?.toString()).toBe('value');

    await engine.close();

    // Reopen
    const engine2 = await StorageEngine.open({
      path: TEST_DB_PATH,
      walEnabled: false
    });

    const result2 = await engine2.get('test');
    expect(result2?.toString()).toBe('value');

    await engine2.close();
  });

  test('should handle basic CRUD operations', async () => {
    const engine = await StorageEngine.create({
      path: TEST_DB_PATH,
      walEnabled: false
    });

    // Create
    await engine.put('key1', 'value1');
    await engine.put('key2', 'value2');
    await engine.put('key3', 'value3');

    // Read
    expect((await engine.get('key1'))?.toString()).toBe('value1');
    expect((await engine.get('key2'))?.toString()).toBe('value2');
    expect((await engine.get('key3'))?.toString()).toBe('value3');
    expect(await engine.get('nonexistent')).toBeNull();

    // Update
    await engine.put('key2', 'updated_value');
    expect((await engine.get('key2'))?.toString()).toBe('updated_value');

    // Delete
    await engine.delete('key1');
    expect(await engine.get('key1')).toBeNull();
    expect(await engine.exists('key1')).toBe(false);

    await engine.close();
  });

  test('should support full table scan', async () => {
    const engine = await StorageEngine.create({
      path: TEST_DB_PATH,
      walEnabled: false
    });

    await engine.put('a', 'value_a');
    await engine.put('b', 'value_b');
    await engine.put('c', 'value_c');

    const results: Array<{ key: string; value: string }> = [];
    const cursor = await engine.scan();

    for await (const { key, value } of cursor) {
      results.push({
        key: key.toString(),
        value: value.toString()
      });
    }

    cursor.close();

    expect(results.length).toBe(3);
    expect(results[0].key).toBe('a');
    expect(results[1].key).toBe('b');
    expect(results[2].key).toBe('c');

    await engine.close();
  });

  test('should support range scans', async () => {
    const engine = await StorageEngine.create({
      path: TEST_DB_PATH,
      walEnabled: false
    });

    await engine.put('a', '1');
    await engine.put('b', '2');
    await engine.put('c', '3');
    await engine.put('d', '4');
    await engine.put('e', '5');

    const results: string[] = [];
    const cursor = await engine.scanRange('b', 'd');

    for await (const { key } of cursor) {
      results.push(key.toString());
    }

    cursor.close();

    expect(results).toEqual(['b', 'c']);

    await engine.close();
  });

  test('should handle many inserts', async () => {
    const engine = await StorageEngine.create({
      path: TEST_DB_PATH,
      bufferPoolSize: 50,
      walEnabled: false
    });

    const count = 100;

    // Insert many keys
    for (let i = 0; i < count; i++) {
      await engine.put(`key${i.toString().padStart(3, '0')}`, `value${i}`);
    }

    // Verify all keys
    for (let i = 0; i < count; i++) {
      const value = await engine.get(`key${i.toString().padStart(3, '0')}`);
      expect(value?.toString()).toBe(`value${i}`);
    }

    // Verify count via scan
    let scanned = 0;
    const cursor = await engine.scan();
    for await (const _ of cursor) {
      scanned++;
    }
    cursor.close();

    expect(scanned).toBe(count);

    await engine.close();
  });

  test('should persist data across restarts', async () => {
    // Create and populate
    let engine = await StorageEngine.create({
      path: TEST_DB_PATH,
      walEnabled: false  // Disable WAL for this test
    });

    await engine.put('persistent_key', 'persistent_value');
    await engine.flush();
    await engine.close();

    // Reopen
    engine = await StorageEngine.open({
      path: TEST_DB_PATH,
      walEnabled: false
    });

    const value = await engine.get('persistent_key');
    expect(value?.toString()).toBe('persistent_value');

    await engine.close();
  });
});
