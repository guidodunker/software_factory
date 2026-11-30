// #2
import { test, expect, type APIRequestContext, type Locator, type Page } from '@playwright/test'

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/

type Note = { id: string; title: string; content: string; createdAt: string }
type DeletedNote = Note & { deletedAt: string }

/** Eindeutiges Präfix, damit Tests nur ihre eigenen Notizen prüfen. */
function marke(name: string): string {
  return `QS2-${name}-${Math.random().toString(36).slice(2, 10)}`
}

async function anlegen(request: APIRequestContext, title: string, content: string): Promise<Note> {
  const response = await request.post('/api/notes', { data: { title, content } })
  expect(response.status()).toBe(201)
  return (await response.json()) as Note
}

async function loeschen(request: APIRequestContext, id: string): Promise<void> {
  const response = await request.delete(`/api/notes/${id}`)
  expect(response.status()).toBe(204)
}

async function titelAusListe(request: APIRequestContext, praefix: string): Promise<string[]> {
  const response = await request.get('/api/notes')
  expect(response.status()).toBe(200)
  const notes = (await response.json()) as Note[]
  return notes.filter((n) => n.title.includes(praefix)).map((n) => n.title)
}

async function ausPapierkorb(request: APIRequestContext, praefix: string): Promise<DeletedNote[]> {
  const response = await request.get('/api/notes/trash')
  expect(response.status()).toBe(200)
  const notes = (await response.json()) as DeletedNote[]
  return notes.filter((n) => n.title.includes(praefix))
}

/** Eigene Einträge der Notizliste in Anzeigereihenfolge. */
function notizEintraege(page: Page, praefix: string): Locator {
  return page.getByRole('list', { name: 'Notizen' }).getByRole('listitem').filter({ hasText: praefix })
}

/** Eigene Einträge des Papierkorbs in Anzeigereihenfolge. */
function papierkorbEintraege(page: Page, praefix: string): Locator {
  return page.getByRole('list', { name: 'Gelöschte Notizen' }).getByRole('listitem').filter({ hasText: praefix })
}

async function zumPapierkorb(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Papierkorb' }).click()
  await expect(page.getByRole('heading', { name: 'Papierkorb', exact: true })).toBeVisible()
}

async function zurueckZuDenNotizen(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Zurück zu den Notizen' }).click()
  await expect(page.getByRole('button', { name: 'Papierkorb' })).toBeVisible()
}

test('AK1: Löschen entfernt die Notiz aus Liste und GET /api/notes, auch nach dem Neuladen', async ({
  page,
  request,
}) => {
  const praefix = marke('loeschen')
  const bleibt = `${praefix}-bleibt`
  const weg = `${praefix}-weg`
  await anlegen(request, bleibt, `Inhalt ${bleibt}`)
  await anlegen(request, weg, `Inhalt ${weg}`)

  await page.goto('/')
  await expect(notizEintraege(page, praefix).getByRole('heading')).toHaveText([weg, bleibt])

  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/notes/') && r.request().method() === 'DELETE'),
    notizEintraege(page, weg).getByRole('button', { name: 'Löschen' }).click(),
  ])
  expect(response.status()).toBe(204)

  await expect(notizEintraege(page, praefix).getByRole('heading')).toHaveText([bleibt])

  await page.reload()
  await expect(notizEintraege(page, praefix).getByRole('heading')).toHaveText([bleibt])

  expect(await titelAusListe(request, praefix)).toEqual([bleibt])
})

test('AK2: Gelöschte Notiz steht mit Titel, Inhalt und Löschzeitpunkt im Papierkorb', async ({ page, request }) => {
  const praefix = marke('inhalt')
  const titel = `${praefix}-notiz`
  const inhalt = `Inhalt von ${titel}`
  const note = await anlegen(request, titel, inhalt)
  await loeschen(request, note.id)

  const imPapierkorb = await ausPapierkorb(request, praefix)
  expect(imPapierkorb.map((n) => n.title)).toEqual([titel])
  expect(imPapierkorb[0].content).toBe(inhalt)
  expect(imPapierkorb[0].id).toBe(note.id)
  expect(imPapierkorb[0].deletedAt).toMatch(ISO_UTC)

  await page.goto('/')
  await zumPapierkorb(page)

  const eintrag = papierkorbEintraege(page, praefix)
  await expect(eintrag).toHaveCount(1)
  await expect(eintrag.getByRole('heading')).toHaveText([titel])
  await expect(eintrag).toContainText(inhalt)
  await expect(eintrag.locator('time')).toHaveAttribute('datetime', ISO_UTC)
  await expect(eintrag.getByRole('button', { name: 'Wiederherstellen' })).toBeVisible()
})

