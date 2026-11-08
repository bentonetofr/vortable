// ────────────────────────────────────────────────────────
// Ponto de entrada do motor do Vortable. Não conhece React, Supabase
// nem o Vorterium: quem usa (o harness de dev, depois a ponte no
// Vorterium) chama mountVortable() e passa os dados e os contratos.
//
//   mode 'play' → só o jogo, começando na zona inicial do mundo
//   mode 'edit' → editor de zonas, com botão Testar
// ────────────────────────────────────────────────────────

import Phaser from 'phaser'
import { BootScene } from './scenes/BootScene'
import { WorldScene, type WorldSceneData } from './scenes/WorldScene'
import { EditorScene } from './editor/EditorScene'
import { EditorState } from './editor/EditorState'
import { EditorUI, type EditorControls } from './editor/EditorUI'
import { LocalWorldStorage, type WorldStorage } from './storage'
import { newZone, type Appearance, type CharacterSave, type Dir, type NpcSteed, type WorldSky, type ZoneData, type ZoneNpc, type SpecialNpc } from './types'
import { setObjectCatalog, type ObjectCatalog } from './assets/objects'
import { registerObjectArt } from './world/objects'
import { daylight, formatHour, hourToCycle, skyOf, worldHour } from './world/daylight'
import { DAY_MINUTES } from './types'
import { AudioEngine, setAudioBase } from './audio/engine'
import { readPrefs, writePrefs } from './audio/prefs'
import type { Surface } from './audio/steps'
import { NetHub, type LiveSound, type NetLink, type NetNpcMove } from './net/hub'

import { CreatorUI } from './character/CreatorUI'
import type { CharacterSetting } from './character/setting'
import { LocalCharacterStorage, type CharacterStorage } from './character/storage'

export * from './types'
export * from './storage'
export * from './character/storage'
export * from './character/transfer'
export { TERRAINS } from './assets/terrains'
export { composeFrame as characterFrame } from './character/compose'
export type { CharacterSetting } from './character/setting'
export { defaultAppearance, randomAppearance, loadCharacterData, normalizeAppearance } from './character/catalog'

export { parseNet, REACTIONS } from './net/hub'
export type { LiveSound } from './net/hub'
export type { EditorControls, EditorBarState } from './editor/EditorUI'
export { ICONS as EDITOR_ICONS } from './editor/icons'
export { DAY_LENGTHS, SKY_PRESETS, skySwatch, shiftForHour } from './world/daylight'
export { SURFACE_LABELS } from './audio/steps'
export { LAYERS as SOUND_LAYERS } from './audio/ambience'
export type { NetLink, NetMsg, NetHello, NetState, NetAnim, NetEnv, NetReact } from './net/hub'
export { formatHour, worldHour, daylight }
export { WEATHERS, WEATHER_ORDER } from './world/weather'
export { WIND_LEVELS, DEFAULT_WIND } from './world/wind'

/**
 * Gravações de posição de NPC ainda em andamento (soltar um NPC, parar de seguir, atravessar uma saída…). Sair do Vortable e voltar
 * remonta o jogo na hora, e ele lê a zona do banco: se a gravação ainda não terminou, os NPCs voltariam pro lugar antigo.
 * Por isso quem abre o jogo espera estas gravações acabarem antes de ler (ver `playStart`).
 */
const pendingWrites = new Set<Promise<unknown>>()

/** Avisa o motor de uma gravação em andamento: o próximo jogo que abrir espera ela terminar antes de ler as zonas. */
export function holdLoads<T>(p: Promise<T>): Promise<T> {
  pendingWrites.add(p)
  const done = () => { pendingWrites.delete(p) }
  p.then(done, done)
  return p
}

const settleWrites = async () => {
  // gravações novas podem entrar enquanto espera
  for (let i = 0; i < 5 && pendingWrites.size; i++) await Promise.allSettled([...pendingWrites])
}

