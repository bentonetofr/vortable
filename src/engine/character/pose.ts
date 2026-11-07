// ────────────────────────────────────────────────────────
// Pose sentada (Appearance.pose = 'sitting'): pra quem não anda. O LPC só desenha em pé, então o boneco pronto é
// rearranjado quadro a quadro, sempre DE PERFIL (é o que deixa claro que ele está sentado): o tronco desce até o chão e as
// pernas, tiradas do quadro "parado", giram 90° e ficam deitadas no chão, esticadas pra frente, com os pés (virados pra cima)
// na ponta. Esquerda e direita olham pro lado delas; de frente e de costas usa o perfil virado pra direita.
// Nas animações de andar e correr as pernas ficam paradas e o corpo balança: ele se arrasta.
// ────────────────────────────────────────────────────────

/** Lado do quadro do LPC (o mesmo FRAME de compose.ts). */
const FRAME = 64
/** Linha do quadro onde o boneco em pé é cortado: acima, o tronco; abaixo, as pernas e os pés. */
const SPLIT = 47
/** Quanto o tronco desce até o chão. */
const DROP = 7
/** Última linha do desenho (os pés). */
const FLOOR = 62
/** Primeira linha das pernas deitadas (a altura do quadril sentado). */
const LEGS_TOP = SPLIT + DROP - 3
/** Comprimento das pernas deitadas (colunas), do quadril à ponta dos pés. */
const LEG_LEN = 25
/** Vistas do LPC que usam cada perfil: linha 1 = olhando pra esquerda, linha 3 = pra direita. */
const PROFILE = [3, 1, 3, 3] as const

/** Lê um quadro (64×64) de uma folha. */
function frameOf(sheet: HTMLCanvasElement, col: number, row: number) {
  return sheet.getContext('2d', { willReadFrequently: true })!.getImageData(col * FRAME, row * FRAME, FRAME, FRAME)
}

const put = (dst: ImageData, x: number, y: number, src: ImageData, sx: number, sy: number) => {
  if (x < 0 || x >= FRAME || y < 0 || y >= FRAME) return
  const si = (sy * FRAME + sx) * 4
  if (src.data[si + 3] === 0) return
  const di = (y * FRAME + x) * 4
  dst.data[di] = src.data[si]
  dst.data[di + 1] = src.data[si + 1]
  dst.data[di + 2] = src.data[si + 2]
  dst.data[di + 3] = src.data[si + 3]
}

/** Colunas ocupadas por `src` entre as linhas y0 e y1. */
function span(src: ImageData, y0: number, y1: number) {
  let x0 = FRAME, x1 = -1
  for (let y = y0; y <= y1; y++) {
    for (let x = 0; x < FRAME; x++) {
      if (src.data[(y * FRAME + x) * 4 + 3] === 0) continue
      if (x < x0) x0 = x
      if (x > x1) x1 = x
    }
  }
  return x1 < x0 ? { x0: 24, x1: 40 } : { x0, x1 }
}

/**
 * As pernas de perfil: o bloco de baixo do quadro parado gira 90° (os pés, que estavam embaixo, vão pra frente), é esticado
 * até LEG_LEN colunas e achatado pra altura do quadril ao chão. `right`: olhando pra direita (senão, pra esquerda).
 */
function drawLegs(dst: ImageData, legs: ImageData, upper: ImageData, right: boolean) {
  const torso = span(upper, SPLIT - 8, SPLIT - 1)
  const body = span(legs, SPLIT, FLOOR)
  const width = body.x1 - body.x0 + 1
  const thick = FLOOR - LEGS_TOP + 1
  // o quadril fica um pouco pra dentro do tronco, do lado das costas
  const hip = right ? torso.x0 + 4 : torso.x1 - 4
  for (let y = LEGS_TOP; y <= FLOOR; y++) {
    const t = (y - LEGS_TOP) / thick
    // o lado da frente do desenho vira "pra cima": direita olha pra direita (a frente do pé é a direita do desenho)
    const u = right ? body.x1 - Math.floor(t * width) : body.x0 + Math.floor(t * width)
    for (let k = 0; k < LEG_LEN; k++) {
      const v = Math.min(FLOOR, SPLIT + Math.floor((k * (FLOOR - SPLIT + 1)) / LEG_LEN))
      put(dst, right ? hip + k : hip - k, y, legs, u, v)
    }
  }
}

/**
 * Passa a folha `sheet` (cols × 4 quadros, em pé) pra pose sentada, no lugar.
 * `rest` = a folha da animação "parado" do mesmo boneco: de lá vêm as pernas.
 */
/**
 * Cavalgando (`pose = 'riding'`, só usada pela montaria): o boneco fica parado em cima do cavalo. Todos os quadros da folha
 * viram o quadro parado da mesma vista, então as pernas (e os braços) não balançam enquanto o cavalo anda.
 */
export function ridingSheet(sheet: HTMLCanvasElement, rest: HTMLCanvasElement, cols: number) {
  const ctx = sheet.getContext('2d', { willReadFrequently: true })!
  for (let row = 0; row < 4; row++) {
    const still = frameOf(rest, 0, row)
    for (let col = 0; col < cols; col++) {
      ctx.clearRect(col * FRAME, row * FRAME, FRAME, FRAME)
      ctx.putImageData(still, col * FRAME, row * FRAME)
    }
  }
}

export function sitSheet(sheet: HTMLCanvasElement, rest: HTMLCanvasElement, cols: number) {
  const ctx = sheet.getContext('2d', { willReadFrequently: true })!
  const done: ImageData[][] = []
  for (let row = 0; row < 4; row++) {
    const src = PROFILE[row]
    const legs = frameOf(rest, 0, src)
    done.push(Array.from({ length: cols }, (_, col) => {
      const upper = frameOf(sheet, col, src)
      const out = ctx.createImageData(FRAME, FRAME)
      drawLegs(out, legs, upper, src === 3)
      for (let y = 0; y < SPLIT; y++) for (let x = 0; x < FRAME; x++) put(out, x, y + DROP, upper, x, y)
      return out
    }))
  }
  done.forEach((frames, row) => frames.forEach((f, col) => ctx.putImageData(f, col * FRAME, row * FRAME)))
}
