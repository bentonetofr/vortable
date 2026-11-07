// ────────────────────────────────────────────────────────
// Braço faltando (Appearance.missingArm = 'left' | 'right'): o LPC só tem corpos com os dois braços, então o
// braço é apagado do desenho pronto (corpo e roupa juntos), quadro a quadro. Em todas as vistas o braço fica
// separado do tronco por um traço escuro (o contorno), então, linha a linha, a partir da borda de fora:
//   1. pula o contorno de fora,
//   2. conta os pixels claros do braço (pelo menos 2),
//   3. o primeiro contorno (ou buraco) depois deles é o fim do braço: o que está antes é apagado e esse
//      contorno vira a borda do tronco.
// As linhas em que o braço ainda está colado no tronco (o ombro) não têm esse traço e ficam: sobra o ombro, como
// um coto, que a ombreira cobre. Quem manda é a folha do CORPO sozinho (o traço está nela); o que sai é
// apagado da folha inteira, então mangas, braçadeiras e luvas vão junto.
// Vistas do LPC (linhas): 0 costas, 1 esquerda, 2 frente, 3 direita. De lado só o braço de perto aparece, pendurado
// na metade de trás do corpo.
// ────────────────────────────────────────────────────────

const FRAME = 64
/** Linhas do quadro onde o braço pode estar solto do tronco (do peito às mãos). */
const Y0 = 38
const Y1 = 55
/** Largura máxima do braço (px) e mínima de pixels claros pra contar como braço. */
const MAX_ARM = 11
const MIN_ARM = 2
/** O quanto um pixel pode ser mais claro que o contorno de fora e ainda contar como contorno. */
const OUTLINE_SLACK = 34

export type MissingArm = 'left' | 'right'

/** Por vista: de qual borda da imagem sai o braço que falta ('l' / 'r'), ou null se ele não aparece nessa vista. */
export function armEdge(missing: MissingArm, row: number): 'l' | 'r' | null {
  // de frente o braço direito do personagem fica à esquerda da imagem; de costas, o contrário
  if (row === 2) return missing === 'right' ? 'l' : 'r'
  if (row === 0) return missing === 'right' ? 'r' : 'l'
  // de lado só o braço de perto: olhando pra direita é o direito, pra esquerda é o esquerdo (os dois pendurados atrás)
  if (row === 3) return missing === 'right' ? 'l' : null
  if (row === 1) return missing === 'left' ? 'r' : null
  return null
}

const lum = (d: Uint8ClampedArray, i: number) => d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114

/**
 * Apaga o braço de `sheet` (frames colunas × 4 linhas de quadros de 64), no lugar. `body` é a folha do corpo
 * sozinho, do mesmo tamanho, que diz onde o braço está.
 */
export function removeArm(sheet: HTMLCanvasElement, body: HTMLCanvasElement, missing: MissingArm, frames: number) {
  const W = sheet.width
  const sctx = sheet.getContext('2d', { willReadFrequently: true })!
  const out = sctx.getImageData(0, 0, sheet.width, sheet.height)
  const b = body.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, body.width, body.height).data
  let changed = false

  for (let row = 0; row < 4; row++) {
    const edge = armEdge(missing, row)
    if (!edge) continue
    const dir = edge === 'l' ? 1 : -1
    for (let col = 0; col < frames; col++) {
      const ox = col * FRAME
      const oy = row * FRAME
      const px = (x: number, y: number) => ((oy + y) * W + ox + x) * 4
      let last = -1
      for (let y = Y0; y <= Y1; y++) {
        // primeiro pixel do corpo vindo da borda de fora (o contorno)
        let x = edge === 'l' ? 0 : FRAME - 1
        while (x >= 0 && x < FRAME && b[px(x, y) + 3] === 0) x += dir
        if (x < 0 || x >= FRAME) continue
        const start = x
        const outline = lum(b, px(start, y)) + OUTLINE_SLACK
        const dark = (xx: number) => b[px(xx, y) + 3] > 0 && lum(b, px(xx, y)) <= outline
        // 1) pula o contorno de fora
        while (x >= 0 && x < FRAME && dark(x)) x += dir
        // 2) conta o braço (pixels claros)
        let light = 0
        while (x >= 0 && x < FRAME && b[px(x, y) + 3] > 0 && !dark(x) && light <= MAX_ARM) { x += dir; light++ }
        // 3) acabou num contorno ou num buraco, com braço de verdade: apaga do começo até aí (sem o contorno do tronco)
        if (light < MIN_ARM || light > MAX_ARM || x < 0 || x >= FRAME) continue
        for (let xx = start; xx !== x; xx += dir) {
          out.data[px(xx, y) + 3] = 0
          changed = true
        }
        last = y
      }
      // sobras: o contorno de baixo da mão (uma tira escura solta, sem nada de claro) nas linhas logo abaixo
      for (let y = last + 1; last >= 0 && y <= last + 3 && y < FRAME; y++) {
        let x = edge === 'l' ? 0 : FRAME - 1
        while (x >= 0 && x < FRAME && b[px(x, y) + 3] === 0) x += dir
        if (x < 0 || x >= FRAME) continue
        const start = x
        const outline = lum(b, px(start, y)) + OUTLINE_SLACK
        let n = 0
        while (x >= 0 && x < FRAME && b[px(x, y) + 3] > 0 && lum(b, px(x, y)) <= outline && n <= MAX_ARM) { x += dir; n++ }
        // só vale se for uma tira só de contorno, que termina num buraco (não é o tronco)
        if (n < 1 || n > MAX_ARM || x < 0 || x >= FRAME || b[px(x, y) + 3] !== 0) continue
        for (let xx = start; xx !== x; xx += dir) { out.data[px(xx, y) + 3] = 0; changed = true }
      }
    }
  }
  if (changed) sctx.putImageData(out, 0, 0)
}
