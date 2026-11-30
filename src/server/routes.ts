import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance } from 'fastify'

const TITLE_MAX = 200
const CONTENT_MAX = 10_000

export type Note = { id: string; title: string; content: string; createdAt: string }
export type DeletedNote = Note & { deletedAt: string }

type NoteRow = { id: string; title: string; content: string; created_at: string }
type DeletedNoteRow = NoteRow & { deleted_at: string }

function toNote(row: NoteRow): Note {
  return { id: row.id, title: row.title, content: row.content, createdAt: row.created_at }
}

function toDeletedNote(row: DeletedNoteRow): DeletedNote {
  return { ...toNote(row), deletedAt: row.deleted_at }
}

/** Prüft die Eingabe für eine neue Notiz. Gibt entweder die geprüften Werte oder eine Fehlermeldung zurück. */
function validateNoteInput(body: unknown): { title: string; content: string } | { error: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { error: 'Body muss ein Objekt sein.' }
  }
  const { title, content } = body as { title?: unknown; content?: unknown }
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
  return { title: trimmedTitle, content: normalizedContent }
}

/** `changes` ist je nach Treiber `number` oder `bigint`. */
function changed(result: { changes: number | bigint }): boolean {
  return BigInt(result.changes) > 0n
}

export function registerRoutes(app: FastifyInstance, db: DatabaseSync): void {
  app.get('/api/health', async () => ({ status: 'ok' }))

  app.get('/api/notes', async () => {
    const rows = db
      .prepare(
        'SELECT id, title, content, created_at FROM notes WHERE deleted_at IS NULL ORDER BY created_at DESC, seq DESC',
      )
      .all() as unknown as NoteRow[]
    return rows.map(toNote)
  })

  // Statisches Segment vor der Parameter-Route, damit /api/notes/trash nicht als id gelesen wird.
  app.get('/api/notes/trash', async () => {
    const rows = db
      .prepare(
        'SELECT id, title, content, created_at, deleted_at FROM notes WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC, seq DESC',
      )
      .all() as unknown as DeletedNoteRow[]
    return rows.map(toDeletedNote)
  })

  app.post('/api/notes', async (request, reply) => {
    const validated = validateNoteInput(request.body)
    if ('error' in validated) return await reply.code(400).send({ error: validated.error })
    const note: Note = {
      id: randomUUID(),
      title: validated.title,
      content: validated.content,
      createdAt: new Date().toISOString(),
    }
    db.prepare('INSERT INTO notes (id, title, content, created_at) VALUES (?, ?, ?, ?)').run(
      note.id,
      note.title,
      note.content,
      note.createdAt,
    )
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
    return await reply.code(200).send(toNote(row))
  })
}
