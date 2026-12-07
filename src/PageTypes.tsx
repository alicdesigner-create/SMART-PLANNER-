import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Icon } from './icons'

// Tipos de página del cuaderno. Lo propio de cada tipo se guarda en la columna data (jsonb).
export type PageType = 'notes' | 'measure' | 'map'
export const pageTypes: { key: PageType; label: string; hint: string; mark: string }[] = [
  { key: 'notes', label: 'Notes', hint: 'Blank notebook page', mark: '📝' },
  { key: 'measure', label: 'Floor measurements', hint: 'Carpet, VCT, tile and grout and concrete, with the total in ft²', mark: '📐' },
  { key: 'map', label: 'Map', hint: 'Draw by hand with your finger, pencil or mouse', mark: '🗺️' },
]
export const typeInfo = (type: string) => pageTypes.find(item => item.key === type) || pageTypes[0]

// ---------- Cálculo seguro (sin eval): números, + − × ÷ y paréntesis ----------
export function evaluate(expression: string): number | null {
  const text = expression.replace(/,/g, '').replace(/×|x|X/g, '*').replace(/÷/g, '/').replace(/−/g, '-').replace(/\s+/g, '')
  if (!text) return null
  let index = 0
  const peek = () => text[index]
  const number = (): number | null => {
    if (peek() === '(') { index++; const value = sum(); if (peek() !== ')') return null; index++; return value }
    if (peek() === '-') { index++; const value = number(); return value === null ? null : -value }
    const match = /^\d*\.?\d+|^\d+\.?/.exec(text.slice(index))
    if (!match) return null
    index += match[0].length
    return Number(match[0])
  }
  const product = (): number | null => {
    let value = number()
    while (value !== null && (peek() === '*' || peek() === '/')) {
      const op = text[index++]; const next = number()
      if (next === null) return null
      value = op === '*' ? value * next : value / next
    }
    return value
  }
  const sum = (): number | null => {
    let value = product()
    while (value !== null && (peek() === '+' || peek() === '-')) {
      const op = text[index++]; const next = product()
      if (next === null) return null
      value = op === '+' ? value + next : value - next
    }
    return value
  }
  const result = sum()
  return result === null || index !== text.length || !Number.isFinite(result) ? null : result
}
export const formatNumber = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 2 })

// ---------- Medidas de pisos ----------
export const floorSections: { key: string; label: string; hint?: string }[] = [
  { key: 'carpet', label: 'Carpet' },
  { key: 'vct', label: 'VCT', hint: 'Vinyl: strip and wax / scrub and recoat' },
  { key: 'tile', label: 'Tile and grout' },
  { key: 'concrete', label: 'Concrete' },
]
export type Measures = Record<string, number[]>
export const readMeasures = (data: Record<string, unknown>): Measures => {
  const raw = (data.measures || {}) as Record<string, unknown>
  return Object.fromEntries(floorSections.map(section => [section.key, Array.isArray(raw[section.key]) ? (raw[section.key] as unknown[]).filter((item): item is number => typeof item === 'number') : []]))
}
const total = (list: number[]) => list.reduce((sum, value) => sum + value, 0)
// Tipos de piso "Otro": el usuario escribe el nombre; pueden ser varios.
// kind: tipo base (carpet, vct…) para "Más alfombra" con nombre de área, u 'other' para "Otro tipo de piso".
export type CustomFloor = { id: string; name: string; values: number[]; kind?: string }
export const readCustom = (data: Record<string, unknown>): CustomFloor[] => Array.isArray(data.custom)
  ? (data.custom as CustomFloor[]).filter(item => item && typeof item.id === 'string').map(item => ({ id: item.id, kind: typeof item.kind === 'string' ? item.kind : 'other', name: String(item.name || ''), values: Array.isArray(item.values) ? item.values.filter((value): value is number => typeof value === 'number') : [] }))
  : []
export const hasMeasures = (data: Record<string, unknown>) => Object.values(readMeasures(data)).some(list => list.length) || readCustom(data).length > 0
export const measuresTotal = (data: Record<string, unknown>) => {
  const measures = readMeasures(data)
  return floorSections.reduce((sum, section) => sum + total(measures[section.key] || []), 0) + readCustom(data).reduce((sum, item) => sum + total(item.values), 0)
}

