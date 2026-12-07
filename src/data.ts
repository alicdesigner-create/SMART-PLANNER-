import { supabase } from './supabase'

export type Group = 'account' | 'office' | 'personal'
export type Task = { id: string; title: string; date: string; time: string; group: Group; account: string; done: boolean }
export type Note = { id: string; title: string; account: string; created: string; group: Group; done?: boolean; doneAt?: string | null }

// Filas tal como están en la base de datos ("group" es palabra reservada en SQL: se guarda como kind).
type TaskRow = { id: string; title: string; date: string; time: string; kind: Group; account: string; done: boolean }
type NoteRow = { id: string; title: string; account: string; created: string; kind: Group; done: boolean; done_at?: string | null }

const toTask = (row: TaskRow): Task => ({ id: row.id, title: row.title, date: row.date, time: row.time, group: row.kind, account: row.account, done: row.done })
const fromTask = (task: Task): TaskRow => ({ id: task.id, title: task.title, date: task.date, time: task.time, kind: task.group, account: task.account, done: task.done })
const toNote = (row: NoteRow): Note => ({ id: row.id, title: row.title, account: row.account, created: row.created, group: row.kind, done: row.done, doneAt: row.done_at ?? null })
// done_at (cuándo se marcó hecha) es opcional: si la columna aún no existe en la base, la app sigue funcionando sin ella.
let notesHaveDoneAt = true
const fromNote = (note: Note): NoteRow => {
  const row: NoteRow = { id: note.id, title: note.title, account: note.account, created: note.created, kind: note.group, done: Boolean(note.done) }
  if (notesHaveDoneAt) row.done_at = note.done ? note.doneAt ?? null : null
  return row
}
async function loadNotes() {
  const withDoneAt = await supabase.from('notes').select('id,title,account,created,kind,done,done_at').order('created_at')
  if (!withDoneAt.error || !withDoneAt.error.message.includes('done_at')) return withDoneAt
  notesHaveDoneAt = false
  return supabase.from('notes').select('id,title,account,created,kind,done').order('created_at')
}

export async function loadAll() {
  const [tasks, notes, accounts] = await Promise.all([
    supabase.from('tasks').select('id,title,date,time,kind,account,done').order('date').order('time'),
    loadNotes(),
    supabase.from('accounts').select('name').order('name'),
  ])
  const error = tasks.error || notes.error || accounts.error
  if (error) throw error
  return {
    tasks: (tasks.data as TaskRow[]).map(toTask),
    notes: (notes.data as NoteRow[]).map(toNote),
    accounts: (accounts.data as { name: string }[]).map(row => row.name),
  }
}

// Envía a la base solo lo que cambió entre la lista anterior y la nueva.
async function syncList<T extends { id: string }>(table: string, previous: T[], next: T[], toRow: (item: T) => Record<string, unknown>) {
  const before = new Map(previous.map(item => [item.id, JSON.stringify(item)]))
  const nextIds = new Set(next.map(item => item.id))
  const changed = next.filter(item => before.get(item.id) !== JSON.stringify(item)).map(toRow)
  const removed = previous.filter(item => !nextIds.has(item.id)).map(item => item.id)
  if (changed.length) { const { error } = await supabase.from(table).upsert(changed); if (error) throw error }
  if (removed.length) { const { error } = await supabase.from(table).delete().in('id', removed); if (error) throw error }
}
export const syncTasks = (previous: Task[], next: Task[]) => syncList('tasks', previous, next, fromTask)
export const syncNotes = (previous: Note[], next: Note[]) => syncList('notes', previous, next, fromNote)
export async function addAccountRow(name: string) {
  const { error } = await supabase.from('accounts').upsert({ name }, { onConflict: 'user_id,name', ignoreDuplicates: true })
  if (error) throw error
}
