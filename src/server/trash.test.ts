import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import { buildApp } from './app.ts'

type Note = { id: string; title: string; content: string; createdAt: string }
type DeletedNote = Note & { deletedAt: string }

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

const openApps: FastifyInstance[] = []
const tempDirs: string[] = []

function newApp(dbPath = ':memory:'): FastifyInstance {
  const app = buildApp({ dbPath })
  openApps.push(app)
  return app
}

function newDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'trash-test-'))
  tempDirs.push(dir)
  return join(dir, 'app.db')
}

async function createNote(app: FastifyInstance, payload: Record<string, unknown>): Promise<Note> {
  const response = await app.inject({ method: 'POST', url: '/api/notes', payload })
  expect(response.statusCode).toBe(201)
  return response.json() as Note
}

async function listNotes(app: FastifyInstance): Promise<Note[]> {
  const response = await app.inject({ method: 'GET', url: '/api/notes' })
  expect(response.statusCode).toBe(200)
  return response.json() as Note[]
}

async function listTrash(app: FastifyInstance): Promise<DeletedNote[]> {
  const response = await app.inject({ method: 'GET', url: '/api/notes/trash' })
  expect(response.statusCode).toBe(200)
  return response.json() as DeletedNote[]
}

async function deleteNote(app: FastifyInstance, id: string): Promise<number> {
  const response = await app.inject({ method: 'DELETE', url: `/api/notes/${id}` })
  return response.statusCode
}

async function restoreNote(app: FastifyInstance, id: string): Promise<number> {
  const response = await app.inject({ method: 'POST', url: `/api/notes/${id}/restore` })
  return response.statusCode
}

