import type { FastifyInstance } from 'fastify'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import { buildApp } from '../server/app.ts'
import { NoteList } from './App.tsx'

type Note = { id: string; title: string; content: string; createdAt: string; tags: string[] }

const openApps: FastifyInstance[] = []

function newApp(): FastifyInstance {
  const app = buildApp({ dbPath: ':memory:' })
  openApps.push(app)
  return app
}

async function createNote(app: FastifyInstance, title: string): Promise<Note> {
  const response = await app.inject({ method: 'POST', url: '/api/notes', payload: { title, content: `Inhalt ${title}` } })
  expect(response.statusCode).toBe(201)
  return response.json() as Note
}

/** Titel in der Reihenfolge, in der die Oberfläche sie darstellt. */
function angezeigteTitel(notes: Note[]): string[] {
  const markup = renderToStaticMarkup(
    <NoteList notes={notes} onFilterTag={() => {}} onDelete={() => {}} />,
  )
  return [...markup.matchAll(/<h2>([^<]*)<\/h2>/g)].map((match) => match[1])
}

afterEach(async () => {
  for (const app of openApps.splice(0)) await app.close()
})

describe('Notizliste der Oberfläche (Kriterium 1)', () => {
  it('zeigt die zuletzt angelegte Notiz zuerst, in der Reihenfolge von GET /api/notes', async () => {
    const app = newApp()
    for (const titel of ['A', 'B', 'C']) await createNote(app, titel)

    const response = await app.inject({ method: 'GET', url: '/api/notes' })
    expect(response.statusCode).toBe(200)
    const notes = response.json() as Note[]
    expect(notes.map((note) => note.title)).toEqual(['C', 'B', 'A'])

    expect(angezeigteTitel(notes)).toEqual(['C', 'B', 'A'])
  })

  it('stellt eine wiederhergestellte Notiz an derselben Stelle dar wie GET /api/notes', async () => {
    const app = newApp()
    const [, b] = [await createNote(app, 'A'), await createNote(app, 'B'), await createNote(app, 'C')]

    expect((await app.inject({ method: 'DELETE', url: `/api/notes/${b.id}` })).statusCode).toBe(204)
    const ohneB = (await app.inject({ method: 'GET', url: '/api/notes' })).json() as Note[]
    expect(angezeigteTitel(ohneB)).toEqual(['C', 'A'])

    expect((await app.inject({ method: 'POST', url: `/api/notes/${b.id}/restore` })).statusCode).toBe(200)
    const wiederMitB = (await app.inject({ method: 'GET', url: '/api/notes' })).json() as Note[]
    expect(wiederMitB.map((note) => note.title)).toEqual(['C', 'B', 'A'])
    expect(angezeigteTitel(wiederMitB)).toEqual(['C', 'B', 'A'])
  })
})
