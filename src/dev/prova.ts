// Página de apoio (só no `npm run dev`): mostra uma aparência em todos os ângulos e uma galeria de peças por espaço.
import { composeAnim } from '../engine/character/compose'
import { defaultAppearance, itemsForSlot, loadCharacterData, normalizeAppearance } from '../engine/character/catalog'
import type { Appearance } from '../engine/types'

const assetBase = './assets/'
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const data = await loadCharacterData(assetBase)
const area = $<HTMLTextAreaElement>('json')
const out = $<HTMLDivElement>('out')
const KEY = 'prova-aparencia'
area.value = localStorage.getItem(KEY) ?? JSON.stringify({ ...defaultAppearance('muscular') }, null, 1)

const frames = { idle: 2, walk: 9, run: 8 } as const

function appearance(): Appearance {
  const a = JSON.parse(area.value) as Appearance
  return normalizeAppearance(data, a)
}

function draw(sheet: HTMLCanvasElement, cols: number, scale: number, grid: boolean) {
  const wrap = document.createElement('div')
  wrap.className = 'sheet'
  const c = document.createElement('canvas')
  c.width = sheet.width * scale
  c.height = sheet.height * scale
  const ctx = c.getContext('2d')!
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(sheet, 0, 0, c.width, c.height)
  if (grid) {
    ctx.strokeStyle = 'rgba(255,255,255,.25)'
    ctx.lineWidth = 1
    ctx.fillStyle = 'rgba(255,255,255,.7)'
    ctx.font = '10px monospace'
    for (let col = 0; col < cols; col++) {
      for (let row = 0; row < 4; row++) {
        for (let k = 0; k <= 64; k += 8) {
          const x = (col * 64 + k) * scale, y = (row * 64 + k) * scale
          ctx.beginPath(); ctx.moveTo(x, row * 64 * scale); ctx.lineTo(x, (row + 1) * 64 * scale); ctx.stroke()
          ctx.beginPath(); ctx.moveTo(col * 64 * scale, y); ctx.lineTo((col + 1) * 64 * scale, y); ctx.stroke()
        }
        if (col === 0) for (let k = 0; k < 64; k += 8) ctx.fillText(String(k), 2, (row * 64 + k) * scale + 10)
      }
    }
  }
  wrap.append(c)
  return wrap
}

async function show() {
  const a = appearance()
  localStorage.setItem(KEY, JSON.stringify(a, null, 1))
  const anim = $<HTMLSelectElement>('anim').value as keyof typeof frames
  const scale = Number($<HTMLInputElement>('esc').value) || 5
  const sheet = await composeAnim(assetBase, a, anim)
  out.replaceChildren(draw(sheet, frames[anim], scale, $<HTMLInputElement>('grade').checked))
}

async function gallery() {
  const slot = $<HTMLInputElement>('slot').value.trim()
  const base = appearance()
  out.replaceChildren()
  const list = document.createElement('div')
  list.className = 'gal'
  out.append(list)
  for (const item of itemsForSlot(data, slot, base.body)) {
    const a: Appearance = { ...base, slots: { ...base.slots, [slot]: { id: item.id } } }
    const norm = normalizeAppearance(data, a)
    const sheet = await composeAnim(assetBase, norm, 'idle')
    const fig = document.createElement('figure')
    const c = document.createElement('canvas')
    c.width = 64 * 3 * 2
    c.height = 64 * 3
    const ctx = c.getContext('2d')!
    ctx.imageSmoothingEnabled = false
    // de frente (linha 2) e de lado direita (linha 3)
    ctx.drawImage(sheet, 0, 2 * 64, 64, 64, 0, 0, 192, 192)
    ctx.drawImage(sheet, 0, 3 * 64, 64, 64, 192, 0, 192, 192)
    const cap = document.createElement('figcaption')
    cap.textContent = item.id.split('/').pop() + (item.variants ? ` [${item.variants.join(',')}]` : '')
    fig.append(c, cap)
    list.append(fig)
  }
}

Object.assign(window, { composeAnim, data, normalizeAppearance, defaultAppearance })
$('rodar').onclick = () => void show()
$('gal').onclick = () => void gallery()
void show()