afterEach(async () => {
  for (const app of openApps.splice(0)) await app.close()
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('Löschen entfernt die Notiz aus der Notizliste (Kriterium 1)', () => {
  it('liefert die gelöschte Notiz nicht mehr und lässt die übrigen unverändert', async () => {
    const app = newApp()
    const first = await createNote(app, { title: 'Erste', content: 'a' })
    const second = await createNote(app, { title: 'Zweite', content: 'b' })
    const third = await createNote(app, { title: 'Dritte', content: 'c' })

    expect(await deleteNote(app, second.id)).toBe(204)

    expect(await listNotes(app)).toEqual([third, first])
  })

  it('zeigt die gelöschte Notiz auch nach einem Neustart nicht in der Notizliste', async () => {
    const dbPath = newDbPath()
    const app = newApp(dbPath)
    const bleibt = await createNote(app, { title: 'Bleibt', content: 'a' })
    const weg = await createNote(app, { title: 'Weg', content: 'b' })
    expect(await deleteNote(app, weg.id)).toBe(204)
    await app.close()
    openApps.splice(openApps.indexOf(app), 1)

    const restarted = newApp(dbPath)
    expect(await listNotes(restarted)).toEqual([bleibt])
  })
})

describe('GET /api/notes/trash (Kriterium 2)', () => {
  it('liefert die gelöschte Notiz mit unverändertem Titel, Inhalt und einem Löschzeitpunkt', async () => {
    const app = newApp()
    const note = await createNote(app, { title: 'Einkauf', content: 'Milch und Brot' })
    expect(await deleteNote(app, note.id)).toBe(204)

    const trash = await listTrash(app)
    expect(trash).toHaveLength(1)
    const [deleted] = trash
    expect(deleted?.id).toBe(note.id)
    expect(deleted?.title).toBe('Einkauf')
    expect(deleted?.content).toBe('Milch und Brot')
    expect(deleted?.createdAt).toBe(note.createdAt)
    expect(deleted?.deletedAt).toMatch(ISO_UTC)
  })

  it('ist leer, solange nichts gelöscht wurde, und enthält zuletzt Gelöschtes zuerst', async () => {
    const app = newApp()
    const first = await createNote(app, { title: 'Erste', content: 'a' })
    const second = await createNote(app, { title: 'Zweite', content: 'b' })
    expect(await listTrash(app)).toEqual([])

    expect(await deleteNote(app, first.id)).toBe(204)
    expect(await deleteNote(app, second.id)).toBe(204)

    expect((await listTrash(app)).map((note) => note.id)).toEqual([second.id, first.id])
  })
})

describe('POST /api/notes/:id/restore (Kriterium 3)', () => {
  it('holt die Notiz an ihre ursprüngliche Stelle zurück und leert den Papierkorb', async () => {
    const app = newApp()
    const first = await createNote(app, { title: 'Erste', content: 'a' })
    const second = await createNote(app, { title: 'Zweite', content: 'b' })
    const third = await createNote(app, { title: 'Dritte', content: 'c' })
    const before = await listNotes(app)
    expect(before).toEqual([third, second, first])

    expect(await deleteNote(app, second.id)).toBe(204)
    expect(await listNotes(app)).toEqual([third, first])

    expect(await restoreNote(app, second.id)).toBe(200)
    expect(await listNotes(app)).toEqual(before)
    expect(await listTrash(app)).toEqual([])
  })
})

describe('Unbekannte oder falsch gelöschte Notizen (Kriterium 4)', () => {
  const unknownId = '00000000-0000-4000-8000-000000000000'

  it('antwortet beim zweiten DELETE mit 404 und lässt Notizliste und Papierkorb unverändert', async () => {
    const app = newApp()
    const bleibt = await createNote(app, { title: 'Bleibt', content: 'a' })
    const weg = await createNote(app, { title: 'Weg', content: 'b' })
    expect(await deleteNote(app, weg.id)).toBe(204)
    const notesBefore = await listNotes(app)
    const trashBefore = await listTrash(app)

    expect(await deleteNote(app, weg.id)).toBe(404)

    expect(await listNotes(app)).toEqual(notesBefore)
    expect(await listTrash(app)).toEqual(trashBefore)
    expect(notesBefore).toEqual([bleibt])
  })

  it('antwortet für DELETE auf eine unbekannte Notiz mit 404', async () => {
    const app = newApp()
    const note = await createNote(app, { title: 'Bleibt', content: 'a' })
    expect(await deleteNote(app, unknownId)).toBe(404)
    expect(await listNotes(app)).toEqual([note])
    expect(await listTrash(app)).toEqual([])
  })

  it('antwortet für restore auf eine unbekannte Notiz mit 404', async () => {
    const app = newApp()
    const note = await createNote(app, { title: 'Bleibt', content: 'a' })
    expect(await restoreNote(app, unknownId)).toBe(404)
    expect(await listNotes(app)).toEqual([note])
    expect(await listTrash(app)).toEqual([])
  })

  it('antwortet für restore auf eine nicht gelöschte Notiz mit 404', async () => {
    const app = newApp()
    const note = await createNote(app, { title: 'Aktiv', content: 'a' })
    expect(await restoreNote(app, note.id)).toBe(404)
    expect(await listNotes(app)).toEqual([note])
    expect(await listTrash(app)).toEqual([])
  })

  it('antwortet für restore auf eine bereits wiederhergestellte Notiz mit 404', async () => {
    const app = newApp()
    const note = await createNote(app, { title: 'Hin und zurück', content: 'a' })
    expect(await deleteNote(app, note.id)).toBe(204)
    expect(await restoreNote(app, note.id)).toBe(200)

    expect(await restoreNote(app, note.id)).toBe(404)
    expect(await listNotes(app)).toEqual([note])
    expect(await listTrash(app)).toEqual([])
  })
})

describe('Dauerhaftigkeit des Papierkorbs (Kriterium 5)', () => {
  it('behält die gelöschte Notiz über einen Neustart und stellt sie danach wieder her', async () => {
    const dbPath = newDbPath()
    const app = newApp(dbPath)
    const bleibt = await createNote(app, { title: 'Bleibt', content: 'a' })
    const note = await createNote(app, { title: 'Einkauf', content: 'Milch und Brot' })
    expect(await deleteNote(app, note.id)).toBe(204)
    const trashBefore = await listTrash(app)
    await app.close()
    openApps.splice(openApps.indexOf(app), 1)

    const restarted = newApp(dbPath)
    expect(await listTrash(restarted)).toEqual(trashBefore)

    expect(await restoreNote(restarted, note.id)).toBe(200)
    expect(await listNotes(restarted)).toEqual([note, bleibt])
    expect(await listTrash(restarted)).toEqual([])
  })
})

describe('Route /api/notes/trash geht der Parameter-Route vor', () => {
  it('liest trash nicht als id einer Notiz', async () => {
    const app = newApp()
    await createNote(app, { title: 'Erste', content: 'a' })
    expect(await listTrash(app)).toEqual([])
    expect(await deleteNote(app, 'trash')).toBe(404)
    expect(await listNotes(app)).toHaveLength(1)
  })
})
