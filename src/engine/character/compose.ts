// ────────────────────────────────────────────────────────
// Monta o boneco: pega as camadas de cada item escolhido (corpo, cabeça,
// roupa, cabelo...), troca as cores de cada canal pela cor escolhida e
// empilha tudo (pela ordem zPos do LPC) numa folha só por animação.
// O jogo desenha 1 sprite por boneco, não 15.
// ────────────────────────────────────────────────────────

import Phaser from 'phaser'
import { layerDir, loadCharacterData, type CharItem, type CharacterData } from './catalog'
import { PROC_DEFS, paintProc, type ProcDef } from './proc'
import { reshapeSheet } from './reshape'
import { removeArm } from './arm'
import { ridingSheet, sitSheet } from './pose'
import { applyStreak, streakSpec, STREAK_SLOT } from './streak'
import type { Appearance, AppearanceItem, Dir } from '../types'

export const FRAME = 64
export const DIR_ROWS: Dir[] = ['up', 'left', 'down', 'right']

/** Animações LPC: quadros por linha; linhas sempre up, left, down, right. */
export const ANIMS = {
  walk: { frames: 9, rate: 10 },
  run: { frames: 8, rate: 12 },
  idle: { frames: 2, rate: 2 },
} as const
export type AnimName = keyof typeof ANIMS

const imageCache = new Map<string, Promise<HTMLImageElement>>()

function loadImage(url: string): Promise<HTMLImageElement> {
  let p = imageCache.get(url)
  if (!p) {
    p = new Promise((resolve, reject) => {
      const img = new Image()
      img.onload = () => resolve(img)
      img.onerror = () => {
        imageCache.delete(url) // deixa tentar de novo depois
        reject(new Error(`não carregou ${url}`))
      }
      img.src = url
    })
    imageCache.set(url, p)
  }
  return p
}

function hexToRgb(hex: string): number {
  return parseInt(hex.replace('#', ''), 16)
}

/** Mapa cor-original → cor-nova de todos os canais de um item escolhido. */
function colorMap(data: CharacterData, item: CharItem, chosen: AppearanceItem, skin: string) {
  const map = new Map<number, number>()
  for (const ch of item.colors ?? []) {
    // canal de pele: segue o corpo (itens "matchBody") ou quando não escolheram outra cor
    const picked = chosen.colors?.[ch.key]
    const name = ch.material === 'body' && (item.matchBody || !picked) ? skin : picked
    const target = name ? data.palettes[ch.material]?.[name] : undefined
    if (!target) continue
    ch.source.forEach((c, i) => {
      const to = target[Math.min(i, target.length - 1)]
      if (to) map.set(hexToRgb(c), hexToRgb(to))
    })
  }
  return map
}

function recolor(canvas: HTMLCanvasElement, map: Map<number, number>) {
  if (!map.size) return
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const d = img.data
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue
    const swap = map.get((d[i] << 16) | (d[i + 1] << 8) | d[i + 2])
    if (swap !== undefined) {
      d[i] = swap >> 16
      d[i + 1] = (swap >> 8) & 0xff
      d[i + 2] = swap & 0xff
    }
  }
  ctx.putImageData(img, 0, 0)
}

/**
 * Item sem a animação pedida: monta a partir da "walk" (parado = quadro 0
 * de cada direção; correndo = os 8 quadros do passo).
 */
function fromWalk(walk: HTMLImageElement, anim: AnimName) {
  const { frames } = ANIMS[anim]
  const c = document.createElement('canvas')
  c.width = frames * FRAME
  c.height = 4 * FRAME
  const ctx = c.getContext('2d')!
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < frames; col++) {
      const src = anim === 'idle' ? 0 : (col % 8) + 1
      ctx.drawImage(walk, src * FRAME, row * FRAME, FRAME, FRAME, col * FRAME, row * FRAME, FRAME, FRAME)
    }
  }
  return c
}

interface PlacedLayer {
  z: number
  order: number
  url: string
  fallback: boolean
  map: Map<number, number>
  /** Espaço do personagem que gerou a camada. */
  slot: string
  /** Peça desenhada por código: pinta no rosto em vez de carregar imagem. */
  proc?: { def: ProcDef; color?: string }
  /** Versão masculina da mesma camada: vale nas linhas do tronco "liso" (sem peito e/ou sem bunda). */
  alt?: string
  /** Cabelo com mecha: as cores trocadas na mecha e a região dela (streak.ts). */
  streak?: { map: Map<number, number>; def: NonNullable<ReturnType<typeof streakSpec>> }
}

