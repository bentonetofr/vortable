// ────────────────────────────────────────────────────────
// Os bonecos dos outros jogadores na cena: criados a partir do NetHub,
// suavizados entre uma mensagem e outra e escondidos quando estão em
// outra zona.
// ────────────────────────────────────────────────────────

import Phaser from 'phaser'
import { buildCharacter } from '../character/compose'
import { buildRat } from '../character/rat'
import { BLOB } from '../world/lighting'
import { RIDER_LIFT, mountSpec, riderDepthOffset, riderLift, type MountSpec } from '../world/mount'
import type { Appearance, Dir } from '../types'
import type { NetHub, NetState } from './hub'

/** Quão rápido o boneco alcança a posição recebida (maior = mais colado). */
const SMOOTH = 14
/** Mais longe que isso = teletransporte: aparece direto, sem deslizar. */
const SNAP_DIST = 160
/** Sem notícias há tanto tempo, o boneco some (conexão caiu sem avisar). */
const STALE_MS = 8000

/** Onde está quem conduz um cavalo (pra quem vai na garupa se posicionar). */
export interface DriverInfo { x: number; y: number; dir: Dir; depth: number }

/** Deslocamento do cavaleiro da garupa em relação ao do cavalo, por direção: [x, y, profundidade extra]. */
export function pillionOffset(dir: Dir, scale = 1): [number, number, number] {
  switch (dir) {
    case 'down': return [0, -5 * scale, -0.3]
    case 'up': return [0, 3 * scale, 0.3]
    case 'left': return [6 * scale, -1 * scale, 0.1]
    default: return [-6 * scale, -1 * scale, 0.1]
  }
}

interface Avatar {
  id: string
  texKey: string
  sig: string
  appearance: Appearance
  building: boolean
  sprite: Phaser.GameObjects.Sprite | null
  shadow: Phaser.GameObjects.Image | null
  label: Phaser.GameObjects.Text | null
  name: string
  /** Nome em cima da cabeça (NPC controlado só mostra se o mestre ligou). */
  showLabel: boolean
  /** NPC transformado em rato: desenho próprio, bem menor. */
  rat: boolean
  /** Altura (escala) do boneco. */
  hs: number
  state: NetState | null
  stateAt: number
  placed: boolean
  playing: string
  /** Montado num cavalo: a chave das texturas do cavalo, o desenho dele (assinatura) e o cavaleiro por cima. */
  mountKey: string
  /** Medidas da montaria em que está (cavalo, lobo…), pra posicionar o cavaleiro. */
  mountSpec: MountSpec | null
  /** Texturas do cavaleiro parado (pose `riding`). */
  riderKey: string
  mountSig: string
  mounting: boolean
  mounted: boolean
  /** Na garupa: só o cavaleiro parado aparece, atrás de quem conduz o cavalo (`mountNpc`). */
  pillion: boolean
  mountNpc: string
  rider: Phaser.GameObjects.Sprite | null
  riderPlaying: string
}

export class Remotes {
  private avatars = new Map<string, Avatar>()

