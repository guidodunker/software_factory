// #1
import { test, expect, type APIRequestContext, type Locator, type Page } from '@playwright/test'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/

/** Eindeutiges Präfix, damit Tests nur ihre eigenen Notizen prüfen. */
function marke(name: string): string {
  return `QS1-${name}-${Math.random().toString(36).slice(2, 10)}`
}

async function anlegen(
  request: APIRequestContext,
  title: string,
  content: string,
): Promise<{ id: string; title: string; content: string; createdAt: string }> {
  const response = await request.post('/api/notes', { data: { title, content } })
  expect(response.status()).toBe(201)
  return await response.json()
}

/**
 * Überschriften der eigenen Notizen in Anzeigereihenfolge, gefiltert auf das eigene Präfix.
 * Liefert einen Locator statt gelesener Texte, damit `toHaveText` auf das Nachladen der Liste
 * wartet: Vor der Antwort auf GET /api/notes gibt es die Liste noch gar nicht.
 */
function eigeneTitel(page: Page, praefix: string): Locator {
  return page
    .getByRole('list', { name: 'Notizen' })
    .getByRole('listitem')
    .filter({ hasText: praefix })
    .getByRole('heading')
}

test('AK1: leere Liste zeigt Formular und Hinweis, GET /api/notes liefert 200 und eine Liste', async ({
  page,
  request,
}) => {
  // Die Datenbank bleibt über Tickets hinweg bestehen; der leere Zustand wird deshalb gestellt.
  await page.route('**/api/notes', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
      return
    }
    await route.continue()
  })
  await page.goto('/')

  await expect(page.getByLabel('Titel')).toBeVisible()
  await expect(page.getByLabel('Inhalt')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Anlegen' })).toBeVisible()
  await expect(page.getByText(/keine Notiz/i)).toBeVisible()
  await expect(page.getByText('Noch keine Funktionen')).toHaveCount(0)

  const response = await request.get('/api/notes')
  expect(response.status()).toBe(200)
  expect(Array.isArray(await response.json())).toBe(true)
})

test('AK2: angelegte Notiz erscheint ohne Neuladen, POST antwortet 201 mit id und Anlegezeitpunkt', async ({
  page,
}) => {
  const titel = marke('anlegen')
  const inhalt = `Inhalt zu ${titel}`
  await page.goto('/')
  await page.evaluate(() => {
    ;(window as unknown as { __qsMarker?: number }).__qsMarker = 42
  })

  await page.getByLabel('Titel').fill(titel)
  await page.getByLabel('Inhalt').fill(inhalt)
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/notes') && r.request().method() === 'POST'),
    page.getByRole('button', { name: 'Anlegen' }).click(),
  ])

  expect(response.status()).toBe(201)
  const note = await response.json()
  expect(note.title).toBe(titel)
  expect(note.content).toBe(inhalt)
  expect(note.id).toMatch(UUID)
  expect(note.createdAt).toMatch(ISO_UTC)

  const eintrag = page.getByRole('listitem').filter({ hasText: titel })
  await expect(eintrag).toHaveCount(1)
  await expect(eintrag).toContainText(inhalt)
  // Die Seite wurde nicht neu geladen.
  expect(await page.evaluate(() => (window as unknown as { __qsMarker?: number }).__qsMarker)).toBe(42)
})

test('AK3: mehrere Notizen erscheinen in stabiler Reihenfolge, zuletzt angelegte zuerst', async ({
  page,
  request,
}) => {
  const praefix = marke('reihenfolge')
  const titel = [`${praefix}-A`, `${praefix}-B`, `${praefix}-C`]
  for (const t of titel) await anlegen(request, t, `Inhalt ${t}`)
  const erwartet = [...titel].reverse()

  const liste = await (await request.get('/api/notes')).json()
  expect(liste.filter((n: { title: string }) => n.title.includes(praefix)).map((n: { title: string }) => n.title)).toEqual(
    erwartet,
  )

  await page.goto('/')
  await expect(eigeneTitel(page, praefix)).toHaveText(erwartet)

  // Dieselbe Reihenfolge nach erneutem Laden aus der Datenbank.
  await page.reload()
  await expect(eigeneTitel(page, praefix)).toHaveText(erwartet)
})

test('AK4: Löschen entfernt nur diese Notiz, DELETE antwortet 204 und danach 404', async ({ page, request }) => {
  const praefix = marke('loeschen')
  const bleibt = `${praefix}-bleibt`
  const weg = `${praefix}-weg`
  await anlegen(request, bleibt, 'bleibt erhalten')
  const zuLoeschen = await anlegen(request, weg, 'wird entfernt')

  await page.goto('/')
  const eintrag = page.getByRole('listitem').filter({ hasText: weg })
  await expect(eintrag).toHaveCount(1)

  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/notes/') && r.request().method() === 'DELETE'),
    eintrag.getByRole('button', { name: 'Löschen' }).click(),
  ])
  expect(response.status()).toBe(204)

  await expect(page.getByRole('listitem').filter({ hasText: weg })).toHaveCount(0)
  await expect(page.getByRole('listitem').filter({ hasText: bleibt })).toHaveCount(1)

  const erneut = await request.delete(`/api/notes/${zuLoeschen.id}`)
  expect(erneut.status()).toBe(404)
})

test('AK5: leerer Titel zeigt eine Fehlermeldung, die Liste bleibt unverändert, POST antwortet 400', async ({
  page,
  request,
}) => {
  const praefix = marke('validierung')
  const vorhanden = `${praefix}-vorhanden`
  await anlegen(request, vorhanden, 'unverändert')

  await page.goto('/')
  // Die erwartete Liste steht erst fest, wenn die Notizen nachgeladen sind.
  const eigene = eigeneTitel(page, praefix)
  await expect(eigene).toHaveText([vorhanden])

  await page.getByLabel('Titel').fill('   ')
  await page.getByLabel('Inhalt').fill(`${praefix}-darf-nicht-entstehen`)
  await page.getByRole('button', { name: 'Anlegen' }).click()

  await expect(page.getByRole('alert')).toBeVisible()
  await expect(eigene).toHaveText([vorhanden])

  const leer = await request.post('/api/notes', { data: { title: '', content: '' } })
  expect(leer.status()).toBe(400)
  const nurLeerzeichen = await request.post('/api/notes', {
    data: { title: '   ', content: `${praefix}-api-darf-nicht-entstehen` },
  })
  expect(nurLeerzeichen.status()).toBe(400)

  const liste = await (await request.get('/api/notes')).json()
  expect(liste.filter((n: { title: string }) => n.title.includes(praefix)).map((n: { title: string }) => n.title)).toEqual([
    vorhanden,
  ])
})
