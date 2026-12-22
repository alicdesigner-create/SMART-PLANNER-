import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Icon } from './icons'
import { supabase } from './supabase'
import { isBillingStar, upcomingBillingStars } from './billing'
import { typeInfo } from './PageTypes'
import type { Note, Task } from './data'

// Buscador general (lupa): tareas del calendario, notas y páginas del cuaderno en una sola lista.
type PageHit = { id: string; title: string; date: string; account: string; type: string; body: string; areas: unknown; custom: unknown }
type SearchProps = {
  tasks: Task[]
  notes: Note[]
  today: string
  formatTime: (time: string) => string
  noteLabel: (note: Note) => string
  onClose: () => void
  onTask: (task: Task) => void
  onNote: (note: Note) => void
  onPage: (id: string) => void
}

const MAX_RESULTS = 40
// Sin acentos ni mayúsculas, conservando el largo para poder resaltar sobre el texto original.
const fold = (text: string) => Array.from(text, letter => {
  const plain = letter.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  return plain.length === letter.length ? plain : letter
}).join('')
const dateFormat = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
const longFormat = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
const formatWith = (format: Intl.DateTimeFormat, key: string) => key ? format.format(new Date(key + 'T12:00:00')) : ''
// Nombres de áreas y tipos de piso escritos en una página de medidas.
const measureNames = (page: PageHit) => {
  const areas = page.areas && typeof page.areas === 'object' ? Object.values(page.areas) : []
  const custom = Array.isArray(page.custom) ? page.custom.map((item: { name?: unknown }) => item?.name) : []
  return areas.concat(custom).filter((item): item is string => typeof item === 'string')
}

function Highlight({ text, words }: { text: string; words: string[] }) {
  const folded = fold(text)
  const marked = new Array<boolean>(text.length).fill(false)
  for (const word of words) {
    for (let at = folded.indexOf(word); at >= 0; at = folded.indexOf(word, at + word.length)) marked.fill(true, at, at + word.length)
  }
  const parts: { text: string; hit: boolean }[] = []
  for (let index = 0; index < text.length; index++) {
    const last = parts[parts.length - 1]
    if (last && last.hit === marked[index]) last.text += text[index]
    else parts.push({ text: text[index], hit: marked[index] })
  }
  return <>{parts.map((part, index) => part.hit ? <mark key={index}>{part.text}</mark> : part.text)}</>
}
// Parte del texto de la página alrededor de la primera coincidencia.
function snippet(body: string, words: string[]) {
  const text = body.replace(/\s+/g, ' ').trim()
  const folded = fold(text)
  const hits = words.map(word => folded.indexOf(word)).filter(at => at >= 0)
  const start = hits.length ? Math.max(0, Math.min(...hits) - 30) : 0
  return (start ? '…' : '') + text.slice(start, start + 120) + (text.length > start + 120 ? '…' : '')
}

