import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance } from 'fastify'

const TITLE_MAX = 200
const CONTENT_MAX = 10_000
const TAG_MAX = 30
const TAGS_MAX = 10
/** Buchstaben (inklusive Umlauten), Ziffern, Bindestrich, Unterstrich. Kein Leerzeichen. */
const TAG_PATTERN = /^[\p{L}\p{N}_-]+$/u

export type Note = { id: string; title: string; content: string; createdAt: string; tags: string[] }
export type DeletedNote = Note & { deletedAt: string }

type NoteRow = { id: string; title: string; content: string; created_at: string }
type DeletedNoteRow = NoteRow & { deleted_at: string }

function toNote(row: NoteRow, tags: string[]): Note {
  return { id: row.id, title: row.title, content: row.content, createdAt: row.created_at, tags }
}

function toDeletedNote(row: DeletedNoteRow, tags: string[]): DeletedNote {
  return { ...toNote(row, tags), deletedAt: row.deleted_at }
}

/** Tags aller übergebenen Notizen, je Notiz in Eingabereihenfolge. */
function loadTags(db: DatabaseSync, ids: string[]): Map<string, string[]> {
  const byNote = new Map<string, string[]>(ids.map((id) => [id, []]))
  if (ids.length === 0) return byNote
  // Nur die Zahl der Platzhalter hängt von der Eingabe ab, nie ein Wert.
  const placeholders = ids.map(() => '?').join(', ')
  const rows = db
    .prepare(`SELECT note_id, tag FROM note_tags WHERE note_id IN (${placeholders}) ORDER BY note_id, position`)
    .all(...ids) as unknown as { note_id: string; tag: string }[]
  for (const row of rows) byNote.get(row.note_id)?.push(row.tag)
  return byNote
}

function tagsOf(db: DatabaseSync, id: string): string[] {
  return loadTags(db, [id]).get(id) ?? []
}

/**
 * Prüft die Tags einer neuen Notiz: höchstens zehn, je 1 bis 30 erlaubte Zeichen.
 * Normalisiert auf Kleinbuchstaben und entfernt Dubletten, behält aber die Reihenfolge.
 */
function validateTags(tags: unknown): { tags: string[] } | { error: string } {
  if (tags === undefined || tags === null) return { tags: [] }
  if (!Array.isArray(tags)) return { error: 'Tags müssen eine Liste von Zeichenketten sein.' }
  if (tags.length > TAGS_MAX) return { error: `Höchstens ${TAGS_MAX} Tags je Notiz.` }
  const normalized: string[] = []
  for (const tag of tags as unknown[]) {
    if (typeof tag !== 'string') return { error: 'Tags müssen eine Liste von Zeichenketten sein.' }
    if (tag.length === 0) return { error: 'Ein Tag darf nicht leer sein.' }
    if (tag.length > TAG_MAX) return { error: `Ein Tag darf höchstens ${TAG_MAX} Zeichen haben.` }
    if (!TAG_PATTERN.test(tag)) {
      return { error: 'Ein Tag darf nur Buchstaben, Ziffern, Bindestrich und Unterstrich enthalten.' }
    }
    const lower = tag.toLowerCase()
    if (!normalized.includes(lower)) normalized.push(lower)
  }
  return { tags: normalized }
}

/** Prüft die Eingabe für eine neue Notiz. Gibt entweder die geprüften Werte oder eine Fehlermeldung zurück. */
function validateNoteInput(body: unknown): { title: string; content: string; tags: string[] } | { error: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { error: 'Body muss ein Objekt sein.' }
  }
  const { title, content, tags } = body as { title?: unknown; content?: unknown; tags?: unknown }
  if (typeof title !== 'string') return { error: 'Titel fehlt.' }
  const trimmedTitle = title.trim()
  if (trimmedTitle.length === 0) return { error: 'Titel darf nicht leer sein.' }
  if (trimmedTitle.length > TITLE_MAX) return { error: `Titel darf höchstens ${TITLE_MAX} Zeichen haben.` }
  if (content !== undefined && content !== null && typeof content !== 'string') {
    return { error: 'Inhalt muss Text sein.' }
  }
  const normalizedContent = typeof content === 'string' ? content : ''
  if (normalizedContent.length > CONTENT_MAX) {
    return { error: `Inhalt darf höchstens ${CONTENT_MAX} Zeichen haben.` }
  }
  const validatedTags = validateTags(tags)
  if ('error' in validatedTags) return validatedTags
  return { title: trimmedTitle, content: normalizedContent, tags: validatedTags.tags }
}

