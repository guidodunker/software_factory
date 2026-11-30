import { type FormEvent, useEffect, useState } from 'react'

type Note = { id: string; title: string; content: string; createdAt: string; tags: string[] }
type DeletedNote = Note & { deletedAt: string }

type View = 'notes' | 'trash'

function formatDate(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString('de-DE')
}

/** Leerzeichen und Kommas trennen Tags. */
function parseTags(input: string): string[] {
  return input.split(/[\s,]+/).filter((tag) => tag.length > 0)
}

function notesUrl(tag: string | null): string {
  return tag === null ? '/api/notes' : `/api/notes?tag=${encodeURIComponent(tag)}`
}

/**
 * Die Notizliste in Anzeigereihenfolge: genau die Reihenfolge aus GET /api/notes,
 * also die zuletzt angelegte Notiz zuerst. Die Liste wird hier nicht umsortiert.
 */
export function NoteList({
  notes,
  onFilterTag,
  onDelete,
}: {
  notes: Note[]
  onFilterTag: (tag: string) => void
  onDelete: (id: string) => void
}) {
  return (
    <ul aria-label="Notizen">
      {notes.map((note) => (
        <li key={note.id}>
          <h2>{note.title}</h2>
          {note.content !== '' && <p>{note.content}</p>}
          {note.tags.length > 0 && (
            <p>
              {note.tags.map((tag) => (
                <button key={tag} type="button" onClick={() => onFilterTag(tag)}>
                  {tag}
                </button>
              ))}
            </p>
          )}
          <p>
            <time dateTime={note.createdAt}>{formatDate(note.createdAt)}</time>
          </p>
          <button type="button" onClick={() => onDelete(note.id)}>
            Löschen
          </button>
        </li>
      ))}
    </ul>
  )
}

