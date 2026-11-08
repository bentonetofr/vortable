// ────────────────────────────────────────────────────────
// NPCs parados na cena (jogo e editor): um boneco por NPC da zona, de pé na
// pose "parado", virado pra direção que o mestre deixou, com sombra e o nome
// aparecendo quando alguém chega perto. A arte do boneco é montada no
// navegador a partir da aparência (a mesma dos personagens).
// ────────────────────────────────────────────────────────

import Phaser from 'phaser'
import { buildCharacter } from '../character/compose'
import type { ZoneNpc } from '../types'
import { BLOB } from './lighting'
import { mountSpec, riderDepthOffset, riderLift } from './mount'
import { pillionOffset } from '../net/remotes'

/** Até que distância (px) o nome aparece. */
const NAME_RANGE = 96

interface Item {
  npc: ZoneNpc
  sig: string
  texKey: string
  sprite: Phaser.GameObjects.Sprite | null
  shadow: Phaser.GameObjects.Image | null
  label: Phaser.GameObjects.Text | null
  /** Montado: o cavaleiro (pose parada) por cima do animal; `sprite` passa a ser o animal. */
  rider: Phaser.GameObjects.Sprite | null
  building: boolean
}

/** Chaves das texturas do animal e do cavaleiro de um NPC montado. */
const steedKey = (it: Item) => `${it.texKey}:steed`
const rideKey = (it: Item) => `${it.texKey}:ride`
/** A chave do desenho que o sprite principal usa agora (o animal, se o NPC está montado). */
const bodyKey = (it: Item) => (it.npc.steed ? steedKey(it) : it.texKey)

export class NpcLayer {
  private items = new Map<string, Item>()
  /** NPCs escondidos agora (o mestre está controlando: ele aparece como jogador). */
  private hidden = new Set<string>()

