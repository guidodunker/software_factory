import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import { buildApp } from './app.ts'

type Note = { id: string; title: string; content: string; createdAt: string }

const openApps: FastifyInstance[] = []
const tempDirs: string[] = []

function newApp(dbPath = ':memory:'): FastifyInstance {
  const app = buildApp({ dbPath })
  openApps.push(app)
  return app
}

function newDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'notes-test-'))
  tempDirs.push(dir)
  return join(dir, 'app.db')
}

async function createNote(app: FastifyInstance, payload: Record<string, unknown>): Promise<Note> {
  const response = await app.inject({ method: 'POST', url: '/api/notes', payload })
  expect(response.statusCode).toBe(201)
  return response.json() as Note
}

afterEach(async () => {
  for (const app of openApps.splice(0)) await app.close()
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('GET /api/notes (Kriterium 1)', () => {
  it('liefert 200 und eine leere Liste, solange keine Notiz existiert', async () => {
    const app = newApp()
    const response = await app.inject({ method: 'GET', url: '/api/notes' })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual([])
  })
})

describe('POST /api/notes (Kriterium 2)', () => {
  it('legt eine Notiz an und antwortet mit 201, id und Anlegezeitpunkt', async () => {
    const app = newApp()
    const response = await app.inject({
      method: 'POST',
      url: '/api/notes',
      payload: { title: 'Einkauf', content: 'Milch und Brot' },
    })
    expect(response.statusCode).toBe(201)
    const note = response.json() as Note
    expect(note.title).toBe('Einkauf')
    expect(note.content).toBe('Milch und Brot')
    expect(note.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    expect(note.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)

    const list = await app.inject({ method: 'GET', url: '/api/notes' })
    expect(list.json()).toEqual([note])
  })

  it('behandelt einen fehlenden Inhalt als leeren Inhalt', async () => {
    const app = newApp()
    const note = await createNote(app, { title: 'Nur Titel' })
    expect(note.content).toBe('')
  })
})

describe('Reihenfolge und Dauerhaftigkeit (Kriterium 3)', () => {
  it('liefert die zuletzt angelegte Notiz zuerst, auch bei gleichem Zeitstempel', async () => {
    const app = newApp()
    const first = await createNote(app, { title: 'Erste', content: 'a' })
    const second = await createNote(app, { title: 'Zweite', content: 'b' })
    const third = await createNote(app, { title: 'Dritte', content: 'c' })

    const response = await app.inject({ method: 'GET', url: '/api/notes' })
    expect(response.statusCode).toBe(200)
    expect((response.json() as Note[]).map((note) => note.id)).toEqual([third.id, second.id, first.id])
  })

  it('liefert nach einem Neustart dieselben Notizen in derselben Reihenfolge', async () => {
    const dbPath = newDbPath()
    const app = newApp(dbPath)
    await createNote(app, { title: 'Erste', content: 'a' })
    await createNote(app, { title: 'Zweite', content: 'b' })
    const before = (await app.inject({ method: 'GET', url: '/api/notes' })).json() as Note[]
    await app.close()
    openApps.splice(openApps.indexOf(app), 1)

    const restarted = newApp(dbPath)
    const after = await restarted.inject({ method: 'GET', url: '/api/notes' })
    expect(after.statusCode).toBe(200)
    expect(after.json()).toEqual(before)
    expect((after.json() as Note[]).map((note) => note.title)).toEqual(['Zweite', 'Erste'])
  })
})

describe('DELETE /api/notes/:id (Kriterium 4)', () => {
  it('löscht eine Notiz mit 204, behält die übrigen und antwortet beim zweiten Mal mit 404', async () => {
    const app = newApp()
    const first = await createNote(app, { title: 'Erste', content: 'a' })
    const second = await createNote(app, { title: 'Zweite', content: 'b' })

    const deleted = await app.inject({ method: 'DELETE', url: `/api/notes/${second.id}` })
    expect(deleted.statusCode).toBe(204)

    const list = await app.inject({ method: 'GET', url: '/api/notes' })
    expect((list.json() as Note[]).map((note) => note.id)).toEqual([first.id])

    const again = await app.inject({ method: 'DELETE', url: `/api/notes/${second.id}` })
    expect(again.statusCode).toBe(404)
  })

  it('antwortet für eine unbekannte id mit 404', async () => {
    const app = newApp()
    const response = await app.inject({
      method: 'DELETE',
      url: '/api/notes/00000000-0000-4000-8000-000000000000',
    })
    expect(response.statusCode).toBe(404)
  })
})

describe('Prüfung der Eingabe (Kriterium 5)', () => {
  it.each([
    ['leerer Titel', { title: '', content: 'x' }],
    ['Titel nur aus Leerzeichen', { title: '   ', content: 'x' }],
    ['kein Titel', { content: 'x' }],
  ])('lehnt %s mit 400 ab, ohne etwas anzulegen', async (_name, payload) => {
    const app = newApp()
    const response = await app.inject({ method: 'POST', url: '/api/notes', payload })
    expect(response.statusCode).toBe(400)

    const list = await app.inject({ method: 'GET', url: '/api/notes' })
    expect(list.json()).toEqual([])
  })

  it('lässt die bestehende Liste bei einem abgelehnten Anlegen unverändert', async () => {
    const app = newApp()
    const note = await createNote(app, { title: 'Bleibt', content: 'a' })
    const response = await app.inject({ method: 'POST', url: '/api/notes', payload: { title: ' ' } })
    expect(response.statusCode).toBe(400)

    const list = await app.inject({ method: 'GET', url: '/api/notes' })
    expect(list.json()).toEqual([note])
  })

  it('lehnt einen zu langen Titel und einen zu langen Inhalt mit 400 ab', async () => {
    const app = newApp()
    const tooLongTitle = await app.inject({
      method: 'POST',
      url: '/api/notes',
      payload: { title: 'a'.repeat(201) },
    })
    expect(tooLongTitle.statusCode).toBe(400)

    const tooLongContent = await app.inject({
      method: 'POST',
      url: '/api/notes',
      payload: { title: 'Titel', content: 'a'.repeat(10_001) },
    })
    expect(tooLongContent.statusCode).toBe(400)

    const list = await app.inject({ method: 'GET', url: '/api/notes' })
    expect(list.json()).toEqual([])
  })

  it('nimmt einen Titel mit genau 200 und einen Inhalt mit genau 10.000 Zeichen an', async () => {
    const app = newApp()
    const note = await createNote(app, { title: 'a'.repeat(200), content: 'b'.repeat(10_000) })
    expect(note.title).toHaveLength(200)
    expect(note.content).toHaveLength(10_000)
  })

  it('entfernt Leerzeichen am Rand des Titels', async () => {
    const app = newApp()
    const note = await createNote(app, { title: '  Einkauf  ', content: 'x' })
    expect(note.title).toBe('Einkauf')
  })
})
