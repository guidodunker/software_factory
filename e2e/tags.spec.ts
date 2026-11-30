// #7
import { test, expect, type APIRequestContext, type Locator, type Page } from '@playwright/test'

type Note = { id: string; title: string; content: string; createdAt: string; tags: string[] }

/** Eindeutiges Präfix, damit Tests nur ihre eigenen Notizen prüfen. */
function marke(name: string): string {
  return `QS7-${name}-${Math.random().toString(36).slice(2, 10)}`
}

/** Eindeutiger Tag, damit der Filter nur eigene Notizen trifft. Erlaubt sind Buchstaben, Ziffern, - und _. */
function tagMarke(name: string): string {
  return `qs7-${name}-${Math.random().toString(36).slice(2, 8)}`
}

async function anlegen(
  request: APIRequestContext,
  title: string,
  content: string,
  tags?: string[],
): Promise<Note> {
  const response = await request.post('/api/notes', {
    data: tags === undefined ? { title, content } : { title, content, tags },
  })
  expect(response.status()).toBe(201)
  return (await response.json()) as Note
}

/** Eigene Einträge der Notizliste. */
function notizEintraege(page: Page, praefix: string): Locator {
  return page.getByRole('list', { name: 'Notizen' }).getByRole('listitem').filter({ hasText: praefix })
}

/** Alle Einträge der Notizliste, unabhängig vom Präfix. */
function alleEintraege(page: Page): Locator {
  return page.getByRole('list', { name: 'Notizen' }).getByRole('listitem')
}

/** Die anklickbaren Tags eines Listeneintrags in Anzeigereihenfolge. */
function tagsVon(eintrag: Locator): Locator {
  return eintrag.locator('p button')
}

test('AK1: Notiz mit Tags „arbeit, projekt-a“ erscheint in der Liste und zeigt beide Tags', async ({ page }) => {
  const titel = marke('anlegen')
  const arbeit = tagMarke('arbeit')
  const projekt = tagMarke('projekt-a')

  await page.goto('/')
  await page.getByLabel('Titel').fill(titel)
  await page.getByLabel('Inhalt').fill(`Inhalt zu ${titel}`)
  await page.getByLabel('Tags').fill(`${arbeit}, ${projekt}`)
  await page.getByRole('button', { name: 'Anlegen' }).click()

  const eintrag = notizEintraege(page, titel)
  await expect(eintrag).toHaveCount(1)
  await expect(tagsVon(eintrag)).toHaveText([arbeit, projekt])

  // Auch nach dem Neuladen aus der Datenbank.
  await page.reload()
  await expect(tagsVon(notizEintraege(page, titel))).toHaveText([arbeit, projekt])
})

test('AK2: Klick auf einen Tag filtert die Liste, „Alle anzeigen“ hebt den Filter auf', async ({
  page,
  request,
}) => {
  const praefix = marke('filter')
  const mitTag = `${praefix}-mit-tag`
  const ohneTag = `${praefix}-ohne-tag`
  const tag = tagMarke('arbeit')
  await anlegen(request, mitTag, `Inhalt ${mitTag}`, [tag])
  await anlegen(request, ohneTag, `Inhalt ${ohneTag}`)

  await page.goto('/')
  await expect(notizEintraege(page, praefix)).toHaveCount(2)

  await tagsVon(notizEintraege(page, mitTag)).filter({ hasText: tag }).click()

  // Der Tag ist eindeutig, deshalb bleibt genau diese eine Notiz übrig.
  await expect(alleEintraege(page)).toHaveCount(1)
  await expect(notizEintraege(page, mitTag)).toHaveCount(1)
  await expect(notizEintraege(page, ohneTag)).toHaveCount(0)
  await expect(page.getByText(`Gefiltert nach Tag: ${tag}`)).toBeVisible()

  await page.getByRole('button', { name: 'Alle anzeigen' }).click()
  await expect(notizEintraege(page, praefix)).toHaveCount(2)
  await expect(page.getByText(`Gefiltert nach Tag: ${tag}`)).toHaveCount(0)
})