  /** `names`: 'near' mostra o nome de quem está perto do foco; 'always' sempre (editor). */
  constructor(private scene: Phaser.Scene, private assetBase: string, private names: 'near' | 'always' = 'near') {
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.destroy())
  }

  /** Sprites visíveis agora (pra sombra do sol e luzes). */
  get sprites() {
    return [...this.items.values()].filter((i) => !this.hidden.has(i.npc.id)).map((i) => i.sprite).filter((s): s is Phaser.GameObjects.Sprite => !!s)
  }

  /** O boneco deste NPC parado, se está à vista (câmera de conversa). */
  spriteOf(id: string): Phaser.GameObjects.Sprite | null {
    const it = this.items.get(id)
    return it && it.sprite && it.sprite.active && it.sprite.visible && !this.hidden.has(id) ? it.sprite : null
  }

  /** Esconde (ou mostra de volta) os NPCs parados com estes ids. */
  setHidden(ids: Set<string>) {
    this.hidden = ids
    for (const it of this.items.values()) this.place(it)
  }

  /** Põe a lista de NPCs da zona na cena (cria os novos, move os que mudaram, tira os que saíram). */
  set(npcs: ZoneNpc[]) {
    const ids = new Set(npcs.map((n) => n.id))
    for (const [id, it] of this.items) if (!ids.has(id)) { this.drop(it); this.items.delete(id) }
    for (const npc of npcs) {
      const sig = JSON.stringify([npc.appearance, npc.steed ?? null, !!npc.rides])
      let it = this.items.get(npc.id)
      if (!it) {
        it = { npc, sig: '', texKey: `char:npc:${npc.id}`, sprite: null, shadow: null, label: null, rider: null, building: false }
        this.items.set(npc.id, it)
      }
      it.npc = npc
      if (it.sig !== sig && !it.building) void this.build(it, sig)
      else this.place(it)
    }
  }

  private async build(it: Item, sig: string) {
    it.building = true
    const steed = it.npc.steed
    try {
      if (it.npc.rides) {
        await buildCharacter(this.scene, it.texKey, this.assetBase, it.npc.appearance)
        await buildCharacter(this.scene, rideKey(it), this.assetBase, { ...it.npc.appearance, pose: 'riding' })
      } else if (steed) {
        await buildCharacter(this.scene, steedKey(it), this.assetBase, steed.appearance)
        await buildCharacter(this.scene, rideKey(it), this.assetBase, { ...it.npc.appearance, pose: 'riding' })
      } else {
        await buildCharacter(this.scene, it.texKey, this.assetBase, it.npc.appearance)
      }
    } catch (err) {
      console.error('[vortable] NPC não carregou', err)
      it.building = false
      it.sig = sig // não tenta de novo em loop
      return
    }
    it.building = false
    // a cena pode ter acabado (troca de zona) ou o NPC sido removido durante o carregamento
    if (!this.scene.sys.isActive() || this.items.get(it.npc.id) !== it) return
    it.sig = sig
    if (!steed && !it.npc.rides) { it.rider?.destroy(); it.rider = null }
    if (!it.sprite) {
      it.sprite = this.scene.add.sprite(0, 0, `${bodyKey(it)}:idle`, 0).setOrigin(0.5, 62 / 64)
      it.shadow = this.scene.add.image(0, 0, BLOB).setScale(0.75, 0.6).setAlpha(0.32)
      it.label = this.scene.add.text(0, 0, it.npc.name, {
        fontFamily: 'system-ui', fontSize: '9px', color: '#ffe9c2', stroke: '#000', strokeThickness: 3,
      }).setOrigin(0.5, 1).setResolution(4).setVisible(false)
    }
    // aparência nova: a textura de mesmo nome foi refeita, o sprite precisa apontar pra ela de novo
    else it.sprite.setTexture(`${bodyKey(it)}:idle`, 0)
    if (steed || it.npc.rides) {
      if (!it.rider) it.rider = this.scene.add.sprite(0, 0, `${rideKey(it)}:idle`, 0).setOrigin(0.5, 62 / 64)
      else it.rider.setTexture(`${rideKey(it)}:idle`, 0)
    }
    const spec = steed ? mountSpec(steed.appearance) : null
    const hs = spec ? spec.scale : it.npc.appearance.height ?? 1
    it.sprite.setScale(hs)
    it.rider?.setScale(it.npc.appearance.height ?? 1)
    if (spec) it.shadow?.setScale(spec.blob[0], spec.blob[1])
    else it.shadow?.setScale(0.75 * hs, 0.6 * hs)
    it.sprite.anims.play(`${bodyKey(it)}:idle:${it.npc.dir}`, true)
    this.place(it)
  }

  private place(it: Item) {
    const { sprite, shadow, label, npc } = it
    if (!sprite || !shadow || !label) return
    const gone = this.hidden.has(npc.id)
    // na garupa de um NPC parado montado: só o cavaleiro sentado atrás, no ponto do outro
    const driver = npc.rides ? this.items.get(npc.rides)?.npc : undefined
    if (driver?.steed && it.rider) {
      const spec = mountSpec(driver.steed.appearance)
      const [ox, oy, od] = pillionOffset(driver.dir, spec.scale)
      sprite.setVisible(false)
      shadow.setVisible(false)
      label.setVisible(false)
      it.rider.setVisible(!gone).setPosition(driver.x + ox, driver.y - riderLift(spec, driver.dir) + oy).setDepth(driver.y + od)
      const rk = `${rideKey(it)}:idle:${driver.dir}`
      if (it.rider.anims.currentAnim?.key !== rk && this.scene.anims.exists(rk)) it.rider.anims.play(rk, true)
      return
    }
    sprite.setVisible(!gone)
    shadow.setVisible(!gone)
    sprite.setPosition(npc.x, npc.y).setDepth(npc.y)
    shadow.setPosition(npc.x, npc.y - 1).setDepth(npc.y - 0.5)
    const spec = npc.steed ? mountSpec(npc.steed.appearance) : null
    const lift = spec ? riderLift(spec, npc.dir) : 0
    label.setPosition(npc.x, npc.y - 66 * (npc.appearance.height ?? 1) - lift).setDepth(1e8)
    if (it.rider && !npc.steed) it.rider.setVisible(false)
    if (it.rider && npc.steed) {
      it.rider.setVisible(!gone).setPosition(npc.x, npc.y - lift).setDepth(npc.y + riderDepthOffset(npc.dir))
      const rkey = `${rideKey(it)}:idle:${npc.dir}`
      if (it.rider.anims.currentAnim?.key !== rkey && this.scene.anims.exists(rkey)) it.rider.anims.play(rkey, true)
    }
    if (label.text !== npc.name) label.setText(npc.name)
    // sem nome em cima da cabeça, a não ser que o mestre ligue (ZoneNpc.showName)
    if (!npc.showName || gone) label.setVisible(false)
    else if (this.names === 'always') label.setVisible(true)
    const key = `${bodyKey(it)}:idle:${npc.dir}`
    if (sprite.anims.currentAnim?.key !== key && this.scene.anims.exists(key)) sprite.anims.play(key, true)
  }

  /** Mostra o nome de quem está perto de `focus` (o jogador). */
  update(focus?: { x: number; y: number }) {
    if (this.names === 'always') return
    for (const it of this.items.values()) {
      if (!it.label) continue
      if (!it.npc.showName || this.hidden.has(it.npc.id)) { it.label.setVisible(false); continue }
      const near = !!focus && Phaser.Math.Distance.Between(focus.x, focus.y, it.npc.x, it.npc.y) < NAME_RANGE
      it.label.setVisible(near)
    }
  }

  /** O NPC (do editor) sob um ponto do mundo, ou null. */
  npcAt(x: number, y: number): ZoneNpc | null {
    let best: ZoneNpc | null = null
    for (const it of this.items.values()) {
      const { npc } = it
      if (Math.abs(x - npc.x) <= 14 && y <= npc.y + 4 && y >= npc.y - 52 && (!best || npc.y > best.y)) best = npc
    }
    return best
  }

  private drop(it: Item) {
    it.sprite?.destroy()
    it.shadow?.destroy()
    it.label?.destroy()
    it.rider?.destroy()
    it.sprite = it.shadow = it.label = it.rider = null
  }

  destroy() {
    for (const it of this.items.values()) this.drop(it)
    this.items.clear()
  }
}