// En pantallas táctiles se usa un teclado propio con "+" (el teclado numérico del teléfono no lo trae).
const touchScreen = () => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches
const padKeys = ['7', '8', '9', '⌫', '4', '5', '6', '+', '1', '2', '3', '0', '.']
function MeasureSection({ label, hint, values, onChange, name, onRename, onRemove, area, onArea }: { label: string; hint?: string; values: number[]; onChange: (next: number[]) => void; name?: string; onRename?: (name: string) => void; onRemove?: () => void; area?: string; onArea?: (area: string) => void }) {
  const [input, setInput] = useState('')
  const [error, setError] = useState(false)
  const [touch] = useState(touchScreen)
  const [padOpen, setPadOpen] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const card = useRef<HTMLElement>(null)
  // Deja la tarjeta que se está editando justo encima del teclado (desplazamiento del programa: no cierra el teclado).
  const alignAbovePad = () => window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
    const pad = document.querySelector<HTMLElement>('.measure-pad')
    const box = card.current?.getBoundingClientRect()
    if (!pad || !box) return
    const room = window.innerHeight - pad.offsetHeight - 8
    const offset = box.height <= room - 60 ? box.bottom - room : box.top - 60
    if (Math.abs(offset) > 2) window.scrollBy({ top: offset, behavior: 'smooth' })
  }))
  // Con el teclado abierto se deja espacio al final de la página (no dentro de la tarjeta) para poder desplazarse.
  useEffect(() => {
    if (!padOpen) return
    document.body.classList.add('measure-pad-open')
    // Si el usuario desplaza la página (con el dedo o la rueda), el teclado se oculta; lo escrito se conserva.
    const close = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('.measure-pad')) return
      setPadOpen(false)
      field.current?.blur()
    }
    document.addEventListener('touchmove', close, { passive: true })
    document.addEventListener('wheel', close, { passive: true })
    return () => {
      document.body.classList.remove('measure-pad-open')
      document.removeEventListener('touchmove', close)
      document.removeEventListener('wheel', close)
    }
  }, [padOpen])
  const pressKey = (key: string) => {
    setError(false)
    if (key === '⌫') setInput(current => /\s*\+\s*$/.test(current) ? current.replace(/\s*\+\s*$/, '') : current.slice(0, -1))
    else if (key === '+') setInput(current => current.trim() && !current.trimEnd().endsWith('+') ? current.trimEnd() + ' + ' : current)
    else setInput(current => current + key)
  }
  const parts = input.split('+').map(part => part.trim()).filter(Boolean)
  const preview = parts.length > 1 ? parts.reduce<number | null>((sum, part) => { const value = evaluate(part); return sum === null || value === null ? null : sum + value }, 0) : null
  // Acepta una medida o varias a la vez: "100 + 58 + 30" agrega tres medidas.
  const add = () => {
    const parts = input.split('+').map(part => part.trim()).filter(Boolean)
    if (!parts.length) return
    const numbers = parts.map(part => evaluate(part))
    if (numbers.some(value => value === null || value < 0)) { setError(true); return }
    onChange(values.concat(numbers as number[]))
    setInput(''); setError(false)
    if (padOpen) alignAbovePad()
  }
  return <section ref={card} className={'measure-section' + (padOpen ? ' editing' : '')}>
    <header>{onRename ? <div className="custom-floor-name"><input value={name} onChange={event => onRename(event.target.value)} placeholder="Floor type (e.g. Wood)" aria-label="Floor type name" /></div> : <div className="floor-label"><b>{label}</b>{onArea && <input className="floor-area" value={area || ''} onChange={event => onArea(event.target.value)} placeholder="Area (e.g. Lobby, floor 2)" aria-label={'Area for ' + label} />}{hint && <span>{hint}</span>}</div>}<strong>{formatNumber(total(values))} ft²</strong>{onRemove && <button type="button" className="note-action danger" onClick={onRemove} aria-label={'Remove ' + (name || 'other floor type')}><Icon name="trash" size={16} /></button>}</header>
    {values.length > 0 && <div className="measure-chips">{values.map((value, index) => <span className="measure-chip" key={index}>
      {index > 0 && <i aria-hidden="true">+</i>}{formatNumber(value)}
      <button type="button" onClick={() => onChange(values.filter((_, position) => position !== index))} aria-label={'Remove ' + formatNumber(value) + ' ft²'}><Icon name="close" size={12} /></button>
    </span>)}</div>}
    <form className="measure-add" onSubmit={event => { event.preventDefault(); add() }}>
      <input ref={field} inputMode={touch ? 'none' : 'decimal'} value={input} onChange={event => { setInput(event.target.value); setError(false) }} onFocus={() => { if (touch) { setPadOpen(true); alignAbovePad() } }} onClick={() => { if (touch) { setPadOpen(true); alignAbovePad() } }} placeholder="ft² (e.g. 100 + 58)" aria-label={'Add measurement for ' + label + (area ? ' ' + area : '')} aria-invalid={error} />
      <button type="submit" className="pill-button" disabled={!input.trim()}><Icon name="plus" size={16} />Add</button>
    </form>
    {preview !== null && <p className="measure-preview">= {formatNumber(preview)} ft² (tap Add to include it)</p>}
    {touch && padOpen && <div className="measure-pad" onPointerDown={event => event.preventDefault()} role="group" aria-label={'Measurement keypad for ' + label}>
      <div className="pad-head"><b>{label}{area ? ' · ' + area : ''}</b><button type="button" className="text-button pad-done" onClick={() => { setPadOpen(false); field.current?.blur() }}>Close</button></div>
      <div className="pad-display"><span>{input || '0'}</span>{preview !== null && <strong>= {formatNumber(preview)} ft²</strong>}</div>
      {padKeys.map(key => <button type="button" key={key} className={'pad-key' + (key === '+' ? ' plus' : '') + ''} onClick={() => pressKey(key)} aria-label={key === '⌫' ? 'Backspace' : key}>{key}</button>)}
      <button type="button" className="pad-key add" disabled={!input.trim()} onClick={add}>Add</button>
    </div>}
    {error && <p className="measure-error">Numbers only (you can use +, x or ÷).</p>}
  </section>
}
// Resumen en texto para pegar en una cotización: por tipo de piso, sus áreas con nombre y ft², y el total.
export function measureSummary(data: Record<string, unknown>, heading: { title: string; account: string; date: string }) {
  const measures = readMeasures(data)
  const custom = readCustom(data)
  const areas = (data.areas || {}) as Record<string, string>
  const lines: string[] = []
  if (heading.title.trim()) lines.push(heading.title.trim())
  if (heading.account.trim() && heading.account.trim() !== heading.title.trim()) lines.push('Account: ' + heading.account.trim())
  if (heading.date) lines.push('Date: ' + heading.date)
  if (lines.length) lines.push('')
  const groups = floorSections.map(section => ({ label: section.label, parts: [{ name: (areas[section.key] || '').trim(), sum: total(measures[section.key]) }, ...custom.filter(item => item.kind === section.key).map(item => ({ name: item.name.trim(), sum: total(item.values) }))] }))
    .concat(custom.filter(item => item.kind === 'other').map(item => ({ label: item.name.trim() || 'Other', parts: [{ name: '', sum: total(item.values) }] })))
  for (const group of groups) {
    const parts = group.parts.filter(part => part.sum > 0)
    if (!parts.length) continue
    const sum = parts.reduce((all, part) => all + part.sum, 0)
    if (parts.length === 1 && !parts[0].name) { lines.push(group.label + ': ' + formatNumber(sum) + ' ft²'); continue }
    lines.push(group.label + ': ' + formatNumber(sum) + ' ft²')
    parts.forEach((part, index) => lines.push('  • ' + (part.name || 'Area ' + (index + 1)) + ': ' + formatNumber(part.sum) + ' ft²'))
  }
  lines.push('', 'Total: ' + formatNumber(measuresTotal(data)) + ' ft²')
  return lines.join('\n')
}
function MeasureSummary({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () => { void navigator.clipboard?.writeText(text).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 2000) }) }
  return <section className="measure-summary" aria-label="Quote summary">
    <header><b>Quote summary</b><button type="button" className="pill-button" onClick={copy}>{copied ? <><Icon name="check" size={16} />Copied</> : 'Copy'}</button></header>
    <pre>{text}</pre>
  </section>
}
export function MeasureSheet({ data, onChange, heading }: { data: Record<string, unknown>; onChange: (data: Record<string, unknown>) => void; heading: { title: string; account: string; date: string } }) {
  const measures = readMeasures(data)
  const custom = readCustom(data)
  const set = (key: string, next: number[]) => onChange({ ...data, measures: { ...measures, [key]: next } })
  const setCustom = (next: CustomFloor[]) => onChange({ ...data, custom: next })
  const changeCustom = (id: string, changes: Partial<CustomFloor>) => setCustom(custom.map(item => item.id === id ? { ...item, ...changes } : item))
  const removeCustom = (item: CustomFloor, label: string) => { if (!item.values.length || window.confirm('Remove “' + label + '” and its measurements?')) setCustom(custom.filter(other => other.id !== item.id)) }
  const newFloor = (kind: string) => setCustom(custom.concat({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), kind, name: '', values: [] }))
  // Nombre de área de la sección principal de cada tipo (ej. Alfombra · Lobby).
  const areas = (data.areas || {}) as Record<string, string>
  return <div className="measure-sheet">
    {floorSections.map(section => <div className={'floor-group floor-' + section.key} key={section.key}>
      <MeasureSection label={section.label} hint={section.hint} values={measures[section.key]} onChange={next => set(section.key, next)} area={areas[section.key]} onArea={value => onChange({ ...data, areas: { ...areas, [section.key]: value } })} />
      {custom.filter(item => item.kind === section.key).map(item => <MeasureSection key={item.id} label={section.label} area={item.name} onArea={name => changeCustom(item.id, { name })} values={item.values} onChange={values => changeCustom(item.id, { values })} onRemove={() => removeCustom(item, section.label + (item.name ? ' · ' + item.name : ''))} />)}
      <button type="button" className="text-button more-floor" onClick={() => newFloor(section.key)}><Icon name="plus" size={16} />More {section.key === 'vct' ? 'VCT' : section.label.toLowerCase()}</button>
      {custom.some(item => item.kind === section.key) && <div className="floor-total"><span>Total {section.key === 'vct' ? 'VCT' : section.label.toLowerCase()}</span><strong>{formatNumber(total(measures[section.key]) + custom.filter(item => item.kind === section.key).reduce((sum, item) => sum + total(item.values), 0))} ft²</strong></div>}
    </div>)}
    {custom.filter(item => item.kind === 'other').map(item => <MeasureSection key={item.id} label={item.name || 'Other'} name={item.name} values={item.values} onChange={values => changeCustom(item.id, { values })} onRename={name => changeCustom(item.id, { name })} onRemove={() => removeCustom(item, item.name || 'Other')} />)}
    <button type="button" className="add-floor" onClick={() => newFloor('other')}><Icon name="plus" size={16} />Other floor type</button>
    <div className="measure-total"><span>Total</span><strong>{formatNumber(measuresTotal(data))} ft²</strong></div>
    {measuresTotal(data) > 0 && <MeasureSummary text={measureSummary(data, heading)} />}
  </div>
}

