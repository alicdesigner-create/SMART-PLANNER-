import type { Task } from './data'

// Cobros mensuales de mantenimiento de los clientes de Teso Graphics (solo recordatorio visual).
// Fuente: TESO MASTER SYSTEM, data/clients.json (billing.dueDay y billing.monthlyTotal), 7 dic 2026.
// No se guardan en la base: se muestran como estrella (evento del día, sin hora) en cada mes.
export const maintenanceBilling: { client: string; day: number; amount: number }[] = [
  { client: 'Midnight Shine', day: 4, amount: 188 },
  { client: 'ERA 303', day: 6, amount: 60 },
  { client: 'Germ Eviction', day: 10, amount: 45 },
  { client: 'Ember', day: 15, amount: 40 },
  { client: "Nana's Cleaning", day: 21, amount: 100 },
  { client: 'Pro Luxury', day: 22, amount: 40 },
]

const BILLING_PREFIX = 'cobro-'
export const isBillingStar = (task: Task) => task.id.startsWith(BILLING_PREFIX)

// Estrellas de cobro para una fecha 'YYYY-MM-DD' (si el mes es más corto que el día de cobro, va el último día del mes).
export function billingStarsFor(key: string): Task[] {
  const [year, month, day] = key.split('-').map(Number)
  const lastDay = new Date(year, month, 0).getDate()
  return maintenanceBilling
    .filter(item => Math.min(item.day, lastDay) === day)
    .map(item => ({ id: BILLING_PREFIX + item.client + '-' + key, title: 'Billing ' + item.client + ' $' + item.amount, date: key, time: '', group: 'personal', account: '', done: false }))
}
