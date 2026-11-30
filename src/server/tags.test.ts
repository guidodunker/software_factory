import type { FastifyInstance } from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import { buildApp } from './app.ts'

type Note = { id: string; title: string; content: string; createdAt: string; tags: string[] }
type DeletedNote = Note & { deletedAt: string }

const openApps: FastifyInstance[] = []

function newApp(): FastifyInstance {
  const app = buildApp({ dbPath: ':memory:' })
  openApps.push(app)
  return app
}

async function createNote(app: FastifyInstance, payload: Record<string, unknown>): Promise<Note> {
  const response = await app.inject({ method: 'POST', url: '/api/notes', payload })
  expect(response.statusCode).toBe(201)
  return response.json() as Note
}

async function listNotes(app: FastifyInstance, tag?: string): Promise<Note[]> {
  const url = tag === undefined ? '/api/notes' : `/api/notes?tag=${encodeURIComponent(tag)}`
  const response = await app.inject({ method: 'GET', url })
  expect(response.statusCode).toBe(200)
  return response.json() as Note[]
}

afterEach(async () => {
  for (const app of openApps.splice(0)) await app.close()
})

describe('Notiz mit Tags anlegen (Kriterium 1)', () => {
  it('legt eine Notiz mit den Tags „arbeit“ und „projekt-a“ an und zeigt sie in der Liste', async () => {
    const app = newApp()
    const note = await createNote(app, { title: 'Bericht', tags: ['arbeit', 'projekt-a'] })
    expect(note.tags).toEqual(['arbeit', 'projekt-a'])

    const list = await listNotes(app)
    expect(list).toEqual([note])
    expect(list[0]?.tags).toEqual(['arbeit', 'projekt-a'])
  })

  it('behält die Reihenfolge der Tags und erlaubt Umlaute, Ziffern, Bindestrich und Unterstrich', async () => {
    const app = newApp()
    const note = await createNote(app, { title: 'Allerlei', tags: ['zürich', 'a_1', 'b-2'] })
    expect(note.tags).toEqual(['zürich', 'a_1', 'b-2'])
  })

  it('nimmt genau 10 Tags und einen Tag mit genau 30 Zeichen an', async () => {
    const app = newApp()
    const tags = Array.from({ length: 10 }, (_, index) => `tag${index}`)
    const note = await createNote(app, { title: 'Viele', tags })
    expect(note.tags).toEqual(tags)

    const lang = await createNote(app, { title: 'Lang', tags: ['a'.repeat(30)] })
    expect(lang.tags).toEqual(['a'.repeat(30)])
  })
})

describe('Filtern nach einem Tag (Kriterium 2)', () => {
  it('liefert mit ?tag= nur die Notizen mit diesem Tag und ohne Parameter wieder alle', async () => {
    const app = newApp()
    const arbeit = await createNote(app, { title: 'Bericht', tags: ['arbeit', 'projekt-a'] })
    const privat = await createNote(app, { title: 'Einkauf', tags: ['privat'] })
    const beides = await createNote(app, { title: 'Termin', tags: ['privat', 'arbeit'] })

    const gefiltert = await listNotes(app, 'arbeit')
    expect(gefiltert.map((note) => note.id)).toEqual([beides.id, arbeit.id])

    expect((await listNotes(app)).map((note) => note.id)).toEqual([beides.id, privat.id, arbeit.id])
  })

  it('liefert für einen Tag ohne Notizen eine leere Liste', async () => {
    const app = newApp()
    await createNote(app, { title: 'Bericht', tags: ['arbeit'] })
    expect(await listNotes(app, 'urlaub')).toEqual([])
  })

  it('zeigt gelöschte Notizen nicht im Filter', async () => {
    const app = newApp()
    const bleibt = await createNote(app, { title: 'Bleibt', tags: ['arbeit'] })
    const weg = await createNote(app, { title: 'Weg', tags: ['arbeit'] })
    expect((await app.inject({ method: 'DELETE', url: `/api/notes/${weg.id}` })).statusCode).toBe(204)

    expect(await listNotes(app, 'arbeit')).toEqual([bleibt])
  })
})

