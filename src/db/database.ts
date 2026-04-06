/**
 * Database Manager
 * 
 * Manages multiple tables (StorageEngine instances) and the database catalog.
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import { StorageEngine } from '../storage-engine.js';
import { StorageConfig } from '../types.js';

interface Catalog {
  tables: Record<string, {
    name: string;
    path: string;
    createdAt: string;
  }>;
}

export class Database {
  private baseDir: string;
  private catalogPath: string;
  private catalog: Catalog = { tables: {} };
  private engines: Map<string, StorageEngine> = new Map();

  constructor(baseDir: string) {
    this.baseDir = baseDir;
    this.catalogPath = path.join(baseDir, 'system.meta');
  }

  /**
   * Initialize the database and load existing tables
   */
  async init(): Promise<void> {
    // Ensure base directory exists
    await fs.mkdir(this.baseDir, { recursive: true });

    // Load catalog if it exists
    try {
      const data = await fs.readFile(this.catalogPath, 'utf-8');
      this.catalog = JSON.parse(data);
    } catch (e) {
      // First time initialization
      await this.saveCatalog();
    }

    // Open existing tables
    for (const tableName of Object.keys(this.catalog.tables)) {
      const { path: tablePath } = this.catalog.tables[tableName];
      const engine = await StorageEngine.open({ path: tablePath });
      this.engines.set(tableName, engine);
    }
  }

  /**
   * Create a new table
   */
  async createTable(name: string): Promise<void> {
    if (this.engines.has(name)) {
      throw new Error(`Table ${name} already exists`);
    }

    const tablePath = path.join(this.baseDir, `${name}.data`);
    const engine = await StorageEngine.create({ path: tablePath });
    
    this.engines.set(name, engine);
    this.catalog.tables[name] = {
      name,
      path: tablePath,
      createdAt: new Date().toISOString(),
    };

    await this.saveCatalog();
  }

  /**
   * Get a table storage engine
   */
  getTable(name: string): StorageEngine {
    const engine = this.engines.get(name);
    if (!engine) {
      throw new Error(`Table ${name} not found`);
    }
    return engine;
  }

  /**
   * List all tables
   */
  listTables(): string[] {
    return Array.from(this.engines.keys());
  }

  /**
   * Save the catalog to disk
   */
  private async saveCatalog(): Promise<void> {
    await fs.writeFile(this.catalogPath, JSON.stringify(this.catalog, null, 2));
  }

  /**
   * Close all tables and the database
   */
  async close(): Promise<void> {
    for (const engine of this.engines.values()) {
      await engine.close();
    }
    this.engines.clear();
  }
}
