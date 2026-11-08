// ────────────────────────────────────────────────────────
// Formatos de dados do Vortable. Tudo aqui é JSON puro: é o que vai
// ser salvo (hoje no navegador, depois no Supabase do Vorterium).
// ────────────────────────────────────────────────────────

export const TILE = 32

/** Escala do mundo: quantos metros vale um tile (a régua do editor mede com isto). */
export const METERS_PER_TILE = 1

export type Dir = 'up' | 'left' | 'down' | 'right'

/** Uma zona: um pedaço do mundo carregado de uma vez. */
export interface ZoneData {
  version: 1
  id: string
  name: string
  /** Tamanho em tiles. */
  width: number
  height: number
  /** Terreno que cobre a zona inteira por baixo de tudo. */
  base: string
  /**
   * Terreno de cada vértice da grade, (width+1) × (height+1), linha a linha.
   * '' = terreno base. As bordas entre terrenos saem daqui (autotile).
   */
  corners: string[]
  /**
   * Camada por cima do chão (molduras de teto, tapetes), no mesmo formato
   * de `corners`; '' = nada. Ausente = camada vazia.
   */
  overlay?: string[]
  /** Cercas, uma por TILE (width × height, linha a linha); '' = nada. */
  fences?: string[]
  /**
   * Cômodos (ferramenta Cômodo do editor), um valor por VÉRTICE como
   * `corners`: o estilo "piso|parede|moldura|altura" ou '' (fora). O jogo
   * não lê isto: piso, parede e moldura já ficam gravados em corners/overlay.
   */
  rooms?: string[]
  objects: ZoneObject[]
  /** Onde a zona fica (ar livre, interior...). A hora e o tempo vêm do mundo (WorldData.sky). */
  lighting?: ZoneLighting
  /** Som ambiente (painel Sons). Ausente = automático. */
  sound?: ZoneSound
  /** Luzes soltas (ferramenta Luz), além das que os objetos já têm. */
  lights?: ZoneLight[]
  /** NPCs fixos (gerador de NPCs do editor): ficam parados na zona até o mestre remover. */
  npcs?: ZoneNpc[]
  /** Saídas: áreas que levam a outra zona (porta, escada, borda do mapa). */
  portals: Portal[]
  /** Onde o jogador aparece quando entra no mundo por esta zona, em pixels. */
  spawn: { x: number; y: number }
}

/**
 * Uma saída: retângulo (px) que, ao ser pisado, leva pra outra zona. Quem
 * chega por uma saída aparece no meio da saída de destino.
 */
export interface Portal {
  id: string
  name: string
  x: number
  y: number
  w: number
  h: number
  /** Pra onde leva (zona + saída de lá). null = ainda não ligada. */
  to: { zone: string; portal: string } | null
}

/**
 * Onde a zona fica e que horas são lá.
 *   outdoor     = ao ar livre: a cor do céu muda com a hora, o sol faz sombra
 *   indoor      = interior: mais escuro que lá fora; de dia entra luz pelas janelas
 *   underground = caverna/masmorra: nunca vê o sol; a escuridão tem a cor `tint`
 */
export interface ZoneLighting {
  place: 'outdoor' | 'indoor' | 'underground'
  /** Subterrâneo: a cor da escuridão (quanto mais escura, mais breu). */
  tint?: string
  /** Sombras do sol (ao ar livre). Padrão: ligadas. */
  sunShadows?: boolean
  /** Vaga-lumes, poeira, faíscas e fumaça. Padrão: ligados. */
  particles?: boolean
  /** Vento ao ar livre, 0 (parado) a 1 (ventania). Ausente = brisa. Dentro de casa não venta. */
  wind?: number
  /** Sombra de nuvens passando (ao ar livre, de dia). Padrão: ligada. */
  clouds?: boolean
}

/**
 * Hora e tempo do MUNDO: valem em todas as zonas ao mesmo tempo (a zona só
 * decide onde fica: ar livre, interior ou subterrâneo). Ausente = ciclo
 * dia/noite de DAY_MINUTES minutos, tempo limpo.
 */
export interface WorldSky {
  /** null = ciclo dia/noite automático (o relógio do mundo); número = hora fixa (0–24). */
  hour: number | null
  /** Ciclo: quantos minutos reais dura um dia. */
  dayMinutes?: number
  /** Tempo: chuva, neve, neblina... (weather.ts). Ausente = limpo. */
  weather?: string
}

export const DAY_MINUTES = 24

/**
 * Som da zona. auto (padrão): as camadas seguem o mundo (tempo, hora,
 * árvores, fogo e água perto). layers: camadas postas à mão, com volume
 * 0–1 (somam ao automático: vale o maior).
 */
export interface ZoneSound {
  auto?: boolean
  layers?: Record<string, number>
}

/** Um NPC parado na zona: o boneco (aparência de personagem comum) e onde ele fica, em px (os pés). */
export interface ZoneNpc {
  id: string
  name: string
  /** Ocupação, só pra mestre se localizar ("Bibliotecária", "Guarda do palácio"...). */
  role: string
  appearance: Appearance
  x: number
  y: number
  dir: Dir
  /** Mostra o nome em cima da cabeça. Desligado por padrão. */
  showName?: boolean
  /** NPC especial: a chave do personagem dele na ficha (a aparência acompanha a ficha). Sem ela, é um NPC comum. */
  sheet?: string
  /** Montado: o animal (cavalo, lobo…) em que este NPC está sentado. O NPC e o animal viram um conjunto parado no mesmo ponto. */
  steed?: NpcSteed
  /** Na garupa: o id do NPC montado (com `steed`) em cujo animal este NPC vai sentado atrás. Fica parado junto, no ponto dele. */
  rides?: string
}

