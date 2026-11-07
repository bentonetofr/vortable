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
const Y1 = 53
/** Frente e costas: linhas das pernas (onde se mede a largura do corpo) e linhas onde o que está fora delas é braço. */
const LEG_Y0 = 52
const LEG_Y1 = 54
const CORRIDOR_Y0 = 40
/** Linhas do ombro (braço dobrado ao correr sobe até aqui) e quanto do ombro fica por fora do corpo. */
const SHOULDER_Y0 = 33
const SHOULDER_KEEP = 0
const CORRIDOR_Y1 = 51
/** Largura máxima do braço (px) e mínima de pixels claros pra contar como braço. */
const MAX_ARM = 11
const MIN_ARM = 2
/** Quantas linhas seguidas sem braço ainda contam como o mesmo braço, e o quanto a borda de fora pode se afastar do começo do braço. */
const MAX_MISSES = 3
const EDGE_DRIFT = 3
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
export function removeArm(sheet: HTMLCanvasElement, body: HTMLCanvasElement, missing: MissingArm, frames: number, keep?: HTMLCanvasElement) {
  const W = sheet.width
  const sctx = sheet.getContext('2d', { willReadFrequently: true })!
  const out = sctx.getImageData(0, 0, sheet.width, sheet.height)
  const b = body.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, body.width, body.height).data
  // O que não é braço (cabelo, calça, bota, faixa...) passa pelas mesmas colunas dele: onde o braço sai, isso volta.
  const low = keep?.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, keep.width, keep.height).data
  let changed = false
  /** Onde o braço foi apagado (pra limpar os pixels soltos que sobram em volta). */
  const marked = new Uint8Array(sheet.width * sheet.height)
  /** Apaga um pixel do braço; se havia outra peça ali (cabelo, calça...), ela fica. */
  const erase = (i: number) => {
    if (low && low[i + 3] > 0) {
      out.data[i] = low[i]; out.data[i + 1] = low[i + 1]; out.data[i + 2] = low[i + 2]; out.data[i + 3] = low[i + 3]
    } else out.data[i + 3] = 0
    marked[i >> 2] = 1
    changed = true
  }

  for (let row = 0; row < 4; row++) {
    const edge = armEdge(missing, row)
    if (!edge) continue
    const dir = edge === 'l' ? 1 : -1
    for (let col = 0; col < frames; col++) {
      const ox = col * FRAME
      const oy = row * FRAME
      const px = (x: number, y: number) => ((oy + y) * W + ox + x) * 4
      // De frente e de costas o braço fica POR FORA do corpo: tudo que passa da borda de fora das pernas, do peito
      // pra baixo, é braço (parado, andando ou correndo, com o braço dobrado ou solto). Mais robusto que seguir contornos.
      if (row === 0 || row === 2) {
        let lo = FRAME, hi = -1
        for (let y = LEG_Y0; y <= LEG_Y1; y++) {
          for (let x = 0; x < FRAME; x++) if (b[px(x, y) + 3] > 0) { if (x < lo) lo = x; if (x > hi) hi = x }
        }
        if (hi >= lo) {
          for (let y = SHOULDER_Y0; y <= CORRIDOR_Y1; y++) {
            // do peito pra baixo, tudo fora das pernas; nas linhas do ombro sobra um pedaço (o coto)
            const keep = y < CORRIDOR_Y0 ? SHOULDER_KEEP : 0
            const from = edge === 'l' ? 0 : hi + 1 + keep
            const to = edge === 'l' ? lo - 1 - keep : FRAME - 1
            for (let x = from; x <= to; x++) {
              if (out.data[px(x, y) + 3] !== 0) erase(px(x, y))
            }
          }
          continue
        }
      }
      // O braço é um bloco seguido de linhas coladas na mesma borda de fora. Linhas mais pra dentro (o quadril e as pernas,
      // que também têm "contorno, claro, contorno") não são braço: o bloco acaba ali.
      let last = -1
      let edge0 = -1
      let misses = 0
      let cutX = -1
      let firstY = -1
      for (let y = Y0; y <= Y1; y++) {
        // primeiro pixel do corpo vindo da borda de fora (o contorno)
        let x = edge === 'l' ? 0 : FRAME - 1
        while (x >= 0 && x < FRAME && b[px(x, y) + 3] === 0) x += dir
        if (x < 0 || x >= FRAME) { if (last >= 0 && ++misses > MAX_MISSES) break; continue }
        const start = x
        // já achou o braço e esta linha começa bem mais pra dentro: é o quadril ou a perna
        if (edge0 >= 0 && Math.abs(start - edge0) > EDGE_DRIFT) { if (last >= 0 && ++misses > MAX_MISSES) break; continue }
        const outline = lum(b, px(start, y)) + OUTLINE_SLACK
        const dark = (xx: number) => b[px(xx, y) + 3] > 0 && lum(b, px(xx, y)) <= outline
        // 1) pula o contorno de fora
        while (x >= 0 && x < FRAME && dark(x)) x += dir
        // 2) conta o braço (pixels claros)
        let light = 0
        while (x >= 0 && x < FRAME && b[px(x, y) + 3] > 0 && !dark(x) && light <= MAX_ARM) { x += dir; light++ }
        // 3) acabou num contorno ou num buraco, com braço de verdade: apaga do começo até aí (sem o contorno do tronco)
        if (light < MIN_ARM || light > MAX_ARM || x < 0 || x >= FRAME) { if (last >= 0 && ++misses > MAX_MISSES) break; continue }
        if (edge0 < 0) { edge0 = start; cutX = x; firstY = y }
        misses = 0
        for (let xx = start; xx !== x; xx += dir) erase(px(xx, y))
        last = y
      }
      // Acima da primeira linha em que o braço aparece solto ele está colado no ombro: o que passa das costas do tronco
      // (o ombro e a parte de cima do braço, que parece uma asa) também é braço e sai. As costas do tronco ficam no
      // contorno em que o braço acabou.
      if (cutX >= 0 && firstY > SHOULDER_Y0) {
        const outlineColor = [b[px(cutX, firstY)], b[px(cutX, firstY) + 1], b[px(cutX, firstY) + 2]]
        for (let y = SHOULDER_Y0; y < firstY; y++) {
          let x = edge === 'l' ? 0 : FRAME - 1
          for (; x !== cutX; x += dir) if (out.data[px(x, y) + 3] !== 0) erase(px(x, y))
          // a borda nova do tronco ganha o contorno
          const i = px(cutX, y)
          if (out.data[i + 3] !== 0 && lum(out.data, i) > lum(b, px(cutX, firstY)) + OUTLINE_SLACK) {
            out.data[i] = outlineColor[0]; out.data[i + 1] = outlineColor[1]; out.data[i + 2] = outlineColor[2]; changed = true
          }
        }
      }
      // sobras: o contorno de baixo da mão (uma tira escura solta, sem nada de claro) nas duas linhas logo abaixo
      for (let y = last + 1; last >= 0 && y <= last + 2 && y < FRAME; y++) {
        let x = edge === 'l' ? 0 : FRAME - 1
        while (x >= 0 && x < FRAME && b[px(x, y) + 3] === 0) x += dir
        if (x < 0 || x >= FRAME || Math.abs(x - edge0) > EDGE_DRIFT) continue
        const start = x
        const outline = lum(b, px(start, y)) + OUTLINE_SLACK
        let n = 0
        while (x >= 0 && x < FRAME && b[px(x, y) + 3] > 0 && lum(b, px(x, y)) <= outline && n <= MAX_ARM) { x += dir; n++ }
        // só vale se for uma tira só de contorno, que termina num buraco (não é o tronco)
        if (n < 1 || n > MAX_ARM || x < 0 || x >= FRAME || b[px(x, y) + 3] !== 0) continue
        for (let xx = start; xx !== x; xx += dir) erase(px(xx, y))
      }
    }
  }
  // pixels soltos (sem vizinho) colados onde o braço estava: sobras do contorno
  if (changed) {
    const H = sheet.height
    const alive = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && out.data[(y * W + x) * 4 + 3] > 0
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (!alive(x, y)) continue
        let near = false
        for (let dy = -2; dy <= 2 && !near; dy++) for (let dx = -2; dx <= 2; dx++) if (x + dx >= 0 && x + dx < W && y + dy >= 0 && y + dy < H && marked[(y + dy) * W + x + dx]) { near = true; break }
        if (!near) continue
        let n = 0
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && alive(x + dx, y + dy)) n++
        if (n <= 1) out.data[(y * W + x) * 4 + 3] = 0
      }
    }
    sctx.putImageData(out, 0, 0)
  }
}
