# Roguelike Recon — Fase 0 (read-only)

Snapshot: kode diambil dari working tree saat ini (bukan `main` bersih — lihat §7).
Mode target plan ini sudah ada namanya di kode: **`levelMode: 'director'` = mode `single`**
(`src/sim/GameMode.ts:44-58`). Coop = `levelMode: 'legacy'` + `progressionEnabled: true`;
PvP = `legacy` + `progressionEnabled: false`. Semua hook Fase 1–4 harus di-gate
`director` (atau `mode.kind === 'single'`), bukan `progressionEnabled` saja — buff pick
legacy coop menumpang manager yang sama (§2).

## 1. Buff saat ini — `src/core/RoguelikeManager.ts`

- 12 buff, `BuffId` union tertutup (baris 3–15), `BuffDefinition` hanya
  `id/title/category/description/accentColor/icon` (SVG pixel inline, baris 49–214).
  **Tidak ada** rarity, tags, maxStacks, tradeoff.
- Penerapan = **modifier stat** di `PlayerModifiers` (baris 28–47) via switch di
  `applyBuff(id): number` (baris 285–334). Return value = heal instan
  (`reinforced_hull` +25 & max+25, `emergency_repair` +50). Sisanya tanpa efek instan.
  Tidak ada sistem flag/hook-event per-buff; perilaku khusus hidup di `Simulation.ts`
  yang membaca field modifier (mis. `mods.spreadShot`, `mods.wingmanCount`).
- Stack = `activeBuffs: BuffId[]` (duplikat diperbolehkan, tidak ada count map).
  Beberapa efek sudah di-clamp sendiri: `wingman_drone` maks 2, `overdrive`,
  `reactive_armor` maks 30% — tapi **draw tidak pernah menolak buff yang sudah max**.
- `drawThreeBuffs(seed)` (baris 272–282): shuffle Fisher–Yates dari salinan katalog
  penuh pakai `SeededRandom(seed ^ (level+17)*2654435761)`, ambil 3. Selalu 3, tanpa
  duplikat *dalam satu offer*, tanpa bobot, tanpa menghormati stack/cap.
- Level manager (`this.level`) terpisah dari `LevelDirector.level`: di director,
  `RoguelikeManager.recordKill()` **tidak pernah dipanggil** (jalur director
  `return` lebih dulu, `Simulation.ts:1182`); keduanya hanya disinkronkan di
  `chooseBuff()` → `advanceLevel()` + `onBuffChosen()`. Legacy coop memakai
  `recordKill()` untuk memicu offer (`Simulation.ts:1184-1193`).
- Konsumen modifier di sim (titik tempel buff baru Fase 1):
  cannon cooldown/energy `Simulation.ts:629-630` (`CANNON_COOLDOWN=0.14`
  `ProjectileSystem.ts:15`, energy cost/recharge konstanta lokal `Simulation.ts:61-63`);
  damage cannon ke musuh **tetap 20** (`ENEMY_CANNON_DAMAGE`, baris 1032) dan damage
  missile ke musuh **tetap 100** (baris 510) — belum ada field modifier damage;
  lock-on `lockTimeMul` di tiga tempat (jet `stepLockOn:782`, mech `stepMechLockOn:816`,
  `stepMechArms:906`); EMP `644-648`; wingman `stepWingmen:705` + sync jumlah drone
  dari `wingmanCount:707` (damage drone tetap `WINGMAN_DAMAGE=8`, `WingmanDrone.ts:32`);
  evade/perfect `670-700`; armor reduction di `damagePlayer:1093-1098`.

## 2. Offer buff — tiga jalur pemicu, satu bentuk kaku "3 kartu"

| Jalur | Lokasi | Seed yang dipakai |
|---|---|---|
| Director (single) | `Simulation.ts:373-391` saat `openBuffPick` | `seed + firstPlayer.score + level*31` |
| Legacy (coop) | `Simulation.ts:1184-1193` saat `recordKill()` true | `seed + killer.score` |
| Debug | `Simulation.ts:1434-1452` `debugSkipLevel()` | sama seperti director |