describe('Filter bleibt beim Löschen der letzten passenden Notiz (Kriterium 3)', () => {
  it('liefert für den Tag eine leere Liste, während die übrigen Notizen erhalten bleiben', async () => {
    const app = newApp()
    const andere = await createNote(app, { title: 'Einkauf', tags: ['privat'] })
    const letzte = await createNote(app, { title: 'Bericht', tags: ['arbeit'] })
    expect(await listNotes(app, 'arbeit')).toEqual([letzte])

    expect((await app.inject({ method: 'DELETE', url: `/api/notes/${letzte.id}` })).statusCode).toBe(204)

    expect(await listNotes(app, 'arbeit')).toEqual([])
    expect(await listNotes(app)).toEqual([andere])
  })
})

describe('Normalisierung der Tags (Kriterium 4)', () => {
  it('schreibt Tags klein, entfernt Dubletten und filtert unabhängig von der Schreibweise', async () => {
    const app = newApp()
    const response = await app.inject({
      method: 'POST',
      url: '/api/notes',
      payload: { title: 'Bericht', tags: ['Arbeit', 'arbeit'] },
    })
    expect(response.statusCode).toBe(201)
    const note = response.json() as Note
    expect(note.tags).toEqual(['arbeit'])

    expect(await listNotes(app, 'ARBEIT')).toEqual([note])
  })

  it('liefert für eine Notiz ohne Tags eine leere Liste und ohne Parameter alle aktiven Notizen', async () => {
    const app = newApp()
    const ohne = await createNote(app, { title: 'Ohne Tags' })
    expect(ohne.tags).toEqual([])
    const mit = await createNote(app, { title: 'Mit Tags', tags: ['arbeit'] })

    expect(await listNotes(app)).toEqual([mit, ohne])
  })
})

describe('Prüfung der Tags (Kriterium 5)', () => {
  it.each([
    ['Leerzeichen im Tag', ['mein tag']],
    ['leerer Tag', ['']],
    ['mehr als 30 Zeichen', ['a'.repeat(31)]],
    ['mehr als 10 Tags', Array.from({ length: 11 }, (_, index) => `tag${index}`)],
    ['unerlaubtes Zeichen', ['tag!']],
    ['keine Zeichenkette', [42]],
    ['keine Liste', 'arbeit'],
  ])('lehnt %s mit 400 und einer Fehlermeldung ab, ohne etwas anzulegen', async (_name, tags) => {
    const app = newApp()
    const response = await app.inject({
      method: 'POST',
      url: '/api/notes',
      payload: { title: 'Darf nicht entstehen', tags },
    })
    expect(response.statusCode).toBe(400)
    expect((response.json() as { error?: string }).error).toEqual(expect.any(String))

    expect(await listNotes(app)).toEqual([])
  })

  it('lässt bestehende Notizen bei einem abgelehnten Anlegen unverändert', async () => {
    const app = newApp()
    const note = await createNote(app, { title: 'Bleibt', tags: ['arbeit'] })
    const response = await app.inject({
      method: 'POST',
      url: '/api/notes',
      payload: { title: 'Neu', tags: ['mein tag'] },
    })
    expect(response.statusCode).toBe(400)

    expect(await listNotes(app)).toEqual([note])
    expect(await listNotes(app, 'arbeit')).toEqual([note])
  })
})

describe('Tags in Papierkorb und Wiederherstellung', () => {
  it('liefert die Tags auch im Papierkorb und nach dem Wiederherstellen', async () => {
    const app = newApp()
    const note = await createNote(app, { title: 'Bericht', tags: ['arbeit', 'projekt-a'] })
    expect((await app.inject({ method: 'DELETE', url: `/api/notes/${note.id}` })).statusCode).toBe(204)

    const trash = (await app.inject({ method: 'GET', url: '/api/notes/trash' })).json() as DeletedNote[]
    expect(trash.map((deleted) => deleted.tags)).toEqual([['arbeit', 'projekt-a']])

    const restored = await app.inject({ method: 'POST', url: `/api/notes/${note.id}/restore` })
    expect(restored.statusCode).toBe(200)
    expect((restored.json() as Note).tags).toEqual(['arbeit', 'projekt-a'])
    expect(await listNotes(app, 'arbeit')).toEqual([note])
  })
})