test('AK3: Löschen der letzten Notiz mit dem Tag lässt den Filter stehen und zeigt den Hinweis', async ({
  page,
  request,
}) => {
  const praefix = marke('leerer-filter')
  const mitTag = `${praefix}-mit-tag`
  const ohneTag = `${praefix}-ohne-tag`
  const tag = tagMarke('projekt')
  await anlegen(request, mitTag, `Inhalt ${mitTag}`, [tag])
  await anlegen(request, ohneTag, `Inhalt ${ohneTag}`)

  await page.goto('/')
  await tagsVon(notizEintraege(page, mitTag)).filter({ hasText: tag }).click()
  await expect(alleEintraege(page)).toHaveCount(1)

  await notizEintraege(page, mitTag).getByRole('button', { name: 'Löschen' }).click()

  await expect(page.getByText(`Gefiltert nach Tag: ${tag}`)).toBeVisible()
  await expect(page.getByText('Zu diesem Tag gibt es keine Notizen.')).toBeVisible()
  await expect(alleEintraege(page)).toHaveCount(0)

  await page.getByRole('button', { name: 'Alle anzeigen' }).click()
  await expect(notizEintraege(page, ohneTag)).toHaveCount(1)
  await expect(notizEintraege(page, mitTag)).toHaveCount(0)
  await expect(page.getByText(`Gefiltert nach Tag: ${tag}`)).toHaveCount(0)
})

test('AK4: POST normalisiert Tags, GET ?tag=… filtert unabhängig von der Schreibweise', async ({ request }) => {
  const praefix = marke('api')
  const mitTag = `${praefix}-mit-tag`
  const ohneTag = `${praefix}-ohne-tag`
  const tag = tagMarke('arbeit')

  const response = await request.post('/api/notes', {
    data: { title: mitTag, content: `Inhalt ${mitTag}`, tags: [tag.toUpperCase(), tag] },
  })
  expect(response.status()).toBe(201)
  const note = (await response.json()) as Note
  expect(note.tags).toEqual([tag])

  const ohne = await anlegen(request, ohneTag, `Inhalt ${ohneTag}`)
  expect(ohne.tags).toEqual([])

  const gefiltert = await request.get(`/api/notes?tag=${tag.toUpperCase()}`)
  expect(gefiltert.status()).toBe(200)
  const gefundene = (await gefiltert.json()) as Note[]
  expect(gefundene.map((n) => n.id)).toEqual([note.id])
  expect(gefundene[0].tags).toEqual([tag])

  const alle = await request.get('/api/notes')
  expect(alle.status()).toBe(200)
  const alleNotizen = (await alle.json()) as Note[]
  const eigene = alleNotizen.filter((n) => n.title.includes(praefix))
  expect(eigene.map((n) => n.title).sort()).toEqual([mitTag, ohneTag].sort())
  expect(eigene.find((n) => n.title === ohneTag)?.tags).toEqual([])
  expect(eigene.find((n) => n.title === mitTag)?.tags).toEqual([tag])
})

test('AK5: ungültige Tags werden mit 400 abgelehnt und nicht angelegt', async ({ request }) => {
  const praefix = marke('ungueltig')
  const ungueltig: { name: string; tags: string[] }[] = [
    { name: 'Leerzeichen im Tag', tags: ['mit leerzeichen'] },
    { name: 'leerer Tag', tags: [''] },
    { name: 'mehr als 30 Zeichen', tags: ['a'.repeat(31)] },
    { name: 'mehr als 10 Tags', tags: Array.from({ length: 11 }, (_, i) => `qs7tag${i}`) },
  ]

  for (const fall of ungueltig) {
    const titel = `${praefix}-${fall.name}`
    const response = await request.post('/api/notes', {
      data: { title: titel, content: 'darf nicht entstehen', tags: fall.tags },
    })
    expect(response.status(), fall.name).toBe(400)
    const body = (await response.json()) as { error?: string }
    expect(typeof body.error, fall.name).toBe('string')
    expect((body.error ?? '').length, fall.name).toBeGreaterThan(0)
  }

  const alle = (await (await request.get('/api/notes')).json()) as Note[]
  expect(alle.filter((n) => n.title.includes(praefix))).toEqual([])
})