  constructor(
    private scene: Phaser.Scene,
    private hub: NetHub,
    private assetBase: string,
    private zoneId: string,
    /** Quem conduz o cavalo `npcId` é o jogador desta tela? Devolve onde ele está (pra quem vai na garupa dele). */
    private localDriver?: (npcId: string) => DriverInfo | null,
  ) {
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.destroy())
  }

  /** Onde está (e pra onde olha) quem conduz o cavalo `npcId`: ele mesmo, aqui, ou um jogador da sala. */
  driverOf(npcId: string): DriverInfo | null {
    const mine = this.localDriver?.(npcId)
    if (mine) return mine
    for (const b of this.avatars.values()) {
      if (b.mountNpc === npcId && b.mounted && !b.pillion && b.sprite && b.state && b.state.zone === this.zoneId) {
        return { x: b.sprite.x, y: b.sprite.y, dir: b.state.dir, depth: b.sprite.depth }
      }
    }
    return null
  }

  /** Sprites visíveis agora (pra sombra do sol). */
  get sprites() {
    return [...this.avatars.values()].filter((a) => a.sprite?.visible).map((a) => a.sprite!)
  }

  /** O boneco deste jogador, se está nesta zona e à vista (câmera de conversa). */
  spriteOf(id: string): Phaser.GameObjects.Sprite | null {
    const s = this.avatars.get(id)?.sprite
    return s && s.active && s.visible ? s : null
  }

  update(dt: number) {
    const now = this.scene.time.now
    // entrou / trocou de boneco
    for (const [id, peer] of this.hub.peers) {
      const rat = peer.hello.form === 'rat'
      const sig = (rat ? 'rato:' : '') + JSON.stringify(peer.hello.appearance)
      let a = this.avatars.get(id)
      if (!a) {
        a = {
          id, texKey: `char:r:${id}`, sig: '', appearance: peer.hello.appearance, building: false,
          sprite: null, shadow: null, label: null, name: peer.hello.name, showLabel: true, rat: false, hs: 1, state: null, stateAt: 0, placed: false, playing: '',
          mountKey: `char:rm:${id}`, mountSpec: null, riderKey: `char:rr:${id}`, mountSig: '', mounting: false, mounted: false, pillion: false, mountNpc: '', rider: null, riderPlaying: '',
        }
        this.avatars.set(id, a)
      }
      a.name = peer.hello.name
      a.showLabel = !peer.hello.npc || !!peer.hello.showName
      if (a.label && a.label.text !== a.name) a.label.setText(a.name)
      if (peer.state && peer.state !== a.state) { a.state = peer.state; a.stateAt = now }
      if (a.sig !== sig && !a.building) void this.build(a, peer.hello.appearance, sig, rat)
      const back = peer.hello.mount?.seat === 'back'
      a.mountNpc = peer.hello.mount?.npc ?? ''
      const msig = peer.hello.mount ? (back ? 'garupa|' : '') + JSON.stringify(peer.hello.mount.appearance) + '|' + JSON.stringify(peer.hello.appearance) : ''
      if (a.mountSig !== msig && !a.mounting) void this.buildMount(a, peer.hello.mount?.appearance ?? null, peer.hello.appearance, msig, back)
    }
    // saiu
    for (const [id, a] of this.avatars) {
      if (!this.hub.peers.has(id)) { this.drop(a); this.avatars.delete(id) }
    }
    // posição, animação e visibilidade
    const k = 1 - Math.exp(-SMOOTH * dt)
    for (const a of this.avatars.values()) {
      const { sprite, shadow, label, state } = a
      if (!sprite || !shadow || !label || !state) continue
      const here = state.zone === this.zoneId && now - a.stateAt < STALE_MS
      sprite.setVisible(here)
      shadow.setVisible(here)
      label.setVisible(here && a.showLabel)
      a.rider?.setVisible(here)
      if (!here) { a.placed = false; continue }
      if (a.pillion) {                                          // na garupa: só o cavaleiro, atrás de quem conduz
        sprite.setVisible(false)
        shadow.setVisible(false)
        this.placePillion(a, state)
        continue
      }
      if (!a.placed || Phaser.Math.Distance.Between(sprite.x, sprite.y, state.x, state.y) > SNAP_DIST) {
        sprite.setPosition(state.x, state.y)
        a.placed = true
      } else {
        sprite.setPosition(sprite.x + (state.x - sprite.x) * k, sprite.y + (state.y - sprite.y) * k)
      }
      sprite.setDepth(sprite.y)
      shadow.setPosition(sprite.x, sprite.y - 1).setDepth(sprite.depth - 0.5)
      label.setPosition(sprite.x, sprite.y - (a.rat ? 22 : a.mounted ? 66 * (a.appearance.height ?? 1) + (a.mountSpec ? riderLift(a.mountSpec, state.dir) : RIDER_LIFT) : 66 * a.hs)).setDepth(1e8)
      const key = `${a.mounted ? a.mountKey : a.texKey}:${state.anim}:${state.dir}`
      if (a.playing !== key && this.scene.anims.exists(key)) {
        sprite.anims.play(key, true)
        a.playing = key
      }
      // o cavaleiro, por cima do cavalo (atrás dele só quando olha pra frente)
      if (a.mounted) {
        if (!a.rider) a.rider = this.scene.add.sprite(0, 0, `${a.riderKey}:idle`, 0).setOrigin(0.5, 62 / 64)
        const hs = a.appearance.height ?? 1
        a.rider.setScale(hs).setPosition(sprite.x, sprite.y - (a.mountSpec ? riderLift(a.mountSpec, state.dir) : RIDER_LIFT)).setDepth(sprite.depth + riderDepthOffset(state.dir))
        const rkey = `${a.riderKey}:idle:${state.dir}`
        if (a.riderPlaying !== rkey && this.scene.anims.exists(rkey)) {
          a.rider.anims.play(rkey, true)
          a.riderPlaying = rkey
        }
      }
    }
  }

  private async build(a: Avatar, appearance: Appearance, sig: string, rat = false) {
    a.building = true
    try {
      if (rat) buildRat(this.scene, a.texKey)
      else await buildCharacter(this.scene, a.texKey, this.assetBase, appearance)
    } catch (err) {
      console.error('[vortable] boneco de outro jogador não carregou', err)
      a.building = false
      a.sig = sig // não tenta de novo em loop
      return
    }
    a.building = false
    // a cena pode ter acabado (troca de zona) ou o jogador saído durante o carregamento
    if (!this.scene.sys.isActive() || this.avatars.get(a.id) !== a) return
    a.sig = sig
    a.appearance = appearance
    a.playing = ''
    a.rat = rat
    if (!a.sprite) {
      a.sprite = this.scene.add.sprite(0, 0, `${a.texKey}:idle`, 0).setOrigin(0.5, 62 / 64).setVisible(false)
      a.shadow = this.scene.add.image(0, 0, BLOB).setScale(0.75, 0.6).setAlpha(0.32).setVisible(false)
      a.label = this.scene.add.text(0, 0, a.name, {
        fontFamily: 'system-ui', fontSize: '9px', color: '#ffe9c2', stroke: '#000', strokeThickness: 3,
      }).setOrigin(0.5, 1).setResolution(4).setVisible(false)
    }
    a.label?.setText(a.name)
    // a textura de mesmo nome foi refeita: o sprite aponta pra ela de novo; o rato tem sombra menor
    a.sprite.setTexture(`${a.mounted ? a.mountKey : a.texKey}:idle`, 0)
    a.hs = a.mounted ? a.mountSpec?.scale ?? 1 : rat ? 1 : appearance.height ?? 1
    a.sprite.setScale(a.hs)
    const blob = a.mountSpec?.blob ?? [1.3, 0.8]
    a.shadow?.setScale(a.mounted ? blob[0] : (rat ? 0.38 : 0.75) * a.hs, a.mounted ? blob[1] : (rat ? 0.3 : 0.6) * a.hs)
    a.riderPlaying = ''
  }

  /** Subiu (ou desceu) de um cavalo: monta as texturas dele e troca o desenho do boneco. */
  /** O cavaleiro da garupa: no lugar de quem conduz, deslocado pra trás e um pouco mais alto. */
  private placePillion(a: Avatar, state: NetState) {
    const d = this.driverOf(a.mountNpc) ?? { x: state.x, y: state.y, dir: state.dir, depth: state.y }
    if (!a.rider) a.rider = this.scene.add.sprite(0, 0, `${a.riderKey}:idle`, 0).setOrigin(0.5, 62 / 64)
    const ms = a.mountSpec
    const [ox, oy, od] = pillionOffset(d.dir, ms?.scale ?? 1)
    const hs = a.appearance.height ?? 1
    const lift = ms ? riderLift(ms, d.dir) : RIDER_LIFT
    a.rider.setScale(hs).setPosition(d.x + ox, d.y - lift + oy).setDepth(d.depth + od).setVisible(true)
    const rkey = `${a.riderKey}:idle:${d.dir}`
    if (a.riderPlaying !== rkey && this.scene.anims.exists(rkey)) {
      a.rider.anims.play(rkey, true)
      a.riderPlaying = rkey
    }
    a.label?.setPosition(d.x + ox, d.y - 66 * hs - lift + oy - 2).setDepth(1e8)
  }

  private async buildMount(a: Avatar, horse: Appearance | null, rider: Appearance, sig: string, back = false) {
    a.mounting = true
    try {
      if (horse && back) {
        await buildCharacter(this.scene, a.riderKey, this.assetBase, { ...rider, pose: 'riding' })
      } else if (horse) {
        await buildCharacter(this.scene, a.mountKey, this.assetBase, horse)
        await buildCharacter(this.scene, a.riderKey, this.assetBase, { ...rider, pose: 'riding' })      // o cavaleiro parado em cima
      }
    } catch (err) {
      console.error('[vortable] cavalo de outro jogador não carregou', err)
      a.mounting = false
      a.mountSig = sig // não tenta de novo em loop
      return
    }
    a.mounting = false
    if (!this.scene.sys.isActive() || this.avatars.get(a.id) !== a) return
    a.mountSig = sig
    a.mounted = !!horse
    a.mountSpec = horse ? mountSpec(horse) : null
    a.pillion = !!horse && back
    a.playing = ''
    a.riderPlaying = ''
    if (!horse || back) { if (!horse) { a.rider?.destroy(); a.rider = null } }
    if (a.sprite) {
      const horsed = a.mounted && !a.pillion
      a.sprite.setTexture(`${horsed ? a.mountKey : a.texKey}:idle`, 0)
      a.hs = horsed ? a.mountSpec?.scale ?? 1 : a.appearance.height ?? 1
      a.sprite.setScale(a.hs)
      const blob = a.mountSpec?.blob ?? [1.3, 0.8]
      a.shadow?.setScale(horsed ? blob[0] : 0.75 * a.hs, horsed ? blob[1] : 0.6 * a.hs)
    }
  }

  private drop(a: Avatar) {
    a.sprite?.destroy()
    a.shadow?.destroy()
    a.label?.destroy()
    a.rider?.destroy()
    a.sprite = a.shadow = a.label = a.rider = null
  }

  private destroy() {
    for (const a of this.avatars.values()) this.drop(a)
    this.avatars.clear()
  }
}