// ---------- Mapa a mano ----------
const CANVAS_W = 1200, CANVAS_H = 900
const inks = ['#1c1c1e', '#007aff', '#ff3b30', '#2f9e57']
export function MapSheet({ pageId, image, onChange }: { pageId: string; image: string; onChange: (image: string) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [ink, setInk] = useState(inks[0])
  const [eraser, setEraser] = useState(false)
  const [width, setWidth] = useState(4)
  const history = useRef<string[]>([])
  const [canUndo, setCanUndo] = useState(false)
  const stroke = useRef<{ x: number; y: number; scale: number; id: number } | null>(null)
  const imageRef = useRef(image)
  useLayoutEffect(() => { imageRef.current = image }, [image])
  const draw = (source: string) => {
    const context = canvas.current?.getContext('2d')
    if (!context) return
    context.clearRect(0, 0, CANVAS_W, CANVAS_H)
    if (!source) return
    const picture = new Image()
    picture.onload = () => { context.globalCompositeOperation = 'source-over'; context.drawImage(picture, 0, 0) }
    picture.src = source
  }
  // Se dibuja la imagen guardada al abrir la página (no al guardar cada trazo).
  useEffect(() => { history.current = []; setCanUndo(false); draw(imageRef.current) }, [pageId])
  const point = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    return { x: (event.clientX - box.left) * CANVAS_W / box.width, y: (event.clientY - box.top) * CANVAS_H / box.height, scale: CANVAS_W / box.width }
  }
  const save = () => { const element = canvas.current; if (element) onChange(element.toDataURL('image/png')) }
  const onDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (stroke.current || (event.pointerType === 'mouse' && event.button !== 0)) return
    event.currentTarget.setPointerCapture(event.pointerId)
    history.current = history.current.concat(imageRef.current).slice(-20); setCanUndo(true)
    const at = point(event)
    stroke.current = { ...at, id: event.pointerId }
    // El grosor se ve igual en pantalla, sea teléfono o computadora.
    const size = (eraser ? width * 5 : width) * at.scale
    const context = event.currentTarget.getContext('2d')!
    context.globalCompositeOperation = eraser ? 'destination-out' : 'source-over'
    context.fillStyle = ink
    context.beginPath(); context.arc(at.x, at.y, size / 2, 0, Math.PI * 2); context.fill()
  }
  const onMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const last = stroke.current
    if (!last || last.id !== event.pointerId) return
    const at = point(event)
    const context = event.currentTarget.getContext('2d')!
    context.globalCompositeOperation = eraser ? 'destination-out' : 'source-over'
    context.strokeStyle = ink; context.lineWidth = (eraser ? width * 5 : width) * at.scale; context.lineCap = 'round'; context.lineJoin = 'round'
    context.beginPath(); context.moveTo(last.x, last.y); context.lineTo(at.x, at.y); context.stroke()
    stroke.current = { ...at, id: last.id }
  }
  const onUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (stroke.current?.id !== event.pointerId) return
    stroke.current = null
    save()
  }
  const undo = () => {
    const previous = history.current.pop()
    if (previous === undefined) return
    setCanUndo(history.current.length > 0)
    draw(previous); onChange(previous)
  }
  const clear = () => {
    if (!window.confirm('Erase the whole drawing?')) return
    history.current = history.current.concat(imageRef.current).slice(-20); setCanUndo(true)
    draw(''); onChange('')
  }
  return <div className="map-sheet">
    <div className="map-tools" role="toolbar" aria-label="Drawing tools">
      {inks.map(color => <button type="button" key={color} className={'map-ink' + (!eraser && ink === color ? ' active' : '')} style={{ '--ink': color } as React.CSSProperties} onClick={() => { setInk(color); setEraser(false) }} aria-label="Color" aria-pressed={!eraser && ink === color} />)}
      <span className="map-sep" />
      {[2, 4, 8].map(size => <button type="button" key={size} className={'map-size' + (width === size ? ' active' : '')} onClick={() => setWidth(size)} aria-label={'Thickness ' + size} aria-pressed={width === size}><i style={{ width: size + 4, height: size + 4 }} /></button>)}
      <span className="map-sep" />
      <button type="button" className={'map-tool' + (eraser ? ' active' : '')} onClick={() => setEraser(value => !value)} aria-pressed={eraser}>Eraser</button>
      <button type="button" className="map-tool" onClick={undo} disabled={!canUndo}>Undo</button>
      <button type="button" className="map-tool danger" onClick={clear}>Clear</button>
    </div>
    <canvas ref={canvas} className="map-canvas" width={CANVAS_W} height={CANVAS_H} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} aria-label="Map drawing canvas" />
  </div>
}

