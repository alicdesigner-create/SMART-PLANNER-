import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import { Icon } from './icons'
import { supabase, supabaseConfigured } from './supabase'
import { billingStarsFor, isBillingStar } from './billing'
import { addAccountRow, loadAll, syncNotes, syncTasks, type Group, type Note, type Task } from './data'
import { PagesNotebook } from './Pages'
import { SearchPanel } from './Search'
import './App.css'

type WheelColumnProps = { label: string; values: string[]; value: string; onChange: (next: string) => void }

const pad = (value: number) => String(value).padStart(2, '0')
const dateKey = (date: Date) => date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())
const today = dateKey(new Date())
const monthToken = (date: Date) => dateKey(new Date(date.getFullYear(), date.getMonth(), 1))
function datesInMonth(month: Date): (Date | null)[] {
  const first = new Date(month.getFullYear(), month.getMonth(), 1)
  const offset = (first.getDay() + 6) % 7
  const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
  const cells = Math.ceil((offset + count) / 7) * 7
  return Array.from({ length: cells }, (_, index) => {
    const day = index - offset + 1
    return day < 1 || day > count ? null : new Date(month.getFullYear(), month.getMonth(), day)
  })
}
// Cuentas que siempre aparecen como opción, aunque aún no haya datos.
const baseAccounts = ['KG General Work', 'Personal']
// Interruptor del asistente: ponlo en true cuando esté conectado a la IA.
const ASSISTANT_ENABLED = false
function timeParts(value: string) {
  const parts = value.split(':')
  const h24 = Number(parts[0] || 9), minute = parts[1] || '00'
  return { hour: String(h24 % 12 || 12), minute, period: h24 >= 12 ? 'PM' : 'AM' }
}
function makeTime(hour: string, minute: string, period: string) {
  const h12 = Number(hour) % 12
  const h24 = h12 + (period === 'PM' ? 12 : 0)
  return pad(h24) + ':' + minute
}
// Hora vacía ('') = evento de todo el día: se muestra con estrella y va primero en el día.
const ALL_DAY_MARK = '⭐'
function formatTime(value: string) {
  if (!value) return ALL_DAY_MARK
  const parts = timeParts(value)
  return parts.hour + ':' + parts.minute + ' ' + parts.period
}
const WHEEL_ROW = 36
const WHEEL_VISIBLE = 5
function WheelColumn({ label, values, value, onChange }: WheelColumnProps) {
  const scroller = useRef<HTMLDivElement>(null)
  const index = Math.max(0, values.indexOf(value))
  const [scrollTop, setScrollTop] = useState(index * WHEEL_ROW)
  const valueRef = useRef(value)
  useLayoutEffect(() => { valueRef.current = value }, [value])
  const userScrolling = useRef(false)
  const settleTimer = useRef(0)
  const drag = useRef<{ y: number; top: number; moved: boolean } | null>(null)
  const clampIndex = (next: number) => Math.max(0, Math.min(values.length - 1, next))

  // Sincroniza la rueda cuando el valor cambia desde fuera (no mientras el usuario la mueve).
  useLayoutEffect(() => {
    const element = scroller.current
    if (!element || userScrolling.current) return
    const target = index * WHEEL_ROW
    if (Math.abs(element.scrollTop - target) > 1) element.scrollTop = target
    setScrollTop(target)
  }, [index])
  useEffect(() => () => window.clearTimeout(settleTimer.current), [])

  const emit = (nextIndex: number) => {
    const next = values[clampIndex(nextIndex)]
    if (next !== undefined && next !== valueRef.current) onChange(next)
  }
  const selectIndex = (nextIndex: number) => {
    const target = clampIndex(nextIndex)
    scroller.current?.scrollTo({ top: target * WHEEL_ROW, behavior: 'smooth' })
    emit(target)
  }
  const onScroll = () => {
    const element = scroller.current
    if (!element) return
    setScrollTop(element.scrollTop)
    userScrolling.current = true
    emit(Math.round(element.scrollTop / WHEEL_ROW))
    window.clearTimeout(settleTimer.current)
    settleTimer.current = window.setTimeout(() => { userScrolling.current = false }, 120)
  }
  // Arrastre con mouse (el touch y la rueda del mouse usan el scroll nativo con snap).
  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'mouse' || event.button !== 0 || !scroller.current) return
    drag.current = { y: event.clientY, top: scroller.current.scrollTop, moved: false }
  }
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const state = drag.current, element = scroller.current
    if (!state || !element) return
    const delta = event.clientY - state.y
    if (!state.moved && Math.abs(delta) > 3) {
      state.moved = true
      element.classList.add('dragging')
      element.setPointerCapture(event.pointerId)
    }
    if (state.moved) element.scrollTop = state.top - delta
  }
  const onPointerUp = () => {
    const state = drag.current, element = scroller.current
    drag.current = null
    if (!state?.moved || !element) return
    element.classList.remove('dragging')
    selectIndex(Math.round(element.scrollTop / WHEEL_ROW))
    const block = (event: Event) => { event.stopPropagation(); event.preventDefault() }
    element.addEventListener('click', block, { capture: true, once: true })
    window.setTimeout(() => element.removeEventListener('click', block, { capture: true }), 0)
  }
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const moves: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, PageDown: 3, PageUp: -3 }
    if (event.key in moves) selectIndex(index + moves[event.key])
    else if (event.key === 'Home') selectIndex(0)
    else if (event.key === 'End') selectIndex(values.length - 1)
    else return
    event.preventDefault()
  }

  return <div className="wheel-column">
    <div className="wheel-window" ref={scroller} onScroll={onScroll} onKeyDown={onKeyDown}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
      role="listbox" aria-label={label} tabIndex={0}>
      <div className="wheel-spacer" aria-hidden="true" />
      {values.map((option, optionIndex) => {
        const distance = (optionIndex * WHEEL_ROW - scrollTop) / WHEEL_ROW
        const far = Math.min(Math.abs(distance), 2.5)
        return <button type="button" tabIndex={-1} role="option" aria-selected={option === value} key={option}
          className={'wheel-option' + (option === value ? ' chosen' : '')}
          style={{ opacity: 1 - far * 0.3, transform: 'rotateX(' + (-distance * 18).toFixed(1) + 'deg)' }}
          onClick={() => selectIndex(optionIndex)}>{option}</button>
      })}
      <div className="wheel-spacer" aria-hidden="true" />
    </div>
  </div>
}
function TimeWheelPicker({ value, onChange, label = 'Time' }: { value: string; onChange: (next: string) => void; label?: string }) {
  const parts = timeParts(value)
  const minute = pad(Math.floor(Number(parts.minute) / 5) * 5)
  const hours = Array.from({ length: 12 }, (_, index) => String(index + 1))
  const minutes = Array.from({ length: 12 }, (_, index) => pad(index * 5))
  const update = (hour: string, nextMinute: string, period: string) => onChange(makeTime(hour, nextMinute, period))
  return <div className="time-picker" role="group" aria-label={label} style={{ '--wheel-row': WHEEL_ROW + 'px', '--wheel-rows': WHEEL_VISIBLE } as React.CSSProperties}>
    <span className="wheel-band" aria-hidden="true" />
    <WheelColumn label="Hour" values={hours} value={parts.hour} onChange={hour => update(hour, minute, parts.period)} />
    <WheelColumn label="Minutes" values={minutes} value={minute} onChange={next => update(parts.hour, next, parts.period)} />
    <WheelColumn label="AM / PM" values={['AM', 'PM']} value={parts.period} onChange={period => update(parts.hour, minute, period)} />
  </div>
}
function ConflictNote({ conflicts, time }: { conflicts: Task[]; time: string }) {
  return <div aria-live="polite">{conflicts.length > 0 && <p className="conflict-note" role="status"><Icon name="alert" size={18} /><span>This appointment conflicts with {conflicts.map((task, index) => <span key={task.id}>{index > 0 && (index === conflicts.length - 1 ? ' and ' : ', ')}<b>“{task.title}”</b></span>)} at {formatTime(time)}.</span></p>}</div>
}
function timeText(value: string) { return value ? formatTime(value) : 'All day' }
function TimeField({ value, onChange, conflicts = [] }: { value: string; onChange: (next: string) => void; conflicts?: Task[] }) {
  return <div className="form-row time-row">
    <div className="row-head"><span className="field-label">Time</span><span className="row-value">{formatTime(value)}</span></div>
    <TimeWheelPicker value={value} onChange={onChange} />
    <ConflictNote conflicts={conflicts} time={value} />
  </div>
}
const groupOptions: [Group, string][] = [['account', 'Account'], ['office', 'KG Work'], ['personal', 'Personal']]
function Segmented<T extends string>({ label, value, options, onChange, className = '' }: { label: string; value: T; options: [T, React.ReactNode][]; onChange: (next: T) => void; className?: string }) {
  return <div className={'segmented ' + className} role="radiogroup" aria-label={label}>
    {options.map(([key, text]) => <button type="button" role="radio" aria-checked={value === key} key={key} className={'opt-' + key + (value === key ? ' active' : '')} onClick={() => onChange(key)}>{text}</button>)}
  </div>
}
// Tipo con cuarta opción ⭐ = evento de todo el día: sin hora ni cuenta (se guarda con hora vacía).
type EntryType = Group | 'star'
const typeOptions: [EntryType, React.ReactNode][] = [...groupOptions, ['star', <span key="star" aria-label="All day" title="All-day event (no time)">{ALL_DAY_MARK}</span>]]
function GroupField({ value, onChange, time, onTimeChange }: { value: Group; onChange: (next: Group) => void; time: string; onTimeChange: (next: string) => void }) {
  const pick = (next: EntryType) => {
    if (next === 'star') { onChange('personal'); onTimeChange('') }
    else { onChange(next); if (!time) onTimeChange('09:00') }
  }
  return <div className="form-row"><span className="field-label">Type</span><Segmented label="Type" className="type-switch" value={time ? value : 'star'} options={typeOptions} onChange={pick} /></div>
}
function AccountPicker({ id, label, value, onChange, accounts, onAdd, required = false }: { id: string; label: string; value: string; onChange: (value: string) => void; accounts: string[]; onAdd: () => void; required?: boolean }) {
  const exists = accounts.some(account => account.toLowerCase() === value.trim().toLowerCase())
  return <div className="form-row account-picker"><label className="field-label" htmlFor={id}>{label}</label><input id={id} list={id + '-options'} value={value} onChange={event => onChange(event.target.value)} placeholder="Type or search a building" required={required} autoComplete="off" /><datalist id={id + '-options'}>{accounts.map(account => <option key={account} value={account} />)}</datalist>{value.trim() && !exists && <button type="button" className="text-button add-account-link" onClick={onAdd}><Icon name="plus" size={16} />Add building</button>}</div>
}
const longDate = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
const monthName = new Intl.DateTimeFormat('en-US', { month: 'long' })
const weekdayShort = new Intl.DateTimeFormat('en-US', { weekday: 'short' })
const weekdayLong = new Intl.DateTimeFormat('en-US', { weekday: 'long' })
const capitalize = (text: string) => text.replace(/^./, letter => letter.toLocaleUpperCase())
function Planner({ session }: { session: Session }) {
  const [month, setMonth] = useState(new Date(new Date().getFullYear(), new Date().getMonth(), 1))
  const [monthStart] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth() - 2, 1))
  const [selected, setSelected] = useState(today)
  const [tasks, setTasks] = useState<Task[]>([])
  const [notes, setNotes] = useState<Note[]>([])
  // En el teléfono, la hoja de edición sube por encima del teclado (si no, el teclado la tapa).
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    const sync = () => document.documentElement.style.setProperty('--keyboard', Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) + 'px')
    viewport.addEventListener('resize', sync)
    viewport.addEventListener('scroll', sync)
    sync()
    return () => { viewport.removeEventListener('resize', sync); viewport.removeEventListener('scroll', sync) }
  }, [])
  const [accounts, setAccounts] = useState<string[]>(baseAccounts)
  const [loading, setLoading] = useState(true)
  const [syncError, setSyncError] = useState('')
  // Guardados en curso: mientras haya alguno, una recarga no debe pisar el cambio optimista.
  const pendingSaves = useRef(0)
  // Carga los datos al iniciar sesión y los mantiene al día: avisos en vivo de Supabase (otro dispositivo
  // cambió algo) y recarga al volver a la app o recuperar la conexión (el teléfono corta el tiempo real en segundo plano).
  useEffect(() => {
    let active = true
    let sequence = 0
    let timer = 0
    const load = (first: boolean) => {
      const mine = ++sequence
      loadAll().then(data => {
        if (!active || mine !== sequence || (!first && pendingSaves.current > 0)) return
        setTasks(data.tasks); setNotes(data.notes)
        setAccounts(Array.from(new Set(baseAccounts.concat(data.accounts))))
        setSyncError(current => current.startsWith('Could not load') ? '' : current)
      }).catch(() => { if (active) setSyncError('Could not load your data. Check your connection and reload the page.') })
        .finally(() => { if (active && first) setLoading(false) })
    }
    const schedule = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => { if (pendingSaves.current > 0) schedule(); else load(false) }, 400)
    }
    load(true)
    const channel = supabase.channel('planner-' + session.user.id)
    for (const table of ['tasks', 'notes', 'accounts']) channel.on('postgres_changes', { event: '*', schema: 'public', table }, schedule)
    channel.subscribe()
    const onVisible = () => { if (document.visibilityState === 'visible') schedule() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', schedule)
    window.addEventListener('focus', schedule)
    return () => {
      active = false
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', schedule)
      window.removeEventListener('focus', schedule)
      void supabase.removeChannel(channel)
    }
  }, [session.user.id])
  // Si se publica una versión nueva, la app se recarga sola (en un momento seguro: sin formularios abiertos ni guardados en curso).
  useEffect(() => {
    const current = document.querySelector('script[type="module"][src*="/assets/"]')?.getAttribute('src')
    if (!current) return
    let busy = false
    const check = async () => {
      if (busy || document.visibilityState !== 'visible') return
      busy = true
      try {
        const html = await (await fetch('/', { cache: 'no-store' })).text()
        const next = html.match(/<script[^>]*type="module"[^>]*src="([^"]+)"/)?.[1]
        const typing = document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement
        if (next && next !== current && !document.querySelector('.modal-backdrop, .action-backdrop') && !typing && pendingSaves.current === 0) window.location.reload()
      } catch { /* sin conexión: se intentará más tarde */ } finally { busy = false }
    }
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    const interval = window.setInterval(check, 5 * 60 * 1000)
    void check()
    return () => { document.removeEventListener('visibilitychange', check); window.removeEventListener('focus', check); window.clearInterval(interval) }
  }, [])
  const reportSync = (promise: Promise<unknown>) => {
    pendingSaves.current++
    return promise.catch(() => setSyncError('Could not save the last change. Check your connection and reload the page.')).finally(() => { pendingSaves.current-- })
  }
  const [view, setView] = useState<'calendar' | 'notebook' | 'pages'>('calendar')
  const [searchOpen, setSearchOpen] = useState(false)
  const [requestedPage, setRequestedPage] = useState('')
  const [foundNote, setFoundNote] = useState('')
  // Día o nota al que lleva un resultado del buscador cuando además hay que cambiar de pestaña.
  const calendarTarget = useRef('')
  const skipPendingScroll = useRef(false)
  const [assistantOpen, setAssistantOpen] = useState(false)
  const [modal, setModal] = useState<'day' | 'task' | 'note' | 'schedule' | 'move' | null>(null)
  const [editId, setEditId] = useState('')
  const [backToDay, setBackToDay] = useState(false)
  const [actionTask, setActionTask] = useState<Task | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [moveId, setMoveId] = useState('')
  const [moveDate, setMoveDate] = useState('')
  const actionOpenedAt = useRef(0)
  const pressTimer = useRef(0)
  const pressOrigin = useRef<{ x: number; y: number } | null>(null)
  const longPressed = useRef(false)
  const [dayAdding, setDayAdding] = useState(false)
  const [dayTitle, setDayTitle] = useState('')
  const [dayTime, setDayTime] = useState('09:00')
  const [dayGroup, setDayGroup] = useState<Group>('account')
  const [dayAccount, setDayAccount] = useState('')
  const [title, setTitle] = useState('')
  const [time, setTime] = useState('09:00')
  const [group, setGroup] = useState<Group>('account')
  const [account, setAccount] = useState('')
  const [scheduleDate, setScheduleDate] = useState(selected)
  const [scheduleTime, setScheduleTime] = useState('09:00')
  const [schedulingNoteId, setSchedulingNoteId] = useState('')
  const [followUp, setFollowUp] = useState(false)
  const calendarScrollRef = useRef<HTMLDivElement>(null)
  const monthSectionsRef = useRef<Record<string, HTMLElement | null>>({})

  const [chatInput, setChatInput] = useState('')
  const [chatMessages, setChatMessages] = useState<{ role: 'assistant' | 'user'; text: string }[]>([{ role: 'assistant', text: 'Hi. You will be able to ask me to add, move or find a task.' }])

  const monthLabel = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' }).format(month).replace(/^./, letter => letter.toLocaleUpperCase())
  const selectedDate = new Date(selected + 'T12:00:00')
  const chosenLabel = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric' }).format(selectedDate).replace(/^./, letter => letter.toLocaleUpperCase())
  const monthSequence = useMemo(() => Array.from({ length: 27 }, (_, index) => new Date(monthStart.getFullYear(), monthStart.getMonth() + index, 1)), [monthStart])
  const scrollToMonth = (targetMonth: Date) => {
    const container = calendarScrollRef.current
    const section = monthSectionsRef.current[monthToken(targetMonth)]
    if (!container || !section) return
    const offset = section.getBoundingClientRect().top - container.getBoundingClientRect().top
    container.scrollTo({ top: container.scrollTop + offset, behavior: 'smooth' })
  }
  // Centra un día en pantalla, sin pasar del inicio de su mes (para que el encabezado no cambie de mes).
  const scrollToDay = (key: string) => {
    const container = calendarScrollRef.current
    const target = new Date(key + 'T12:00:00')
    const section = monthSectionsRef.current[monthToken(new Date(target.getFullYear(), target.getMonth(), 1))]
    const cell = section?.querySelector<HTMLElement>(`[data-date="${key}"]`)
    if (!container || !section || !cell) { scrollToMonth(new Date(target.getFullYear(), target.getMonth(), 1)); return }
    const box = container.getBoundingClientRect()
    const cellBox = cell.getBoundingClientRect()
    const centerOffset = cellBox.top + cellBox.height / 2 - (box.top + container.clientHeight / 2)
    const sectionOffset = section.getBoundingClientRect().top - box.top
    container.scrollTo({ top: container.scrollTop + Math.max(centerOffset, sectionOffset), behavior: 'smooth' })
  }
  const handleCalendarScroll = () => {
    const container = calendarScrollRef.current
    if (!container) return
    const edge = container.getBoundingClientRect().top + 80
    const sections = monthSequence.map(item => monthSectionsRef.current[monthToken(item)]).filter((item): item is HTMLElement => Boolean(item))
    const active = [...sections].reverse().find(section => section.getBoundingClientRect().top <= edge) || sections[0]
    const token = active?.dataset.month
    if (token && token !== monthToken(month)) setMonth(new Date(token + 'T12:00:00'))
  }
  useEffect(() => {
    if (view !== 'calendar') return
    const target = calendarTarget.current
    calendarTarget.current = ''
    const frame = window.requestAnimationFrame(() => target ? scrollToDay(target) : monthToken(month) === today.slice(0, 7) + '-01' ? scrollToDay(today) : scrollToMonth(month))
    return () => window.cancelAnimationFrame(frame)
  }, [view])
  const pendingStartRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (view !== 'notebook') return
    if (skipPendingScroll.current) { skipPendingScroll.current = false; return }
    // Al abrir el cuaderno, empieza donde comienzan las pendientes.
    const frame = window.requestAnimationFrame(() => { const start = pendingStartRef.current; if (start?.classList.contains('after-done')) start.scrollIntoView({ block: 'start' }) })
    return () => window.cancelAnimationFrame(frame)
  }, [view])
  // Nota encontrada con el buscador: la centra en pantalla y la resalta unos segundos.
  useEffect(() => {
    if (!foundNote) return
    const frame = window.requestAnimationFrame(() => document.querySelector(`[data-note="${foundNote}"]`)?.scrollIntoView({ block: 'center' }))
    const timer = window.setTimeout(() => setFoundNote(''), 3000)
    return () => { window.cancelAnimationFrame(frame); window.clearTimeout(timer) }
  }, [foundNote])
  const dayTasks = billingStarsFor(selected).concat(tasks.filter(task => task.date === selected).sort((a, b) => a.time.localeCompare(b.time)))
  const suggestionGroups = Array.from(new Set(dayTasks.map(task => task.account.trim()).filter(Boolean))).map(accountName => ({ accountName, notes: notes.filter(note => !note.done && note.account.toLowerCase() === accountName.toLowerCase()) })).filter(group => group.notes.length > 0)
  const accountOptions = Array.from(new Set(accounts.concat(tasks.map(task => task.account), notes.map(note => note.account)).filter(Boolean))).sort((a, b) => a.localeCompare(b))
  // Como un cuaderno: arriba todas las hechas (de todas las cuentas) en el orden en que se marcaron,
  // la más reciente justo encima de las pendientes; abajo las pendientes por cuenta en su orden original.
  const noteLabel = (note: Note) => note.account || (note.group === 'personal' ? 'Personal' : 'KG General Work')
  const groupNotes = (list: Note[]) => Object.entries(list.reduce<Record<string, Note[]>>((groups, note) => {
    const label = noteLabel(note)
    groups[label] = groups[label] || []
    groups[label].push(note)
    return groups
  }, {}))
  const doneNotes = notes.filter(note => note.done).sort((first, second) => (first.doneAt || '').localeCompare(second.doneAt || ''))
  // Cuentas de las hechas ordenadas por su última marcada (la más reciente queda abajo, junto a las pendientes).
  const doneRows = groupNotes(doneNotes).sort(([, first], [, second]) => (first[first.length - 1].doneAt || '').localeCompare(second[second.length - 1].doneAt || ''))
  const pendingRows = groupNotes(notes.filter(note => !note.done))
  const saveTasks = (next: Task[]) => { reportSync(syncTasks(tasks, next)); setTasks(next) }
  const saveNotes = (next: Note[]) => { reportSync(syncNotes(notes, next)); setNotes(next) }
  const ensureAccount = (value: string) => {
    const clean = value.trim()
    if (!clean || accounts.some(item => item.toLowerCase() === clean.toLowerCase())) return
    const next = accounts.concat(clean)
    setAccounts(next); reportSync(addAccountRow(clean))
  }
  const addAccount = (value: string, field: 'day' | 'task' | 'note') => {
    const clean = value.trim()
    if (!clean) return
    ensureAccount(clean)
    if (field === 'day') setDayAccount(clean)
    else setAccount(clean)
  }
  const groupForNote = (value: string): Group => value.toLowerCase() === 'personal' ? 'personal' : ['kg general work', 'trabajo general kg'].includes(value.toLowerCase()) ? 'office' : 'account'

  const openDay = (key: string) => {
    setSelected(key); setDayAdding(false); setModal('day')
    const date = new Date(key + 'T12:00:00')
    if (date.getMonth() !== month.getMonth() || date.getFullYear() !== month.getFullYear()) setMonth(new Date(date.getFullYear(), date.getMonth(), 1))
  }
  const closeSearch = useCallback(() => setSearchOpen(false), [])
  const showFoundTask = (task: Task) => {
    setSearchOpen(false)
    if (view === 'calendar') scrollToDay(task.date)
    else { calendarTarget.current = task.date; setView('calendar') }
    setSelected(task.date); setDayAdding(false); setModal('day')
  }
  const showFoundNote = (note: Note) => {
    setSearchOpen(false)
    if (view !== 'notebook') { skipPendingScroll.current = true; setView('notebook') }
    setFoundNote(note.id)
  }
  const showFoundPage = (id: string) => { setSearchOpen(false); setView('pages'); setRequestedPage(id) }
  // Ctrl+K / ⌘K abre el buscador en la computadora.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return
      event.preventDefault()
      if (!document.querySelector('.modal-backdrop, .action-backdrop')) setSearchOpen(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const openTask = (task?: Task, fromDay = false) => {
    if (task) setSelected(task.date)
    setBackToDay(fromDay); setEditId(task ? task.id : ''); setTitle(task ? task.title : '')
    setTime(task ? task.time : '09:00'); setGroup(task ? task.group : 'account'); setAccount(task ? task.account : '')
    setModal('task')
  }
  const submitDayTask = (event: FormEvent) => {
    event.preventDefault()
    if (!dayTitle.trim()) return
    if (dayTime && dayGroup === 'account') ensureAccount(dayAccount)
    saveTasks(tasks.concat({ id: crypto.randomUUID(), title: dayTitle.trim(), date: selected, time: dayTime, group: dayGroup, account: dayTime && dayGroup === 'account' ? dayAccount.trim() : '', done: false }))
    setDayAdding(false) // vuelve a la lista del día para ver la tarea agregada
  }
  const startDayTask = () => {
    setDayTitle(''); setDayTime('09:00'); setDayGroup('account'); setDayAccount(''); setDayAdding(true)
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!title.trim()) return
    if (modal === 'task') {
      if (time && group === 'account') ensureAccount(account)
      const task: Task = { id: editId || crypto.randomUUID(), title: title.trim(), date: selected, time, group, account: time && group === 'account' ? account.trim() : '', done: tasks.find(item => item.id === editId)?.done || false }
      saveTasks(editId ? tasks.map(item => item.id === editId ? task : item) : tasks.concat(task))
      setMonth(new Date(selected + 'T12:00:00'))
      setModal(backToDay ? 'day' : null)
    } else if (modal === 'note') {
      if (!account.trim()) return
      ensureAccount(account)
      const changes = { title: title.trim(), account: account.trim(), group: groupForNote(account) }
      saveNotes(editId ? notes.map(item => item.id === editId ? { ...item, ...changes } : item) : notes.concat({ id: crypto.randomUUID(), ...changes, created: today, done: false }))
      setModal(null)
    }
  }
  // Tareas en la misma fecha y hora (excluye la que se está editando).
  // Los eventos de todo el día (sin hora) nunca chocan.
  const conflictsAt = (date: string, at: string, excludeId = '') => at ? tasks.filter(task => task.date === date && task.time === at && task.id !== excludeId) : []
  const completeTask = (task: Task) => saveTasks(tasks.map(item => item.id === task.id ? { ...item, done: !item.done } : item))
  const toggleNote = (note: Note) => saveNotes(notes.map(item => item.id === note.id ? { ...item, done: !item.done, doneAt: item.done ? null : new Date().toISOString() } : item))
  const removeNote = (note: Note) => saveNotes(notes.filter(item => item.id !== note.id))
  const openNote = (note?: Note) => { setBackToDay(false); setEditId(note ? note.id : ''); setTitle(note ? note.title : ''); setAccount(note ? note.account : ''); setModal('note') }
  const deleteNote = (note: Note) => { if (window.confirm('Delete “' + note.title + '” from your notes? This cannot be undone.')) removeNote(note) }
  // Follow-up: pasa la tarea al calendario como "Follow-up: …" y la quita del cuaderno.
  const FOLLOW_UP = 'Follow-up: '
  const followUpNote = (note: Note) => {
    setFollowUp(true)
    setSchedulingNoteId(note.id)
    setScheduleDate(today)
    setScheduleTime('09:00')
    setModal('schedule')
  }
  const scheduleNote = (note: Note) => {
    setFollowUp(false)
    setSchedulingNoteId(note.id)
    setScheduleDate(selected)
    setScheduleTime('09:00')
    setModal('schedule')
  }
  const confirmScheduleNote = (event: FormEvent) => {
    event.preventDefault()
    const note = notes.find(item => item.id === schedulingNoteId)
    if (!note || !scheduleDate) return
    saveTasks(tasks.concat({ id: crypto.randomUUID(), title: (followUp ? FOLLOW_UP : '') + note.title, date: scheduleDate, time: scheduleTime, group: note.group, account: note.account, done: false }))
    removeNote(note)
    setSelected(scheduleDate)
    setMonth(new Date(scheduleDate + 'T12:00:00'))
    setModal(null)
  }
  const changeMonth = (delta: number) => {
    const nextMonth = new Date(month.getFullYear(), month.getMonth() + delta, 1)
    const day = Math.min(Number(selected.slice(-2)), new Date(nextMonth.getFullYear(), nextMonth.getMonth() + 1, 0).getDate())
    setMonth(nextMonth); setSelected(dateKey(new Date(nextMonth.getFullYear(), nextMonth.getMonth(), day))); scrollToMonth(nextMonth)
  }

  const sendChat = (event: FormEvent) => {
    event.preventDefault()
    if (!chatInput.trim()) return
    setChatMessages(messages => messages.concat(
      { role: 'user', text: chatInput.trim() },
      { role: 'assistant', text: 'The interface is ready. The assistant still needs to be connected to run calendar commands with AI.' },
    ))
    setChatInput('')
  }

  // Arrastrar y soltar con mouse/trackpad (computadora): mueve la tarea a otro día conservando la hora.
  // En pantallas táctiles se mantiene la pulsación larga → "Mover a otra fecha".
  type DragState = { task: Task; x: number; y: number; overKey: string }
  const [drag, setDrag] = useState<DragState | null>(null)
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null)
  const toastTimer = useRef(0)
  const suppressClickUntil = useRef(0)
  const moveTaskRef = useRef<(id: string, date: string) => Task | undefined>(() => undefined)
  moveTaskRef.current = (id, date) => {
    const task = tasks.find(item => item.id === id)
    if (!task || task.date === date) return undefined
    saveTasks(tasks.map(item => item.id === id ? { ...item, date } : item))
    return task
  }
  const setDoneRef = useRef<(id: string, done: boolean) => void>(() => undefined)
  setDoneRef.current = (id, done) => saveTasks(tasks.map(item => item.id === id ? { ...item, done } : item))
  const conflictsRef = useRef(conflictsAt)
  conflictsRef.current = conflictsAt
  const showToast = (text: string, undo?: () => void) => {
    window.clearTimeout(toastTimer.current)
    setToast({ text, undo })
    toastTimer.current = window.setTimeout(() => setToast(null), 5000)
  }
  const showToastRef = useRef(showToast)
  showToastRef.current = showToast
  const startMouseDrag = (task: Task, event: React.PointerEvent) => {
    const origin = { x: event.clientX, y: event.clientY }
    let active = false
    let pointer = origin
    let overKey = ''
    let frame = 0
    const findTarget = () => {
      const cell = document.elementFromPoint(pointer.x, pointer.y)?.closest<HTMLElement>('[data-date]')
      overKey = cell?.dataset.date || ''
      setDrag({ task, x: pointer.x, y: pointer.y, overKey })
    }
    // Desplaza el calendario cuando el cursor se acerca al borde superior o inferior.
    const autoScroll = () => {
      const container = calendarScrollRef.current
      if (container) {
        const rect = container.getBoundingClientRect()
        const zone = 70
        let speed = 0
        if (pointer.y < rect.top + zone) speed = -Math.ceil((rect.top + zone - pointer.y) / 5)
        else if (pointer.y > rect.bottom - zone) speed = Math.ceil((pointer.y - (rect.bottom - zone)) / 5)
        if (speed) { container.scrollTop += Math.max(-24, Math.min(24, speed)); findTarget() }
      }
      frame = requestAnimationFrame(autoScroll)
    }
    const onMove = (moveEvent: PointerEvent) => {
      pointer = { x: moveEvent.clientX, y: moveEvent.clientY }
      if (!active) {
        if (longPressed.current) { finish(false); return }
        if (Math.hypot(pointer.x - origin.x, pointer.y - origin.y) < 6) return
        active = true
        stopPress()
        document.body.classList.add('is-dragging')
        frame = requestAnimationFrame(autoScroll)
      }
      moveEvent.preventDefault()
      findTarget()
    }
    const finish = (drop: boolean) => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('keydown', onKey, true)
      cancelAnimationFrame(frame)
      if (!active) return
      document.body.classList.remove('is-dragging')
      suppressClickUntil.current = Date.now() + 300
      setDrag(null)
      if (!drop || !overKey || overKey === task.date) return
      const target = overKey
      const conflicts = conflictsRef.current(target, task.time, task.id)
      const moved = moveTaskRef.current(task.id, target)
      if (!moved) return
      const dayLabel = longDate.format(new Date(target + 'T12:00:00'))
      showToastRef.current('“' + task.title + '” moved to ' + dayLabel + (conflicts.length ? ' · overlaps another task at ' + formatTime(task.time) : ''), () => {
        moveTaskRef.current(task.id, moved.date)
        setToast(null)
      })
    }
    const onUp = () => finish(true)
    const onKey = (keyEvent: KeyboardEvent) => { if (keyEvent.key === 'Escape' && active) { keyEvent.stopImmediatePropagation(); finish(false) } }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('keydown', onKey, true)
  }
  // Evita que soltar la tarea dispare el clic (abrir el día) justo después del arrastre.
  useEffect(() => {
    const onClick = (event: MouseEvent) => { if (Date.now() < suppressClickUntil.current) { event.preventDefault(); event.stopPropagation() } }
    window.addEventListener('click', onClick, true)
    return () => window.removeEventListener('click', onClick, true)
  }, [])

  // Pulsación larga (o clic derecho) sobre una tarea: abre el menú de acciones.
  const showActions = (task: Task) => { actionOpenedAt.current = Date.now(); setConfirmDelete(false); setActionTask(task) }
  const stopPress = () => window.clearTimeout(pressTimer.current)
  const pressProps = (task: Task) => ({
    onPointerDown: (event: React.PointerEvent) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return
      longPressed.current = false
      pressOrigin.current = { x: event.clientX, y: event.clientY }
      if (event.pointerType === 'mouse' && view === 'calendar') startMouseDrag(task, event)
      stopPress()
      pressTimer.current = window.setTimeout(() => { longPressed.current = true; navigator.vibrate?.(12); showActions(task) }, 500)
    },
    onPointerMove: (event: React.PointerEvent) => {
      const origin = pressOrigin.current
      if (origin && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 10) stopPress()
    },
    onPointerUp: stopPress,
    onPointerLeave: stopPress,
    onPointerCancel: stopPress,
    onContextMenu: (event: React.MouseEvent) => { event.preventDefault(); event.stopPropagation(); stopPress(); longPressed.current = true; showActions(task) },
    // Si el clic viene de una pulsación larga, no abre el día ni la edición.
    onClickCapture: (event: React.MouseEvent) => { if (longPressed.current) { event.preventDefault(); event.stopPropagation(); longPressed.current = false } },
  })
  const closeActions = () => { setActionTask(null); setConfirmDelete(false) }
  const actionDone = () => {
    const task = actionTask; if (!task) return
    closeActions(); completeTask(task)
    showToast('“' + task.title + '” ' + (task.done ? 'marked as not done' : 'marked as done'), () => { setDoneRef.current(task.id, task.done); setToast(null) })
  }
  const actionModify = () => { const task = actionTask; if (!task) return; closeActions(); openTask(task, modal === 'day') }
  const actionMove = () => {
    const task = actionTask; if (!task) return
    closeActions(); setMoveId(task.id); setMoveDate(task.date); setBackToDay(modal === 'day'); setModal('move')
  }
  const actionDelete = () => {
    const task = actionTask; if (!task) return
    if (!confirmDelete) { setConfirmDelete(true); return }
    saveTasks(tasks.filter(item => item.id !== task.id)); closeActions()
  }
  const confirmMove = (event: FormEvent) => {
    event.preventDefault()
    if (!moveDate) return
    saveTasks(tasks.map(item => item.id === moveId ? { ...item, date: moveDate } : item))
    setModal(backToDay ? 'day' : null)
  }
  useEffect(() => {
    if (!actionTask) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopImmediatePropagation(); closeActions() } }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [actionTask])
  const renderDateCard = (date: Date) => {
    const key = dateKey(date)
    const dateTasks = billingStarsFor(key).concat(tasks.filter(task => task.date === key).sort((a, b) => a.time.localeCompare(b.time)))
    const weekend = date.getDay() === 0 || date.getDay() === 6
    const dropTarget = drag && drag.overKey === key && drag.task.date !== key
    const classes = 'day-cell' + (key === today ? ' is-today' : '') + (key === selected ? ' selected' : '') + (weekend ? ' weekend' : '') + (dropTarget ? ' drop-target' : '')
    const label = capitalize(longDate.format(date)) + (dateTasks.length ? ', ' + dateTasks.length + (dateTasks.length === 1 ? ' task' : ' tasks') : '')
    return <button key={key} className={classes} data-date={key} onClick={() => openDay(key)} aria-label={label}>
      <span className="day-card-head"><span className="day-number">{date.getDate()}</span><span className="day-weekday">{capitalize(weekdayShort.format(date).replace('.', ''))}</span><span className="day-add" aria-hidden="true"><Icon name="plus" size={22} /></span></span>
      <span className={'day-task-list' + (dateTasks.length > 2 ? ' has-more' : '')}>{dateTasks.map(task => <span key={task.id} className={'calendar-task ' + (isBillingStar(task) ? 'all-day billing' : 'pressable ' + (task.time ? task.group : 'all-day')) + (task.done ? ' done' : '') + (drag?.task.id === task.id ? ' drag-source' : '')} {...(isBillingStar(task) ? { title: 'Monthly maintenance billing' } : { title: 'Drag to move to another day', ...pressProps(task) })}><span className={'chip-time' + (task.time ? '' : ' all-day')}>{formatTime(task.time)}</span>{task.title}</span>)}</span>
    </button>
  }
  const closeModal = () => setModal((modal === 'task' || modal === 'move') && backToDay ? 'day' : null)
  useEffect(() => {
    if (!modal) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !document.querySelector('.action-backdrop')) setModal(current => (current === 'task' || current === 'move') && backToDay ? 'day' : null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [modal, backToDay])
  const renderNoteRow = (accountName: string, items: Note[]) => <div className="notebook-row" key={(items[0].done ? 'done-' : 'todo-') + accountName}><div className="notebook-account-cell">{accountName}</div><div className="notebook-task-cell">{items.map(note => <article className={'notebook-task' + (note.done ? ' completed' : '') + (foundNote === note.id ? ' found' : '')} data-note={note.id} key={note.id}>
    <button className="check-button" onClick={() => toggleNote(note)} aria-pressed={Boolean(note.done)} aria-label={note.done ? 'Undo: ' + note.title : 'Mark as done: ' + note.title} title={note.done ? 'Undo' : 'Done'}><span>{note.done && <Icon name="check" size={14} />}</span></button>
    <button className="notebook-task-title" onClick={() => openNote(note)}>{note.title}</button>
    <span className="note-actions">
      {!note.done && <button className="note-action" onClick={() => followUpNote(note)} aria-label={'Follow-up: ' + note.title} title="Follow-up"><Icon name="followup" size={19} /></button>}
      {!note.done && <button className="note-action" onClick={() => scheduleNote(note)} aria-label={'Schedule: ' + note.title} title="Schedule"><Icon name="calendar" size={19} /></button>}
      {!note.done && <button className="note-action" onClick={() => openNote(note)} aria-label={'Edit: ' + note.title} title="Edit"><Icon name="pencil" size={19} /></button>}
      <button className="note-action danger" onClick={() => deleteNote(note)} aria-label={'Delete: ' + note.title} title="Delete"><Icon name="trash" size={19} /></button>
    </span>
  </article>)}</div></div>
  const modalTitle = modal === 'day' ? chosenLabel : modal === 'schedule' ? followUp ? 'Follow-up' : 'Schedule to-do' : modal === 'move' ? 'Move to another date' : modal === 'task' ? editId ? 'Edit task' : 'New task' : editId ? 'Edit to-do' : 'Add to notes'

  return <main className={'app-shell view-' + view}>
    <header className="topbar">
      <a className="brand" href="#"><span className="brand-mark"><Icon name="calendar" size={18} /></span><span>Smart Planner</span></a>
      <div className="topbar-actions">
        <Segmented label="View" className="view-switch" value={view} onChange={setView} options={[['calendar', 'Calendar'], ['notebook', <>Notes{notes.length > 0 && <b className="badge">{notes.length}</b>}</>], ['pages', 'Notebook']]} />
        <button className="icon-button search-button" onClick={() => setSearchOpen(true)} aria-label="Search" title="Search (Ctrl+K)"><Icon name="search" size={22} /></button>
        <button className="icon-button account-button" onClick={() => { void supabase.auth.signOut() }} aria-label="Sign out" title={'Sign out (' + (session.user.user_metadata.user_name || session.user.email || 'GitHub') + ')'}>
          {session.user.user_metadata.avatar_url ? <img src={session.user.user_metadata.avatar_url} alt="" /> : <Icon name="logout" />}
        </button>
      </div>
    </header>
    {loading && <div className="sync-banner" role="status">Loading your data…</div>}
    {syncError && <div className="sync-banner error" role="alert">{syncError}<button className="icon-button" onClick={() => setSyncError('')} aria-label="Dismiss"><Icon name="close" size={16} /></button></div>}
    <div className="workspace">
      <section className="main-column">
        {view === 'calendar' ? <section className="calendar-card">
          <div className="calendar-toolbar">
            <h1>{monthLabel}</h1>
            <div className="month-controls">
              <button className="text-button" onClick={() => { const current = new Date(new Date().getFullYear(), new Date().getMonth(), 1); setMonth(current); setSelected(today); scrollToDay(today) }}>Today</button>
              <button className="icon-button" onClick={() => changeMonth(-1)} aria-label="Previous month"><Icon name="chevron-left" /></button>
              <button className="icon-button" onClick={() => changeMonth(1)} aria-label="Next month"><Icon name="chevron-right" /></button>
            </div>
          </div>
          <div className="weekdays" aria-hidden="true">{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(day => <div key={day}>{day}</div>)}</div>
          <div className="calendar-month-scroll" ref={calendarScrollRef} onScroll={handleCalendarScroll}>
            {monthSequence.map(monthDate => <section className="month-section" key={monthToken(monthDate)} data-month={monthToken(monthDate)} ref={element => { monthSectionsRef.current[monthToken(monthDate)] = element }}>
              <h2 className="month-section-title">{capitalize(monthName.format(monthDate))}{monthDate.getMonth() === 0 && <span> {monthDate.getFullYear()}</span>}</h2>
              <div className="calendar-grid">{datesInMonth(monthDate).map((date, index) => date ? renderDateCard(date) : <div className="empty-day" key={monthToken(monthDate) + '-blank-' + index} aria-hidden="true" />)}</div>
            </section>)}
          </div>
          <div className="calendar-legend"><span><i className="dot account" />Account / building</span><span><i className="dot office" />KG Work</span><span><i className="dot personal" />Personal</span><span>{ALL_DAY_MARK} All day</span><span><i className="dot weekend-dot" />Weekend</span></div>
        </section> : view === 'pages' ? <PagesNotebook accounts={accountOptions} userId={session.user.id} requestedId={requestedPage} onRequestHandled={() => setRequestedPage('')} /> : <>
          <div className="page-heading"><h1>Notes</h1><button className="pill-button" onClick={() => openNote()}><Icon name="plus" size={18} />Add</button></div>
          <section className="notebook-board">
            <div className="notebook-board-heading"><span>Account</span><span>Task</span></div>
            {doneRows.map(([accountName, items]) => renderNoteRow(accountName, items))}
            <div ref={pendingStartRef} className={'notebook-pending-start' + (doneRows.length ? ' after-done' : '')} />
            {pendingRows.map(([accountName, items]) => renderNoteRow(accountName, items))}
            {!notes.length && <div className="empty-notebook">You have no tasks in your notes.</div>}
          </section>
        </>}
      </section>
      {ASSISTANT_ENABLED && assistantOpen && <aside className="assistant-panel" aria-label="Assistant">
        <div className="assistant-header"><span className="assistant-mark"><Icon name="sparkle" size={16} /></span><b>Assistant</b><button type="button" className="icon-button" onClick={() => setAssistantOpen(false)} aria-label="Minimize assistant"><Icon name="minus" /></button></div>
        <div className="chat-messages">{chatMessages.map((message, index) => <p className={'chat-message ' + message.role} key={index}>{message.text}</p>)}</div>
        <form className="chat-form" onSubmit={sendChat}><textarea value={chatInput} onChange={event => setChatInput(event.target.value)} placeholder="What do you need to do?" rows={1} aria-label="Message for the assistant" /><button type="submit" aria-label="Send message" disabled={!chatInput.trim()}><Icon name="arrow-up" size={18} /></button></form>
        <p className="chat-hint">For example: “Move the inspection to Thursday at 10”.</p>
      </aside>}
      {ASSISTANT_ENABLED && <button type="button" className={'assistant-bubble' + (assistantOpen ? ' open' : '')} onClick={() => setAssistantOpen(open => !open)} aria-label={assistantOpen ? 'Minimize assistant' : 'Open assistant'} aria-expanded={assistantOpen}><Icon name={assistantOpen ? 'close' : 'sparkle'} size={22} /></button>}
    </div>

    {searchOpen && <SearchPanel tasks={tasks} notes={notes} today={today} formatTime={timeText} noteLabel={noteLabel} onClose={closeSearch} onTask={showFoundTask} onNote={showFoundNote} onPage={showFoundPage} />}
    {drag && <div className={'drag-ghost calendar-task ' + (drag.task.time ? drag.task.group : 'all-day')} style={{ left: drag.x, top: drag.y }} aria-hidden="true"><span className={'chip-time' + (drag.task.time ? '' : ' all-day')}>{formatTime(drag.task.time)}</span>{drag.task.title}</div>}
    {toast && <div className="toast" role="status"><span>{toast.text}</span>{toast.undo && <button type="button" className="text-button" onClick={toast.undo}>Undo</button>}</div>}
    {actionTask && <div className="action-backdrop" onClick={() => { if (Date.now() - actionOpenedAt.current > 350) closeActions() }} onContextMenu={event => event.preventDefault()}>
      <section className="action-sheet" role="dialog" aria-modal="true" aria-label={'Actions for ' + actionTask.title} onClick={event => event.stopPropagation()}>
        <div className="action-group">
          <header className="action-title"><b>{actionTask.title}</b><span>{timeText(actionTask.time)} · {capitalize(new Intl.DateTimeFormat('en-US', { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(actionTask.date + 'T12:00:00')).replace(/\./g, ''))}</span></header>
          <button className="action-button act-done" onClick={actionDone}><span className="action-icon"><Icon name="check" size={20} /></span>{actionTask.done ? 'Mark as not done' : 'Mark as done'}</button>
          <button className="action-button act-edit" onClick={actionModify}><span className="action-icon"><Icon name="pencil" size={20} /></span>Edit</button>
          <button className="action-button act-move" onClick={actionMove}><span className="action-icon"><Icon name="calendar" size={20} /></span>Move to another date</button>
          <button className="action-button act-delete danger" onClick={actionDelete}><span className="action-icon"><Icon name="trash" size={20} /></span>{confirmDelete ? 'Confirm: delete' : 'Delete'}</button>
        </div>
        <button className="action-cancel" onClick={closeActions}>Cancel</button>
      </section>
    </div>}

    {modal && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) closeModal() }}><section className={'modal' + (modal === 'day' ? ' day-modal' : '') + (modal === 'day' && !dayAdding ? ' day-card-view' : '')} role="dialog" aria-modal="true" aria-labelledby="modal-title">
      {modal === 'day' && !dayAdding ? <header className="day-card-header">
        <span className="day-card-number" aria-hidden="true">{selectedDate.getDate()}</span>
        <h2 id="modal-title"><span className="day-card-weekday">{capitalize(weekdayLong.format(selectedDate))}</span><span className="visually-hidden">, {chosenLabel}</span><small aria-hidden="true">{capitalize(monthName.format(selectedDate))} {selectedDate.getFullYear()}</small></h2>
        <button className="icon-button day-card-add" onClick={startDayTask} aria-label="Add task" title="Add task"><Icon name="plus" size={30} /></button>
        <button className="visually-hidden" onClick={closeModal}>Close</button>
      </header> : <>
        <span className="sheet-grabber" aria-hidden="true" />
        <header className="sheet-header"><h2 id="modal-title">{modalTitle}</h2><button className="icon-button modal-close" onClick={closeModal} aria-label="Close"><Icon name="close" size={18} /></button></header>
      </>}
      {modal === 'day' ? dayAdding ? <form className="sheet-form" onSubmit={submitDayTask}>
        <div className="form-card">
          <label className="form-row"><span className="field-label">Task</span><input autoFocus value={dayTitle} onChange={event => setDayTitle(event.target.value)} placeholder="Type the task" required /></label>
          <GroupField value={dayGroup} onChange={setDayGroup} time={dayTime} onTimeChange={setDayTime} />
          {dayTime && dayGroup === 'account' && <AccountPicker id="day-account" label="Account or building" value={dayAccount} onChange={setDayAccount} accounts={accountOptions} onAdd={() => addAccount(dayAccount, 'day')} required />}
          {dayTime && <TimeField value={dayTime} onChange={setDayTime} conflicts={conflictsAt(selected, dayTime)} />}
        </div>
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setDayAdding(false)}>Cancel</button><button className="primary-button" type="submit">Save</button></div>
      </form> : <>
        <div className="day-card-tasks">
          {dayTasks.length > 0 ? <ul className="day-card-list">{dayTasks.map(task => isBillingStar(task) ? <li key={task.id}><div className="day-card-task all-day billing" title="Monthly maintenance billing (Teso)"><i className="dot" aria-hidden="true" /><span className="day-card-time all-day">{formatTime(task.time)}</span><span className="day-card-title">{task.title}</span></div></li> : <li key={task.id}><button className={'day-card-task pressable ' + (task.time ? task.group : 'all-day') + (task.done ? ' done' : '')} {...pressProps(task)} onClick={() => openTask(task, true)} aria-label={timeText(task.time) + ', ' + task.title + (task.account ? ', ' + task.account : '') + (task.done ? ', done' : '') + '. Edit'}>
            <i className="dot" aria-hidden="true" /><span className={'day-card-time' + (task.time ? '' : ' all-day')} title={task.time ? undefined : 'All day'}>{formatTime(task.time)}</span><span className="day-card-title">{task.title}{task.account && <span className="day-card-account"> - {task.account}</span>}</span>
          </button></li>)}</ul> : <p className="day-card-empty">No tasks for this day.<br /><button className="text-button" onClick={startDayTask}><Icon name="plus" size={18} />Add task</button></p>}
        </div>
        {suggestionGroups.length > 0 && <div className="day-card-hints">{suggestionGroups.map(({ accountName, notes: accountNotes }) => <div className="day-card-hint" key={accountName}>
          <span className="hint-mark" aria-hidden="true">!</span>
          <div><p>During this visit · {accountName}</p><p>you could also: {accountNotes.map((note, index) => <span key={note.id}>{index > 0 && ', '}<button className="hint-link" onClick={() => scheduleNote(note)} title="Schedule on this day" aria-label={'Schedule: ' + note.title}>{note.title}</button></span>)}</p></div>
        </div>)}</div>}
      </> : modal === 'move' ? <form className="sheet-form" onSubmit={confirmMove}>
        <p className="schedule-preview">{tasks.find(item => item.id === moveId)?.title}</p>
        <div className="form-card">
          <label className="form-row"><span className="field-label">New date</span><input type="date" autoFocus value={moveDate} onChange={event => setMoveDate(event.target.value)} required /></label>
          {(() => { const moving = tasks.find(item => item.id === moveId); return moving && <div className="form-row"><span className="field-label">Time</span><span className="row-static">{timeText(moving.time)}</span><ConflictNote conflicts={conflictsAt(moveDate, moving.time, moving.id)} time={moving.time} /></div> })()}
        </div>
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={closeModal}>Cancel</button><button className="primary-button" type="submit">Move</button></div>
      </form> : modal === 'schedule' ? <form className="sheet-form" onSubmit={confirmScheduleNote}>
        <p className="schedule-preview">{notes.find(item => item.id === schedulingNoteId)?.title}</p>
        <div className="form-card">
          <label className="form-row"><span className="field-label">Date</span><input type="date" value={scheduleDate} onChange={event => setScheduleDate(event.target.value)} required /></label>
          <TimeField value={scheduleTime} onChange={setScheduleTime} conflicts={conflictsAt(scheduleDate, scheduleTime)} />
        </div>
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setModal(null)}>Cancel</button><button className="primary-button" type="submit">{followUp ? 'Save follow-up' : 'Schedule'}</button></div>
      </form> : <form className="sheet-form" onSubmit={submit}>
        <div className="form-card">
          {modal === 'note' ? <>
            <label className="form-row"><span className="field-label">Task</span><input autoFocus onFocus={event => { const end = event.target.value.length; event.target.setSelectionRange(end, end) }} value={title} onChange={event => setTitle(event.target.value)} placeholder="What do you need to remember?" required /></label>
            <AccountPicker id="note-account" label="Account or building" value={account} onChange={setAccount} accounts={accountOptions} onAdd={() => addAccount(account, 'note')} required />
          </> : <>
            <label className="form-row"><span className="field-label">Task</span><input autoFocus value={title} onChange={event => setTitle(event.target.value)} placeholder="Type the task" required /></label>
            <GroupField value={group} onChange={setGroup} time={time} onTimeChange={setTime} />
            {time && group === 'account' && <AccountPicker id="task-account" label="Account or building" value={account} onChange={setAccount} accounts={accountOptions} onAdd={() => addAccount(account, 'task')} required />}
            <label className="form-row"><span className="field-label">Date</span><input type="date" value={selected} onChange={event => setSelected(event.target.value)} /></label>
            {time && <TimeField value={time} onChange={setTime} conflicts={conflictsAt(selected, time, editId)} />}
          </>}
        </div>
        <div className="modal-actions">{editId && modal === 'task' && <button type="button" className="text-button danger" onClick={() => { saveTasks(tasks.filter(task => task.id !== editId)); setModal(backToDay ? 'day' : null) }}>Delete</button>}{editId && modal === 'task' && (() => { const current = tasks.find(task => task.id === editId); return current && <button type="button" className="text-button" onClick={() => completeTask(current)} aria-pressed={current.done}><Icon name="check" size={18} />{current.done ? 'Done' : 'Mark done'}</button> })()}<button type="button" className="secondary-button" onClick={() => setModal(backToDay ? 'day' : null)}>Cancel</button><button className="primary-button" type="submit">{editId ? 'Save changes' : 'Save'}</button></div>
      </form>}
    </section></div>}
  </main>
}
function LoginScreen({ error }: { error?: string }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(error || '')
  const signIn = async () => {
    setBusy(true); setMessage('')
    const { error: authError } = await supabase.auth.signInWithOAuth({ provider: 'github', options: { redirectTo: window.location.origin } })
    if (authError) { setBusy(false); setMessage('Could not sign in with GitHub. Please try again.') }
  }
  return <main className="login-screen">
    <section className="login-card">
      <span className="brand-mark login-mark"><Icon name="calendar" size={30} /></span>
      <h1>Smart Planner</h1>
      <p>Your work calendar, to-do notes and notebook, synced across all your devices.</p>
      <button className="github-button" onClick={signIn} disabled={busy || !supabaseConfigured}><Icon name="github" size={20} />{busy ? 'Opening GitHub…' : 'Continue with GitHub'}</button>
      {!supabaseConfigured && <p className="login-note">Supabase is not configured (.env.local).</p>}
      {message && <p className="login-note error" role="alert">{message}</p>}
    </section>
  </main>
}

function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setReady(true) })
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next))
    return () => data.subscription.unsubscribe()
  }, [])
  if (!ready) return null
  return session ? <Planner key={session.user.id} session={session} /> : <LoginScreen />
}
export default App