test('Oberfläche: ungültiger Tag zeigt eine Fehlermeldung, die Notiz wird nicht angelegt', async ({ page }) => {
  const titel = marke('ui-ungueltig')

  await page.goto('/')
  await page.getByLabel('Titel').fill(titel)
  await page.getByLabel('Inhalt').fill('darf nicht entstehen')
  await page.getByLabel('Tags').fill('a'.repeat(31))
  await page.getByRole('button', { name: 'Anlegen' }).click()

  await expect(page.getByRole('alert')).toBeVisible()
  await expect(notizEintraege(page, titel)).toHaveCount(0)

  await page.reload()
  await expect(notizEintraege(page, titel)).toHaveCount(0)
})

test('Anlegen bei aktivem Filter hebt den Filter auf, sodass die neue Notiz sichtbar ist', async ({
  page,
  request,
}) => {
  const praefix = marke('anlegen-filter')
  const mitTag = `${praefix}-mit-tag`
  const neu = `${praefix}-neu`
  const tag = tagMarke('thema')
  await anlegen(request, mitTag, `Inhalt ${mitTag}`, [tag])

  await page.goto('/')
  await tagsVon(notizEintraege(page, mitTag)).filter({ hasText: tag }).click()
  await expect(page.getByText(`Gefiltert nach Tag: ${tag}`)).toBeVisible()

  await page.getByLabel('Titel').fill(neu)
  await page.getByLabel('Inhalt').fill(`Inhalt ${neu}`)
  await page.getByRole('button', { name: 'Anlegen' }).click()

  await expect(page.getByText(`Gefiltert nach Tag: ${tag}`)).toHaveCount(0)
  await expect(notizEintraege(page, neu)).toHaveCount(1)
  await expect(notizEintraege(page, praefix)).toHaveCount(2)
})

test('Papierkorb: Wechsel hebt den Filter auf, zeigt keine Tags, Wiederherstellen erhält die Tags', async ({
  page,
  request,
}) => {
  const praefix = marke('papierkorb')
  const titel = `${praefix}-notiz`
  const tag = tagMarke('ablage')
  const note = await anlegen(request, titel, `Inhalt ${titel}`, [tag])

  await page.goto('/')
  await tagsVon(notizEintraege(page, titel)).filter({ hasText: tag }).click()
  await expect(page.getByText(`Gefiltert nach Tag: ${tag}`)).toBeVisible()

  await page.getByRole('button', { name: 'Papierkorb' }).click()
  await expect(page.getByRole('heading', { name: 'Papierkorb', exact: true })).toBeVisible()
  await expect(page.getByText(`Gefiltert nach Tag: ${tag}`)).toHaveCount(0)

  await page.getByRole('button', { name: 'Zurück zu den Notizen' }).click()
  await expect(page.getByText(`Gefiltert nach Tag: ${tag}`)).toHaveCount(0)
  await expect(notizEintraege(page, titel)).toHaveCount(1)

  // Im Papierkorb werden keine Tags angezeigt, die wiederhergestellte Notiz hat sie wieder.
  await notizEintraege(page, titel).getByRole('button', { name: 'Löschen' }).click()
  await expect(notizEintraege(page, titel)).toHaveCount(0)
  await page.getByRole('button', { name: 'Papierkorb' }).click()
  const imPapierkorb = page
    .getByRole('list', { name: 'Gelöschte Notizen' })
    .getByRole('listitem')
    .filter({ hasText: titel })
  await expect(imPapierkorb).toHaveCount(1)
  await expect(imPapierkorb.getByRole('button', { name: tag })).toHaveCount(0)

  const wieder = await request.post(`/api/notes/${note.id}/restore`)
  expect(wieder.status()).toBe(200)
  expect(((await wieder.json()) as Note).tags).toEqual([tag])
})
