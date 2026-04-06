/**
 * Example usage of the storage engine
 */

import { StorageEngine } from './dist/index.js';

async function main() {
  console.log('=== B+Tree Storage Engine Demo ===\n');

  // Create a new database
  console.log('Creating database...');
  const engine = await StorageEngine.create({
    path: './demo.db',
    bufferPoolSize: 100,
    walEnabled: true,
    syncOnWrite: false
  });

  // Insert some data
  console.log('\nInserting data...');
  await engine.put('user:alice', JSON.stringify({ name: 'Alice', age: 30, city: 'NYC' }));
  await engine.put('user:bob', JSON.stringify({ name: 'Bob', age: 25, city: 'SF' }));
  await engine.put('user:charlie', JSON.stringify({ name: 'Charlie', age: 35, city: 'LA' }));
  await engine.put('user:diana', JSON.stringify({ name: 'Diana', age: 28, city: 'Seattle' }));
  
  console.log('Inserted 4 users');

  // Retrieve data
  console.log('\nRetrieving data...');
  const alice = await engine.get('user:alice');
  if (alice) {
    console.log('user:alice =>', JSON.parse(alice.toString()));
  }

  // Check existence
  console.log('\nChecking existence...');
  console.log('user:alice exists?', await engine.exists('user:alice'));
  console.log('user:eve exists?', await engine.exists('user:eve'));

  // Full scan
  console.log('\nFull table scan:');
  const fullScan = await engine.scan();
  for await (const { key, value } of fullScan) {
    console.log(`  ${key.toString()} => ${value.toString()}`);
  }
  fullScan.close();

  // Range scan
  console.log('\nRange scan (user:bob to user:diana):');
  const rangeScan = await engine.scanRange('user:bob', 'user:diana');
  for await (const { key, value } of rangeScan) {
    console.log(`  ${key.toString()} => ${value.toString()}`);
  }
  rangeScan.close();

  // Update a value
  console.log('\nUpdating user:bob...');
  await engine.put('user:bob', JSON.stringify({ name: 'Bob', age: 26, city: 'SF' }));
  const bob = await engine.get('user:bob');
  console.log('Updated:', JSON.parse(bob!.toString()));

  // Delete a key
  console.log('\nDeleting user:charlie...');
  await engine.delete('user:charlie');
  console.log('user:charlie exists?', await engine.exists('user:charlie'));

  // Show stats
  console.log('\nEngine stats:');
  console.log(engine.getStats());

  // Create checkpoint
  console.log('\nCreating checkpoint...');
  await engine.checkpoint();

  // Close the engine
  console.log('\nClosing engine...');
  await engine.close();

  console.log('\n✓ Demo complete!');
  console.log('Database saved to: ./demo.db');
  console.log('WAL saved to: ./demo.db.wal');
}

main().catch(console.error);
