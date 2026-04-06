# How to Use the Database

For a user to use your database, they need two things:
1.  **The Server**: Running to handle requests and manage files.
2.  **The Client SDK**: To connect and run commands from their own code.

---

## 1. Starting the Server
The simplest way to start the actual database server is using the npm script:

```bash
npm start
```

By default, this will:
- Store data in the `./data` directory.
- Listen on port `3000`.

### Custom Configuration
You can change the directory and port using environment variables:
```bash
DB_DIR=./my_custom_db DB_PORT=4000 npm start
```

---

## 2. Using the Client SDK
The user can then use the `DatabaseClient` to interact with the database from any application.

### Connection
```typescript
import { DatabaseClient } from './src/server/client-sdk.js';

const client = new DatabaseClient(3000, 'localhost');
await client.connect();
```

### Basic Operations
```typescript
// 1. Create a table
await client.createTable('users');

// 2. Insert data
await client.put('users', 'id:1', 'John Doe');

// 3. Retrieve data
const user = await client.get('users', 'id:1');
console.log('User:', user); // "John Doe"

// 4. Delete data
await client.delete('users', 'id:1');
```

---

## 3. Data Storage Structure
When the user runs the server, the database automatically organizes data into these files:
- `my_data/system.meta`: Catalog (which tables exist).
- `my_data/users.data`: The actual data pages for the "users" table.
- `my_data/users.data.wal`: The Write-Ahead Log for persistent safety of "users".

---

## 4. Example Application
We have provided a `demo-full-server.ts` that demonstrates a complete workflow. You can run it to see how the client and server communicate:

```bash
npx tsx demo-full-server.ts
```
