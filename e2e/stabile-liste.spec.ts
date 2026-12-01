// #11
import { test, expect, type APIRequestContext, type Locator, type Page } from '@playwright/test'

type Note = { id: string; title: string; content: string; createdAt: string }

/** Eindeutiges Präfix, damit Tests nur ihre eigenen Notizen prüfen. */
function marke(name: string): string {
  return `QS11-${name}-${Math.random().toString(36).slice(2, 10)}`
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

/** Überschriften der eigenen Listeneinträge in Anzeigereihenfolge (wartender Locator). */
function angezeigteTitel(page: Page, praefix: string): Locator {
  return page
    .getByRole('list', { name: 'Notizen' })
    .getByRole('listitem')
    .filter({ hasText: praefix })
    .getByRole('heading')
}

/** Verzögert die Antwort auf GET /api/notes, um den Ladezeitpunkt zu verschieben. */
async function ladenVerzoegern(page: Page, ms: number): Promise<void> {
  await page.route('**/api/notes', async (route) => {
    if (route.request().method() === 'GET') {
      await new Promise((resolve) => setTimeout(resolve, ms))
    }
    await route.continue()
  })
}

test('AK1: nach dem Öffnen zeigt die Liste genau die drei eigenen Notizen, zuletzt angelegte zuerst', async ({
  page,
  request,
}) => {
  const praefix = marke('oeffnen')
  const titel = [`${praefix}-A`, `${praefix}-B`, `${praefix}-C`]
  for (const t of titel) await anlegen(request, t)
  const erwartet = [...titel].reverse()

  await page.goto('/')
  await expect(angezeigteTitel(page, praefix)).toHaveText(erwartet)
})

test('AK1: die Reihenfolge steht auch dann, wenn das Nachladen der Notizen verzögert antwortet', async ({
  page,
  request,
}) => {
  const praefix = marke('verzoegert')
  const titel = [`${praefix}-A`, `${praefix}-B`, `${praefix}-C`]
  for (const t of titel) await anlegen(request, t)
  const erwartet = [...titel].reverse()

  await ladenVerzoegern(page, 2000)
  await page.goto('/')

  // Vor der Antwort gibt es die Liste noch nicht; die wartende Assertion deckt das ab.
  await expect(angezeigteTitel(page, praefix)).toHaveText(erwartet)
})

test('AK2: nach dem Neuladen zeigt die Liste dieselbe Reihenfolge wie GET /api/notes', async ({ page, request }) => {
  const praefix = marke('neuladen')
  const titel = [`${praefix}-A`, `${praefix}-B`, `${praefix}-C`]
  for (const t of titel) await anlegen(request, t)
  const erwartet = [...titel].reverse()

  await page.goto('/')
  await expect(angezeigteTitel(page, praefix)).toHaveText(erwartet)

  await page.reload()
  await expect(angezeigteTitel(page, praefix)).toHaveText(erwartet)

  const ausApi = await titelAusApi(request, praefix)
  expect(ausApi).toEqual(erwartet)
  await expect(angezeigteTitel(page, praefix)).toHaveText(ausApi)
})

test('AK2: auch bei verzögertem Nachladen stimmt die Liste nach reload mit GET /api/notes überein', async ({
  page,
  request,
}) => {
  const praefix = marke('neuladen-verzoegert')
  for (const name of ['eins', 'zwei', 'drei']) await anlegen(request, `${praefix}-${name}`)
  const ausApi = await titelAusApi(request, praefix)
  expect(ausApi).toHaveLength(3)

  await ladenVerzoegern(page, 1500)
  await page.goto('/')
  await expect(angezeigteTitel(page, praefix)).toHaveText(ausApi)

  await page.reload()
  await expect(angezeigteTitel(page, praefix)).toHaveText(ausApi)
})

test('AK3: ein Titel aus nur Leerzeichen zeigt eine Fehlermeldung und lässt die Liste unverändert', async ({
  page,
  request,
}) => {
  const praefix = marke('leerzeichen')
  const vorhanden = `${praefix}-vorhanden`
  await anlegen(request, vorhanden)
  const abgelehnt = `${praefix}-abgelehnt`

  await page.goto('/')
  const eigene = angezeigteTitel(page, praefix)
  await expect(eigene).toHaveText([vorhanden])

  await page.getByLabel('Titel').fill('   ')
  await page.getByLabel('Inhalt').fill(abgelehnt)
  await page.getByRole('button', { name: 'Anlegen' }).click()

  await expect(page.getByRole('alert')).toBeVisible()
  await expect(eigene).toHaveText([vorhanden])
  await expect(page.getByRole('listitem').filter({ hasText: abgelehnt })).toHaveCount(0)
})

test('AK4: POST mit leerem oder nur aus Leerzeichen bestehendem Titel antwortet 400, die Liste bleibt unverändert', async ({
  request,
}) => {
  const praefix = marke('api-validierung')
  const vorhanden = `${praefix}-vorhanden`
  await anlegen(request, vorhanden)

  const leer = await request.post('/api/notes', { data: { title: '', content: `${praefix}-leer` } })
  expect(leer.status()).toBe(400)

  const nurLeerzeichen = await request.post('/api/notes', {
    data: { title: '   ', content: `${praefix}-nur-leerzeichen` },
  })
  expect(nurLeerzeichen.status()).toBe(400)

  expect(await titelAusApi(request, praefix)).toEqual([vorhanden])
})