/** Espaços que desenham o braço (corpo, mangas, ombreiras, braçadeiras, luvas): o resto não é apagado junto com ele. */
const ARM_SLOTS = new Set(['body', 'clothes', 'vest', 'jacket', 'armour', 'overalls', 'shoulders', 'arms', 'gloves'])

/** Peças do tronco e da cintura pra baixo que trocam pela versão masculina quando o corpo feminino é "liso". */
const FLAT_SLOTS = new Set(['body', 'clothes', 'vest', 'jacket', 'armour', 'overalls', 'legs', 'belt', 'sash', 'shoulders', 'arms', 'socks', 'apron'])

/** Linhas do quadro que usam o desenho masculino: tronco liso (despeitada) e/ou quadril reto (desbundada). */
export function flatRanges(a: Appearance): [number, number][] {
  if (a.body !== 'female') return []
  const out: [number, number][] = []
  if (a.shape?.bust === -2) out.push([36, 46])
  if (a.shape?.hips === -2) out.push([46, 56])
  return out
}

/** Todas as camadas da aparência, em ordem de desenho. */
function layersOf(data: CharacterData, assetBase: string, a: Appearance, anim: AnimName, only?: string): PlacedLayer[] {
  const out: PlacedLayer[] = []
  let order = 0
  const flat = flatRanges(a).length > 0
  for (const [slot, chosen] of Object.entries(a.slots)) {
    if (only && slot !== only) continue
    const item = data.byId.get(chosen.id)
    if (!item) continue
    if (item.proc) {
      const def = PROC_DEFS.get(item.id)
      if (def) out.push({ z: def.z ?? 102, order: order++, url: '', fallback: false, map: new Map(), slot, proc: { def, color: chosen.colors?.color } })
      continue
    }
    // sem um braço, correr usa os quadros de andar em TODAS as peças: o corpo só tem andar, e o braço da roupa de correr não bate com o dele
    const has = item.anims.includes(anim) && !(a.missingArm && anim === 'run')
    const file = has ? anim : 'walk'
    const map = colorMap(data, item, chosen, a.skin)
    // cabelo com mecha: o mesmo cabelo na cor da mecha (a região é trocada depois)
    const sk = slot === 'hair' && !only ? a.slots[STREAK_SLOT] : undefined
    const streakDef = streakSpec(sk?.id)
    const streak = streakDef && sk?.colors?.color
      ? { map: colorMap(data, item, { ...chosen, colors: Object.fromEntries((item.colors ?? []).filter((c) => c.material === 'hair').map((c) => [c.key, sk.colors!.color])) }, a.skin), def: streakDef }
      : undefined
    for (const layer of item.layers) {
      const dir = layerDir(layer, a.body)
      const rel = chosen.variant ? `${dir}${file}/${chosen.variant}.png` : `${dir}${file}.png`
      const altDir = flat && FLAT_SLOTS.has(slot) && a.body === 'female' ? layer.paths.male : undefined
      const alt = altDir ? assetBase + data.catalog.sheets + (chosen.variant ? `${altDir}${file}/${chosen.variant}.png` : `${altDir}${file}.png`) : undefined
      out.push({ z: layer.z, order: order++, url: assetBase + data.catalog.sheets + rel, fallback: !has, map, slot, ...(alt ? { alt } : {}), ...(streak ? { streak } : {}) })
    }
  }
  return out.sort((x, y) => x.z - y.z || x.order - y.order)
}

/**
 * Folha de uma animação com a aparência inteira (ou só de um espaço, pras miniaturas).
 * Sentado (`pose`): o desenho em pé é rearranjado (pose.ts); as pernas vêm do quadro parado.
 */
export async function composeAnim(assetBase: string, a: Appearance, anim: AnimName, only?: string) {
  const out = await composeStanding(assetBase, a, anim, only)
  if (a.pose === 'sitting' && !only) sitSheet(out, anim === 'idle' ? out : await composeStanding(assetBase, a, 'idle'), ANIMS[anim].frames)
  if (a.pose === 'riding' && !only) ridingSheet(out, anim === 'idle' ? out : await composeStanding(assetBase, a, 'idle'), ANIMS[anim].frames)
  return out
}