Bentuk "tepat 3" terkunci di banyak tempat: `BuffModalState.cards` tuple-3
(`src/store/gameStore.ts:10`), `Presenter` memotong `ev.cards[0..2]`
(`src/view/Presenter.ts:815-826`), tombol Digit1–3 di `Game.ts:244-246`,
teks "[1][2][3]" + badge di `BuffModal.tsx:29,109-111`. `PlayerSim.pendingBuffs`
sudah `readonly BuffDefinition[] | null` (`PlayerSim.ts:93`) dan
`chooseBuff()` (`Simulation.ts:1470-1492`) hanya memeriksa keanggotaan — jadi
**offer 4 kartu (Fase 2.2) dan kartu Repair terpisah (Fase 3) paling murah
diperluas dari `pendingBuffs`/event**, tapi tuple store + Presenter + keybind
harus diubah eksplisit. Catatan determinisme: seed offer menyertakan `score`
(jumlah kill pemain), jadi offer bukan fungsi seed run murni — Fase 4
"seed sama = offer sama" hanya benar untuk urutan gameplay yang sama.

## 3. Level & director — `LevelDirector.ts`, `LevelDefs.ts`, `MissionTypes.ts`

- State machine: `briefing → combat → cleared → buff_pick → briefing(level+1)`
  dan `boss_intro → boss` untuk misi boss (`LevelDirector.ts:86-154`).
  `startLevel(level)` memuat `getLevelDef(level)`; **tidak ada parameter seed**,
  konstruktor tanpa argumen (`Simulation.ts:118`).
- 10 level tetap, `LevelDef.id === nomor slot` (`LevelDefs.ts:3-85`):
  1 First Contact, 2 Wolf Pack, 3 Laser Alley, 4 Bulwark, 5 Hunters (priority),
  6 Shield Wall, 7 Carrier, 8 Crossfire (survive 75s), 9 Specter, 10 Iron Man
  (`mission.boss==='final'`). Di luar 1–10: fallback generik `Sector N`
  eliminate `4+level*2` (baris 87–95) — jadi run di atas 10 secara teknis jalan.
- `onBossDefeated()` hanya menganggap `boss==='final'` sebagai run-complete
  (baris 182–193). `spawnWave/spawnBoss/appendWave` dihasilkan director,
  dieksekusi `Simulation.ts:321-361` (roster → `EnemyManager.spawnRoster:302`,
  boss → `spawnBoss:365`, survive appendWave roster tetap hardcoded di director).
- Fase 2 hook yang bersih: generate **tabel slot→LevelDef** sekali dari seed
  (di `Simulation`/director saat konstruksi, disimpan sebagai array), lalu
  `startLevel` mengambil dari tabel per slot alih-alih `getLevelDef(slot)`.
  Semua event `levelPhase` sudah membawa `levelName/missionLabel` dari
  `levelDef` aktif, jadi UI briefing tidak perlu tahu identitas slot.
  **Risiko**: hint objektif di `Presenter.updateObjectiveHint` di-hardcode per
  nomor level 3/5/6/7 (`Presenter.ts:563-580`) — makna nomornya berubah begitu
  pool diacak; harus diganti kunci berdasarkan `levelDef.id`/tipe misi.
- Modifier level (Fase 2.2) belum punya rumah: spawn musuh membaca
  `ENEMY_KINDS` langsung (`EnemyManager.ts:347-350` health/shield,
  `342` speed) — modifier stat musuh perlu diterapkan saat roster di-spawn
  (di `Simulation` handler `spawnWave`, atau parameter baru `spawnRoster`)
  atau sebagai field di `EnemyAircraft`. Cuaca **bukan milik sim**:
  `World.weather: WeatherMode` (view layer, `World.ts:16`, `Ocean.ts:1`),
  sim hanya menerima terrain `getGroundHeightAt`. Modifier `Storm` karena itu
  harus lewat `SimEvent` → `Presenter`/`World`, bukan dari sim.
  Shielded Wave bisa menumpang `shield/maxShield` yang sudah ada
  (`EnemyManager.damageEnemy:472-500`, termasuk aturan warder missile-only).

