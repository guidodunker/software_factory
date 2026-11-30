import { type FormEvent, useEffect, useState } from 'react'

type Note = { id: string; title: string; content: string; createdAt: string }

function formatDate(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString('de-DE')
}

export function App() {
  const [notes, setNotes] = useState<Note[]>([])
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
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
        body: JSON.stringify({ title, content }),
      })
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null
        setError(body?.error ?? 'Notiz konnte nicht angelegt werden.')
        return
      }
      const note = (await response.json()) as Note
      setNotes((current) => [note, ...current])
      setTitle('')
      setContent('')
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

  return (
    <main>
      <h1>Notizen</h1>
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
        <button type="submit">Anlegen</button>
      </form>
      {error !== null && <p role="alert">{error}</p>}
      {notes.length === 0 ? (
        <p>Noch keine Notizen vorhanden.</p>
      ) : (
        <ul aria-label="Notizen">
          {notes.map((note) => (
            <li key={note.id}>
              <h2>{note.title}</h2>
              {note.content !== '' && <p>{note.content}</p>}
              <p>
                <time dateTime={note.createdAt}>{formatDate(note.createdAt)}</time>
              </p>
              <button type="button" onClick={() => void handleDelete(note.id)}>
                Löschen
              </button>
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}