async function composeStanding(assetBase: string, a: Appearance, anim: AnimName, only?: string) {
  const data = await loadCharacterData(assetBase)
  const { frames } = ANIMS[anim]
  const out = document.createElement('canvas')
  out.width = frames * FRAME
  out.height = 4 * FRAME
  const octx = out.getContext('2d')!

  const layers = layersOf(data, assetBase, a, anim, only)
  const images = await Promise.all(layers.map((l) => (l.proc ? null : loadImage(l.url).catch((err) => {
    console.warn('[vortable] camada do boneco não carregou:', err.message)
    return null
  }))))
  // versões masculinas (tronco liso / quadril reto)
  const alts = await Promise.all(layers.map((l) => (l.alt ? loadImage(l.alt).catch(() => null) : null)))
  const ranges = flatRanges(a)
  // a cabeça (já na cor da pele) serve de máscara pras marcas do rosto
  let headData: ImageData | null = null
  layers.forEach((l, i) => {
    if (l.proc) {
      if (!headData) return
      for (let row = 0; row < 4; row++) for (let col = 0; col < frames; col++) paintProc(octx, col * FRAME, row * FRAME, headData, col * FRAME, row * FRAME, row, l.proc.def, l.proc.color)
      return
    }
    const img = images[i]
    if (!img) return
    const sheet = document.createElement('canvas')
    sheet.width = out.width
    sheet.height = out.height
    const src = l.fallback ? fromWalk(img, anim) : img
    sheet.getContext('2d', { willReadFrequently: true })!.drawImage(src, 0, 0)
    recolor(sheet, l.map)
    if (l.streak && headData) {
      const tint = document.createElement('canvas')
      tint.width = out.width
      tint.height = out.height
      tint.getContext('2d', { willReadFrequently: true })!.drawImage(src, 0, 0)
      recolor(tint, l.streak.map)
      const spots: { dx: number; dy: number; hx: number; hy: number; row: number }[] = []
      for (let row = 0; row < 4; row++) for (let col = 0; col < frames; col++) spots.push({ dx: col * FRAME, dy: row * FRAME, hx: col * FRAME, hy: row * FRAME, row })
      applyStreak(sheet, tint, headData, spots, l.streak.def)
    }
    const altImg = alts[i]
    if (altImg && ranges.length) {
      // as linhas do tronco liso vêm da versão masculina; o resto, da feminina
      const altSheet = document.createElement('canvas')
      altSheet.width = out.width
      altSheet.height = out.height
      altSheet.getContext('2d', { willReadFrequently: true })!.drawImage(l.fallback ? fromWalk(altImg, anim) : altImg, 0, 0)
      recolor(altSheet, l.map)
      for (let row = 0; row < 4; row++) {
        let y = 0
        const slice = (img: HTMLCanvasElement, y0: number, y1: number) => { if (y1 > y0) octx.drawImage(img, 0, row * FRAME + y0, out.width, y1 - y0, 0, row * FRAME + y0, out.width, y1 - y0) }
        for (const [y0, y1] of ranges) { slice(sheet, y, y0); slice(altSheet, y0, y1); y = y1 }
        slice(sheet, y, FRAME)
      }
    } else octx.drawImage(sheet, 0, 0)
    if (l.slot === 'head') headData = sheet.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, sheet.width, sheet.height)
  })
  // braço faltando: apaga o braço do desenho pronto (a folha do corpo sozinho diz onde ele está), antes do porte
  if (!only && a.missingArm && a.slots.body) {
    const body = await composeStanding(assetBase, { version: 2, body: a.body, skin: a.skin, slots: { body: a.slots.body } }, anim, 'body')
    // tudo que NÃO é do braço (cabelo, cabeça, calça, bota, faixa, capa...), sozinho: onde o braço sai, o que estava ali volta
    const keepSlots = Object.fromEntries(Object.entries(a.slots).filter(([k]) => !ARM_SLOTS.has(k)))
    const keep = Object.keys(keepSlots).length ? await composeStanding(assetBase, { version: 2, body: a.body, skin: a.skin, slots: keepSlots }, anim) : undefined
    removeArm(out, body, a.missingArm, frames, keep)
  }
  // porte (peito, bunda, peso): ajusta o desenho pronto, roupa junto (as miniaturas de um espaço só ficam como estão)
  if (!only) reshapeSheet(out, a, frames)
  return out
}

/**
 * Um quadro só (64×64) da "walk", pra miniaturas: rápido porque recolore
 * só o quadro. Passe uma aparência com só os espaços que quer ver.
 */
