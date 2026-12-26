import { runDatabaseBackup } from "../src/lib/backup.ts";
import { closeDb } from "../src/lib/db.ts";

const result = await runDatabaseBackup({ writeFile: true });
console.log(
  JSON.stringify(
    {
      ok: true,
      id: result.id,
      createdAt: result.createdAt,
      counts: result.counts,
      filePath: result.filePath,
    },
    null,
    2,
  ),
);
await closeDb();