/** `changes` ist je nach Treiber `number` oder `bigint`. */
function changed(result: { changes: number | bigint }): boolean {
  return BigInt(result.changes) > 0n
}

export function registerRoutes(app: FastifyInstance, db: DatabaseSync): void {
  app.get('/api/health', async () => ({ status: 'ok' }))

  app.get('/api/notes', async (request) => {
    const { tag } = request.query as { tag?: unknown }
    // Der Vergleich läuft über Kleinbuchstaben, damit der Filter unabhängig von der Schreibweise wirkt.
    const filter = typeof tag === 'string' ? tag.trim().toLowerCase() : ''
    const rows = (
      filter === ''
        ? db
            .prepare(
              'SELECT id, title, content, created_at FROM notes WHERE deleted_at IS NULL ORDER BY created_at DESC, seq DESC',
            )
            .all()
        : db
            .prepare(
              `SELECT id, title, content, created_at FROM notes
               WHERE deleted_at IS NULL AND id IN (SELECT note_id FROM note_tags WHERE tag = ?)
               ORDER BY created_at DESC, seq DESC`,
            )
            .all(filter)
    ) as unknown as NoteRow[]
    const tags = loadTags(
      db,
      rows.map((row) => row.id),
    )
    return rows.map((row) => toNote(row, tags.get(row.id) ?? []))
  })

  // Statisches Segment vor der Parameter-Route, damit /api/notes/trash nicht als id gelesen wird.
  app.get('/api/notes/trash', async () => {
    const rows = db
      .prepare(
        'SELECT id, title, content, created_at, deleted_at FROM notes WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC, seq DESC',
      )
      .all() as unknown as DeletedNoteRow[]
    const tags = loadTags(
      db,
      rows.map((row) => row.id),
    )
    return rows.map((row) => toDeletedNote(row, tags.get(row.id) ?? []))
  })

  app.post('/api/notes', async (request, reply) => {
    const validated = validateNoteInput(request.body)
    if ('error' in validated) return await reply.code(400).send({ error: validated.error })
    const note: Note = {
      id: randomUUID(),
      title: validated.title,
      content: validated.content,
      createdAt: new Date().toISOString(),
      tags: validated.tags,
    }
    db.prepare('INSERT INTO notes (id, title, content, created_at) VALUES (?, ?, ?, ?)').run(
      note.id,
      note.title,
      note.content,
      note.createdAt,
    )
    const insertTag = db.prepare('INSERT INTO note_tags (note_id, position, tag) VALUES (?, ?, ?)')
    note.tags.forEach((tag, position) => {
      insertTag.run(note.id, position, tag)
    })
    return await reply.code(201).send(note)
  })

  // Löschen auf Zeit: Die Notiz bleibt in der Datenbank und wird nur mit einem Löschzeitpunkt markiert.
  app.delete('/api/notes/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    const result = db
      .prepare('UPDATE notes SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL')
      .run(new Date().toISOString(), id)
    if (!changed(result)) {
      return await reply.code(404).send({ error: 'Notiz nicht gefunden.' })
    }
    return await reply.code(204).send()
  })

  app.post('/api/notes/:id/restore', async (request, reply) => {
    const { id } = request.params as { id: string }
    const result = db
      .prepare('UPDATE notes SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL')
      .run(id)
    if (!changed(result)) {
      return await reply.code(404).send({ error: 'Gelöschte Notiz nicht gefunden.' })
    }
    const row = db
      .prepare('SELECT id, title, content, created_at FROM notes WHERE id = ?')
      .get(id) as unknown as NoteRow
    return await reply.code(200).send(toNote(row, tagsOf(db, id)))
  })
}