export async function composeFrame(assetBase: string, a: Appearance, row = 2, col = 0) {
  const data = await loadCharacterData(assetBase)
  const out = document.createElement('canvas')
  out.width = out.height = FRAME
  const octx = out.getContext('2d')!
  const layers = layersOf(data, assetBase, a, 'walk')
  const images = await Promise.all(layers.map((l) => (l.proc ? null : loadImage(l.url).catch(() => null))))
  let headTile: ImageData | null = null
  layers.forEach((l, i) => {
    if (l.proc) {
      if (headTile) paintProc(octx, 0, 0, headTile, 0, 0, row, l.proc.def, l.proc.color)
      return
    }
    const img = images[i]
    if (!img) return
    const tile = document.createElement('canvas')
    tile.width = tile.height = FRAME
    const tctx = tile.getContext('2d', { willReadFrequently: true })!
    tctx.drawImage(img, col * FRAME, row * FRAME, FRAME, FRAME, 0, 0, FRAME, FRAME)
    recolor(tile, l.map)
    if (l.streak && headTile) {
      const tint = document.createElement('canvas')
      tint.width = tint.height = FRAME
      tint.getContext('2d', { willReadFrequently: true })!.drawImage(img, col * FRAME, row * FRAME, FRAME, FRAME, 0, 0, FRAME, FRAME)
      recolor(tint, l.streak.map)
      applyStreak(tile, tint, headTile, [{ dx: 0, dy: 0, hx: 0, hy: 0, row }], l.streak.def)
    }
    octx.drawImage(tile, 0, 0)
    if (l.slot === 'head') headTile = tctx.getImageData(0, 0, FRAME, FRAME)
  })
  // porte: o quadro entra numa folha de 1 coluna × 4 linhas só pra reaproveitar o ajuste
  if (a.shape && row >= 0) {
    const sheet = document.createElement('canvas')
    sheet.width = FRAME
    sheet.height = 4 * FRAME
    sheet.getContext('2d')!.drawImage(out, 0, row * FRAME)
    reshapeSheet(sheet, a, 1)
    octx.clearRect(0, 0, FRAME, FRAME)
    octx.drawImage(sheet, 0, row * FRAME, FRAME, FRAME, 0, 0, FRAME, FRAME)
  }
  return out
}

/** As três animações (prévia do criador e textura do jogo). */
export async function composeAll(assetBase: string, a: Appearance) {
  const names = Object.keys(ANIMS) as AnimName[]
  const canvases = await Promise.all(names.map((n) => composeAnim(assetBase, a, n)))
  return Object.fromEntries(names.map((n, i) => [n, canvases[i]])) as Record<AnimName, HTMLCanvasElement>
}

/** Qual aparência cada chave já tem montada (trocar de zona não remonta o boneco). */
const built = new WeakMap<Phaser.Textures.TextureManager, Map<string, string>>()

/**
 * Gera (ou regera) as texturas e animações de um boneco no Phaser.
 * Texturas: `${key}:walk`, `${key}:idle`...  Animações: `${key}:walk:down`...
 */
export async function buildCharacter(scene: Phaser.Scene, key: string, assetBase: string, appearance: Appearance) {
  const sig = JSON.stringify(appearance)
  let cache = built.get(scene.textures)
  if (!cache) built.set(scene.textures, (cache = new Map()))
  if (cache.get(key) === sig && scene.textures.exists(`${key}:walk`)) return

  registerSheets(scene, key, await composeAll(assetBase, appearance))
  cache.set(key, sig)
}

/** A chave já está montada com esta assinatura? (o rato usa 'rato' no lugar da aparência) */
export function isBuilt(scene: Phaser.Scene, key: string, sig: string) {
  return built.get(scene.textures)?.get(key) === sig && scene.textures.exists(`${key}:walk`)
}

/** Anota o que está montado em `key` (assim buildCharacter sabe quando precisa refazer). */
export function markBuilt(scene: Phaser.Scene, key: string, sig: string) {
  let cache = built.get(scene.textures)
  if (!cache) built.set(scene.textures, (cache = new Map()))
  cache.set(key, sig)
}

/** Põe as folhas (parado, andando, correndo) no Phaser como texturas e animações de `key`. */
export function registerSheets(scene: Phaser.Scene, key: string, sheets: Record<AnimName, HTMLCanvasElement>) {
  for (const anim of Object.keys(ANIMS) as AnimName[]) {
    const texKey = `${key}:${anim}`
    const { frames, rate } = ANIMS[anim]
    for (const dir of DIR_ROWS) scene.anims.remove(`${texKey}:${dir}`)
    if (scene.textures.exists(texKey)) scene.textures.remove(texKey)

    const tex = scene.textures.addCanvas(texKey, sheets[anim])!
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < frames; col++) tex.add(row * frames + col, 0, col * FRAME, row * FRAME, FRAME, FRAME)
    }
    DIR_ROWS.forEach((dir, row) => {
      // no walk o quadro 0 é a pose parada; o ciclo é 1..8
      const start = anim === 'walk' ? 1 : 0
      scene.anims.create({
        key: `${texKey}:${dir}`,
        frames: Array.from({ length: frames - start }, (_, c) => ({ key: texKey, frame: row * frames + start + c })),
        frameRate: rate,
        repeat: -1,
      })
    })
  }
}
