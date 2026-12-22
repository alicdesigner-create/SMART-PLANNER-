import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Icon } from './icons'
import { supabase } from './supabase'
import { Calculator, MapSheet, MeasureSheet, formatNumber, hasMeasures, measuresTotal, pageTypes, typeInfo, type PageType } from './PageTypes'

// Cuaderno de páginas: hojas en blanco con título, fecha y cuenta opcional, guardadas en Supabase.
// "type" y "data" quedan listos para tipos de página futuros (medidas de pisos, mapa, calculadora…).
export type NotebookPage = { id: string; title: string; date: string; account: string; type: string; body: string; data: Record<string, unknown>; updatedAt: string }
type PageRow = { id: string; title: string; date: string; account: string; type: string; body: string; data: Record<string, unknown> | null; updated_at: string }

const pad = (value: number) => String(value).padStart(2, '0')
const todayKey = () => { const now = new Date(); return now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate()) }
const toPage = (row: PageRow): NotebookPage => ({ id: row.id, title: row.title, date: row.date, account: row.account, type: row.type, body: row.body, data: row.data || {}, updatedAt: row.updated_at })
const fromPage = (page: NotebookPage) => ({ id: page.id, title: page.title, date: page.date, account: page.account, type: page.type, body: page.body, data: page.data, updated_at: page.updatedAt })
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2))
const isEmpty = (page: NotebookPage) => !page.title.trim() && !page.body.trim() && !page.account.trim() && !page.data.image && !hasMeasures(page.data)
// Más reciente primero: por fecha de la página y, si coincide, por la última edición.
// Marcadas (bandera) primero; luego la más reciente.
const isFlagged = (page: NotebookPage) => page.data.flagged === true
const byRecent = (first: NotebookPage, second: NotebookPage) => Number(isFlagged(second)) - Number(isFlagged(first)) || second.date.localeCompare(first.date) || second.updatedAt.localeCompare(first.updatedAt)
const dateLabel = new Intl.DateTimeFormat('en-US', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
const formatDate = (key: string) => key ? dateLabel.format(new Date(key + 'T12:00:00')).replace(/\./g, '').replace(/^./, letter => letter.toLocaleUpperCase()) : ''

type SaveState = 'idle' | 'saving' | 'saved' | 'error'

export function PagesNotebook({ accounts, userId, requestedId, onRequestHandled }: { accounts: string[]; userId: string; requestedId: string; onRequestHandled: () => void }) {
  const [pages, setPages] = useState<NotebookPage[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [openId, setOpenId] = useState('')
  const [search, setSearch] = useState('')
  const [saveState, setSaveState] = useState<SaveState>('idle')
  const openIdRef = useRef('')
  const dirty = useRef<NotebookPage | null>(null)
  const saveTimer = useRef(0)
  useLayoutEffect(() => { openIdRef.current = openId }, [openId])

  // Carga y mantiene al día las páginas (otro dispositivo cambió algo). La página abierta no se pisa mientras se escribe.
  useEffect(() => {
    let active = true
    let timer = 0
    const load = () => {
      supabase.from('notebook_pages').select('id,title,date,account,type,body,data,updated_at').then(({ data, error }) => {
        if (!active) return
        setLoading(false)
        if (error) { setLoadError('Could not open the notebook. Check your connection and reload the page.'); return }
        setLoadError('')
        const fresh = (data as PageRow[]).map(toPage)
        setPages(current => {
          const open = current.find(page => page.id === openIdRef.current)
          return open ? fresh.filter(page => page.id !== open.id).concat(open) : fresh
        })
      })
    }
    const schedule = () => { window.clearTimeout(timer); timer = window.setTimeout(load, 400) }
    load()
    const channel = supabase.channel('pages-' + userId).on('postgres_changes', { event: '*', schema: 'public', table: 'notebook_pages' }, schedule).subscribe()
    const onVisible = () => { if (document.visibilityState === 'visible') schedule() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', schedule)
    return () => {
      active = false
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', schedule)
      void supabase.removeChannel(channel)
    }
  }, [userId])

  const flush = async () => {
    window.clearTimeout(saveTimer.current)
    const page = dirty.current
    if (!page) return
    dirty.current = null
    setSaveState('saving')
    const { error } = await supabase.from('notebook_pages').upsert(fromPage(page))
    if (error) { dirty.current = dirty.current || page; setSaveState('error') }
    else if (!dirty.current) setSaveState('saved')
  }
  // Guarda al salir de la app o cambiar de pestaña, para no perder lo último escrito.
  useEffect(() => {
    const save = () => { void flush() }
    const onHide = () => { if (document.visibilityState === 'hidden') save() }
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', save)
    return () => { document.removeEventListener('visibilitychange', onHide); window.removeEventListener('pagehide', save); save() }
  }, [])

  const update = (id: string, changes: Partial<NotebookPage>) => {
    setPages(current => current.map(page => {
      if (page.id !== id) return page
      const next = { ...page, ...changes, updatedAt: new Date().toISOString() }
      dirty.current = next
      return next
    }))
    setSaveState('saving')
    window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => { void flush() }, 700)
  }
  const [choosing, setChoosing] = useState(false)
  const createPage = (type: PageType) => {
    setChoosing(false)
    const page: NotebookPage = { id: newId(), title: '', date: todayKey(), account: '', type, body: '', data: {}, updatedAt: new Date().toISOString() }
    setPages(current => [page, ...current])
    setSaveState('idle')
    setOpenId(page.id)
  }
  // La bandera se guarda en data.flagged (sin cambiar la fecha de edición, para no reordenar).
  const toggleFlag = async (page: NotebookPage) => {
    const next = { ...page, data: { ...page.data, flagged: !isFlagged(page) } }
    setPages(current => current.map(item => item.id === page.id ? next : item))
    const { error } = await supabase.from('notebook_pages').update({ data: next.data }).eq('id', page.id)
    if (error) setLoadError('Could not save the flag. Check your connection and reload the page.')
  }
  const confirmRemove = (page: NotebookPage) => { if (isEmpty(page) || window.confirm('Delete the page “' + (page.title || 'Untitled') + '”? This cannot be undone.')) void removePage(page) }
  const removePage = async (page: NotebookPage) => {
    if (dirty.current?.id === page.id) { dirty.current = null; window.clearTimeout(saveTimer.current) }
    setPages(current => current.filter(item => item.id !== page.id))
    setOpenId('')
    const { error } = await supabase.from('notebook_pages').delete().eq('id', page.id)
    if (error) setLoadError('Could not delete the page. Check your connection and reload the page.')
  }
  const closePage = async () => {
    const page = pages.find(item => item.id === openId)
    await flush()
    // Una página que se abrió y se dejó en blanco no se guarda.
    if (page && isEmpty(page)) await removePage(page)
    setOpenId('')
    setSaveState('idle')
  }

  // El buscador general pidió abrir una página: guarda y cierra la que estuviera abierta y pasa a esa.
  useEffect(() => {
    if (!requestedId) return
    onRequestHandled()
    if (requestedId === openId) return
    void closePage().then(() => setOpenId(requestedId))
  }, [requestedId])

  const open = pages.find(page => page.id === openId)
  if (open) return <PageEditor page={open} accounts={accounts} saveState={saveState} onChange={changes => update(open.id, changes)} onBack={() => { void closePage() }}
    onDelete={() => confirmRemove(open)} />

  const query = search.trim().toLowerCase()
  const visible = pages.filter(page => !query || [page.title, page.account, page.body, formatDate(page.date)].some(text => text.toLowerCase().includes(query))).sort(byRecent)
  return <>
    <div className="page-heading"><h1>Notebook</h1><button className="pill-button" onClick={() => setChoosing(value => !value)} aria-expanded={choosing}><Icon name="plus" size={18} />New page</button></div>
    {choosing && <section className="type-chooser" aria-label="Page type">
      <p>What are you going to do?</p>
      <div>{pageTypes.map(item => <button key={item.key} className={'type-option type-' + item.key} onClick={() => createPage(item.key)}><span className="type-icon" aria-hidden="true">{item.mark}</span><span className="type-text"><b>{item.label}</b><small>{item.hint}</small></span><span className="type-go" aria-hidden="true"><Icon name="chevron-right" size={18} /></span></button>)}</div>
    </section>}
    {loadError && <p className="pages-error" role="alert">{loadError}</p>}
    <label className="pages-search"><span className="visually-hidden">Search pages</span><input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search by title, account or text" /></label>
    <section className="pages-list" aria-label="Notebook pages">
      {visible.map(page => <div className={'page-card-wrap' + (isFlagged(page) ? ' flagged' : '')} key={page.id}><button className="page-card" onClick={() => { setSaveState('idle'); setOpenId(page.id) }}>
        <span className="page-card-head"><b><span aria-hidden="true">{typeInfo(page.type).mark} </span>{page.title || 'Untitled'}</b><span>{formatDate(page.date)}</span></span>
        {(page.account || page.type !== 'notes') && <span className="page-card-tags">{page.account && <span className="page-card-account">{page.account}</span>}{page.type === 'measure' && <span className="page-card-total">{formatNumber(measuresTotal(page.data))} ft²</span>}{page.type === 'map' && <span className="page-card-total">Map</span>}</span>}
        {page.body.trim() && <span className="page-card-snippet">{page.body.trim()}</span>}
      </button>
        <div className="page-card-actions">
          <button className={'note-action flag' + (isFlagged(page) ? ' on' : '')} onClick={() => { void toggleFlag(page) }} aria-pressed={isFlagged(page)} aria-label={isFlagged(page) ? 'Remove flag' : 'Flag as important'} title={isFlagged(page) ? 'Remove flag' : 'Flag as important'}><Icon name="flag" size={18} /></button>
          <button className="note-action danger" onClick={() => confirmRemove(page)} aria-label="Delete page" title="Delete page"><Icon name="trash" size={18} /></button>
        </div>
      </div>)}
      {!loading && !visible.length && <div className="empty-notebook">{query ? 'No pages match your search.' : 'You have no pages yet. Tap “New page” to start.'}</div>}
    </section>
  </>
}

function PageEditor({ page, accounts, saveState, onChange, onBack, onDelete }: { page: NotebookPage; accounts: string[]; saveState: SaveState; onChange: (changes: Partial<NotebookPage>) => void; onBack: () => void; onDelete: () => void }) {
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  // La hoja crece con el texto, como una hoja de cuaderno (las líneas siguen al texto).
  useLayoutEffect(() => {
    const element = bodyRef.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = element.scrollHeight + 'px'
  }, [page.body])
  useEffect(() => { if (!page.title && !page.body) titleRef.current?.focus() }, [page.id])
  const [calculator, setCalculator] = useState(false)
  const status = saveState === 'saving' ? 'Saving…' : saveState === 'saved' ? 'Saved' : saveState === 'error' ? 'Could not save' : ''
  return <section className="page-editor">
    <div className="page-editor-bar">
      <button className="text-button page-back" onClick={onBack}><Icon name="chevron-left" size={18} />Notebook</button>
      <span className={'page-status' + (saveState === 'error' ? ' error' : '')} aria-live="polite">{status}</span>
      <button className={'text-button calc-toggle' + (calculator ? ' active' : '')} onClick={() => setCalculator(value => !value)} aria-pressed={calculator}>Calculator</button>
      <button className="note-action danger" onClick={onDelete} aria-label="Delete page" title="Delete page"><Icon name="trash" size={18} /></button>
    </div>
    <article className="paper">
      <input ref={titleRef} className="paper-title" value={page.title} onChange={event => onChange({ title: event.target.value })} placeholder={page.type === 'measure' ? 'Title (e.g. ECU Basecamp, floor 2)' : page.type === 'map' ? 'Title (e.g. Lobby map)' : 'Title (e.g. Meeting with my boss)'} aria-label="Title" />
      <div className="paper-meta">
        <label><span>Date</span><input type="date" value={page.date} onChange={event => onChange({ date: event.target.value || page.date })} /></label>
        <label><span>Account</span><input list="page-accounts" value={page.account} onChange={event => onChange({ account: event.target.value })} placeholder="Optional" autoComplete="off" /></label>
        <datalist id="page-accounts">{accounts.map(account => <option key={account} value={account} />)}</datalist>
      </div>
      {page.type === 'measure' && <MeasureSheet data={page.data} onChange={data => onChange({ data })} heading={{ title: page.title, account: page.account, date: formatDate(page.date) }} />}
      {page.type === 'map' && <MapSheet pageId={page.id} image={typeof page.data.image === 'string' ? page.data.image : ''} onChange={image => onChange({ data: { ...page.data, image } })} />}
      <textarea ref={bodyRef} className={'paper-body' + (page.type === 'notes' ? '' : ' extra')} value={page.body} onChange={event => onChange({ body: event.target.value })} placeholder={page.type === 'notes' ? 'Write your notes here…' : 'Notes…'} aria-label="Notes" spellCheck />
    </article>
    {calculator && <Calculator onClose={() => setCalculator(false)} />}
  </section>
}