test('AK3: Wiederherstellen bringt die Notiz an ihre alte Stelle und leert sie aus dem Papierkorb', async ({
  page,
  request,
}) => {
  const praefix = marke('wiederherstellen')
  const a = `${praefix}-A`
  const b = `${praefix}-B`
  const c = `${praefix}-C`
  for (const titel of [a, b, c]) await anlegen(request, titel, `Inhalt ${titel}`)
  expect(await titelAusListe(request, praefix)).toEqual([c, b, a])

  await page.goto('/')
  await notizEintraege(page, b).getByRole('button', { name: 'Löschen' }).click()
  await expect(notizEintraege(page, praefix).getByRole('heading')).toHaveText([c, a])

  await zumPapierkorb(page)
  await expect(papierkorbEintraege(page, praefix).getByRole('heading')).toHaveText([b])
  await papierkorbEintraege(page, b).getByRole('button', { name: 'Wiederherstellen' }).click()
  await expect(papierkorbEintraege(page, praefix)).toHaveCount(0)

  await zurueckZuDenNotizen(page)
  await expect(notizEintraege(page, praefix).getByRole('heading')).toHaveText([c, b, a])

  expect(await titelAusListe(request, praefix)).toEqual([c, b, a])
  expect(await ausPapierkorb(request, praefix)).toEqual([])
})

test('AK4: 404 bei unbekannter, bereits gelöschter und nicht gelöschter Notiz, Listen bleiben unverändert', async ({
  request,
}) => {
  const praefix = marke('fehler')
  const aktiv = `${praefix}-aktiv`
  const geloescht = `${praefix}-geloescht`
  const aktivNote = await anlegen(request, aktiv, 'bleibt aktiv')
  const geloeschteNote = await anlegen(request, geloescht, 'ist gelöscht')
  await loeschen(request, geloeschteNote.id)

  const unbekannt = '00000000-0000-4000-8000-000000000000'
  expect((await request.delete(`/api/notes/${unbekannt}`)).status()).toBe(404)
  expect((await request.delete(`/api/notes/${geloeschteNote.id}`)).status()).toBe(404)
  expect((await request.post(`/api/notes/${unbekannt}/restore`)).status()).toBe(404)
  expect((await request.post(`/api/notes/${aktivNote.id}/restore`)).status()).toBe(404)

  expect(await titelAusListe(request, praefix)).toEqual([aktiv])
  const imPapierkorb = await ausPapierkorb(request, praefix)
  expect(imPapierkorb.map((n) => n.title)).toEqual([geloescht])
})

test('AK5: Gelöschte Notiz bleibt dauerhaft im Papierkorb und lässt sich unverändert zurückholen', async ({
  page,
  request,
}) => {
  // Ein Neustart der Anwendung ist über die Oberfläche nicht auslösbar; geprüft wird die
  // Dauerhaftigkeit über eine neu geladene Seite und einen eigenständigen API-Aufruf.
  const praefix = marke('dauerhaft')
  const titel = `${praefix}-notiz`
  const inhalt = `Inhalt von ${titel}`
  const note = await anlegen(request, titel, inhalt)

  await page.goto('/')
  await notizEintraege(page, titel).getByRole('button', { name: 'Löschen' }).click()
  await expect(notizEintraege(page, praefix)).toHaveCount(0)

  await page.reload()
  await zumPapierkorb(page)
  const eintrag = papierkorbEintraege(page, praefix)
  await expect(eintrag.getByRole('heading')).toHaveText([titel])
  await expect(eintrag).toContainText(inhalt)

  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/restore') && r.request().method() === 'POST'),
    eintrag.getByRole('button', { name: 'Wiederherstellen' }).click(),
  ])
  expect(response.status()).toBe(200)

  await zurueckZuDenNotizen(page)
  const zurueck = notizEintraege(page, praefix)
  await expect(zurueck.getByRole('heading')).toHaveText([titel])
  await expect(zurueck).toContainText(inhalt)

  const liste = (await (await request.get('/api/notes')).json()) as Note[]
  const wieder = liste.find((n) => n.id === note.id)
  expect(wieder).toBeDefined()
  expect(wieder?.title).toBe(titel)
  expect(wieder?.content).toBe(inhalt)
  expect(await ausPapierkorb(request, praefix)).toEqual([])
})