/** O animal em que um NPC está montado (com o id e o nome que ele tinha como NPC, pra voltar a ser um quando o cavaleiro descer). */
export interface NpcSteed { id: string; name: string; role: string; appearance: Appearance }

/** Um NPC especial (com ficha), como a interface do mestre o entrega ao editor. */
export interface SpecialNpc {
  /** Chave que liga o NPC da zona à ficha. */
  key: string
  name: string
  appearance: Appearance
}

/** Uma luz solta no mapa, em px; o brilho dos objetos vem do catálogo. */
export interface ZoneLight {
  id: string
  x: number
  y: number
  radius: number
  color: string
  /** 0–1. */
  intensity: number
  /** 0 = parada; 1 = tremula muito (fogo). */
  flicker: number
}

export const LIGHT_RADIUS_MIN = 16
export const LIGHT_RADIUS_MAX = 512

/** O mundo: as zonas de uma campanha e como elas aparecem no mapa do mundo. */
export interface WorldData {
  version: 1
  id: string
  name: string
  /** Zona onde os jogadores começam. */
  start: string | null
  /** Posição de cada zona no mapa do mundo (só visual). */
  layout: Record<string, { x: number; y: number }>
  /** Hora e tempo, iguais em todas as zonas. Ausente = ciclo dia/noite, tempo limpo. */
  sky?: WorldSky
}

export function newId(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

/** Um objeto colocado na zona. kind = id no catálogo; x/y = base-centro, em px. */
export interface ZoneObject {
  kind: string
  x: number
  y: number
  /** Espelhado na horizontal. */
  flip?: boolean
  /**
   * Altura em px (em cima de uma mesa, balcão, prateleira): o desenho sobe,
   * mas a profundidade continua sendo a do ponto no chão (x, y) — assim
   * a comida na mesa fica na frente da mesa e atrás de quem passa na frente.
   * Objeto elevado não colide.
   */
  z?: number
}

export const Z_MAX = 160

export const ZONE_MIN = 8
export const ZONE_MAX = 128

/** Tamanho válido de zona: inteiro entre ZONE_MIN e ZONE_MAX (vazio/inválido → `fallback`). */
export function clampZoneSize(n: number, fallback: number) {
  const v = Math.round(n)
  return Number.isFinite(v) && v > 0 ? Math.max(ZONE_MIN, Math.min(ZONE_MAX, v)) : fallback
}

export function newZone(name: string, width: number, height: number, base = 'grass'): ZoneData {
  width = clampZoneSize(width, 40)
  height = clampZoneSize(height, 30)
  return {
    version: 1,
    id: newId('zona'),
    name,
    width,
    height,
    base,
    corners: new Array((width + 1) * (height + 1)).fill(''),
    objects: [],
    portals: [],
    spawn: { x: (width * TILE) / 2, y: (height * TILE) / 2 },
  }
}

/** Corpos do LPC: masculino, feminino, musculoso (forte), jovem esguio (`teen`) e pequeno (`child`). */
export type BodyType = 'male' | 'female' | 'muscular' | 'teen' | 'child'

/** Alturas (escala do boneco no jogo): 1 = normal. */
export const HEIGHTS = [0.84, 0.92, 1, 1.08, 1.16] as const
/** Alturas de gigante: não aparecem no criador (o seletor só vai até HEIGHTS), mas um NPC de criatura grande pode ter uma delas. */
export const BIG_HEIGHTS = [1.5, 1.7, 1.9, 2.2, 2.6] as const

/** Um item escolhido num espaço do personagem (cabelo, camisa...). */
export interface AppearanceItem {
  /** Id no catálogo do personagem. */
  id: string
  /** Variante (itens que vêm em versões prontas, sem troca de cor). */
  variant?: string
  /** Cor escolhida por canal (ex.: { color: 'ginger' } ou { color_2: 'blue' }). */
  colors?: Record<string, string>
}

/** A aparência de um boneco: corpo, cor da pele e o item de cada espaço. */
export interface Appearance {
  version: 2
  body: BodyType
  /** Cor da pele (paleta "body"); cabeça, orelhas etc. acompanham. */
  skin: string
  /** id do espaço → item. */
  slots: Record<string, AppearanceItem>
  /** Altura: escala do boneco (ver HEIGHTS). Sem ela, 1. */
  height?: number
  /** Porte: peito e bunda (só corpo feminino) e peso, cada um -1 (menor), 0 (normal) ou 1 (maior). */
  shape?: { bust?: number; hips?: number; weight?: number }
  /** Pose: 'sitting' = sentado no chão (quem não anda: o desenho em pé vira sentado em todas as animações). Sem ela, em pé. */
  /** Sentado (pra quem não anda) ou "cavalgando" (uso interno da montaria: parado em cima do cavalo, sem mexer as pernas). */
  pose?: 'sitting' | 'riding'
  /** Braço que o personagem não tem ('left' = o esquerdo dele, 'right' = o direito). Sem ele, os dois. */
  missingArm?: 'left' | 'right'
}

/** Um personagem salvo. */
export interface CharacterSave {
  version: 1
  id: string
  name: string
  appearance: Appearance
  updatedAt: number
}
