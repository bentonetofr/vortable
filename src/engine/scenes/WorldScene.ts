// ────────────────────────────────────────────────────────
// Cena de jogo: desenha UMA zona (chão + objetos), coloca o jogador e
// segue ele com a câmera. Pisar numa saída escurece a tela, carrega a
// zona de destino e reinicia a cena lá — só a zona atual fica na memória.
// A iluminação (lighting.ts) é desenhada depois que a câmera chega na
// posição do quadro — por isso a câmera segue o jogador aqui, à mão.
// ────────────────────────────────────────────────────────

import Phaser from 'phaser'
import { FRAME, buildCharacter } from '../character/compose'
import { Ground, solidTerrainRects } from '../world/ground'
import { Occluders, addObjectSolids, createObjectSprite } from '../world/objects'
import { FenceLayer, fenceSolids } from '../world/fences'
import { Player, isTyping } from '../world/Player'
import { Remotes } from '../net/remotes'
import { NPC_PEER, type NetMount, type NetNpcMove, type NpcForm } from '../net/hub'
import { pillionOffset } from '../net/remotes'
import { MOUNT_RANGE, MountButton, mountSpec, nearestHorse, riderDepthOffset, riderLift } from '../world/mount'
import { CINEMA_WIDE, HI_SCALE, baseKey, hiResFront } from '../world/cinema'
import { RAT_KEY, buildRat } from '../character/rat'
import { NpcLayer } from '../world/npcs'
import type { NetHub } from '../net/hub'
import { BLOB, Lighting } from '../world/lighting'
import { ZoneAudio } from '../audio/ZoneAudio'
import { AudioEngine, readPrefs, writePrefs } from '../audio/engine'
import { DAY_MINUTES, TILE, type Appearance, type Dir, type NpcSteed, type Portal, type WorldSky, type ZoneData, type ZoneNpc } from '../types'

export interface WorldSceneData {
  zone: ZoneData
  appearance: Appearance
  assetBase: string
  /** Busca outra zona do mundo (pra atravessar saídas). */
  loadZone: (id: string) => Promise<ZoneData | null>
  /** Chegando por uma saída: aparece nela, virado pra mesma direção. */
  arrival?: { portal: string; dir: Dir }
  /** Avisado a cada troca de zona (a interface mostra o nome). */
  onZone?: (zone: ZoneData) => void
  /** Avisado de tempos em tempos com a hora da zona (0–24), pro relógio da interface. */
  onClock?: (hour: number) => void
  /** Deslocamento do relógio do mundo em ms (o teste do editor começa na hora da prévia). */
  timeOffset?: number
  /** Hora e tempo do mundo, iguais em todas as zonas (acompanha a cena nas trocas de zona). */
  sky?: WorldSky
  /** O teclado do boneco está travado agora? (lido ao abrir a cena e a cada zona nova) */
  inputLocked?: () => boolean
  /** Câmera de conversa: os ids de quem está em cena agora (null = ninguém). Lido ao abrir a cena e a cada zona nova. */
  cinemaId?: () => string[] | null
  /** Rede: os outros jogadores (sem isto, o jogo é solo). */
  hub?: NetHub
  /** Aparece neste ponto (teletransporte do mestre), no lugar da saída ou do início. */
  at?: { x: number; y: number }
  /** Pra onde o boneco olha ao aparecer em `at` (voltar de onde parou). */
  facing?: Dir
  /** Aviso mostrado quando a cena abre (ex.: "o mestre atualizou o mapa"). */
  notice?: string
  /** Câmera do mestre: sem boneco, câmera livre, só observa os jogadores. */
  watch?: boolean
  /** Câmera de observador: quem ela está acompanhando (guardado nas trocas de zona). */
  follow?: string
  /** Zoom da câmera enquanto acompanha alguém (padrão 2, o do jogo). */
  followZoom?: number
  /** Observador que também ouve os sons da zona (espectador; o mestre no Controle). */
  listen?: boolean
  /** Observador que ouve: o "Ouvir" está ligado? (lido a cada zona nova) */
  audioOn?: () => boolean
  /** Câmera do mestre: id do NPC que atravessou uma saída e continua controlado na zona nova. */
  carryNpc?: string
  /** O animal (id de um NPC da zona nova) que o cavaleiro leva consigo pela saída: ele monta nele de novo ao chegar. */
  carryMount?: string
  /** Forma do NPC que atravessou a saída (continua rato se era rato). */
  carryForm?: NpcForm
  /** O NPC controlado trocou de zona: avisa a sala e guarda a mudança (sai de uma zona, entra na outra). */
  onNpcTransfer?: (t: { npc: ZoneNpc; from: string; to: string; x: number; y: number; dir: Dir }) => void
  /** O cavaleiro (NPC do mestre) desceu de um animal que estava guardado nele: o animal volta a ser um NPC da zona (guarda). */
  onNpcRestore?: (zone: string, npc: ZoneNpc) => void
  /** Câmera do mestre: um NPC mudou de lugar por obra de outra pessoa (um cavalo que o jogador largou, por exemplo): o mestre grava o ponto na zona. */
  onNpcMoved?: (m: NetNpcMove) => void
}

const PLAYER_KEY = 'char:me'
/** O boneco parado em cima do cavalo (pose `riding`: as pernas não balançam). */
const RIDER_KEY = 'char:me:riding'
/** O mesmo, pro NPC que o mestre controla. */
const NPC_RIDER_KEY = 'char:npc:riding'
const FADE_MS = 220
/** Quanto a câmera anda até o jogador por quadro (0–1). */
const FOLLOW_LERP = 0.15
const CLOCK_MS = 500
/**
 * Quadros do ciclo em que o pé toca o chão (medidos nas folhas LPC):
 * andando, os quadros 2 e 6 de 1–8; correndo, o 0 e o 4 de 0–7.
 */
const FOOTFALLS: Record<string, number[]> = { walk: [2, 6], run: [0, 4] }
/** Os quadros em que um casco de cavalo bate no chão (as patas em diagonal descem juntas, duas vezes por ciclo). */
const HOOFFALLS: Record<string, number[]> = { walk: [3, 7], run: [2, 6] }

export class WorldScene extends Phaser.Scene {
  private player?: Player
  private cfg!: WorldSceneData
  /**
   * As saídas só disparam depois que o jogador sai de todas elas: quem
   * chega numa porta não volta na hora pela mesma porta.
   */
  private armed = false
  private travelling = false
  private occluders = new Occluders()
  private lighting?: Lighting
  private blob?: Phaser.GameObjects.Image
  private ground?: Ground
  private clockAt = 0
  private audio: ZoneAudio | null = null
  private remotes?: Remotes
  private npcs?: NpcLayer
  private netAt = 0
  private netSent = ''
  /** Os "calços" dos NPCs parados (somem enquanto o mestre controla o NPC; mudam de lugar quando ele o larga). */
  private npcSolids = new Map<string, Phaser.GameObjects.Zone>()
  private solids?: Phaser.Physics.Arcade.StaticGroup
  /** NPC que o mestre (câmera) controla agora, como se fosse um jogador. */
  private npcCtl: { id: string; player: Player; blob: Phaser.GameObjects.Image; at: number; sent: string; form: NpcForm | null; /** O animal em que ele estava parado ao começar o controle e em que ainda não montou de novo (soltar antes disso não pode perder o animal). */ steed?: NpcSteed } | null = null
  private hiddenNpcs = ''
  /** Montado num cavalo (o jogador local): o NPC-cavalo, a chave das texturas dele e o cavaleiro por cima. */
  private mount: { npc: ZoneNpc; key: string; rider: Phaser.GameObjects.Sprite } | null = null
  private mounting = false
  private mountBtn?: MountButton
  /** O aviso "Montar" em cima do cavalo (clicável), no mundo: aparece mesmo se o botão da tela ficar escondido. */
  private mountTip?: Phaser.GameObjects.Text
  /** O NPC que o mestre controla, montado num cavalo. */
  private npcMount: { npc: ZoneNpc; key: string; rider: Phaser.GameObjects.Sprite; /** O animal estava guardado no NPC (não era um NPC da zona): ao descer, volta a ser um e é gravado. */ stored?: boolean } | null = null
  /** Na garupa do cavalo de outro jogador: o cavalo (id e desenho), o cavaleiro parado e há quanto tempo o condutor sumiu. */
  private pillion: { npc: string; horse: Appearance; rider: Phaser.GameObjects.Sprite; lost: number } | null = null
  /** O NPC que o mestre controla, na garupa do cavalo de outro. */
  private npcPillion: { npc: string; horse: Appearance; rider: Phaser.GameObjects.Sprite; lost: number } | null = null
  /** Quanto andou desde o último passo, e onde estava no quadro anterior. */

  constructor() {
    super('world')
  }

  init(data: WorldSceneData) {
    // a cena recomeçou com um NPC controlado (troca de zona): a sala deixa de vê-lo como jogador
    if (this.npcCtl && !data.carryNpc) this.cfg?.hub?.unhostNpc(NPC_PEER + this.npcCtl.id)
    this.npcCtl = null
    this.mount = null
    this.npcMount = null
    this.pillion = null
    this.npcPillion = null
    this.mounting = false
    this.mountBtn?.destroy()
    this.mountBtn = undefined
    this.mountTip = undefined
    this.npcSolids = new Map()
    this.solids = undefined
    this.hiddenNpcs = ''
    this.cfg = data
    this.cin = null
    this.wantCinema = data.cinemaId?.() ?? null
    this.player = undefined
    this.armed = false
    this.travelling = false
    this.occluders = new Occluders()
    this.lighting = undefined
    this.blob = undefined
    this.ground = undefined
    this.clockAt = 0
    this.audio = null
    this.reloading = false
    this.switching = false
    this.reactions = 0
    this.remotes = undefined
    this.npcs = undefined
    this.netAt = 0
    this.netSent = ''
  }