## 4. Semua sumber heal (penting untuk Fase 3)

1. **Auto-regen combat** — `HealthRegen` (`HealthRegen.ts`): delay 6s setelah
   kena damage, +3 HP/s, cap 90% max. Dipanggil di `Simulation.ts:604-612`
   untuk semua mode `!playersHostile` (single **dan coop**). Delay di-reset
   per-hit di `damagePlayer:1108`. **Tidak ada heal antar-level di director**:
   `chooseBuff`/`startLevel` tidak menambah HP — regen combat itulah yang
   terbawa antar-level.
2. **Nanite Weave** — buff modifier ke regen di atas (delay −1.5s min 2.5,
   rate +2, cap +15% maks 100%): `RoguelikeManager.ts:318-322`.
3. **Perfect-heal** — perfect evade memberi **+50 HP** (`PERFECT_HEAL_AMOUNT`,
   `Simulation.ts:65-66, 687-699`), di-drain 250 HP/s ke health (baris 614–618).
   Tidak disebut di plan, tapi ini sumber heal gratis kedua terbesar.
4. **Field Repair** (`emergency_repair`) — kartu buff yang langsung +50 HP
   lewat return `applyBuff` → `chooseBuff:1473-1476`.
5. **Titanium Hull** — +25 max dan +25 heal instan (return yang sama).
6. **Repair Drone** (`intent.repair`, +35 HP / 18s, `Simulation.ts:651-655`):
   **dead code saat ini** — `repairUnlocked` tidak pernah diset `true` oleh
   buff mana pun; hanya field modifier + HUD yang ada. Mengaktifkan ulang =
   sengaja, bukan efek samping.
7. **Ejection/rescue selesai → full heal** (`completeEjection:1371,1394`).
   Di director normal kematian = `game_over` **tanpa** ejection
   (`crashPlayer:1242-1267`), jadi nyawa gratis single sudah tidak ada —
   yang masih eject→full-heal adalah coop (baris 1269–1316), training
   `noGameOver` (baris 1210–1240), dan jalur legacy-single non-director
   (baris 1318–1352, sekaligus `resetRun()`).
8. PvP respawn full-heal (`respawnPvpPlayer:205-220`) — di luar cakupan plan.

Tidak ada heal dari kill saat ini (Vampiric Kills = baru, Fase 1.2).

## 5. Seed & Random — `core/Random.ts`, `Game.ts`, `QueryHarness.ts`, Presenter

- `SeededRandom` = Mulberry32; `next/range/int` saja — tidak ada helper
  weighted-pick/shuffle (shuffle offer ditulis tangan di manager).
  `hash2D(x,y,seed)` sudah ada tapi tidak dipakai jalur run.
- Sim **tidak memakai `Math.random()`** sama sekali (diklaim di
  `Simulation.ts:69`, terverifikasi via grep). `Math.random` hanya di:
  pemilihan seed awal (`Game.ts:70`, `App.tsx:149` host online,
  `Presenter.ts:295`), kosmetik kamera/partikel/audio.
- **Dua seed berbeda** (`Presenter.ts:294-297`): tombol `rerollSeed` hanya
  me-`world.regenerate(nextSeed)` — pulau berubah, **`sim.seed` tidak berubah**,
  sehingga spawn/offer tidak ikut berubah. HUD menampilkan *seed dunia*
  (`world.seed`, `Presenter.ts:944,1031`; `HudOverlay.tsx:365`). Fase 4 harus
  menetapkan satu seed kanonik (disarankan `sim.seed`) dan memutuskan apakah
  reroll ikut mengubahnya (hanya boleh offline single).
- Alir seed: `App.startOffline/startTraining` **tidak mengirim seed**
  (`App.tsx:96-124`) → `Game.ts:70` acak 100000–999999. `?seed=` dari
  `QueryHarness` (numerik saja, `Number>>>0`, NaN diabaikan, baris 37) sudah
  mengalir ke `World` **dan** `Simulation` — ini jalur termurah untuk
  input-seed Fase 4. Seed string ("abc") belum didukung.
