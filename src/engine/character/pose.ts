// ────────────────────────────────────────────────────────
// Pose sentada (Appearance.pose = 'sitting'): pra quem não anda. O LPC só desenha em pé,
// então o boneco pronto é rearranjado quadro a quadro: a metade de cima (cabeça, tronco, braços)
// desce até o chão e as pernas, tiradas do quadro "parado", ficam esticadas pra frente.
//   de frente: as pernas abrem em V, achatadas (vistas de cima, vindo na direção de quem olha)
//   de lado:   as pernas giram 90° e ficam deitadas no chão, apontando pra onde ele olha
//   de costas: só o corpo desce (as pernas ficam escondidas na frente dele)
// Nas animações de andar e correr as pernas ficam paradas e o corpo balança: ele se arrasta.
// ────────────────────────────────────────────────────────

/** Lado do quadro do LPC (o mesmo FRAME de compose.ts). */
const FRAME = 64

/** Linha do quadro onde o boneco em pé é cortado: acima, o tronco; abaixo, as pernas e os pés. */
const SPLIT = 48
/** Quanto o tronco desce até o chão. */
const DROP = 6
/** Última linha do desenho (os pés). */
const FLOOR = 62
/** Onde ficam as pernas deitadas, de frente (linhas do quadro) e de lado. */
const FRONT_TOP = SPLIT + DROP - 2
const SIDE_TOP = SPLIT + DROP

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

/** As colunas ocupadas pela parte de baixo (pernas e pés) do quadro. */
function legSpan(legs: ImageData) {
  let x0 = FRAME, x1 = -1
  for (let y = SPLIT; y <= FLOOR; y++) {
    for (let x = 0; x < FRAME; x++) {
      if (legs.data[(y * FRAME + x) * 4 + 3] === 0) continue
      if (x < x0) x0 = x
      if (x > x1) x1 = x
    }
  }
  return x1 < x0 ? { x0: 24, x1: 40 } : { x0, x1 }
}

/** Centro do tronco na linha do corte (pra onde as pernas saem). */
function hipX(upper: ImageData) {
  let x0 = FRAME, x1 = -1
  for (let y = SPLIT - 6; y < SPLIT; y++) {
    for (let x = 0; x < FRAME; x++) {
      if (upper.data[(y * FRAME + x) * 4 + 3] === 0) continue
      if (x < x0) x0 = x
      if (x > x1) x1 = x
    }
  }
  return x1 < x0 ? 32 : Math.round((x0 + x1) / 2)
}

/** As pernas na vista `row` (0 cima, 1 esquerda, 2 baixo, 3 direita), a partir do quadro parado. */
function drawLegs(dst: ImageData, legs: ImageData, upper: ImageData, row: number) {
  if (row === 0) return
  const { x0, x1 } = legSpan(legs)
  if (row === 2) {
    // de frente: achata (15 linhas viram 11) e abre as duas pernas em V; os pés abrem mais
    const centre = (x0 + x1 + 1) / 2
    const rows = FLOOR - FRONT_TOP + 1
    for (let j = 0; j < rows; j++) {
      const sy = Math.min(FLOOR, SPLIT + Math.round((j * (FLOOR - SPLIT + 1)) / rows))
      const spread = Math.round(0.6 + j * 0.42)
      for (let x = 0; x < FRAME; x++) {
        const left = x + 0.5 < centre
        // a perna da esquerda vai pra esquerda: o pixel de destino `x` vem de `x + spread`
        const sx = left ? x + spread : x - spread
        if (sx < 0 || sx >= FRAME || (sx + 0.5 < centre) !== left) continue
        put(dst, x, FRONT_TOP + j, legs, sx, sy)
      }
    }
    return
  }
  // de lado: as pernas giram 90° e deitam, apontando pra frente
  const xa = hipX(upper)
  const len = FLOOR - SPLIT + 1
  const thick = FLOOR - SIDE_TOP + 1
  const span = x1 - x0 + 1
  for (let y = SIDE_TOP; y <= FLOOR; y++) {
    const t = (y - SIDE_TOP) / thick
    // esquerda: o lado esquerdo do desenho vira "pra cima"; direita: o direito
    const u = row === 1 ? x0 + Math.floor(t * span) : x1 - Math.floor(t * span)
    for (let k = 0; k < len + 2; k++) {
      const x = row === 1 ? xa - k : xa + k
      const v = Math.min(FLOOR, SPLIT + k)
      put(dst, x, y, legs, u, v)
    }
  }
}

/**
 * Passa a folha `sheet` (cols × 4 quadros, em pé) pra pose sentada, no lugar.
 * `rest` = a folha da animação "parado" do mesmo boneco (quadro 0 de cada vista): de lá vêm as pernas.
 */
export function sitSheet(sheet: HTMLCanvasElement, rest: HTMLCanvasElement, cols: number) {
  const ctx = sheet.getContext('2d', { willReadFrequently: true })!
  for (let row = 0; row < 4; row++) {
    const legs = frameOf(rest, 0, row)
    for (let col = 0; col < cols; col++) {
      const upper = frameOf(sheet, col, row)
      const out = ctx.createImageData(FRAME, FRAME)
      drawLegs(out, legs, upper, row)
      for (let y = 0; y < SPLIT; y++) for (let x = 0; x < FRAME; x++) put(out, x, y + DROP, upper, x, y)
      ctx.putImageData(out, col * FRAME, row * FRAME)
    }
  }
}