export function App() {
  const [notes, setNotes] = useState<Note[]>([])
  const [trash, setTrash] = useState<DeletedNote[]>([])
  const [view, setView] = useState<View>('notes')
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [tagsInput, setTagsInput] = useState('')
  const [activeTag, setActiveTag] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void (async () => {
      try {
        const response = await fetch('/api/notes')
        if (!response.ok) throw new Error('Notizen konnten nicht geladen werden.')
        setNotes((await response.json()) as Note[])
      } catch {
        setError('Notizen konnten nicht geladen werden.')
      }
    })()
  }, [])

  async function loadNotes(tag: string | null = null): Promise<void> {
    const response = await fetch(notesUrl(tag))
    if (!response.ok) throw new Error('Notizen konnten nicht geladen werden.')
    setNotes((await response.json()) as Note[])
  }

  /** Filtert die Liste auf einen Tag. Gesetzt wird der Filter nur durch Klick auf einen Tag. */
  async function filterByTag(tag: string): Promise<void> {
    setError(null)
    try {
      await loadNotes(tag)
      setActiveTag(tag)
    } catch {
      setError('Notizen konnten nicht geladen werden.')
    }
  }

  async function showAll(): Promise<void> {
    setError(null)
    try {
      await loadNotes(null)
      setActiveTag(null)
    } catch {
      setError('Notizen konnten nicht geladen werden.')
    }
  }

  async function loadTrash(): Promise<void> {
    const response = await fetch('/api/notes/trash')
    if (!response.ok) throw new Error('Papierkorb konnte nicht geladen werden.')
    setTrash((await response.json()) as DeletedNote[])
  }

  async function showTrash(): Promise<void> {
    setError(null)
    try {
      await loadTrash()
      // Der Papierkorb kennt keinen Filter.
      setActiveTag(null)
      setView('trash')
    } catch {
      setError('Papierkorb konnte nicht geladen werden.')
    }
  }

  async function showNotes(): Promise<void> {
    setError(null)
    try {
      await loadNotes(null)
      setActiveTag(null)
    } catch {
      setError('Notizen konnten nicht geladen werden.')
    }
    setView('notes')
  }

  async function handleSubmit(event: FormEvent): Promise<void> {
    event.preventDefault()
    setError(null)
    if (title.trim().length === 0) {
      setError('Titel darf nicht leer sein.')
      return
    }
    try {
      const response = await fetch('/api/notes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title, content, tags: parseTags(tagsInput) }),
      })
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null
        setError(body?.error ?? 'Notiz konnte nicht angelegt werden.')
        return
      }
      const note = (await response.json()) as Note
      // Ein aktiver Filter wird aufgehoben, damit die neue Notiz in jedem Fall sichtbar ist.
      if (activeTag === null) {
        setNotes((current) => [note, ...current])
      } else {
        setActiveTag(null)
        await loadNotes(null)
      }
      setTitle('')
      setContent('')
      setTagsInput('')
    } catch {
      setError('Notiz konnte nicht angelegt werden.')
    }
  }

  async function handleDelete(id: string): Promise<void> {
    setError(null)
    try {
      const response = await fetch(`/api/notes/${encodeURIComponent(id)}`, { method: 'DELETE' })
      if (!response.ok) {
        setError('Notiz konnte nicht gelöscht werden.')
        return
      }
      setNotes((current) => current.filter((note) => note.id !== id))
    } catch {
      setError('Notiz konnte nicht gelöscht werden.')
    }
  }

  async function handleRestore(id: string): Promise<void> {
    setError(null)
    try {
      const response = await fetch(`/api/notes/${encodeURIComponent(id)}/restore`, { method: 'POST' })
      if (!response.ok) {
        setError('Notiz konnte nicht wiederhergestellt werden.')
        return
      }
      setTrash((current) => current.filter((note) => note.id !== id))
      await loadNotes()
    } catch {
      setError('Notiz konnte nicht wiederhergestellt werden.')
    }
  }

  return (
    <main>
      <h1>Notizen</h1>
      <nav aria-label="Ansicht">
        {view === 'notes' ? (
          <button type="button" onClick={() => void showTrash()}>
            Papierkorb
          </button>
        ) : (
          <button type="button" onClick={() => void showNotes()}>
            Zurück zu den Notizen
          </button>
        )}
      </nav>
      {view === 'notes' && (
        <form onSubmit={handleSubmit} aria-label="Notiz anlegen">
          <p>
            <label htmlFor="title">Titel</label>
            <br />
            <input
              id="title"
              name="title"
              value={title}
              maxLength={200}
              onChange={(event) => setTitle(event.target.value)}
            />
          </p>
          <p>
            <label htmlFor="content">Inhalt</label>
            <br />
            <textarea
              id="content"
              name="content"
              value={content}
              maxLength={10000}
              rows={4}
              onChange={(event) => setContent(event.target.value)}
            />
          </p>
          <p>
            <label htmlFor="tags">Tags</label>
            <br />
            <input
              id="tags"
              name="tags"
              value={tagsInput}
              onChange={(event) => setTagsInput(event.target.value)}
            />
          </p>
          <button type="submit">Anlegen</button>
        </form>
      )}
      {error !== null && <p role="alert">{error}</p>}
      {view === 'notes' ? (
        <>
          {activeTag !== null && (
            <p>
              Gefiltert nach Tag: <strong>{activeTag}</strong>{' '}
              <button type="button" onClick={() => void showAll()}>
                Alle anzeigen
              </button>
            </p>
          )}
          {notes.length === 0 ? (
            activeTag === null ? (
              <p>Noch keine Notizen vorhanden.</p>
            ) : (
              <p>Zu diesem Tag gibt es keine Notizen.</p>
            )
          ) : (
            <NoteList
              notes={notes}
              onFilterTag={(tag) => void filterByTag(tag)}
              onDelete={(id) => void handleDelete(id)}
            />
          )}
        </>
      ) : (
        <section aria-label="Papierkorb">
          <h2>Papierkorb</h2>
          {trash.length === 0 ? (
            <p>Der Papierkorb ist leer.</p>
          ) : (
            <ul aria-label="Gelöschte Notizen">
              {trash.map((note) => (
                <li key={note.id}>
                  <h3>{note.title}</h3>
                  {note.content !== '' && <p>{note.content}</p>}
                  <p>
                    Gelöscht am <time dateTime={note.deletedAt}>{formatDate(note.deletedAt)}</time>
                  </p>
                  <button type="button" onClick={() => void handleRestore(note.id)}>
                    Wiederherstellen
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </main>
  )
}
