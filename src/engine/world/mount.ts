// ────────────────────────────────────────────────────────
// Montaria: um NPC cujo corpo é o cavalo (`tlou/body/cavalo`) ou o lobo gigante (`tlou/body/lobo`) pode ser montado por quem joga. Perto dele aparece um botão
// "Montar" (no PC e, como botão solto, no celular; a tecla E faz o mesmo). Montado, o jogador controla o cavalo (mais
// rápido) e o boneco dele aparece por cima, sentado na garupa. A conta toda do desenho mora aqui: quem monta, quem vê
// os outros montados e o botão.
// ────────────────────────────────────────────────────────

import type { Appearance, ZoneNpc } from '../types'
import { h, injectStyle } from '../ui/dom'

/** O corpo (peça do criador de personagem) que faz um NPC ser um cavalo. */
export const HORSE_BODY = 'tlou/body/cavalo'
/** Até que distância (px) do cavalo o botão de montar aparece. */
export const MOUNT_RANGE = 46
/** Quão mais rápido o cavalo é (em relação ao boneco a pé). */
export const HORSE_SPEED = 1.6
/** Quanto o cavaleiro sobe (px) em cima do cavalo, pra o quadril ficar na altura do lombo. */
export const RIDER_LIFT = 17
/** Caixa dos pés do cavalo (px do mundo): mais comprida que a do boneco. */
export const HORSE_FEET = { w: 30, h: 12 }

/** O lobo gigante também se monta (ele já é grande: a escala dele é a `height` da aparência). */
export const WOLF_BODY = 'tlou/body/lobo'

export const isHorseAppearance = (a: Appearance | undefined | null) => a?.slots?.body?.id === HORSE_BODY
export const isMountAppearance = (a: Appearance | undefined | null) => a?.slots?.body?.id === HORSE_BODY || a?.slots?.body?.id === WOLF_BODY
export const isHorse = (n: ZoneNpc) => isMountAppearance(n.appearance)

/** As medidas da montaria: escala do bicho, altura do lombo, caixa dos pés, velocidade e sombra. */
export interface MountSpec { scale: number; lift: number; /** Mais altura do cavaleiro quando o bicho vem de frente (o lombo fica atrás da cabeça dele). */ frontLift: number; feet: { w: number; h: number }; speed: number; blob: [number, number] }

export function mountSpec(a: Appearance | undefined | null): MountSpec {
  if (a?.slots?.body?.id === WOLF_BODY) {
    const scale = a.height ?? 1.9
    return { scale, lift: Math.round(21 * scale), frontLift: Math.round(19 * scale), feet: { w: 40, h: 16 }, speed: 1.7, blob: [0.9 * scale * 0.75, 0.9 * scale * 0.6] }
  }
  return { scale: 1, lift: RIDER_LIFT, frontLift: 0, feet: HORSE_FEET, speed: HORSE_SPEED, blob: [1.3, 0.8] }
}

/** O cavalo mais perto de (x, y) dentro do alcance, ignorando os que já estão montados. */
export function nearestHorse(npcs: readonly ZoneNpc[], x: number, y: number, skip: ReadonlySet<string>): ZoneNpc | null {
  let best: ZoneNpc | null = null
  let bestD = MOUNT_RANGE
  for (const n of npcs) {
    if (!isHorse(n) || skip.has(n.id)) continue
    const d = Math.hypot(n.x - x, n.y - y)
    if (d <= bestD) { best = n; bestD = d }
  }
  return best
}

/** Altura do cavaleiro em cima do bicho, olhando pra `dir`. */
export const riderLift = (spec: MountSpec, dir: string) => spec.lift + (dir === 'down' ? spec.frontLift : 0)

/** O cavaleiro fica atrás do cavalo só quando olha pra frente (o cavalo vem de frente, com a cabeça na frente dele). */
export const riderDepthOffset = (dir: string) => (dir === 'down' ? -0.2 : 0.2)

const CSS = `
.vt-mount {
  position: absolute; z-index: 40; left: 50%; bottom: 76px; transform: translateX(-50%);
  display: none; align-items: center; gap: 8px; padding: 10px 20px; border-radius: 999px;
  border: 1px solid rgba(255, 214, 140, .75); background: rgba(24, 18, 12, .88); color: #ffe9c2;
  font: 600 14px/1 system-ui, sans-serif; letter-spacing: .02em; cursor: pointer; user-select: none; -webkit-user-select: none;
  touch-action: manipulation; box-shadow: 0 4px 14px rgba(0, 0, 0, .45);
}
.vt-mount.vt-mount--on { display: inline-flex; }
.vt-mount:hover { background: rgba(48, 34, 20, .94); }
.vt-mount kbd { font: 700 11px/1 system-ui, sans-serif; padding: 3px 6px; border-radius: 5px; background: rgba(255, 233, 194, .18); }
.vt-mount--touch { left: auto; right: 16px; bottom: 150px; transform: none; padding: 14px 18px; font-size: 15px; }
.vt-mount--touch kbd { display: none; }
`

/** O botão solto por cima do jogo: Montar / Desmontar. */
export class MountButton {
  private el: HTMLButtonElement
  private label = ''

  constructor(parent: HTMLElement, onClick: () => void) {
    injectStyle('mount', CSS)
    if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative'
    const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches
    this.el = h('button', { type: 'button', class: `vt-mount${touch ? ' vt-mount--touch' : ''}` })
    // não deixa o clique virar movimento nem tirar o foco do jogo
    this.el.addEventListener('pointerdown', (e) => e.stopPropagation())
    this.el.addEventListener('click', (e) => { e.stopPropagation(); onClick() })
    parent.append(this.el)
  }

  /** Mostra o botão com este texto (a tecla E aparece ao lado, no PC). */
  show(label: string) {
    if (this.label !== label) {
      this.label = label
      this.el.replaceChildren(label, h('kbd', {}, 'E'))
    }
    this.el.classList.add('vt-mount--on')
  }

  hide() {
    this.el.classList.remove('vt-mount--on')
  }

  destroy() {
    this.el.remove()
  }
}
