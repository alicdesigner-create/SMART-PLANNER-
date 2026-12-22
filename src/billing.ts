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

// El próximo cobro de cada cliente a partir de una fecha (para el buscador, que no recorre todos los meses).
export function upcomingBillingStars(from: string): Task[] {
  const [year, month, day] = from.split('-').map(Number)
  const found = new Map<string, Task>()
  for (let offset = 0; offset <= 31; offset++) {
    const date = new Date(year, month - 1, day + offset)
    const key = date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0')
    for (const star of billingStarsFor(key)) if (!found.has(star.title)) found.set(star.title, star)
  }
  return Array.from(found.values())
}