export interface VortableOptions {
  /** play: jogar · edit: editor · watch: câmera livre do mestre (sem boneco; precisa de `net`). */
  mode?: 'play' | 'edit' | 'watch'
  /**
   * Zona inicial. No editor: a zona aberta (sem zona = uma nova vazia).
   * No jogo: onde começar (sem zona = a zona inicial do mundo).
   */
  zone?: ZoneData
  appearance: Appearance
  /** URL da pasta de assets (com / no fim). Padrão: './assets/'. */
  assetBase?: string
  /** Onde ficam o mundo e as zonas. Padrão: localStorage do navegador. */
  storage?: WorldStorage
  /** Avisado a cada zona que a cena abre (o mestre acompanha em que zona a câmera está). */
  onZone?: (zone: ZoneData) => void
  /** Editor: mostra o botão "Personagem" e chama isto ao clicar. */
  onEditCharacter?: () => void
  /** Editor: os NPCs especiais (os que têm ficha e personagem criado pelo mestre), pra pôr nas zonas. */
  npcLibrary?: () => Promise<SpecialNpc[]>
  /** Editor: as ações do topo (nome, Nova, Abrir, Salvar, Testar…) saem do painel e ficam em `VortableHandle.editor`, pra quem monta pôr numa barra própria. */
  externalToolbar?: boolean
  /** Rede: com isto, os outros jogadores aparecem no mundo (sem, o jogo é solo). */
  net?: NetLink
  /** Volta de onde a pessoa parou (ver `VortableHandle.snapshot`). Vale pro mesmo `mode` em que foi tirado. */
  resume?: VortableSnapshot
  /** Câmera de observador: também ouve os sons da zona (espectador). */
  listen?: boolean
  /**
   * Editor: liga a curadoria de peças (gravar ajustes nos pack.json). Só
   * funciona com o servidor de desenvolvimento do Vortable (npm run dev).
   */
  curate?: boolean
}

const CURATE_URL = '/__vortable/curate'

/**
 * Onde a pessoa estava quando saiu (pra voltar exatamente aí): no jogo, a zona e o ponto
 * em que o boneco parou; no editor, a zona aberta (com o que ainda não foi salvo) e a câmera.
 */
export type VortableSnapshot =
  | { kind: 'play'; zoneId: string; x: number; y: number; dir: Dir }
  | { kind: 'edit'; zone: ZoneData; dirty: boolean; view: { x: number; y: number } | null; zoom: number }

/** Controles da câmera do mestre (mode 'watch'). */
export interface WatchControls {
  setZone(id: string): Promise<void>
  /** Enquadra a zona inteira. */
  fit(): void
  zoomBy(factor: number): void
  focus(x: number, y: number): void
  /** A câmera acompanha um jogador (null solta); `zoom` padrão 2 (o enquadramento do jogo). */
  follow(id: string | null, zoom?: number): void
  /** Quem a câmera acompanha agora (null = ninguém). */
  following(): string | null
  /** Espectador: manda uma reação (emoji de REACTIONS) pra todos verem no mapa. */
  react(emoji: string): void
  /** Quem está na sala e onde. */
  peers(): { id: string; name: string; zone: string | null; x: number; y: number }[]
  /** NPCs parados da zona que a câmera está vendo. */
  npcs(): { id: string; name: string; role: string }[]
  /** O NPC que o mestre controla agora (null = nenhum). */
  controllingNpc(): string | null
  /** Passa a controlar este NPC como um jogador (teclado WASD/setas, Shift corre). false = não deu. */
  controlNpc(id: string): Promise<boolean>
  /** Forma do NPC controlado: 'rat' = transformado em rato (null = ele mesmo). */
  npcForm(): 'rat' | null
  /** Transforma o NPC controlado num rato (pequeno, azul), ou volta ao normal (null). Ao soltar, ele volta ao normal. */
  transformNpc(form: 'rat' | null): Promise<void>
  /** Solta o NPC onde ele está: todos o veem parado ali, e o ponto fica guardado na zona. */
  releaseNpc(): Promise<void>
  /**
   * Muda hora/tempo/vento/sons ao vivo pra todos (zone '*' = todas as zonas). `hour: null` = ciclo dia/noite
   * (o tempo passa); `weather`/`wind`/`sound` null = o padrão do mundo e da zona.
   */
  setEnv(env: { zone: string; hour: number | null; weather: string | null; wind: number | null; sound?: LiveSound | null; dayMinutes?: number | null; timeShift?: number | null }): void
  /** Ajuste que está valendo agora (pra a interface mostrar). */
  envs(): { zone: string; hour: number | null; weather: string | null; wind: number | null; sound: LiveSound | null; dayMinutes: number | null; timeShift: number | null }[]
  /** Som da zona que o mestre ouve no Controle (os jogadores ouvem o deles). */
  audio: {
    /** Nível de cada camada agora (0–1). */
    levels(): Record<string, number>
    /** "Ouvir" ligado? */
    listening(): boolean
    listen(on: boolean): void
    prefs(): { master: number; muted: boolean; steps: number }
    setPrefs(patch: { master?: number; muted?: boolean; steps?: number }): void
    /** Ouvir o passo num chão. */
    previewStep(surface: string): void
    /** Ouvir um trovão. */
    thunderNow(): void
  }
  /** Hora que a cena do mestre está mostrando agora (0–24). */
  clock(): number
  /** Hora do mundo definida no editor: fixa (número) ou ciclo (null), e a duração do dia em minutos. */
  sky(): { hour: number | null; dayMinutes: number }
}

