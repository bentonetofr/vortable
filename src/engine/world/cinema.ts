// ────────────────────────────────────────────────────────
// Câmera de conversa (cena de cinema): o mestre põe o foco num personagem e
// todo mundo vê o rosto dele de perto, parado de frente, respirando, com o
// cenário vivo atrás. Aqui fica a parte do desenho: o boneco ampliado.
//
// O boneco tem 64×64 px; de perto, cada pixel vira um quadradão. Pra ficar
// nítido sem inventar nada, a linha "de frente" do parado passa duas vezes
// pelo Scale2x (EPX, o mesmo da prévia do criador): as bordas escalonadas
// ficam suaves, os detalhes de 1 px (olhos, cicatriz) continuam no lugar, e
// nenhuma cor nova aparece. Com filtro suave na tela, o resultado é o
// MESMO desenho, só mais limpo.
// ────────────────────────────────────────────────────────

import Phaser from 'phaser'
import { DIR_ROWS, FRAME } from '../character/compose'
import { scale2x } from '../ui/scale2x'

const PASSES = 2
/** Quanto a imagem ampliada é maior que a original (2 passadas = 4×). */
export const HI_SCALE = 2 ** PASSES
const IDLE_FRAMES = 2

/** De qual folha (canvas) cada versão ampliada foi feita: se a folha foi refeita, a ampliada também. */
const madeFrom = new WeakMap<Phaser.Textures.TextureManager, Map<string, CanvasImageSource>>()

/** Chave de textura sem o sufixo da animação: "char:r:abc:walk" → "char:r:abc". */
export function baseKey(textureKey: string): string {
  return textureKey.replace(/:(walk|idle|run)$/, '')
}

/**
 * A versão ampliada do boneco parado, de frente (2 quadros). Devolve a textura e a animação, ou null se
 * este boneco não tem folha de "parado" (ex.: o rato), caso em que quem chama usa o desenho normal.
 */
export function hiResFront(scene: Phaser.Scene, base: string): { texture: string; anim: string } | null {
  const idleKey = `${base}:idle`
  if (!scene.textures.exists(idleKey)) return null
  const src = scene.textures.get(idleKey).getSourceImage() as CanvasImageSource & { width: number; height: number }
  if (!src || !src.width) return null
  const hiKey = `${base}:hi`
  const animKey = `${hiKey}:down`

  let cache = madeFrom.get(scene.textures)
  if (!cache) madeFrom.set(scene.textures, (cache = new Map()))
  if (cache.get(hiKey) === src && scene.textures.exists(hiKey) && scene.anims.exists(animKey)) return { texture: hiKey, anim: animKey }

  // só a linha de frente do "parado"
  const row = DIR_ROWS.indexOf('down')
  const crop = document.createElement('canvas')
  crop.width = FRAME * IDLE_FRAMES
  crop.height = FRAME
  crop.getContext('2d')!.drawImage(src, 0, row * FRAME, FRAME * IDLE_FRAMES, FRAME, 0, 0, FRAME * IDLE_FRAMES, FRAME)
  const big = scale2x(crop, PASSES)

  scene.anims.remove(animKey)
  if (scene.textures.exists(hiKey)) scene.textures.remove(hiKey)
  const tex = scene.textures.addCanvas(hiKey, big)
  if (!tex) return null
  tex.setFilter(Phaser.Textures.FilterMode.LINEAR)
  const size = FRAME * HI_SCALE
  for (let i = 0; i < IDLE_FRAMES; i++) tex.add(i, 0, i * size, 0, size, size)
  scene.anims.create({
    key: animKey,
    frames: Array.from({ length: IDLE_FRAMES }, (_, i) => ({ key: hiKey, frame: i })),
    frameRate: 2,
    repeat: -1,
  })
  cache.set(hiKey, src)
  return { texture: hiKey, anim: animKey }
}

/**
 * Câmera de conversa: o cenário fica atrás (desfocado pela interface) com os dois personagens à vista, e os
 * retratos grandes vão por cima, em tela. Aqui, o quanto de chão aparece em volta dos dois (px do mundo) e os
 * limites do zoom.
 */
export const CINEMA_WIDE = { padX: 150, padY: 110, minZoom: 3, maxZoom: 10 }
