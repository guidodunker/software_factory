import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/** Jede Schemaänderung ist ein neuer Eintrag am Ende. Bestehende Einträge nie ändern: Sie liefen schon. */
const MIGRATIONS: string[] = [
  `CREATE TABLE notes (
     seq INTEGER PRIMARY KEY AUTOINCREMENT,
     id TEXT NOT NULL UNIQUE,
     title TEXT NOT NULL,
     content TEXT NOT NULL,
     created_at TEXT NOT NULL
   )`,
  // Löschen auf Zeit: NULL = aktiv, sonst ISO-8601-UTC des Löschzeitpunkts.
  `ALTER TABLE notes ADD COLUMN deleted_at TEXT`,
  // Tags einer Notiz, klein geschrieben. position hält die Reihenfolge der Eingabe fest.
  `CREATE TABLE note_tags (
     note_id TEXT NOT NULL REFERENCES notes(id),
     position INTEGER NOT NULL,
     tag TEXT NOT NULL,
     PRIMARY KEY (note_id, position)
   );
   CREATE INDEX note_tags_tag ON note_tags (tag)`,
]

export function openDb(path: string): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)')
  const row = db.prepare('SELECT version FROM schema_version').get() as { version: number } | undefined
  if (row === undefined) db.prepare('INSERT INTO schema_version (version) VALUES (0)').run()
  for (let version = row?.version ?? 0; version < MIGRATIONS.length; version++) {
    db.exec(MIGRATIONS[version] ?? '')
    db.prepare('UPDATE schema_version SET version = ?').run(version + 1)
  }
  return db
}