export interface VortableHandle {
  /** Só no mode 'watch'. */
  watch?: WatchControls
  /** Só no mode 'edit' com `externalToolbar`. */
  editor?: EditorControls
  /** Onde a pessoa está agora, pra `resume` na próxima vez (null = sem o que guardar). */
  snapshot(): VortableSnapshot | null
  /** Entrega uma mensagem que chegou da rede (ver NetMsg). */
  receive(msg: unknown): void
  /** A rede abriu depois do jogo: reanuncia o boneco e pergunta quem está na sala. */
  resync(): void
  /** O nome do jogador mudou (NetLink.name): os outros passam a ver o nome novo. */
  rename(): void
  setAppearance(appearance: Appearance): Promise<void>
  /**
   * Câmera de conversa: se abre sobre os personagens em cena (ids de jogador ou de NPC) e fica com o cenário vivo
   * atrás. null volta à câmera normal. Vale no jogo e na câmera do mestre/espectador.
   */
  cinema(ids: string[] | null): void
  /**
   * O retrato de um personagem (jogador ou NPC desta zona): o desenho dele parado, de frente, ampliado e
   * suavizado (256×256), pra interface da conversa. null se ele não está à vista.
   */
  portrait(id: string): HTMLCanvasElement | null
  /** Trava o teclado do boneco (o mestre cobriu a tela com uma cena). */
  setInputLocked(locked: boolean): void
  destroy(): void
}

