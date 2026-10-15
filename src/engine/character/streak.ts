// ────────────────────────────────────────────────────────
// Mechas de cabelo: uma parte do cabelo numa cor diferente (a mecha branca no cabelo ruivo).
// Não tem folha de imagem: depois de montar o cabelo escolhido, os pixels do cabelo que caem na
// região da mecha são trocados pelos da mesma folha pintada na cor da mecha (compose.ts).
// A região é pensada pela cabeça: "direito" e "esquerdo" são do PERSONAGEM (de frente, o lado direito
// dele fica à esquerda de quem olha); de lado só aparece a mecha do lado que está virado pra gente.
// ────────────────────────────────────────────────────────

import type { CharItem, CharSlot } from './catalog'
import { headBox } from './proc'

export const STREAK_SLOT = 'hair_streak'

export type StreakSide = 'R' | 'L'
export type StreakKind = 'front' | 'half' | 'thin'

interface StreakDef { id: string; name: string; kind: StreakKind; side: StreakSide }

const DEFS: StreakDef[] = [
  { id: 'streak/frente_direita', name: 'Mecha da frente (lado direito)', kind: 'front', side: 'R' },
  { id: 'streak/frente_esquerda', name: 'Mecha da frente (lado esquerdo)', kind: 'front', side: 'L' },
  { id: 'streak/metade_direita', name: 'Metade do cabelo (lado direito)', kind: 'half', side: 'R' },
  { id: 'streak/metade_esquerda', name: 'Metade do cabelo (lado esquerdo)', kind: 'half', side: 'L' },
  { id: 'streak/fina_direita', name: 'Mecha fina (lado direito)', kind: 'thin', side: 'R' },
  { id: 'streak/fina_esquerda', name: 'Mecha fina (lado esquerdo)', kind: 'thin', side: 'L' },
]

const BY_ID = new Map(DEFS.map((d) => [d.id, d]))

/** O espaço novo, na aba do cabelo. */
export const STREAK_SLOTS: CharSlot[] = [{ id: STREAK_SLOT, label: 'Mecha de cabelo', group: 'Cabelo' }]

const ALL_BODIES = ['male', 'female', 'muscular', 'teen', 'child'] as CharItem['bodies']

/** As mechas como itens do catálogo (sem folhas de imagem): a cor vem da paleta do cabelo. */
export function streakItems(): CharItem[] {
  return DEFS.map((d) => ({
    id: d.id,
    slot: STREAK_SLOT,
    name: d.name,
    layers: [],
    bodies: ALL_BODIES,
    anims: ['walk', 'idle', 'run'],
    proc: true,
    colors: [{ key: 'color', label: 'Cor da mecha', material: 'hair', source: [] }],
  }))
}

export const streakSpec = (id: string | undefined) => (id ? BY_ID.get(id) : undefined)

/** Esta peça é uma mecha (e não uma peça desenhada no rosto)? */
export const isStreakItem = (id: string) => BY_ID.has(id)

interface Box { x0: number; y0: number; x1: number; y1: number }

/** O pixel (x, y) do quadro está na região da mecha? `row`: 0 cima, 1 esquerda, 2 baixo, 3 direita. */
function inStreak(def: StreakDef, row: number, box: Box, x: number, y: number) {
  const w = box.x1 - box.x0
  const hh = box.y1 - box.y0
  const cx = (box.x0 + box.x1) / 2
  const right = def.side === 'R'
  // quanto o pixel está pro lado do personagem em que a mecha fica (positivo = dentro dele)
  let across: number
  if (row === 2) across = right ? cx - x : x - cx
  else if (row === 0) across = right ? x - cx : cx - x
  else if (row === 3) across = right ? 1 : -1
  else across = right ? -1 : 1
  if (across <= 0) return false
  // frente: de frente a metade de cima do rosto; de lado, a frente da cabeça
  let ahead: number
  if (row === 3) ahead = x - cx
  else if (row === 1) ahead = cx - x
  else ahead = row === 2 ? 1 : -1
  const top = y < box.y0 + hh * 0.5
  if (def.kind === 'half') return true
  if (def.kind === 'front') {
    if (row === 0) return false
    if (row === 2) return y < box.y0 + hh * 0.62
    return ahead > -w * 0.05 && y < box.y0 + hh * 0.6
  }
  // fina: uma faixa estreita da franja
  if (row === 0) return false
  if (row === 2) return across > w * 0.1 && across < w * 0.3 && y < box.y0 + hh * 0.62
  return ahead > w * 0.05 && ahead < w * 0.28 && (top || y < box.y0 + hh * 0.6)
}

/**
 * Troca, em `base` (a folha do cabelo na cor dele), os pixels da região da mecha pelos de `alt` (o
 * mesmo cabelo na cor da mecha). `frames`: onde cada quadro está na folha (px) e onde fica a cabeça
 * correspondente em `head` (a folha da cabeça), com a vista (`row`).
 */
export function applyStreak(
  base: HTMLCanvasElement, alt: HTMLCanvasElement, head: ImageData,
  frames: { dx: number; dy: number; hx: number; hy: number; row: number }[], def: StreakDef,
) {
  const bctx = base.getContext('2d', { willReadFrequently: true })!
  const img = bctx.getImageData(0, 0, base.width, base.height)
  const from = alt.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, alt.width, alt.height)
  for (const f of frames) {
    const box = headBox(head, f.hx, f.hy)
    if (!box) continue
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        const i = ((f.dy + y) * img.width + f.dx + x) * 4
        if (img.data[i + 3] === 0 || !inStreak(def, f.row, box, x, y)) continue
        img.data[i] = from.data[i]
        img.data[i + 1] = from.data[i + 1]
        img.data[i + 2] = from.data[i + 2]
      }
    }
  }
  bctx.putImageData(img, 0, 0)
}
