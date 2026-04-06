/**
 * Tests for the Page layer
 */

import { describe, test, expect } from 'vitest';
import { Page } from '../src/storage/page.js';
import { PageType } from '../src/types.js';

describe('Page', () => {
  test('should create an empty page', () => {
    const page = Page.create(1, PageType.LEAF);
    
    expect(page.pageId).toBe(1);
    expect(page.pageType).toBe(PageType.LEAF);
    expect(page.cellCount).toBe(0);
  });

  test('should insert and retrieve cells', () => {
    const page = Page.create(1, PageType.LEAF);
    
    const key1 = Buffer.from('key1');
    const value1 = Buffer.from('value1');
    
    const slotId = page.insertCell(key1, value1);
    expect(slotId).toBe(0);
    expect(page.cellCount).toBe(1);
    
    const cell = page.getCell(0);
    expect(cell.key.toString()).toBe('key1');
    expect(cell.value.toString()).toBe('value1');
  });

  test('should insert multiple cells', () => {
    const page = Page.create(1, PageType.LEAF);
    
    page.insertCell(Buffer.from('a'), Buffer.from('value_a'));
    page.insertCell(Buffer.from('b'), Buffer.from('value_b'));
    page.insertCell(Buffer.from('c'), Buffer.from('value_c'));
    
    expect(page.cellCount).toBe(3);
    
    const cells = page.getAllCells();
    expect(cells.length).toBe(3);
    expect(cells[0].key.toString()).toBe('a');
    expect(cells[1].key.toString()).toBe('b');
    expect(cells[2].key.toString()).toBe('c');
  });

  test('should delete cells', () => {
    const page = Page.create(1, PageType.LEAF);
    
    page.insertCell(Buffer.from('a'), Buffer.from('value_a'));
    page.insertCell(Buffer.from('b'), Buffer.from('value_b'));
    page.insertCell(Buffer.from('c'), Buffer.from('value_c'));
    
    page.deleteCell(1); // Delete 'b'
    
    expect(page.cellCount).toBe(2);
    const cells = page.getAllCells();
    expect(cells[0].key.toString()).toBe('a');
    expect(cells[1].key.toString()).toBe('c');
  });

  test('should serialize and deserialize', () => {
    const page = Page.create(1, PageType.LEAF);
    
    page.insertCell(Buffer.from('test_key'), Buffer.from('test_value'));
    
    const buffer = page.serialize();
    const deserialized = Page.deserialize(buffer);
    
    expect(deserialized.pageId).toBe(1);
    expect(deserialized.pageType).toBe(PageType.LEAF);
    expect(deserialized.cellCount).toBe(1);
    
    const cell = deserialized.getCell(0);
    expect(cell.key.toString()).toBe('test_key');
    expect(cell.value.toString()).toBe('test_value');
  });

  test('should track free space correctly', () => {
    const page = Page.create(1, PageType.LEAF);
    const initialFreeSpace = page.getFreeSpace();
    
    const key = Buffer.from('key');
    const value = Buffer.from('value');
    
    page.insertCell(key, value);
    
    const expectedUsed = 2 + 2 + key.length + value.length + 2; // header + key + value + slot
    expect(page.getFreeSpace()).toBe(initialFreeSpace - expectedUsed);
  });

  test('should handle large cells', () => {
    const page = Page.create(1, PageType.LEAF);
    
    const largeValue = Buffer.alloc(1000, 'x');
    page.insertCell(Buffer.from('large'), largeValue);
    
    const cell = page.getCell(0);
    expect(cell.value.length).toBe(1000);
  });
});
