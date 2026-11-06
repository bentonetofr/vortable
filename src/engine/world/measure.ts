// ────────────────────────────────────────────────────────
// Medidas do mundo, pra régua do editor: 1 tile (32 px) = 1 metro.
// A escala combina com os bonecos (um adulto tem ~1,6 tile de altura, ≈ 1,7 m)
// e com as portas e móveis do catálogo. Mudar METERS_PER_TILE (em types.ts)
// muda todas as medidas de uma vez.
// ────────────────────────────────────────────────────────

import { METERS_PER_TILE, TILE } from '../types'

export interface Ruler {
  x0: number
  y0: number
  x1: number
  y1: number
}

/** Metros → pixels do mundo. */
export const metersToPx = (m: number) => (m / METERS_PER_TILE) * TILE

/** Pixels do mundo → metros. */
export const pxToMeters = (px: number) => (px / TILE) * METERS_PER_TILE

const nf = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

/** "12,4 m" (até 1 casa decimal; abaixo de 1 m, em centímetros). */
export function formatMeters(px: number) {
  const m = pxToMeters(px)
  return m < 1 ? `${Math.round(m * 100)} cm` : `${nf.format(m)} m`
}

const CARDINALS = ['N', 'NE', 'L', 'SE', 'S', 'SO', 'O', 'NO']

/** Direção da régua como bússola: 0° = norte (pra cima), sentido horário. */
export function bearing(r: Ruler) {
  const deg = ((Math.atan2(r.x1 - r.x0, -(r.y1 - r.y0)) * 180) / Math.PI + 360) % 360
  return { deg, cardinal: CARDINALS[Math.round(deg / 45) % 8] }
}

export const rulerLength = (r: Ruler) => Math.hypot(r.x1 - r.x0, r.y1 - r.y0)

// ── Tipos de régua ──────────────────────────────────────
// linha = distância e direção · rect = largura × altura e área · circle = raio, diâmetro e área ·
// cone = alcance, abertura e área (setor de círculo, como um cone de magia ou de visão).

export type RulerMode = 'line' | 'rect' | 'circle' | 'cone'
export const RULER_MODES: RulerMode[] = ['line', 'rect', 'circle', 'cone']
export const CONE_ANGLES = [30, 60, 90, 120]

/** Pixels quadrados do mundo → metros quadrados. */
export const areaToM2 = (px2: number) => px2 * pxToMeters(1) ** 2

const nf0 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 })

/** "24,0 m²" (até 100 m², 1 casa decimal; acima, inteiro com separador de milhar). */
export function formatArea(px2: number) {
  const m2 = areaToM2(px2)
  return m2 < 100 ? `${nf.format(m2)} m²` : `${nf0.format(m2)} m²`
}

/** O retângulo da régua (cantos opostos), já normalizado. */
export function rulerRect(r: Ruler) {
  const x = Math.min(r.x0, r.x1), y = Math.min(r.y0, r.y1)
  const w = Math.abs(r.x1 - r.x0), h = Math.abs(r.y1 - r.y0)
  return { x, y, w, h, area: w * h, perimeter: 2 * (w + h) }
}

/** O círculo da régua: o centro é o primeiro ponto e o raio vai até o segundo. */
export function rulerCircle(r: Ruler) {
  const radius = rulerLength(r)
  return { cx: r.x0, cy: r.y0, radius, area: Math.PI * radius * radius, circumference: 2 * Math.PI * radius }
}

/** O cone da régua: a ponta é o primeiro ponto, o eixo vai até o segundo e `angle` (graus) é a abertura total. */
export function rulerCone(r: Ruler, angle: number) {
  const range = rulerLength(r)
  const axis = Math.atan2(r.y1 - r.y0, r.x1 - r.x0)
  const half = (angle * Math.PI) / 360
  return { range, axis, half, area: (angle / 360) * Math.PI * range * range, chord: 2 * range * Math.sin(half) }
}

/** O passo (em metros) das marcas da régua: o menor "redondo" que deixa as marcas separadas na tela. */
export function tickStepMeters(zoom: number, minGapPx = 9) {
  const pxPerMeter = (TILE / METERS_PER_TILE) * zoom
  for (const step of [1, 2, 5, 10, 20, 50, 100, 200, 500]) if (step * pxPerMeter >= minGapPx) return step
  return 1000
}