  async create() {
    const { zone, assetBase, appearance, arrival } = this.cfg
    const W = zone.width * TILE, H = zone.height * TILE

    this.ground = new Ground(this, zone)
    for (const o of zone.objects) this.occluders.add(createObjectSprite(this, o), o)
    new FenceLayer(this, zone)
    const lighting = (this.lighting = new Lighting(this, zone))
    lighting.timeOffset = this.cfg.timeOffset ?? 0
    lighting.sky = this.cfg.sky ?? { hour: null }
    this.events.on(Phaser.Scenes.Events.PRE_RENDER, this.preRender, this)
    // o observador (mestre) não ouve os sons da zona
    this.audio = this.cfg.watch && !this.cfg.listen ? null : ZoneAudio.create(this, zone)
    if (this.audio) this.audio.enabled = this.cfg.audioOn?.() ?? true
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.events.off(Phaser.Scenes.Events.PRE_RENDER, this.preRender, this)
      this.audio?.destroy()
      this.audio = null
    })

    const solids = this.physics.add.staticGroup()
    for (const r of [...solidTerrainRects(zone), ...fenceSolids(zone)]) solids.add(this.add.zone(r.x + r.w / 2, r.y + r.h / 2, r.w, r.h))
    addObjectSolids(this, zone.objects, solids)
    // NPCs parados: o jogador não atravessa
    this.solids = solids
    for (const n of zone.npcs ?? []) this.addNpcBlock(n)
    this.npcs = new NpcLayer(this, assetBase, this.cfg.watch ? 'always' : 'near')
    this.npcs.set(zone.npcs ?? [])

    this.physics.world.setBounds(0, 0, W, H)
    const cam = this.cameras.main
    cam.setBounds(0, 0, W, H).setZoom(2).setRoundPixels(true).setBackgroundColor('#07080c')
    // zona menor que a tela (interiores): centraliza em vez de grudar no canto
    if (W * 2 < cam.width || H * 2 < cam.height) cam.removeBounds()
    if (arrival) cam.fadeIn(FADE_MS)
    this.cfg.onZone?.(zone)
    if (this.cfg.notice) this.toast(this.cfg.notice)
    // o mestre salvou ESTA zona: recarrega com a versão nova, sem sair do lugar
    if (this.cfg.hub) {
      const off = this.cfg.hub.onZoneChanged((id) => { if (id === zone.id) void this.reloadZone() })
      this.events.once(Phaser.Scenes.Events.SHUTDOWN, off)
    }
    // reações dos espectadores: um emoji que sobe no ponto onde ele estava olhando
    // o mestre largou um NPC que controlava: o NPC parado da zona passa pra esse ponto
    if (this.cfg.hub) {
      const off = this.cfg.hub.onNpcMove((m) => {
        if (m.from === zone.id && m.zone !== zone.id) this.removeNpc(m.id)
        if (m.zone === zone.id) this.applyNpcMove(m)
        if (this.cfg.watch && !m.saved && (m.zone === zone.id || m.from === zone.id)) this.cfg.onNpcMoved?.(m)
      })
      this.events.once(Phaser.Scenes.Events.SHUTDOWN, off)
    }
    if (this.cfg.hub) {
      const off = this.cfg.hub.onReact((m) => { if (m.zone === zone.id) this.showReaction(m.emoji, m.name, m.x, m.y) })
      this.events.once(Phaser.Scenes.Events.SHUTDOWN, off)
    }
    this.setupMountUi()
    if (this.cfg.watch) {
      this.startWatch(zone, W, H)
      // o NPC que o mestre controlava atravessou uma saída: continua controlado aqui
      const carry = this.cfg.carryNpc, form = this.cfg.carryForm, carriedSteed = this.cfg.carryMount
      this.cfg.carryNpc = undefined
      this.cfg.carryForm = undefined
      this.cfg.carryMount = undefined
      if (carry) {
        void this.controlNpc(carry).then(async () => {
          if (form) { await this.transformNpc(form); return }
          // veio montado por uma saída: monta no animal, que chegou junto
          const horse = carriedSteed ? (zone.npcs ?? []).find((n) => n.id === carriedSteed) : undefined
          if (horse && this.npcCtl?.id === carry) await this.mountNpcOn(this.npcCtl, horse)
        })
      }
      return
    }

    try {
      await buildCharacter(this, PLAYER_KEY, assetBase, appearance)
    } catch (err) {
      console.error('[vortable] boneco não carregou', err)
      this.add.text(cam.midPoint.x, cam.midPoint.y, 'Não deu pra carregar o boneco.\nConfira a conexão e recarregue.', {
        fontFamily: 'system-ui', fontSize: '12px', color: '#ffc174', align: 'center', stroke: '#000', strokeThickness: 3,
      }).setOrigin(0.5).setDepth(1e9).setResolution(4)
      return
    }
    if (!this.sys.isActive()) return

    const door = arrival && zone.portals.find((p) => p.id === arrival.portal)
    // chega no meio da saída de destino; sem ela, no início da zona
    const at = this.cfg.at ?? (door ? { x: door.x + door.w / 2, y: door.y + door.h / 2 + 5 } : zone.spawn)
    this.player = new Player(this, PLAYER_KEY, at.x, at.y, arrival?.dir ?? this.cfg.facing ?? 'down')
    this.applyHeight(this.player, appearance)
    this.inputLocked = this.cfg.inputLocked?.() ?? this.inputLocked
    this.player.locked = this.inputLocked
    this.physics.add.collider(this.player.sprite, solids)
    this.syncFootsteps(this.player.sprite)
    cam.centerOn(at.x, at.y)
    // sombra macia sob os pés (o boneco LPC não tem) + a sombra comprida do sol
    this.blob = this.add.image(at.x, at.y, BLOB).setScale(0.75, 0.6).setAlpha(0.32)
    // veio montado por uma saída: monta no animal, que chegou junto
    const carried = this.cfg.carryMount
    this.cfg.carryMount = undefined
    const steed = carried ? (zone.npcs ?? []).find((n) => n.id === carried) : undefined
    if (steed) void this.mountOn(steed)
    const sprite = this.player.sprite
    lighting.extraCasters = () => [
      { key: sprite.texture.key, frame: sprite.frame.name, x: sprite.x, y: sprite.y, originY: sprite.originY },
      ...(this.remotes?.sprites ?? []).map((s) => ({ key: s.texture.key, frame: s.frame.name, x: s.x, y: s.y, originY: s.originY })),
    ]

    // rede: os outros jogadores aparecem, e o mestre pode me levar pra outro lugar
    const hub = this.cfg.hub
    if (hub) {
      this.remotes = new Remotes(this, hub, assetBase, zone.id, (id) => this.localDriverInfo(id))
      // veio montado (saída de zona ou o mestre salvou a zona): já se anuncia em cima do animal, sem piscar a pé
      hub.announce(this.cfg.appearance, steed ? { appearance: steed.appearance, npc: steed.id } : undefined)
      const off = hub.onTeleport((m) => void this.teleportTo(m.zone, m.x, m.y))
      this.events.once(Phaser.Scenes.Events.SHUTDOWN, off)
    }

    // setas e espaço não rolam a página enquanto se joga (sem prender WASD dos campos de texto)
    const noScroll = (e: KeyboardEvent) => {
      if (!isTyping() && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault()
    }
    window.addEventListener('keydown', noScroll)
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => window.removeEventListener('keydown', noScroll))

    // M: liga/desliga o som
    this.input.keyboard!.on('keydown-M', () => {
      if (isTyping()) return
      const muted = !readPrefs().muted
      writePrefs({ muted })
      AudioEngine.of(this)?.applyPrefs()
      this.toast(muted ? 'Som desligado (M liga de novo)' : 'Som ligado')
    })

    this.input.keyboard!.on('keydown-C', () => {
      if (isTyping()) return
      const w = this.physics.world
      w.drawDebug = !w.drawDebug
      if (!w.debugGraphic) w.createDebugGraphic()
      w.debugGraphic.clear().setDepth(1e9).setVisible(w.drawDebug)
    })
  }

  /** Um passo a cada vez que o quadro da animação é o de um pé tocando o chão. */
  private syncFootsteps(sprite: Phaser.GameObjects.Sprite) {
    const onFrame = (anim: Phaser.Animations.Animation, frame: Phaser.Animations.AnimationFrame) => {
      const parts = anim.key.split(':') // `${chave}:${walk|run}:${direção}` (a chave tem dois-pontos)
      const kind = parts[parts.length - 2]
      const hoof = !!this.mount // montado: quem pisa é o cavalo
      const feet = (hoof ? HOOFFALLS : FOOTFALLS)[kind]
      if (!feet || !this.audio || !this.lighting) return
      const cols = kind === 'walk' ? 9 : 8
      if (!feet.includes(Number(frame.textureFrame) % cols)) return
      if (hoof) this.audio.hoofStep(sprite.x, sprite.y - 2, kind === 'run', this.lighting.weatherNow)
      else this.audio.step(sprite.x, sprite.y - 2, kind === 'run', this.lighting.weatherNow)
    }
    sprite.on(Phaser.Animations.Events.ANIMATION_START, onFrame)
    sprite.on(Phaser.Animations.Events.ANIMATION_UPDATE, onFrame)
  }

  private inputLocked = false

  // ── Câmera de conversa ─────────────────────────────────
  // O mestre põe dois personagens em cena: a câmera se abre sobre o lugar onde eles estão (a interface desfoca e
  // escurece esse fundo) e os retratos grandes entram por cima, em tela (ver `portrait`). Trocar os personagens
  // desliza a câmera. A câmera normal fica quieta enquanto a conversa tem alguém à vista.

  /** Quem deve estar em cena (null = ninguém). Guardado à parte pra sobreviver a reiniciar a cena. */
  private wantCinema: string[] | null = null
  private cin: { zoom: number; round: boolean; bounds: boolean; ending: boolean; holding: boolean } | null = null

  /** O mestre mudou quem está em cena. null devolve a câmera normal. */
  cinema(ids: string[] | null) {
    this.wantCinema = ids && ids.length ? ids : null
  }

  private cinemaTarget(id: string): Phaser.GameObjects.Sprite | null {
    const hub = this.cfg.hub
    if (this.player && hub && id === hub.link.selfId) return this.player.sprite
    return this.remotes?.spriteOf(id) ?? this.remotes?.spriteOf(NPC_PEER + id) ?? this.npcs?.spriteOf(id) ?? null
  }

  /** A câmera de conversa está de olho em alguém agora (a câmera normal fica quieta). */
  private cinemaHolds(): boolean {
    return !!this.cin && !this.cin.ending && this.cin.holding
  }

  /**
   * O retrato de um personagem em cena: o desenho dele parado, de frente, ampliado e suavizado (256×256), pra
   * interface desenhar. null se ele não está nesta zona (ou é um boneco sem folha de "parado").
   */
  portrait(id: string): HTMLCanvasElement | null {
    const target = this.cinemaTarget(id)
    if (!target) return null
    const hi = hiResFront(this, baseKey(target.texture.key))
    if (!hi) return null
    const src = this.textures.get(hi.texture).getSourceImage() as CanvasImageSource
    const size = FRAME * HI_SCALE
    const out = document.createElement('canvas')
    out.width = size
    out.height = size
    out.getContext('2d')!.drawImage(src, 0, 0, size, size, 0, 0, size, size)
    return out
  }

  private cinemaUpdate(dt: number) {
    const cam = this.cameras.main
    const want = this.wantCinema
    // começou
    if (want && !this.cin) {
      this.cin = { zoom: cam.zoom, round: cam.roundPixels, bounds: cam.useBounds, ending: false, holding: false }
      cam.removeBounds()
      cam.setRoundPixels(false)
    }
    const c = this.cin
    if (!c) return
    // terminou: a câmera volta ao que era e só então a cena solta tudo
    if (!want || c.ending) {
      c.ending = true
      c.holding = false
      const k = 1 - Math.exp(-dt * 5)
      cam.setZoom(cam.zoom + (c.zoom - cam.zoom) * k)
      if (Math.abs(cam.zoom - c.zoom) < 0.03) {
        cam.setZoom(c.zoom)
        if (c.bounds) cam.setBounds(0, 0, this.cfg.zone.width * TILE, this.cfg.zone.height * TILE)
        cam.setRoundPixels(c.round)
        this.cin = null
        if (this.wantCinema) this.cinemaUpdate(0)
      }
      return
    }
    // quem está nesta zona e à vista
    const sprites = want.map((id) => this.cinemaTarget(id)).filter((s): s is Phaser.GameObjects.Sprite => !!s)
    c.holding = sprites.length > 0
    if (!c.holding) return // ninguém aqui: câmera normal até aparecer
    const minX = Math.min(...sprites.map((s) => s.x)), maxX = Math.max(...sprites.map((s) => s.x))
    const minY = Math.min(...sprites.map((s) => s.y - 44)), maxY = Math.max(...sprites.map((s) => s.y))
    const w = maxX - minX + CINEMA_WIDE.padX, h = maxY - minY + CINEMA_WIDE.padY
    const goal = Phaser.Math.Clamp(Math.min(cam.width / w, cam.height / h), CINEMA_WIDE.minZoom, CINEMA_WIDE.maxZoom)
    const k = 1 - Math.exp(-dt * 4)
    cam.setZoom(cam.zoom + (goal - cam.zoom) * k)
    cam.scrollX += ((minX + maxX) / 2 - cam.width / 2 - cam.scrollX) * k
    cam.scrollY += ((minY + maxY) / 2 - cam.height / 2 - cam.scrollY) * k
  }

  /** Trava/destrava o teclado do boneco (cena do mestre por cima da tela). */
  setInputLocked(locked: boolean) {
    this.inputLocked = locked
    if (this.player) this.player.locked = locked
    if (this.npcCtl) this.npcCtl.player.locked = locked
  }

  // ── Câmera do mestre (observador) ──────────────────────

  private following: string | null = null
  private switching = false
  private followZoom = 2
  private reactions = 0

  private startWatch(zone: ZoneData, W: number, H: number) {
    const cam = this.cameras.main
    cam.removeBounds()
    this.watchFit()
    // seguindo alguém antes da troca de zona: continua e volta ao zoom do jogo
    if (this.cfg.follow) { this.following = this.cfg.follow; cam.setZoom(this.cfg.followZoom ?? 2) }
    cam.setRoundPixels(false)
    // arrastar move a câmera; a roda dá zoom no ponto sob o mouse
    const input = this.input
    input.on('pointermove', (p: Phaser.Input.Pointer) => {
      if (!p.isDown) return
      this.following = null
      cam.scrollX -= (p.x - p.prevPosition.x) / cam.zoom
      cam.scrollY -= (p.y - p.prevPosition.y) / cam.zoom
    })
    input.on('wheel', (p: Phaser.Input.Pointer, _o: unknown, _dx: number, dy: number) => {
      const before = cam.getWorldPoint(p.x, p.y)
      cam.setZoom(Phaser.Math.Clamp(cam.zoom * (dy < 0 ? 1.15 : 1 / 1.15), 0.2, 6))
      const after = cam.getWorldPoint(p.x, p.y)
      cam.scrollX += before.x - after.x
      cam.scrollY += before.y - after.y
    })
    const hub = this.cfg.hub
    if (hub) {
      this.remotes = new Remotes(this, hub, this.cfg.assetBase, zone.id, (id) => this.localDriverInfo(id))
      hub.observe()
    }
    const lighting = this.lighting
    if (lighting) {
      lighting.extraCasters = () => [...(this.remotes?.sprites ?? []), ...(this.npcCtl ? [this.npcCtl.player.sprite] : [])].map((s) => ({ key: s.texture.key, frame: s.frame.name, x: s.x, y: s.y, originY: s.originY }))
    }
    void W; void H
  }

  /** Troca a zona que o observador está vendo. */
  async watchZone(id: string) {
    if (!this.cfg.watch || id === this.cfg.zone.id) return
    const zone = await this.cfg.loadZone(id).catch(() => null)
    if (!zone || !this.sys.isActive()) return
    this.scene.restart({ ...this.cfg, zone, follow: this.following ?? undefined, followZoom: this.followZoom, notice: undefined } satisfies WorldSceneData)
  }

  /** Enquadra a zona inteira na tela. */
  watchFit() {
    const { zone } = this.cfg
    const cam = this.cameras.main
    const W = zone.width * TILE, H = zone.height * TILE
    cam.setZoom(Phaser.Math.Clamp(Math.min(cam.width / (W + 48), cam.height / (H + 48)), 0.2, 6))
    cam.centerOn(W / 2, H / 2)
    this.following = null
  }

  watchZoom(factor: number) {
    const cam = this.cameras.main
    cam.setZoom(Phaser.Math.Clamp(cam.zoom * factor, 0.2, 6))
  }

  watchFocus(x: number, y: number) {
    this.following = null
    this.cameras.main.centerOn(x, y)
  }

  /** A câmera acompanha um jogador (null solta). */
  watchFollow(id: string | null, zoom = 2) {
    this.following = id
    this.followZoom = zoom // o padrão é o enquadramento do próprio jogo
    if (id) this.cameras.main.setZoom(zoom)
  }

  /** Onde o jogador está agora (pra voltar exatamente aí depois). */
  snapshotPlay() {
    const s = this.player?.sprite
    if (!s || this.travelling) return null
    return { zoneId: this.cfg.zone.id, x: Math.round(s.x), y: Math.round(s.y), dir: this.player!.facing }
  }

  /** Quem a câmera acompanha agora. */
  watchFollowing() {
    return this.following
  }

  /** Espectador reage: o emoji aparece no jogador acompanhado (ou no centro da câmera) pra todos. */
  watchReact(emoji: string) {
    const hub = this.cfg.hub
    if (!hub) return
    const p = this.following ? hub.peers.get(this.following) : null
    const at = p?.state && p.state.zone === this.cfg.zone.id ? { x: p.state.x, y: p.state.y - 40 } : this.cameras.main.midPoint
    // um pouco de espalhamento: várias reações seguidas não ficam uma em cima da outra
    hub.react(emoji, this.cfg.zone.id, at.x + (Math.random() - 0.5) * 70, at.y - Math.random() * 10)
  }

  /** Um emoji sobe e some (com o nome de quem reagiu embaixo). */
  private showReaction(emoji: string, name: string, x: number, y: number) {
    if (this.reactions >= 24) return
    this.reactions++
    const icon = this.add.text(x, y, emoji, {
      fontFamily: '"Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", system-ui', fontSize: '20px',
    }).setOrigin(0.5, 1).setDepth(1e9).setResolution(4)
    const label = name
      ? this.add.text(x, y + 1, name, { fontFamily: 'system-ui', fontSize: '8px', color: '#e9e2d0', stroke: '#000', strokeThickness: 3 })
        .setOrigin(0.5, 0).setDepth(1e9).setResolution(4)
      : null
    this.tweens.add({
      targets: label ? [icon, label] : [icon], y: '-=44', alpha: { from: 1, to: 0 }, duration: 1900, ease: 'Sine.easeOut',
      onComplete: () => { icon.destroy(); label?.destroy(); this.reactions = Math.max(0, this.reactions - 1) },
    })
    this.tweens.add({ targets: icon, scale: { from: 0.6, to: 1.15 }, duration: 260, ease: 'Back.easeOut' })
  }

  /** Quem está na sala e onde (pra lista do mestre). */
  watchPeers() {
    const hub = this.cfg.hub
    if (!hub) return []
    return [...hub.peers.values()].filter((p) => !p.hello.npc).map((p) => ({
      id: p.hello.id, name: p.hello.name, zone: p.state?.zone ?? null, x: p.state?.x ?? 0, y: p.state?.y ?? 0,
    }))
  }

  private reloading = false

  /** Relê a zona atual (o mestre salvou) e reabre a cena no mesmo ponto. */
  private async reloadZone() {
    if (this.reloading || this.travelling) return
    this.reloading = true
    const fresh = await this.cfg.loadZone(this.cfg.zone.id).catch(() => null)
    if (!fresh || !this.sys.isActive()) { this.reloading = false; return }
    const s = this.player?.sprite
    // montado: o cavalo continua com o cavaleiro depois de recarregar (senão ele cai e o cavalo volta pro ponto antigo da zona)
    let carryMount: string | undefined
    const m = this.mount
    if (m && s && this.player) {
      const here = (fresh.npcs ?? []).find((n) => n.id === m.npc.id)
      if (here) {
        const moved: ZoneNpc = { ...here, x: Math.round(s.x), y: Math.round(s.y), dir: this.player.facing }
        fresh.npcs = [...(fresh.npcs ?? []).filter((n) => n.id !== moved.id), moved]
        m.rider.destroy()
        this.mount = null
        carryMount = moved.id
      }
    }
    this.scene.restart({
      ...this.cfg, zone: fresh, arrival: undefined, at: s ? { x: s.x, y: s.y } : undefined, carryMount,
      notice: this.cfg.watch ? undefined : 'O mestre atualizou o mapa.',
    } satisfies WorldSceneData)
  }

  /** O mestre levou este jogador pra (x, y) de uma zona. */
  private async teleportTo(zoneId: string, x: number, y: number) {
    const player = this.player
    if (!player || this.travelling) return
    if (this.mount) this.dismount()
    if (this.pillion) this.dismountPillion()
    if (zoneId === this.cfg.zone.id) {
      player.sprite.setPosition(x, y)
      this.cameras.main.centerOn(x, y)
      return
    }
    this.travelling = true
    player.frozen = true
    const zone = await this.cfg.loadZone(zoneId).catch(() => null)
    if (!this.sys.isActive()) return
    if (!zone) {
      player.frozen = false
      this.travelling = false
      this.toast('O mestre tentou te levar a uma zona que não existe.')
      return
    }
    this.scene.restart({ ...this.cfg, zone, arrival: undefined, at: { x, y }, notice: undefined } satisfies WorldSceneData)
  }

  /** Altura do boneco (Appearance.height): escala do sprite, e a sombra acompanha. */
  private applyHeight(player: Player, appearance: Appearance) {
    player.setHeight(appearance.height ?? 1)
  }

  /** Troca a aparência do jogador sem recarregar a cena. */
  async setAppearance(appearance: Appearance) {
    this.cfg.appearance = appearance
    try {
      await buildCharacter(this, PLAYER_KEY, this.cfg.assetBase, appearance)
      if (this.mount || this.pillion) await buildCharacter(this, RIDER_KEY, this.cfg.assetBase, { ...appearance, pose: 'riding' })
      this.cfg.hub?.announce(appearance, this.mountInfo())
      this.player?.refresh()
      if (this.player && !this.mount) this.applyHeight(this.player, appearance)
    } catch (err) {
      console.error('[vortable] aparência não carregou', err)
    }
  }

  /** Depois da física e antes de desenhar: câmera no jogador, sombra dos pés, luz. */
  private preRender() {
    const ctl = this.npcCtl
    const player = this.player ?? ctl?.player
    const cam = this.cameras.main
    this.syncHiddenNpcs()
    if (player) {
      const s = player.sprite
      let x = cam.scrollX + (s.x - cam.width / 2 - cam.scrollX) * FOLLOW_LERP
      let y = cam.scrollY + (s.y - cam.height / 2 - cam.scrollY) * FOLLOW_LERP
      if (cam.useBounds) {
        x = cam.clampX(x)
        y = cam.clampY(y)
      }
      // na câmera de conversa quem manda na câmera é ela (senão as duas brigam e o enquadramento fica no meio do caminho)
      if (!this.cinemaHolds()) cam.setScroll(x, y)
      ;(ctl && !this.player ? ctl.blob : this.blob)?.setPosition(s.x, s.y - 1).setDepth(s.depth - 0.5)
    }
    // a grama chacoalha embaixo de quem está andando
    const s = player?.sprite
    const moving = !!s && (s.body as Phaser.Physics.Arcade.Body).velocity.lengthSq() > 1
    this.remotes?.update(this.game.loop.delta / 1000)
    this.npcs?.update(player?.sprite)
    if (this.following && !this.cinemaHolds()) {
      const p = this.cfg.hub?.peers.get(this.following)
      if (p?.state && p.state.zone === this.cfg.zone.id) {
        cam.scrollX += (p.state.x - cam.width / 2 - cam.scrollX) * FOLLOW_LERP
        cam.scrollY += (p.state.y - cam.height / 2 - cam.scrollY) * FOLLOW_LERP
      } else if (p?.state && this.cfg.watch && !this.switching) {
        // o jogador seguido foi pra outra zona: a câmera vai atrás
        this.switching = true
        void this.watchZone(p.state.zone).finally(() => { this.switching = false })
      }
    }
    this.cinemaUpdate(this.game.loop.delta / 1000)
    // hora, tempo e vento do mestre (ao vivo)
    const liveEnv = this.cfg.hub?.envFor(this.cfg.zone.id) ?? null
    if (this.lighting) this.lighting.liveEnv = liveEnv
    if (this.audio) this.audio.live = liveEnv?.sound ?? null
    this.ground?.tufts.update(cam, this.game.loop.delta / 1000, moving ? [{ x: s!.x, y: s!.y - 2 }] : [])
    const lighting = this.lighting
    if (!lighting) return
    lighting.render(this.game.loop.delta)
    if (this.audio) {
      const listener = player?.sprite ?? cam.midPoint
      this.audio.update(this.game.loop.delta / 1000, {
        x: listener.x, y: listener.y, hour: lighting.hour, wind: lighting.wind.strength, weather: lighting.weatherNow, strikes: lighting.strikes,
      })
    }
    const now = this.time.now
    if (this.cfg.onClock && now - this.clockAt > CLOCK_MS) {
      this.clockAt = now
      this.cfg.onClock(lighting.hour)
    }
  }

  update() {
    const ctl = this.npcCtl
    if (ctl) {
      ctl.player.update()
      this.publishNpc(ctl)
      this.updateNpcMount(ctl)
      this.updateNpcPillion(ctl)
      this.occluders.update(ctl.player.sprite.x, ctl.player.sprite.y)
      // as saídas valem pro NPC como pro jogador: só disparam depois que ele sai de todas
      if (!this.travelling) {
        const portal = this.portalUnder(ctl.player.foot)
        if (!portal) this.armed = true
        else if (this.armed && portal.to) {
          if (this.npcPillion) this.dismountNpcPillion()   // o animal vai junto com quem o conduz
          void this.travelNpc(portal)
        }
      }
    }
    const player = this.player
    if (!player) return
    player.update()
    this.updateMount(player)
    this.updatePillion(player)
    this.publish(player)
    this.occluders.update(player.sprite.x, player.sprite.y)
    if (this.travelling) return

    const portal = this.portalUnder(player.foot)
    if (!portal) this.armed = true
    else if (this.armed && portal.to) {
      if (this.pillion) this.dismountPillion()   // quem vai na garupa desce; quem conduz leva o animal junto
      this.travel(portal)
    }
  }

  /** Conta pra sala onde estou: ~10×/s, e só quando mudou (com um sinal de vida por segundo). */
  private publish(player: Player) {
    const hub = this.cfg.hub
    if (!hub) return
    const now = this.time.now
    if (now - this.netAt < 100) return
    const s = player.sprite
    const sig = `${Math.round(s.x)},${Math.round(s.y)},${player.facing},${player.animName}`
    if (sig === this.netSent && now - this.netAt < 1000) return
    this.netAt = now
    this.netSent = sig
    hub.link.send({
      t: 'state', id: hub.link.selfId, zone: this.cfg.zone.id,
      x: Math.round(s.x * 10) / 10, y: Math.round(s.y * 10) / 10, dir: player.facing, anim: player.animName,
    })
  }

  // ── Mestre controla um NPC ─────────────────────────────

  private npcNoScroll = (e: KeyboardEvent) => {
    if (!isTyping() && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault()
  }

  /** Hora que a cena está mostrando agora (0–24), pro relógio do Controle. */
  watchClock() {
    return this.lighting?.hour ?? 12
  }

  /** O som da zona (pra o painel Sons do mestre: níveis, passos, trovão). */
  watchAudio() {
    return this.audio
  }

  /** Hora do mundo definida no editor (fixa ou ciclo). */
  watchSky() {
    const sky = this.cfg.sky ?? { hour: null }
    return { hour: sky.hour, dayMinutes: sky.dayMinutes ?? DAY_MINUTES }
  }

  /** NPCs parados desta zona (pra lista do mestre). */
  watchNpcs() {
    return (this.cfg.zone.npcs ?? []).map((n) => ({ id: n.id, name: n.name, role: n.role }))
  }

  /** O NPC que o mestre controla agora (null = nenhum). */
  controllingNpc() {
    return this.npcCtl?.id ?? null
  }

  /**
   * Câmera do mestre: passa a andar com este NPC (teclado, colisão e animação como um jogador).
   * Os jogadores o veem andar. Não atravessa saídas: fica na zona.
   */
  async controlNpc(id: string): Promise<boolean> {
    if (!this.cfg.watch || this.npcCtl || !this.solids) return false
    const npc = (this.cfg.zone.npcs ?? []).find((n) => n.id === id)
    if (!npc) return false
    // quem estava sentado na garupa dele desce; e se ele mesmo estava na garupa de outro, desce antes de andar
    this.standDownPassengersOf(npc)
    if (npc.rides) this.standUp(npc)
    const texKey = `char:npc:${npc.id}`
    try {
      await buildCharacter(this, texKey, this.cfg.assetBase, npc.appearance)
    } catch (err) {
      console.error('[vortable] NPC não carregou', err)
      return false
    }
    if (!this.sys.isActive() || this.npcCtl || !this.solids) return false
    const player = new Player(this, texKey, npc.x, npc.y, npc.dir)
    this.applyHeight(player, npc.appearance)
    player.locked = this.inputLocked
    this.physics.add.collider(player.sprite, this.solids)
    const blob = this.add.image(npc.x, npc.y, BLOB).setScale(0.75, 0.6).setAlpha(0.32)
    this.npcCtl = { id, player, blob, at: 0, sent: '', form: null, steed: npc.steed }
    this.following = null
    this.cameras.main.setZoom(2)
    window.addEventListener('keydown', this.npcNoScroll)
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => window.removeEventListener('keydown', this.npcNoScroll))
    this.cfg.hub?.hostNpc({ id, name: npc.name, appearance: npc.appearance, showName: !!npc.showName })
    this.syncHiddenNpcs()
    // o NPC estava parado montado num animal: continua montado (e o animal volta a ser dele)
    const steed = npc.steed
    if (steed && this.npcCtl?.id === id) {
      await this.mountNpcOn(this.npcCtl, { id: steed.id, name: steed.name, role: steed.role, appearance: steed.appearance, x: npc.x, y: npc.y, dir: npc.dir }, true)
    }
    return true
  }

  /**
   * Solta o NPC: ele fica onde está. Todos atualizam na hora; `persist` guarda o ponto na zona
   * (pra quem entrar depois) e roda em segundo plano.
   */
  async releaseNpc(persist?: (r: { id: string; zone: string; x: number; y: number; dir: Dir; steed?: NpcSteed; rides?: string }) => Promise<void>) {
    const ctl = this.npcCtl
    if (!ctl) return
    // na garupa de um NPC parado montado: soltar não desce, ele fica sentado atrás (num animal conduzido por jogador não dá: desce)
    let rides: string | undefined
    if (this.npcPillion) {
      const driver = this.parkedDriver(this.npcPillion.npc)
      if (driver) rides = driver.id
      else this.dismountNpcPillion()
    }
    if (rides) { this.npcPillion?.rider.destroy(); this.npcPillion = null }
    // montado num animal: soltar o NPC não desmonta, o NPC e o animal ficam parados juntos no mesmo ponto
    const mnt = this.npcMount
    const steed: NpcSteed | undefined = mnt ? { id: mnt.npc.id, name: mnt.npc.name, role: mnt.npc.role, appearance: mnt.npc.appearance } : ctl.steed
    if (mnt) { mnt.rider.destroy(); this.npcMount = null }
    this.npcCtl = null
    window.removeEventListener('keydown', this.npcNoScroll)
    const s = ctl.player.sprite
    const r = { id: ctl.id, zone: this.cfg.zone.id, x: Math.round(s.x), y: Math.round(s.y), dir: ctl.player.facing, ...(steed ? { steed } : {}), ...(rides ? { rides } : {}) }
    s.destroy()
    ctl.blob.destroy()
    const hub = this.cfg.hub
    this.applyNpcMove(r)
    this.syncHiddenNpcs()
    hub?.moveNpc(r)
    hub?.unhostNpc(NPC_PEER + r.id)
    this.showMountUi(null, null)
    try { await persist?.(r) } catch (err) { console.error('[vortable] não deu pra guardar o ponto do NPC', err) }
  }

  /** Forma do NPC controlado agora (null = ele mesmo). */
  controllingForm(): NpcForm | null {
    return this.npcCtl?.form ?? null
  }

  /** Transforma o NPC controlado em rato (ou volta ao normal com null). A sala vê na hora. */
  async transformNpc(form: NpcForm | null) {
    const ctl = this.npcCtl
    if (!ctl || ctl.form === form) return
    if (this.npcMount) this.dismountNpc()
    if (this.npcPillion) this.dismountNpcPillion()
    const npc = (this.cfg.zone.npcs ?? []).find((n) => n.id === ctl.id)
    if (!npc) return
    if (form === 'rat') {
      buildRat(this)
      ctl.player.setSkin(RAT_KEY)
      ctl.player.setHeight(1)
      ctl.player.setFeetBox(8, 5)
      ctl.player.speedScale = 1.15
      ctl.blob.setScale(0.38, 0.3)
    } else {
      const texKey = `char:npc:${npc.id}`
      try { await buildCharacter(this, texKey, this.cfg.assetBase, npc.appearance) } catch { return }
      if (this.npcCtl !== ctl) return
      ctl.player.setSkin(texKey)
      ctl.player.setFeetBox(18, 10)
      this.applyHeight(ctl.player, npc.appearance)
      ctl.player.speedScale = 1
      ctl.blob.setScale(0.75, 0.6)
    }
    ctl.form = form
    this.cfg.hub?.hostNpc({ id: npc.id, name: npc.name, appearance: npc.appearance, showName: !!npc.showName, ...(form ? { form } : {}) })
  }

  /** O NPC parado passa pra este ponto (e o "calço" dele junto). */
  private applyNpcMove(m: { id: string; x: number; y: number; dir: Dir; npc?: { name: string; role: string; appearance: Appearance; showName: boolean }; steed?: NpcSteed; rides?: string }) {
    let npc = (this.cfg.zone.npcs ?? []).find((n) => n.id === m.id)
    if (!npc && m.npc) {
      // chegou de outra zona: entra na lista desta (e ganha o "calço")
      npc = { id: m.id, name: m.npc.name, role: m.npc.role, appearance: m.npc.appearance, x: m.x, y: m.y, dir: m.dir, ...(m.npc.showName ? { showName: true } : {}) }
      ;(this.cfg.zone.npcs ??= []).push(npc)
      this.addNpcBlock(npc)
    }
    if (!npc) return
    npc.x = m.x
    npc.y = m.y
    npc.dir = m.dir
    // ficou montado num animal (ele sai da lista de NPCs e passa a ser do cavaleiro); sem `steed`, está a pé
    if (m.steed) { npc.steed = m.steed; this.removeNpc(m.steed.id) } else delete npc.steed
    if (m.rides) npc.rides = m.rides
    else delete npc.rides
    this.npcs?.set(this.cfg.zone.npcs ?? [])
    const block = this.npcSolids.get(m.id)
    if (block) {
      block.setPosition(m.x, m.y - 3)
      ;(block.body as Phaser.Physics.Arcade.StaticBody).updateFromGameObject()
    }
  }

  /** O "calço" (colisão) de um NPC parado. */
  private addNpcBlock(n: ZoneNpc) {
    if (!this.solids) return
    const block = this.add.zone(n.x, n.y - 3, 18, 10)
    this.solids.add(block)
    this.npcSolids.set(n.id, block)
  }

  /** O NPC saiu desta zona (foi controlado por uma saída): some daqui. */
  private removeNpc(id: string) {
    const zone = this.cfg.zone
    if (!zone.npcs?.some((n) => n.id === id)) return
    zone.npcs = zone.npcs.filter((n) => n.id !== id)
    this.npcs?.set(zone.npcs)
    const block = this.npcSolids.get(id)
    if (block) { block.destroy(); this.npcSolids.delete(id) }
    this.hiddenNpcs = '#'            // força a próxima sincronização (a lista vazia também é uma chave válida: '')
  }

  /** O NPC controlado pisou numa saída: leva ele e a câmera pra zona de destino, e segue controlado lá. */
  private async travelNpc(portal: Portal) {
    const ctl = this.npcCtl
    const to = portal.to
    if (!ctl || !to) return
    this.travelling = true
    ctl.player.frozen = true
    const zone = await this.cfg.loadZone(to.zone).catch(() => null)
    const dest = zone?.portals.find((p) => p.id === to.portal)
    const npc = (this.cfg.zone.npcs ?? []).find((n) => n.id === ctl.id)
    if (!this.sys.isActive() || this.npcCtl !== ctl) return
    if (!zone || !npc) {
      ctl.player.frozen = false
      this.travelling = false
      this.armed = false
      this.toast('Essa passagem não leva a lugar nenhum (zona apagada ou não salva).')
      return
    }
    // chega no meio da saída de destino (ou no início da zona), virado pra mesma direção
    const at = dest ? { x: dest.x + dest.w / 2, y: dest.y + dest.h / 2 + 5 } : zone.spawn
    const dir = ctl.player.facing
    const moved: ZoneNpc = { ...npc, x: Math.round(at.x), y: Math.round(at.y), dir }
    ;(zone.npcs ??= []).push(moved)
    this.cfg.onNpcTransfer?.({ npc: moved, from: this.cfg.zone.id, to: zone.id, x: moved.x, y: moved.y, dir })
    // montado: o animal atravessa junto
    let carryMount: string | undefined
    const m = this.npcMount
    if (m) {
      const horse: ZoneNpc = { ...m.npc, x: moved.x, y: moved.y, dir }
      zone.npcs = [...(zone.npcs ?? []).filter((n) => n.id !== horse.id), horse]
      this.cfg.onNpcTransfer?.({ npc: horse, from: this.cfg.zone.id, to: zone.id, x: horse.x, y: horse.y, dir })
      m.rider.destroy()
      this.npcMount = null
      carryMount = horse.id
    }
    this.scene.restart({ ...this.cfg, zone, arrival: undefined, at: undefined, carryNpc: ctl.id, carryForm: ctl.form ?? undefined, carryMount, notice: undefined } satisfies WorldSceneData)
  }

  /** Quem está sendo controlado pelo mestre some do lugar parado (e o "calço" dele deixa de barrar). */
  private syncHiddenNpcs() {
    const ids = new Set<string>()
    if (this.npcCtl) ids.add(this.npcCtl.id)
    for (const id of this.cfg.hub?.peers.keys() ?? []) if (id.startsWith(NPC_PEER)) ids.add(id.slice(NPC_PEER.length))
    for (const id of this.mountedNpcIds()) ids.add(id)
    const key = [...ids].sort().join(',')
    if (key === this.hiddenNpcs) return
    this.hiddenNpcs = key
    this.npcs?.setHidden(ids)
    for (const [id, block] of this.npcSolids) (block.body as Phaser.Physics.Arcade.StaticBody).enable = !ids.has(id)
  }

  /** Conta pra sala onde o NPC controlado está (como um jogador de id `npc:<id>`). */
  private publishNpc(ctl: { id: string; player: Player; at: number; sent: string }) {
    const hub = this.cfg.hub
    if (!hub) return
    const now = this.time.now
    if (now - ctl.at < 100) return
    const s = ctl.player.sprite
    const sig = `${Math.round(s.x)},${Math.round(s.y)},${ctl.player.facing},${ctl.player.animName}`
    if (sig === ctl.sent && now - ctl.at < 1000) return
    ctl.at = now
    ctl.sent = sig
    hub.link.send({
      t: 'state', id: NPC_PEER + ctl.id, zone: this.cfg.zone.id,
      x: Math.round(s.x * 10) / 10, y: Math.round(s.y * 10) / 10, dir: ctl.player.facing, anim: ctl.player.animName,
    })
  }

  private portalUnder(foot: { x: number; y: number; w: number; h: number }): Portal | null {
    for (const p of this.cfg.zone.portals) {
      if (foot.x < p.x + p.w && p.x < foot.x + foot.w && foot.y < p.y + p.h && p.y < foot.y + foot.h) return p
    }
    return null
  }

  private async travel(portal: Portal) {
    const player = this.player!
    const to = portal.to!
    this.travelling = true
    player.frozen = true
    const cam = this.cameras.main
    const faded = new Promise<void>((resolve) => cam.once(Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE, () => resolve()))
    cam.fadeOut(FADE_MS)
    const [zone] = await Promise.all([this.cfg.loadZone(to.zone).catch(() => null), faded])
    if (!this.sys.isActive()) return

    if (!zone) {
      console.warn('[vortable] saída leva pra uma zona que não existe:', to.zone)
      cam.fadeIn(FADE_MS)
      this.toast('Essa passagem não leva a lugar nenhum (zona apagada ou não salva).')
      player.frozen = false
      this.travelling = false
      this.armed = false
      return
    }
    // montado: o animal atravessa junto (sai da lista de NPCs desta zona e entra na da outra) e o cavaleiro monta de novo ao chegar
    let carryMount: string | undefined
    const m = this.mount
    if (m) {
      const door = zone.portals.find((p) => p.id === to.portal)
      const at = door ? { x: door.x + door.w / 2, y: door.y + door.h / 2 + 5 } : zone.spawn
      const moved: ZoneNpc = { ...m.npc, x: Math.round(at.x), y: Math.round(at.y), dir: player.facing }
      zone.npcs = [...(zone.npcs ?? []).filter((n) => n.id !== moved.id), moved]
      this.cfg.onNpcTransfer?.({ npc: moved, from: this.cfg.zone.id, to: zone.id, x: moved.x, y: moved.y, dir: moved.dir })
      m.rider.destroy()
      this.mount = null
      carryMount = moved.id
    }
    this.scene.restart({ ...this.cfg, zone, arrival: { portal: to.portal, dir: player.facing }, at: undefined, carryMount, notice: undefined } satisfies WorldSceneData)
  }

  // ── Montaria ───────────────────────────────────────────

  /** O que a sala vê de mim montado (nada, se estou a pé). */
  private mountInfo(): NetMount | undefined {
    if (this.pillion) return { appearance: this.pillion.horse, npc: this.pillion.npc, seat: 'back' }
    return this.mount ? { appearance: this.mount.npc.appearance, npc: this.mount.npc.id } : undefined
  }

  /** Cavalos que alguém está montando agora (eu e os outros jogadores): somem do chão. */
  private mountedNpcIds(): Set<string> {
    const ids = new Set<string>()
    if (this.mount) ids.add(this.mount.npc.id)
    if (this.npcMount) ids.add(this.npcMount.npc.id)
    for (const p of this.cfg.hub?.peers.values() ?? []) if (p.hello.mount) ids.add(p.hello.mount.npc)
    return ids
  }

  /** Cavalos que não dá pra montar agora: os já montados e os que o mestre está controlando. */
  private busyNpcIds(): Set<string> {
    const ids = this.mountedNpcIds()
    if (this.npcCtl) ids.add(this.npcCtl.id)
    for (const id of this.cfg.hub?.peers.keys() ?? []) if (id.startsWith(NPC_PEER)) ids.add(id.slice(NPC_PEER.length))
    return ids
  }

  /** Monta no cavalo mais perto, ou desce se já está montado. */
  private async toggleMount() {
    if (this.cfg.watch) { await this.toggleNpcMount(); return }
    const player = this.player
    if (this.pillion && !this.travelling) { this.dismountPillion(); return }
    if (!player || this.travelling || this.mounting || player.frozen || player.locked) return
    if (this.mount) { this.dismount(); return }
    const npc = nearestHorse(this.cfg.zone.npcs ?? [], player.sprite.x, player.sprite.y, this.busyNpcIds())
    if (npc) { await this.mountOn(npc); return }
    const ridden = this.nearestRidden(player.sprite.x, player.sprite.y)
    if (ridden) await this.mountPillion(ridden)
  }

  private async mountOn(npc: ZoneNpc) {
    const player = this.player
    if (!player) return
    this.mounting = true
    const key = `char:mount:${npc.id}`
    try {
      await buildCharacter(this, key, this.cfg.assetBase, npc.appearance)
      await buildCharacter(this, RIDER_KEY, this.cfg.assetBase, { ...this.cfg.appearance, pose: 'riding' })
    } catch (err) {
      console.error('[vortable] cavalo não carregou', err)
      this.mounting = false
      return
    }
    this.mounting = false
    if (!this.sys.isActive() || this.player !== player || this.mount) return
    // outra pessoa pode ter montado neste animal enquanto o desenho carregava: quem chegou primeiro fica com ele
    if (this.busyNpcIds().has(npc.id) || !(this.cfg.zone.npcs ?? []).some((n) => n.id === npc.id)) {
      this.cfg.hub?.announce(this.cfg.appearance)
      return
    }
    const rider = this.add.sprite(player.sprite.x, player.sprite.y, `${RIDER_KEY}:idle`, 0).setOrigin(0.5, 62 / 64)
    this.mount = { npc, key, rider }
    // o jogador passa a ser o cavalo (mais rápido e mais comprido); o boneco dele vai por cima
    const spec = mountSpec(npc.appearance)
    player.setSkin(key)
    player.setHeight(spec.scale)
    player.setFeetBox(spec.feet.w, spec.feet.h)
    player.speedScale = spec.speed
    player.sprite.setPosition(npc.x, npc.y)
    this.blob?.setScale(spec.blob[0], spec.blob[1])
    this.syncHiddenNpcs()
    this.cfg.hub?.announce(this.cfg.appearance, this.mountInfo())
  }

  /** Desce: o cavalo fica onde estou (todos veem) e o boneco dá uns passos à frente. */
  private dismount() {
    const m = this.mount
    const player = this.player
    if (!m || !player) return
    this.mount = null
    const s = player.sprite
    const dir = player.facing
    const hx = Math.round(s.x)
    const hy = Math.round(s.y)
    m.rider.destroy()
    player.setSkin(PLAYER_KEY)
    this.applyHeight(player, this.cfg.appearance)
    player.setFeetBox(18, 10)
    player.speedScale = 1
    this.blob?.setScale(0.75, 0.6)
    this.applyNpcMove({ id: m.npc.id, x: hx, y: hy, dir })
    const step = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }[dir]
    s.setPosition(hx + step[0] * 30, hy + step[1] * 30)
    this.syncHiddenNpcs()
    const hub = this.cfg.hub
    hub?.moveNpc({ zone: this.cfg.zone.id, id: m.npc.id, x: hx, y: hy, dir })
    hub?.announce(this.cfg.appearance)
  }

  /** Botão de montar (tela) e tecla E: valem pro jogador e, na câmera do mestre, pro NPC que ele controla. */
  private setupMountUi() {
    const host = this.game.canvas.parentElement
    if (host) {
      this.mountBtn = new MountButton(host, () => void this.toggleMount())
      this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => { this.mountBtn?.destroy(); this.mountBtn = undefined })
    }
    this.input.keyboard!.on('keydown-E', () => { if (!isTyping()) void this.toggleMount() })
  }

  /** O botão da tela e o aviso em cima do cavalo: mostra "Montar" / "Desmontar" quando faz sentido. */
  private showMountUi(label: string | null, horse: { x: number; y: number } | null, scale = 1) {
    const btn = this.mountBtn
    if (btn) { if (label) btn.show(label); else btn.hide() }
    if (!label || !horse) { this.mountTip?.setVisible(false); return }
    if (!this.mountTip) {
      this.mountTip = this.add.text(0, 0, '', {
        fontFamily: 'system-ui', fontSize: '10px', fontStyle: 'bold', color: '#ffe9c2', backgroundColor: 'rgba(24,18,12,0.85)',
        padding: { x: 6, y: 3 }, stroke: '#000', strokeThickness: 2,
      }).setOrigin(0.5, 1).setResolution(4).setDepth(1e8)
      this.mountTip.setInteractive({ useHandCursor: true })
      this.mountTip.on('pointerdown', (_p: Phaser.Input.Pointer, _x: number, _y: number, ev: Phaser.Types.Input.EventData) => { ev.stopPropagation(); void this.toggleMount() })
    }
    // quem já está no cavalo tem o aviso mais alto, acima da cabeça dos cavaleiros
    this.mountTip.setText(`${label} (E)`).setPosition(horse.x, horse.y - (label.startsWith('Montar') ? 44 : 78) - (scale - 1) * 60).setVisible(true)
    // a área clicável acompanha o tamanho do texto (muda entre Montar e Desmontar)
    const hit = this.mountTip.input?.hitArea as Phaser.Geom.Rectangle | undefined
    hit?.setSize(this.mountTip.width, this.mountTip.height)
  }

  /** Cada quadro: o cavaleiro acompanha o cavalo, e o botão de montar/desmontar aparece quando faz sentido. */
  private updateMount(player: Player) {
    const m = this.mount
    if (m) {
      const s = player.sprite
      const hs = this.cfg.appearance.height ?? 1
      m.rider.setScale(hs).setPosition(s.x, s.y - riderLift(mountSpec(m.npc.appearance), player.facing)).setDepth(s.depth + riderDepthOffset(player.facing)).setVisible(s.visible)
      const key = `${RIDER_KEY}:idle:${player.facing}`
      if (this.anims.exists(key)) m.rider.anims.play(key, true)
    }
    if (this.travelling || this.mounting || player.frozen || player.locked) { this.showMountUi(null, null); return }
    if (m) { this.showMountUi('Desmontar', player.sprite, mountSpec(m.npc.appearance).scale); return }
    if (this.pillion) return                                  // quem vai na garupa tem o próprio botão (Descer)
    const near = nearestHorse(this.cfg.zone.npcs ?? [], player.sprite.x, player.sprite.y, this.busyNpcIds())
    if (near) { this.showMountUi('Montar', near, mountSpec(near.appearance).scale); return }
    const ridden = this.nearestRidden(player.sprite.x, player.sprite.y)
    this.showMountUi(ridden ? 'Montar na garupa' : null, ridden, ridden ? mountSpec(ridden.horse).scale : 1)
  }

  // ── Dois no cavalo: o segundo vai na garupa ────────────

  /** Onde está o boneco local, se ele é quem conduz o cavalo `npcId` (pra Remotes pôr o da garupa atrás dele). */
  private localDriverInfo(npcId: string) {
    if (this.mount?.npc.id === npcId && this.player) {
      const s = this.player.sprite
      return { x: s.x, y: s.y, dir: this.player.facing, depth: s.depth }
    }
    if (this.npcMount?.npc.id === npcId && this.npcCtl) {
      const s = this.npcCtl.player.sprite
      return { x: s.x, y: s.y, dir: this.npcCtl.player.facing, depth: s.depth }
    }
    return null
  }

  /** Um cavalo que alguém conduz, perto de (x, y) e com a garupa livre. */
  private nearestRidden(x: number, y: number): { npc: string; horse: Appearance; x: number; y: number } | null {
    const hub = this.cfg.hub
    if (!hub || !this.remotes) return null
    const taken = new Set<string>()
    for (const p of hub.peers.values()) if (p.hello.mount?.seat === 'back') taken.add(p.hello.mount.npc)
    let best: { npc: string; horse: Appearance; x: number; y: number } | null = null
    let bestD = MOUNT_RANGE
    for (const p of hub.peers.values()) {
      const mt = p.hello.mount
      if (!mt || mt.seat || taken.has(mt.npc)) continue
      const s = this.remotes.spriteOf(p.hello.id)
      if (!s) continue
      const d = Math.hypot(s.x - x, s.y - y)
      if (d <= bestD) { best = { npc: mt.npc, horse: mt.appearance, x: s.x, y: s.y }; bestD = d }
    }
    // câmera do mestre: um NPC parado montado, de garupa livre, também serve
    if (this.cfg.watch) {
      const zoneNpcs = this.cfg.zone.npcs ?? []
      for (const n of zoneNpcs) {
        if (!n.steed || n.id === this.npcCtl?.id || zoneNpcs.some((o) => o.rides === n.id)) continue
        const d = Math.hypot(n.x - x, n.y - y)
        if (d <= bestD) { best = { npc: n.steed.id, horse: n.steed.appearance, x: n.x, y: n.y }; bestD = d }
      }
    }
    return best
  }

  /** O NPC parado montado cujo animal tem este id (pra quem vai na garupa dele se posicionar). */
  private parkedDriver(steedId: string): { id: string; x: number; y: number; dir: Dir; depth: number } | null {
    const a = (this.cfg.zone.npcs ?? []).find((n) => n.steed?.id === steedId)
    return a ? { id: a.id, x: a.x, y: a.y, dir: a.dir, depth: a.y } : null
  }

  /** O NPC `npc` estava sentado na garupa de outro: desce e fica ao lado (a sala vê e o ponto fica guardado). */
  private standUp(npc: ZoneNpc) {
    const driver = (this.cfg.zone.npcs ?? []).find((n) => n.id === npc.rides)
    const x = Math.round((driver?.x ?? npc.x) + 26)
    const y = Math.round((driver?.y ?? npc.y) + 4)
    this.moveStaticNpc(npc, x, y, npc.dir)
  }

  /** Quem estava na garupa do NPC parado `npc` (que vai sair dali) desce e fica ao lado dele. */
  private standDownPassengersOf(npc: ZoneNpc) {
    for (const n of this.cfg.zone.npcs ?? []) {
      if (n.rides === npc.id) this.moveStaticNpc(n, Math.round(npc.x + 26), Math.round(npc.y + 4), n.dir)
    }
  }

  /** Põe um NPC parado (sem `rides`) neste ponto: todos veem na hora e o mestre grava o ponto. */
  private moveStaticNpc(npc: ZoneNpc, x: number, y: number, dir: Dir) {
    const msg = { zone: this.cfg.zone.id, id: npc.id, x, y, dir }
    this.applyNpcMove(msg)
    this.cfg.hub?.moveNpc(msg)
    this.cfg.onNpcMoved?.({ t: 'npcmove', ...msg })
  }

  private async mountPillion(r: { npc: string; horse: Appearance }) {
    const player = this.player
    if (!player) return
    this.mounting = true
    try {
      await buildCharacter(this, RIDER_KEY, this.cfg.assetBase, { ...this.cfg.appearance, pose: 'riding' })
    } catch (err) {
      console.error('[vortable] cavaleiro da garupa não carregou', err)
      this.mounting = false
      return
    }
    this.mounting = false
    if (!this.sys.isActive() || this.player !== player || this.mount || this.pillion) return
    const rider = this.add.sprite(player.sprite.x, player.sprite.y, `${RIDER_KEY}:idle`, 0).setOrigin(0.5, 62 / 64)
    this.pillion = { npc: r.npc, horse: r.horse, rider, lost: 0 }
    player.locked = true
    player.sprite.setVisible(false)
    ;(player.sprite.body as Phaser.Physics.Arcade.Body).enable = false
    this.blob?.setVisible(false)
    this.cfg.hub?.announce(this.cfg.appearance, this.mountInfo())
  }

  /** Desce da garupa: fica ao lado do cavalo. */
  private dismountPillion() {
    const p = this.pillion
    const player = this.player
    if (!p || !player) return
    this.pillion = null
    p.rider.destroy()
    const s = player.sprite
    s.setPosition(s.x + 24, s.y + 4)
    ;(s.body as Phaser.Physics.Arcade.Body).enable = true
    s.setVisible(true)
    this.blob?.setVisible(true)
    player.locked = this.inputLocked
    this.cfg.hub?.announce(this.cfg.appearance)
  }

  /** Cada quadro, na garupa: segue o condutor; se ele desce ou some, desce junto. */
  private updatePillion(player: Player) {
    const p = this.pillion
    if (!p) return
    const d = this.remotes?.driverOf(p.npc) ?? null
    if (!d) {
      p.lost += this.game.loop.delta
      if (p.lost > 700) this.dismountPillion()
      return
    }
    p.lost = 0
    player.sprite.setPosition(d.x, d.y)
    const spec = mountSpec(p.horse)
    const [ox, oy, od] = pillionOffset(d.dir, spec.scale)
    const hs = this.cfg.appearance.height ?? 1
    p.rider.setScale(hs).setPosition(d.x + ox, d.y - riderLift(spec, d.dir) + oy).setDepth(d.depth + od)
    const key = `${RIDER_KEY}:idle:${d.dir}`
    if (this.anims.exists(key)) p.rider.anims.play(key, true)
    this.showMountUi('Descer', d, spec.scale)
  }

  // ── Montaria do NPC que o mestre controla ──────────────

  private async toggleNpcMount() {
    const ctl = this.npcCtl
    if (ctl && this.npcPillion && !this.travelling) { this.dismountNpcPillion(); return }
    if (!ctl || this.travelling || this.mounting || ctl.player.frozen || ctl.player.locked) return
    if (this.npcMount) { this.dismountNpc(); return }
    if (ctl.form) return                                   // rato não monta
    const horse = nearestHorse(this.cfg.zone.npcs ?? [], ctl.player.sprite.x, ctl.player.sprite.y, this.busyNpcIds())
    if (horse) { await this.mountNpcOn(ctl, horse); return }
    const ridden = this.nearestRidden(ctl.player.sprite.x, ctl.player.sprite.y)
    if (ridden) await this.mountNpcPillion(ctl, ridden)
  }

  private async mountNpcOn(ctl: NonNullable<WorldScene['npcCtl']>, horse: ZoneNpc, stored = false) {
    const npc = (this.cfg.zone.npcs ?? []).find((n) => n.id === ctl.id)
    if (!npc) return
    this.mounting = true
    const key = `char:mount:${horse.id}`
    try {
      await buildCharacter(this, key, this.cfg.assetBase, horse.appearance)
      await buildCharacter(this, NPC_RIDER_KEY, this.cfg.assetBase, { ...npc.appearance, pose: 'riding' })
    } catch (err) {
      console.error('[vortable] cavalo não carregou', err)
      this.mounting = false
      return
    }
    this.mounting = false
    if (!this.sys.isActive() || this.npcCtl !== ctl || this.npcMount) return
    const rider = this.add.sprite(ctl.player.sprite.x, ctl.player.sprite.y, `${NPC_RIDER_KEY}:idle`, 0).setOrigin(0.5, 62 / 64)
    this.npcMount = { npc: horse, key, rider, stored }
    ctl.steed = undefined
    const spec = mountSpec(horse.appearance)
    ctl.player.setSkin(key)
    ctl.player.setHeight(spec.scale)
    ctl.player.setFeetBox(spec.feet.w, spec.feet.h)
    ctl.player.speedScale = spec.speed
    ctl.player.sprite.setPosition(horse.x, horse.y)
    ctl.blob.setScale(spec.blob[0], spec.blob[1])
    this.syncHiddenNpcs()
    this.cfg.hub?.hostNpc({ id: ctl.id, name: npc.name, appearance: npc.appearance, showName: !!npc.showName, mount: { appearance: horse.appearance, npc: horse.id } })
  }

  /** O NPC desce: o cavalo fica onde ele está (todos veem) e o NPC dá uns passos à frente. */
  private dismountNpc() {
    const m = this.npcMount
    const ctl = this.npcCtl
    if (!m || !ctl) return
    this.npcMount = null
    const npc = (this.cfg.zone.npcs ?? []).find((n) => n.id === ctl.id)
    const s = ctl.player.sprite
    const dir = ctl.player.facing
    const hx = Math.round(s.x)
    const hy = Math.round(s.y)
    m.rider.destroy()
    ctl.player.setSkin(`char:npc:${ctl.id}`)
    if (npc) this.applyHeight(ctl.player, npc.appearance)
    ctl.player.setFeetBox(18, 10)
    ctl.player.speedScale = 1
    ctl.blob.setScale(0.75, 0.6)
    const payload = { name: m.npc.name, role: m.npc.role, appearance: m.npc.appearance, showName: false }
    this.applyNpcMove({ id: m.npc.id, x: hx, y: hy, dir, npc: payload })
    if (npc) delete npc.steed
    const step = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }[dir]
    s.setPosition(hx + step[0] * 30, hy + step[1] * 30)
    this.syncHiddenNpcs()
    const hub = this.cfg.hub
    hub?.moveNpc({ zone: this.cfg.zone.id, id: m.npc.id, x: hx, y: hy, dir, npc: payload })
    if (m.stored) {
      const restored = (this.cfg.zone.npcs ?? []).find((n) => n.id === m.npc.id)
      if (restored) this.cfg.onNpcRestore?.(this.cfg.zone.id, restored)
    }
    if (npc) hub?.hostNpc({ id: ctl.id, name: npc.name, appearance: npc.appearance, showName: !!npc.showName })
  }

  private updateNpcMount(ctl: NonNullable<WorldScene['npcCtl']>) {
    const m = this.npcMount
    const p = ctl.player
    if (m) {
      const s = p.sprite
      const npc = (this.cfg.zone.npcs ?? []).find((n) => n.id === ctl.id)
      const hs = npc?.appearance.height ?? 1
      m.rider.setScale(hs).setPosition(s.x, s.y - riderLift(mountSpec(m.npc.appearance), p.facing)).setDepth(s.depth + riderDepthOffset(p.facing)).setVisible(s.visible)
      const key = `${NPC_RIDER_KEY}:idle:${p.facing}`
      if (this.anims.exists(key)) m.rider.anims.play(key, true)
    }
    if (this.travelling || this.mounting || p.frozen || p.locked || ctl.form) { this.showMountUi(null, null); return }
    if (m) { this.showMountUi('Desmontar', p.sprite, mountSpec(m.npc.appearance).scale); return }
    if (this.npcPillion) return                               // o da garupa tem o próprio botão (Descer)
    const near = nearestHorse(this.cfg.zone.npcs ?? [], p.sprite.x, p.sprite.y, this.busyNpcIds())
    if (near) { this.showMountUi('Montar', near, mountSpec(near.appearance).scale); return }
    const ridden = this.nearestRidden(p.sprite.x, p.sprite.y)
    this.showMountUi(ridden ? 'Montar na garupa' : null, ridden, ridden ? mountSpec(ridden.horse).scale : 1)
  }

  /** O NPC do mestre vai na garupa do cavalo de outro: fica escondido, parado, e segue quem conduz. */
  private async mountNpcPillion(ctl: NonNullable<WorldScene['npcCtl']>, r: { npc: string; horse: Appearance }) {
    const npc = (this.cfg.zone.npcs ?? []).find((n) => n.id === ctl.id)
    if (!npc) return
    this.mounting = true
    try {
      await buildCharacter(this, NPC_RIDER_KEY, this.cfg.assetBase, { ...npc.appearance, pose: 'riding' })
    } catch (err) {
      console.error('[vortable] cavaleiro da garupa não carregou', err)
      this.mounting = false
      return
    }
    this.mounting = false
    if (!this.sys.isActive() || this.npcCtl !== ctl || this.npcMount || this.npcPillion) return
    const rider = this.add.sprite(ctl.player.sprite.x, ctl.player.sprite.y, `${NPC_RIDER_KEY}:idle`, 0).setOrigin(0.5, 62 / 64)
    this.npcPillion = { npc: r.npc, horse: r.horse, rider, lost: 0 }
    ctl.player.locked = true
    ctl.player.sprite.setVisible(false)
    ;(ctl.player.sprite.body as Phaser.Physics.Arcade.Body).enable = false
    ctl.blob.setVisible(false)
    this.cfg.hub?.hostNpc({ id: ctl.id, name: npc.name, appearance: npc.appearance, showName: !!npc.showName, mount: { appearance: r.horse, npc: r.npc, seat: 'back' } })
  }

  /** O NPC desce da garupa: fica ao lado do cavalo. */
  private dismountNpcPillion() {
    const p = this.npcPillion
    const ctl = this.npcCtl
    if (!p || !ctl) return
    this.npcPillion = null
    p.rider.destroy()
    const s = ctl.player.sprite
    s.setPosition(s.x + 24, s.y + 4)
    ;(s.body as Phaser.Physics.Arcade.Body).enable = true
    s.setVisible(true)
    ctl.blob.setVisible(true)
    ctl.player.locked = this.inputLocked
    const npc = (this.cfg.zone.npcs ?? []).find((n) => n.id === ctl.id)
    if (npc) this.cfg.hub?.hostNpc({ id: ctl.id, name: npc.name, appearance: npc.appearance, showName: !!npc.showName })
  }

  /** Cada quadro, na garupa: segue o condutor; se ele desce ou some, o NPC desce junto. */
  private updateNpcPillion(ctl: NonNullable<WorldScene['npcCtl']>) {
    const p = this.npcPillion
    if (!p) return
    const d = this.remotes?.driverOf(p.npc) ?? this.parkedDriver(p.npc)
    if (!d) {
      p.lost += this.game.loop.delta
      if (p.lost > 700) this.dismountNpcPillion()
      return
    }
    p.lost = 0
    ctl.player.sprite.setPosition(d.x, d.y)
    const spec = mountSpec(p.horse)
    const [ox, oy, od] = pillionOffset(d.dir, spec.scale)
    const npc = (this.cfg.zone.npcs ?? []).find((n) => n.id === ctl.id)
    p.rider.setScale(npc?.appearance.height ?? 1).setPosition(d.x + ox, d.y - riderLift(spec, d.dir) + oy).setDepth(d.depth + od)
    const key = `${NPC_RIDER_KEY}:idle:${d.dir}`
    if (this.anims.exists(key)) p.rider.anims.play(key, true)
    this.showMountUi('Descer', d, spec.scale)
  }

  private toast(msg: string) {
    const cam = this.cameras.main
    const t = this.add.text(cam.midPoint.x, cam.midPoint.y - cam.height / (2 * cam.zoom) + 16, msg, {
      fontFamily: 'system-ui', fontSize: '11px', color: '#ffc174', stroke: '#000', strokeThickness: 3, align: 'center',
      wordWrap: { width: cam.width / cam.zoom - 32 },
    }).setOrigin(0.5, 0).setDepth(1e9).setResolution(4).setScrollFactor(1)
    this.time.delayedCall(3000, () => t.destroy())
  }
}
