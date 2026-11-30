import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance } from 'fastify'

const TITLE_MAX = 200
const CONTENT_MAX = 10_000

export type Note = { id: string; title: string; content: string; createdAt: string }

type NoteRow = { id: string; title: string; content: string; created_at: string }

function toNote(row: NoteRow): Note {
  return { id: row.id, title: row.title, content: row.content, createdAt: row.created_at }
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

export function registerRoutes(app: FastifyInstance, db: DatabaseSync): void {
  app.get('/api/health', async () => ({ status: 'ok' }))

  app.get('/api/notes', async () => {
    const rows = db
      .prepare('SELECT id, title, content, created_at FROM notes ORDER BY created_at DESC, seq DESC')
      .all() as unknown as NoteRow[]
    return rows.map(toNote)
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

  app.delete('/api/notes/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    const result = db.prepare('DELETE FROM notes WHERE id = ?').run(id)
    if (result.changes === 0n || result.changes === 0) {
      return await reply.code(404).send({ error: 'Notiz nicht gefunden.' })
    }
    return await reply.code(204).send()
  })
}
