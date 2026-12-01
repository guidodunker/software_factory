// #10
import { test, expect, type APIRequestContext, type Locator, type Page } from '@playwright/test'

type Note = { id: string; title: string; content: string; createdAt: string }

/** Eindeutiges Präfix, damit Tests nur ihre eigenen Notizen prüfen. */
function marke(name: string): string {
  return `QS10-${name}-${Math.random().toString(36).slice(2, 10)}`
}

async function anlegen(request: APIRequestContext, title: string): Promise<Note> {
  const response = await request.post('/api/notes', { data: { title, content: `Inhalt ${title}` } })
  expect(response.status()).toBe(201)
  return (await response.json()) as Note
}

/** Titel der eigenen Notizen aus GET /api/notes, in Antwortreihenfolge. */
async function titelAusApi(request: APIRequestContext, praefix: string): Promise<string[]> {
  const response = await request.get('/api/notes')
  expect(response.status()).toBe(200)
  const notes = (await response.json()) as Note[]
  return notes.filter((n) => n.title.includes(praefix)).map((n) => n.title)
}

/** Eigene Einträge der Notizliste in Anzeigereihenfolge. */
function notizEintraege(page: Page, praefix: string): Locator {
  return page.getByRole('list', { name: 'Notizen' }).getByRole('listitem').filter({ hasText: praefix })
}

/** Die Überschriften der eigenen Listeneinträge in Anzeigereihenfolge. */
function angezeigteTitel(page: Page, praefix: string): Locator {
  return notizEintraege(page, praefix).getByRole('heading')
}

test('AK1: die zuletzt angelegte Notiz steht in der Oberfläche an erster Stelle', async ({ page, request }) => {
  const praefix = marke('reihenfolge')
  const a = `${praefix}-A`
  const b = `${praefix}-B`
  const c = `${praefix}-C`
  for (const titel of [a, b, c]) await anlegen(request, titel)

  await page.goto('/')
  await expect(angezeigteTitel(page, praefix)).toHaveText([c, b, a])

  // Auch nach dem Neuladen aus der Datenbank.
  await page.reload()
  await expect(angezeigteTitel(page, praefix)).toHaveText([c, b, a])
})

test('AK1: die Anzeigereihenfolge entspricht der Reihenfolge von GET /api/notes', async ({ page, request }) => {
  const praefix = marke('api-gleich')
  for (const name of ['eins', 'zwei', 'drei', 'vier']) await anlegen(request, `${praefix}-${name}`)

  const ausApi = await titelAusApi(request, praefix)
  expect(ausApi).toHaveLength(4)

  await page.goto('/')
  await expect(angezeigteTitel(page, praefix)).toHaveText(ausApi)
})

test('AK1: eine über die Oberfläche angelegte Notiz erscheint sofort ganz oben', async ({ page, request }) => {
  const praefix = marke('neu-oben')
  const alt = `${praefix}-alt`
  await anlegen(request, alt)
  const neu = `${praefix}-neu`

  await page.goto('/')
  await expect(angezeigteTitel(page, praefix)).toHaveText([alt])

  await page.getByLabel('Titel').fill(neu)
  await page.getByLabel('Inhalt').fill(`Inhalt ${neu}`)
  await page.getByRole('button', { name: 'Anlegen' }).click()

  await expect(angezeigteTitel(page, praefix)).toHaveText([neu, alt])

  // Nach dem Neuladen steht die neue Notiz weiterhin oben, wie in GET /api/notes.
  await page.reload()
  await expect(angezeigteTitel(page, praefix)).toHaveText([neu, alt])
  expect(await titelAusApi(request, praefix)).toEqual([neu, alt])
})