export function SearchPanel({ tasks, notes, today, formatTime, noteLabel, onClose, onTask, onNote, onPage }: SearchProps) {
  const [query, setQuery] = useState('')
  const [pages, setPages] = useState<PageHit[]>([])
  const [pagesState, setPagesState] = useState<'loading' | 'ready' | 'error'>('loading')
  // Las páginas se piden al abrir la lupa, sin las imágenes de los mapas (pesan mucho y no se buscan).
  useEffect(() => {
    let active = true
    supabase.from('notebook_pages').select('id,title,date,account,type,body,areas:data->areas,custom:data->custom').then(({ data, error }) => {
      if (!active) return
      if (error) { setPagesState('error'); return }
      setPages(data as unknown as PageHit[])
      setPagesState('ready')
    })
    return () => { active = false }
  }, [])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const words = useMemo(() => fold(query.normalize('NFC')).split(/\s+/).filter(Boolean), [query])
  const results = useMemo(() => {
    if (!words.length) return { tasks: [], notes: [], pages: [] }
    // Todas las palabras deben aparecer, en cualquier orden y en cualquiera de los campos.
    const matches = (...fields: string[]) => { const text = fold(fields.join('\n')); return words.every(word => text.includes(word)) }
    const kindLabel = (task: Task) => task.account || (task.group === 'office' ? 'KG Work' : task.group === 'personal' ? 'Personal' : '')
    return {
      // Primero lo que viene (lo más cercano arriba) y después lo pasado (lo más reciente arriba).
      tasks: tasks.concat(upcomingBillingStars(today)).filter(task => matches(task.title, kindLabel(task), formatWith(longFormat, task.date))).sort((first, second) => {
        const past = Number(first.date < today) - Number(second.date < today)
        const order = first.date.localeCompare(second.date) || first.time.localeCompare(second.time)
        return past || (first.date < today ? -order : order)
      }),
      notes: notes.filter(note => matches(note.title, noteLabel(note))).sort((first, second) => Number(Boolean(first.done)) - Number(Boolean(second.done))),
      pages: pages.filter(page => matches(page.title, page.account, page.body, formatWith(longFormat, page.date), ...measureNames(page))).sort((first, second) => second.date.localeCompare(first.date)),
    }
  }, [words, tasks, notes, pages, today, noteLabel])
  const total = results.tasks.length + results.notes.length + results.pages.length
  const more = (count: number) => count > MAX_RESULTS && <p className="search-more">Showing {MAX_RESULTS} of {count}. Add another word to narrow it down.</p>
  // Enter abre el primer resultado.
  const openFirst = (event: FormEvent) => {
    event.preventDefault()
    if (results.tasks.length) onTask(results.tasks[0])
    else if (results.notes.length) onNote(results.notes[0])
    else if (results.pages.length) onPage(results.pages[0].id)
  }

  return <div className="modal-backdrop search-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <section className="search-panel" role="dialog" aria-modal="true" aria-label="Search">
      <form className="search-bar" role="search" onSubmit={openFirst}>
        <Icon name="search" size={20} />
        <input autoFocus type="search" enterKeyHint="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search tasks, notes and pages" aria-label="Search tasks, notes and pages" autoComplete="off" autoCorrect="off" spellCheck={false} />
        <button type="button" className="text-button" onClick={onClose}>Cancel</button>
      </form>
      <div className="search-results">
        {pagesState === 'error' && <p className="search-message error" role="alert">Could not search the Notebook pages. Check your connection and try again.</p>}
        {!words.length ? <p className="search-message">Type a word, an account or a date (for example “Dec 24”).</p>
          : !total && pagesState !== 'error' && <p className="search-message" role="status">{pagesState === 'loading' ? 'Searching…' : 'Nothing found for “' + query.trim() + '”.'}</p>}
        {results.tasks.length > 0 && <section aria-label="Calendar"><h2>Calendar <span>{results.tasks.length}</span></h2>
          {results.tasks.slice(0, MAX_RESULTS).map(task => <button key={task.id} className={'search-result' + (task.done ? ' done' : '')} onClick={() => onTask(task)}>
            <i className={'dot ' + (task.time ? task.group : 'star')} aria-hidden="true" />
            <span className="search-text"><b><Highlight text={task.title} words={words} /></b>
              <small>{formatWith(dateFormat, task.date)} · {formatTime(task.time)}{task.account && <> · <Highlight text={task.account} words={words} /></>}{isBillingStar(task) && ' · Monthly'}{task.done && ' · Done'}</small></span>
            <Icon name="chevron-right" size={16} />
          </button>)}{more(results.tasks.length)}</section>}
        {results.notes.length > 0 && <section aria-label="Notes"><h2>Notes <span>{results.notes.length}</span></h2>
          {results.notes.slice(0, MAX_RESULTS).map(note => <button key={note.id} className={'search-result' + (note.done ? ' done' : '')} onClick={() => onNote(note)}>
            <i className={'dot ' + note.group} aria-hidden="true" />
            <span className="search-text"><b><Highlight text={note.title} words={words} /></b><small><Highlight text={noteLabel(note)} words={words} />{note.done && ' · Done'}</small></span>
            <Icon name="chevron-right" size={16} />
          </button>)}{more(results.notes.length)}</section>}
        {results.pages.length > 0 && <section aria-label="Notebook"><h2>Notebook <span>{results.pages.length}</span></h2>
          {results.pages.slice(0, MAX_RESULTS).map(page => <button key={page.id} className="search-result" onClick={() => onPage(page.id)}>
            <span className="search-mark" aria-hidden="true">{typeInfo(page.type).mark}</span>
            <span className="search-text"><b><Highlight text={page.title || 'Untitled'} words={words} /></b>
              <small>{formatWith(dateFormat, page.date)}{page.account && <> · <Highlight text={page.account} words={words} /></>}</small>
              {page.body.trim() && <small className="search-snippet"><Highlight text={snippet(page.body, words)} words={words} /></small>}</span>
            <Icon name="chevron-right" size={16} />
          </button>)}{more(results.pages.length)}</section>}
      </div>
    </section>
  </div>
}
