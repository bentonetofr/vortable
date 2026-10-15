// ────────────────────────────────────────────────────────
// Pose sentada (Appearance.pose = 'sitting'): pra quem não anda. O LPC só desenha em pé, então o boneco pronto é
// rearranjado quadro a quadro: a metade de cima (cabeça, tronco, braços) desce até o chão e as pernas, tiradas do quadro
// "parado", ficam esticadas na direção de quem olha (achatadas, como se vistas de cima), com os pés na frente.
// Sentado ele sempre olha pra câmera: as quatro vistas (cima, esquerda, baixo, direita) usam o desenho de frente.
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
/** Primeira linha das pernas esticadas (logo abaixo do quadril, que desceu DROP). */
const LEGS_TOP = SPLIT + DROP - 1
/** A vista de frente (linha 2 do LPC): a única que o sentado usa. */
const FRONT = 2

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

/** Meio das pernas (entre as duas), pra abri-las pros lados. */
function legCentre(legs: ImageData) {
  let x0 = FRAME, x1 = -1
  for (let y = SPLIT; y <= FLOOR; y++) {
    for (let x = 0; x < FRAME; x++) {
      if (legs.data[(y * FRAME + x) * 4 + 3] === 0) continue
      if (x < x0) x0 = x
      if (x > x1) x1 = x
    }
  }
  return x1 < x0 ? 32 : (x0 + x1 + 1) / 2
}

/**
 * As pernas de frente, esticadas na direção da câmera: as linhas de baixo do quadro parado são achatadas pra caber entre o
 * quadril sentado e o chão, e as duas pernas se afastam um pouco (os pés mais que os joelhos), com o centro aberto.
 */
function drawLegs(dst: ImageData, legs: ImageData) {
  const centre = legCentre(legs)
  const rows = FLOOR - LEGS_TOP + 1
  for (let j = 0; j < rows; j++) {
    const t = j / (rows - 1)
    const sy = Math.min(FLOOR, SPLIT + Math.round(t * (FLOOR - SPLIT)))
    // as pernas se abrem do quadril (colado) até os pés (separados)
    const spread = Math.round(0.6 + t * 1.2)
    for (let x = 0; x < FRAME; x++) {
      const left = x + 0.5 < centre
      const sx = left ? x + spread : x - spread
      if (sx < 0 || sx >= FRAME || (sx + 0.5 < centre) !== left) continue
      put(dst, x, LEGS_TOP + j, legs, sx, sy)
    }
  }
}

/**
 * Passa a folha `sheet` (cols × 4 quadros, em pé) pra pose sentada, no lugar.
 * `rest` = a folha da animação "parado" do mesmo boneco: de lá vêm as pernas. Só a vista de frente é usada.
 */
export function sitSheet(sheet: HTMLCanvasElement, rest: HTMLCanvasElement, cols: number) {
  const ctx = sheet.getContext('2d', { willReadFrequently: true })!
  const legs = frameOf(rest, 0, FRONT)
  const frames: ImageData[] = []
  for (let col = 0; col < cols; col++) {
    const upper = frameOf(sheet, col, FRONT)
    const out = ctx.createImageData(FRAME, FRAME)
    drawLegs(out, legs)
    for (let y = 0; y < SPLIT; y++) for (let x = 0; x < FRAME; x++) put(out, x, y + DROP, upper, x, y)
    frames.push(out)
  }
  for (let row = 0; row < 4; row++) frames.forEach((f, col) => ctx.putImageData(f, col * FRAME, row * FRAME))
}