- `Simulation.seed` (baris 106) → `rng = SeededRandom(seed ^ 0x9e3779b9)` →
  `EnemyManager` (posisi spawn) dan penempatan proceduralstart pemain.
  Snapshot jaringan menyimpan `rng.getState()` (`Snapshot.ts:39,54,140`)
  **tapi bukan `sim.seed`** — seed run tidak ikut snapshot online; tidak
  masalah selama Fase 4 hanya untuk single offline.
- `score` pemain ikut menentukan offer (§2), dan `tick` tidak dipakai seed
  offer — reproduksi run = seed + urutan kill/aksi yang sama.

## 6. UI & state yang akan disentuh Fase 1/3/4

- `BuffModal.tsx` (React, baca dari zustand `gameStore`): sudah menampilkan
  kategori, badge stack `LV n / NEW` dari `activeBuffs.filter` (baris 35),
  ikon SVG dari katalog. Belum ada rarity/tags/tradeoff/synergy; warna kartu
  murni `accentColor` buff.
- `HudOverlay.tsx`: sudah menerima `activeBuffs` + `BUFF_BY_ID` dan menggambar
  daftar buff kecil (baris 273–275 dst.) serta seed di judul tombol reset
  (baris 365) — panel "build saat ini" Fase 1.4 = perluasan titik ini, bukan
  komponen baru. Briefing overlay di baris 509–526 menampilkan
  `LEVEL n — levelName` (tempat modifier Fase 2.2 ditampilkan).
- `GameOverModal.tsx`: props `onRetry/onMenu`; store `GameOverState` hanya
  `level/kills/elapsedSec/victory/deaths/characterUnlocked` (`gameStore.ts:14-23`).
  Event `gameOver`/`runComplete` (`SimEvents.ts:51-52`) membawa field yang sama.
  **RunSummary butuh**: perluasan payload kedua event (atau field opsional)
  + `GameOverState`. Penyebab mati belum dibawa event apa pun:
  `damagePlayer` tahu `attackerId` tapi `crashPlayer` membuangnya di event
  `gameOver`; crash terrain = `NO_ID`. Tersimpan tidak ada (`localStorage`
  yang ada hanya settings/nama/character/mech-unlock, key `fighter.*`).
- `Retry` sekarang = `Simulation.retryRun()` (reset score/deaths/progression,
  `levelDirector.startLevel(1)`, lalu ejection) — bukan seed baru maupun
  seed yang sama secara eksplisit (§7).
- `Presenter` = satu-satunya jembatan SimEvent → audio/partikel/store
  (`buffOffer:815`, `gameOver/runComplete:837-843`). Event baru untuk
  synergy/chain-mine/second-wind harus ditambah ke `SimEvents.ts` dan
  ditangani di sini; sim tidak boleh menyentuh audio/DOM.
- `Snapshot.ts`: buff direkonstruksi dengan **memutar ulang `applyBuff`**
  (baris 121–122) — buff baru harus aman di-replay (termasuk yang punya
  efek heal-return; heal hasil replay dibuang karena `health` ditimpa dari
  snapshot negara pesawat). State baru per-pemain yang tidak bisa diturunkan
  dari daftar buff (flag Second Wind terpakai, timer buff, pending modifier
  level) **tidak ikut snapshot** — untuk single offline tidak masalah, tapi
  jangan sampai terbawa ke jalur coop.

## 7. Risiko & hal yang harus diputuskan sebelum Fase 1

1. **Working tree kotor (pre-existing, bukan dari recon ini):**
   `git status` menunjukkan modifikasi di `CanvasRenderer.ts` (file *frozen*
   menurut `AGENTS.md`), `CameraController.ts`, `RenderPipeline.ts`,
   `TerrainRaycaster.ts`, `HUD.ts`, `CockpitRenderer.ts`, `Presenter.ts`,
   dan `AGENTS.md`/`docs/ENGINE_CONTRACT.md` belum ter-track. Commit/stash
   dulu sebelum Fase 1 agar diff fase bersih dan verifikasi file-frozen
   bermakna.