// ---------- Calculadora ----------
const keys = ['C', '(', ')', '÷', '7', '8', '9', '×', '4', '5', '6', '−', '1', '2', '3', '+', '0', '.', '⌫', '=']
export function Calculator({ onClose }: { onClose: () => void }) {
  const [expression, setExpression] = useState('')
  const [result, setResult] = useState<string>('')
  const [copied, setCopied] = useState(false)
  const press = (key: string) => {
    setCopied(false)
    if (key === 'C') { setExpression(''); setResult(''); return }
    if (key === '⌫') { setExpression(current => current.slice(0, -1)); return }
    if (key === '=') {
      const value = evaluate(expression)
      setResult(value === null ? 'Error' : formatNumber(value))
      if (value !== null) setExpression(String(Math.round(value * 100) / 100))
      return
    }
    setExpression(current => current + key)
  }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return
      const map: Record<string, string> = { '*': '×', '/': '÷', '-': '−', Enter: '=', Backspace: '⌫', Escape: 'C' }
      const key = map[event.key] || event.key
      if (keys.includes(key)) { event.preventDefault(); press(key) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  const live = evaluate(expression)
  const copy = () => { const text = result && result !== 'Error' ? result.replace(/,/g, '') : live !== null ? String(live) : ''; if (text) void navigator.clipboard?.writeText(text).then(() => setCopied(true)) }
  return <div className="calculator" role="dialog" aria-label="Calculator">
    <header><b>Calculator</b><button type="button" className="icon-button modal-close" onClick={onClose} aria-label="Close calculator"><Icon name="close" size={16} /></button></header>
    <div className="calc-display"><span>{expression || '0'}</span><strong>{result || (live !== null && /[+−×÷()]/.test(expression) ? '= ' + formatNumber(live) : '')}</strong></div>
    <div className="calc-keys">{keys.map(key => <button type="button" key={key} className={'calc-key' + ('÷×−+='.includes(key) ? ' op' : '') + (key === '=' ? ' equals' : '')} onClick={() => press(key)}>{key}</button>)}</div>
    <button type="button" className="text-button calc-copy" onClick={copy}>{copied ? 'Copied' : 'Copy result'}</button>
  </div>
}