export function mountVortable(parent: HTMLElement, opts: VortableOptions): VortableHandle {
  const assetBase = opts.assetBase ?? './assets/'
  setAudioBase(assetBase)
  const mode = opts.mode ?? 'play'
  const storage = opts.storage ?? new LocalWorldStorage()
  let appearance = opts.appearance

  let inputLocked = false
  let cinemaIds: string[] | null = null
  /** Câmera do mestre: o "Ouvir" está ligado? (vale nas trocas de zona) */
  let watchListening = true
  const hub = opts.net ? new NetHub(opts.net) : undefined
  let ui: EditorUI | null = null
  let state: EditorState | null = null
  let host = parent

  const worldData = (zone: ZoneData, loadZone: WorldSceneData['loadZone'], sky: WorldSky, timeOffset = 0, start?: { x: number; y: number; dir: Dir }): WorldSceneData => ({
    zone,
    ...(start ? { at: { x: start.x, y: start.y }, facing: start.dir } : {}),
    appearance,
    assetBase,
    loadZone,
    sky,
    timeOffset,
    onZone: (z) => { ui?.showTestZone(z.name); opts.onZone?.(z) },
    onClock: (hour) => ui?.showTestClock(hour),
    inputLocked: () => inputLocked,
    cinemaId: () => cinemaIds,
    hub,
    watch: mode === 'watch',
    listen: opts.listen,
    audioOn: () => watchListening,
    onNpcMoved: (m) => { holdLoads(persistNpcMove(m)).catch((err) => console.error('[vortable] não deu pra guardar o ponto do NPC', err)) },
    onNpcRestore: (zone, npc) => { void holdLoads(persistNpcRestore(zone, npc).catch((err) => console.error('[vortable] não deu pra guardar o animal do NPC', err))) },
    onNpcTransfer: (t) => {
      // a sala vê o NPC sair de uma zona e entrar na outra; o ajuste fica guardado nas duas
      hub?.moveNpc({
        zone: t.to, from: t.from, id: t.npc.id, x: t.x, y: t.y, dir: t.dir,
        npc: { name: t.npc.name, role: t.npc.role, appearance: t.npc.appearance, showName: !!t.npc.showName },
      })
      transferQueue = holdLoads(transferQueue.then(() => persistNpcTransfer(t)).catch((err) => console.error('[vortable] não deu pra guardar a mudança de zona do NPC', err)))
    },
  })

  /**
   * Teste do editor numa zona em ciclo: o relógio começa na hora da prévia
   * (quem estava vendo a noite no editor testa à noite) e corre dali.
   */
  const previewOffset = (sky: WorldSky, hour: number) => {
    const day = (sky.dayMinutes ?? DAY_MINUTES) * 60_000
    const now = Date.now()
    const diff = (((hourToCycle(hour) - hourToCycle(worldHour(sky.dayMinutes, now))) % 1) + 1) % 1
    return diff * day
  }

  if (mode === 'edit') {
    const back = opts.resume?.kind === 'edit' ? opts.resume : null
    // sem alterações não salvas, a zona vem fresca do banco (o mestre pode ter mexido nela fora do editor,
    // ex.: largar um NPC no Controle); com alterações, volta como estava
    const fresh = back && !back.dirty && opts.zone?.id === back.zone.id
    state = new EditorState(back && !fresh ? back.zone : opts.zone ?? newZone('Nova zona', 40, 30))
    state.assetBase = assetBase
    // voltando: a zona vem como estava (inclusive o que não foi salvo) e a câmera no mesmo lugar
    if (back) { state.dirty = back.dirty; state.view = back.view; state.zoom = back.zoom }
    ui = new EditorUI(parent, state, storage, {
      assetBase,
      textureImage: (key) => game.textures.get(key).getSourceImage() as CanvasImageSource,
      startTest: () => {
        game.scene.stop('editor')
        // a zona aberta entra com as mudanças não salvas; as outras vêm do armazenamento
        const loadZone = async (id: string) => (id === state!.zone.id ? structuredClone(state!.zone) : storage.load(id))
        const sky = skyOf(state!.world)
        game.scene.start('world', worldData(structuredClone(state!.zone), loadZone, sky, previewOffset(sky, state!.previewHour)))
      },
      stopTest: () => {
        game.scene.stop('world')
        game.scene.start('editor', { state })
      },
      deleteSelected: () => editor()?.deleteSelected(),
      applySound: () => {
        const scene = game.scene.getScenes(true)[0]
        if (scene) AudioEngine.of(scene)?.applyPrefs()
      },
      centerOnZone: () => editor()?.centerOnZone(),
      scene: () => editor(),
      editCharacter: opts.onEditCharacter,
      npcLibrary: opts.npcLibrary,
      externalBar: opts.externalToolbar,
      curate: opts.curate
        ? async (pack, id, override) => {
          const res = await fetch(CURATE_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pack, id, override }),
          })
          const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }))
          if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`)
          setObjectCatalog(body as ObjectCatalog)
          registerObjectArt(game, body as ObjectCatalog)
          state!.emit('catalog')
        }
        : undefined,
    })
    host = ui.stage
  }

  /** Jogo: a zona dada, senão a inicial do mundo, senão a mais recente; e a hora/tempo do mundo. */
  async function playStart(): Promise<{ zone: ZoneData; sky: WorldSky; start?: { x: number; y: number; dir: Dir } }> {
    let sky = skyOf(null)
    try {
      await settleWrites()
      const world = await storage.loadWorld()
      sky = skyOf(world)
      // voltando de onde parou: a mesma zona, no mesmo ponto (se a zona ainda existe)
      if (opts.resume?.kind === 'play') {
        const back = opts.resume
        const zone = await storage.load(back.zoneId)
        if (zone && back.x >= 0 && back.y >= 0 && back.x <= zone.width * 32 && back.y <= zone.height * 32) return { zone, sky, start: { x: back.x, y: back.y, dir: back.dir } }
      }
      if (opts.zone) return { zone: opts.zone, sky }
      const start = world.start && (await storage.load(world.start))
      if (start) return { zone: start, sky }
      const [recent] = await storage.list()
      const zone = recent && (await storage.load(recent.id))
      if (zone) return { zone, sky }
    } catch (err) {
      console.error('[vortable] não deu pra ler o mundo', err)
    }
    if (opts.zone) return { zone: opts.zone, sky }
    // id fixo: sem nenhuma zona salva, todos (e a rede) caem na mesma zona vazia
    return { zone: { ...newZone('Vazio', 20, 15), id: 'vazio' }, sky }
  }

  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: host,
    pixelArt: true,
    backgroundColor: '#07080c',
    // largura/altura de reserva: se o container ainda estiver escondido, o
    // WebGL quebra com tamanho 0
    scale: { mode: Phaser.Scale.RESIZE, width: host.clientWidth || 960, height: host.clientHeight || 640 },
    physics: { default: 'arcade', arcade: { debug: false } },
    input: { mouse: { preventDefaultWheel: true } },
  })
  game.scene.add('world', WorldScene)
  game.scene.add('editor', EditorScene)
  game.scene.add('boot', new BootScene(assetBase, async () => {
    game.scene.stop('boot')
    if (mode === 'edit') {
      game.scene.start('editor', { state })
      ui!.assetsReady()
    } else {
      const { zone, sky, start } = await playStart()
      game.scene.start('world', worldData(zone, async (id) => { await settleWrites(); return storage.load(id) }, sky, 0, start))
    }
  }), true)

  // inspeção pelo console no desenvolvimento
  if (import.meta.env.DEV) (window as unknown as { __vortable: Phaser.Game }).__vortable = game

  const world = () => (game.scene.isActive('world') ? (game.scene.getScene('world') as WorldScene) : null)
  const editor = () => (game.scene.isActive('editor') ? (game.scene.getScene('editor') as EditorScene) : null)

  /** O NPC mudou de zona: sai da lista de uma e entra na da outra (relê as duas do banco). */
  let transferQueue: Promise<void> = Promise.resolve()
  const persistNpcTransfer = async (t: { npc: ZoneNpc; from: string; to: string; x: number; y: number; dir: Dir }) => {
    const [a, b] = await Promise.all([storage.load(t.from), storage.load(t.to)])
    if (a) {
      a.npcs = (a.npcs ?? []).filter((n) => n.id !== t.npc.id)
      if (!a.npcs.length) delete a.npcs
      await storage.save(a)
    }
    if (b) {
      b.npcs = [...(b.npcs ?? []).filter((n) => n.id !== t.npc.id), { ...t.npc, x: t.x, y: t.y, dir: t.dir }]
      await storage.save(b)
    }
  }

  /** Guarda o ponto onde o mestre largou o NPC (relê a zona do banco, pra não passar por cima de edições). */
  const persistNpc = async (r: { id: string; zone: string; x: number; y: number; dir: Dir; steed?: NpcSteed; rides?: string }) => {
    const z = await storage.load(r.zone)
    const n = z?.npcs?.find((x) => x.id === r.id)
    if (!z || !n) return
    n.x = r.x; n.y = r.y; n.dir = r.dir
    // montado: o animal vira parte do NPC (sai da lista); a pé: sem animal
    if (r.steed) {
      n.steed = r.steed
      z.npcs = (z.npcs ?? []).filter((x) => x.id !== r.steed!.id)
    } else delete n.steed
    if (r.rides) n.rides = r.rides
    else delete n.rides
    await storage.save(z)
  }

  /** Alguém moveu um NPC (um cavalo largado por um jogador, por exemplo): o mestre grava o ponto (ou a mudança de zona) na zona. */
  const persistNpcMove = async (m: NetNpcMove) => {
    if (m.from && m.from !== m.zone) {
      if (!m.npc) return
      const npc: ZoneNpc = { id: m.id, name: m.npc.name, role: m.npc.role, appearance: m.npc.appearance, x: m.x, y: m.y, dir: m.dir, ...(m.npc.showName ? { showName: true } : {}) }
      transferQueue = holdLoads(transferQueue.then(() => persistNpcTransfer({ npc, from: m.from!, to: m.zone, x: m.x, y: m.y, dir: m.dir })).catch(() => {}))
      return
    }
    const z = await storage.load(m.zone)
    if (!z) return
    let n = z.npcs?.find((x) => x.id === m.id)
    if (!n && m.npc) {
      n = { id: m.id, name: m.npc.name, role: m.npc.role, appearance: m.npc.appearance, x: m.x, y: m.y, dir: m.dir, ...(m.npc.showName ? { showName: true } : {}) }
      ;(z.npcs ??= []).push(n)
    }
    if (!n) return
    n.x = m.x; n.y = m.y; n.dir = m.dir
    if (m.steed) {
      n.steed = m.steed
      z.npcs = (z.npcs ?? []).filter((x) => x.id !== m.steed!.id)
    } else delete n.steed
    if (m.rides) n.rides = m.rides
    else delete n.rides
    await storage.save(z)
  }

  /** `persistNpc` registrado como gravação em andamento (quem abrir o jogo depois espera ela). */
  const holdPersist: typeof persistNpc = (r) => holdLoads(persistNpc(r))

  /** O cavaleiro desceu de um animal que estava guardado nele: o animal volta pra lista de NPCs da zona. */
  const persistNpcRestore = async (zone: string, npc: ZoneNpc) => {
    const z = await storage.load(zone)
    if (!z) return
    z.npcs = [...(z.npcs ?? []).filter((x) => x.id !== npc.id), { ...npc }]
    const rider = z.npcs.find((x) => x.steed?.id === npc.id)
    if (rider) delete rider.steed
    await storage.save(z)
  }

  const watch: WatchControls | undefined = mode === 'watch'
    ? {
      setZone: async (id) => { await world()?.releaseNpc(holdPersist); await world()?.watchZone(id) },
      npcs: () => world()?.watchNpcs() ?? [],
      controllingNpc: () => world()?.controllingNpc() ?? null,
      controlNpc: async (id) => (await world()?.controlNpc(id)) ?? false,
      npcForm: () => world()?.controllingForm() ?? null,
      transformNpc: async (form) => { await world()?.transformNpc(form) },
      releaseNpc: async () => { await world()?.releaseNpc(holdPersist) },
      fit: () => world()?.watchFit(),
      zoomBy: (f) => world()?.watchZoom(f),
      focus: (x, y) => world()?.watchFocus(x, y),
      follow: (id, zoom) => world()?.watchFollow(id, zoom),
      following: () => world()?.watchFollowing() ?? null,
      react: (emoji) => world()?.watchReact(emoji),
      peers: () => world()?.watchPeers() ?? [],
      setEnv: (env) => hub?.setEnv(env),
      envs: () => [...(hub?.envs.values() ?? [])].map(({ zone, hour, weather, wind, sound, dayMinutes, timeShift }) => ({ zone, hour, weather, wind, sound: sound ?? null, dayMinutes: dayMinutes ?? null, timeShift: timeShift ?? null })),
      clock: () => world()?.watchClock() ?? 12,
      sky: () => world()?.watchSky() ?? { hour: null, dayMinutes: DAY_MINUTES },
      audio: {
        levels: () => (world()?.watchAudio()?.levels() ?? {}) as Record<string, number>,
        listening: () => watchListening,
        listen: (on) => {
          watchListening = on
          const a = world()?.watchAudio()
          if (a) a.enabled = on
        },
        prefs: () => { const p = readPrefs(); return { master: p.master, muted: p.muted, steps: p.steps } },
        setPrefs: (patch) => {
          writePrefs(patch)
          const scene = game.scene.getScenes(true)[0]
          if (scene) AudioEngine.of(scene)?.applyPrefs()
        },
        previewStep: (surface) => world()?.watchAudio()?.previewStep(surface as Surface),
        thunderNow: () => world()?.watchAudio()?.thunderNow(),
      },
    }
    : undefined

  return {
    watch,
    editor: ui?.controls(),
    snapshot() {
      if (mode === 'edit') {
        if (!state) return null
        const cam = editor()?.cameras.main
        return {
          kind: 'edit',
          zone: structuredClone(state.zone),
          dirty: state.dirty,
          view: cam ? { x: Math.round(cam.midPoint.x), y: Math.round(cam.midPoint.y) } : state.view,
          zoom: cam?.zoom ?? state.zoom,
        }
      }
      if (mode === 'play') {
        const at = world()?.snapshotPlay()
        return at ? { kind: 'play', ...at } : null
      }
      return null
    },
    async setAppearance(a) {
      appearance = a
      if (game.scene.isActive('world')) await (game.scene.getScene('world') as WorldScene).setAppearance(a)
    },
    receive(msg) {
      hub?.receive(msg)
    },
    resync() {
      hub?.resync()
    },
    rename() {
      hub?.rename()
    },
    cinema(ids) {
      cinemaIds = ids
      if (game.scene.isActive('world')) (game.scene.getScene('world') as WorldScene).cinema(ids)
    },
    portrait(id) {
      return game.scene.isActive('world') ? (game.scene.getScene('world') as WorldScene).portrait(id) : null
    },
    setInputLocked(locked) {
      inputLocked = locked
      if (game.scene.isActive('world')) (game.scene.getScene('world') as WorldScene).setInputLocked(locked)
    },
    destroy() {
      // NPC controlado: fica onde está (o ponto é guardado em segundo plano)
      if (mode === 'watch') void world()?.releaseNpc(holdPersist)
      hub?.leave()
      ui?.destroy()
      game.destroy(true)
    },
  }
}

export interface CreatorMountOptions {
  /** URL da pasta de assets (com / no fim). Padrão: './assets/'. */
  assetBase?: string
  /** Onde ficam os personagens. Padrão: localStorage do navegador. */
  storage?: CharacterStorage
  /** Botão de voltar (ex.: pro editor), opcional. */
  back?: { label: string; onClick: () => void }
  /** Modo jogador (um boneco só). Ver CreatorOptions. */
  single?: boolean
  /** Título no alto da tela (padrão: "Definir aparência"). */
  title?: string
  /** Nome do personagem novo (padrão: "Novo personagem"). */
  name?: string
  saveLabel?: string
  activateOnSave?: boolean
  /** Ambientação da campanha: só oferece as peças que combinam. Ver CreatorOptions. */
  setting?: CharacterSetting
  onSaved?: (c: CharacterSave) => void
}

/** Criador de personagem (não usa o Phaser: só DOM e canvas). */
export function mountCharacterCreator(parent: HTMLElement, opts: CreatorMountOptions = {}) {
  const ui = new CreatorUI(parent, {
    assetBase: opts.assetBase ?? './assets/',
    storage: opts.storage ?? new LocalCharacterStorage(),
    back: opts.back,
    single: opts.single,
    title: opts.title,
    initialName: opts.name,
    saveLabel: opts.saveLabel,
    activateOnSave: opts.activateOnSave,
    setting: opts.setting,
    onSaved: opts.onSaved,
  })
  return { destroy: () => ui.destroy() }
}
