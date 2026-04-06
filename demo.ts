import { StorageEngine } from './src/storage-engine.js';

async function demo() {
  console.log('=== B+Tree Storage Engine Demo ===\n');

  const engine = await StorageEngine.create({
    path: './demo.db',
    bufferPoolSize: 100,
    walEnabled: false
  });

  // Insert data
  console.log('Inserting 10 records...');
  for (let i = 0; i < 10; i++) {
    await engine.put(`key${i}`, `value${i}`);
  }

  // Get a value
  const value = await engine.get('key5');
  console.log(`Retrieved key5: ${value?.toString()}`);

  // Scan
  console.log('\nScanning all records:');
  const cursor = await engine.scan();
  let count = 0;
  for await (const { key } of cursor) {
    count++;
  }
  console.log(`Total records: ${count}`);

  await engine.close();
  console.log('\n✓ Demo complete!');
}

demo().catch(console.error);