2. **Konflik instruksi repo:** `AGENTS.md` + `ENGINE_CONTRACT.md` di repo ini
   mendeskripsikan proyek *fishing game* hasil clone (sim/legacy fighter
   diganti total, konten fighter tidak dibawa). Plan roguelike dari user
   mengasumsikan repo fighter ini yang dikembangkan apa adanya. Recon ini
   mengikuti plan user (dan tidak menyentuh file frozen Phase-1 manapun),
   tapi perlu keputusan eksplisit pemilik repo sebelum Fase 1: plan mana
   yang berlaku untuk repo ini?
3. **Gate director vs progression:** `RoguelikeManager` dipakai coop legacy
   juga. Rarity/synergy/buff baru yang mengubah `applyBuff`/`drawThreeBuffs`
   akan ikut mengubah coop kecuali draw/apply di cabang `levelMode`.
   Paling aman: signature draw baru menerima opsi/konteks mode, dan jalur
   legacy tetap memanggil perilaku lama secara persis.
4. **Test yang mengunci perilaku lama:** `game.test.ts:970-975` (determinisme
   draw3 + heal hull), `healthRegen.test.ts` (angka nanite — akan berubah
   di Fase 3), `levelDirector.test.ts` (urutan roster tetap 1→2→3, training
   eject), `simulation.test.ts`/`wingmanDrone.test.ts`/`mechDualLock.test.ts`
   (applyBuff langsung), `coop.test.ts` (jalur legacy). Fase 2 akan memaksa
   perubahan ekspektasi roster di `levelDirector.test.ts`.
5. **Pertanyaan terbuka:**
   - Fase 3: apakah perfect-heal +50/evade ikut dinonaktifkan/dikecilkan
     di single, atau tetap sebagai "heal terkontrol"? Plan tidak menyebutnya.
     Apakah Repair Drone yang dead-code (§4.6) dihidupkan sebagai
     *kartu Repair terpisah*, atau tetap mati?
   - Fase 1: `maxStacks` untuk buff yang sekarang di-clamp diam-diam
     (wingman 2, reactive 30%) — clamp dipertahankan sebagai maxStacks,
     atau dibuang dari pool setelah cap?
   - Fase 2: varian level baru memakai roster/misi yang ada saja, atau
     butuh `MissionDef`/`EnemyKindId` baru (menyentuh `EnemyManager` spawn
     dan `BossController`)?
   - Fase 4: seed kanonik = `sim.seed`? `rerollSeed` yang sekarang hanya
     mengganti pulau (§5) — dipertahankan perilakunya, atau disatukan?
   - Apakah `getLevelDef` fallback >10 tetap dipakai setelah run-complete
     di slot 10, atau run selalu berhenti di Iron Man?

## 8. Peta hook per fase (ringkasan eksekusi)

| Fase | Titik sentuh utama (file:baris) |
|---|---|
| 1 Buff | `RoguelikeManager.ts` (katalog+draw+apply), `Simulation.ts:510,629-630,644-655,670-700,782,1032` (damage/lock/emp/evade), `damageEnemy` (`EnemyManager.ts:472`), `BuffModal.tsx`, `gameStore.ts:7-12`, `Presenter.ts:815-826`, `Snapshot.ts:121-122` |
| 2 Level pool | `LevelDefs.ts` (pool per slot), `LevelDirector.ts:40-48,182-193` (tabel slot+seed), `Simulation.ts:321-361` (spawn+modifier), `HudOverlay.tsx:509-526` (briefing), `Presenter.ts:563-580` (hint per-level) |
| 3 HP resource | `Simulation.ts:604-618` (regen+perfect-heal), `651-655` (repair), `687-699`, `1209-1267` (death director), `1371` (eject full-heal — jangan ubah untuk coop), `RoguelikeManager.ts:318-322` (nanite) |
| 4 Seed/summary | `Game.ts:70,189-192`, `QueryHarness.ts:27-37`, `App.tsx:96-124` (start single + input seed), `SimEvents.ts:49-52`, `Presenter.ts:294-297,837-843`, `GameOverModal.tsx`, `gameStore.ts:14-23`, `Simulation.retryRun:1402` (+param seed) |
