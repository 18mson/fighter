# Plan: Redesign Musuh (Siluet, Serangan, Elite Roguelike)

Status: **Fase 0 sampai Fase 5 sudah diimplementasikan.** Sisa yang belum hanya stretch bomber gravitasi di §10 butir 2.
Bentuk Fase 1 memakai lima referensi voxel yang diberikan user, dipetakan sebagai berikut: delta datar (ref 5) menjadi interceptor, twin nacelle dengan meriam ujung sayap (ref 1) menjadi striker, sirip layar raksasa (ref 2) menjadi laser_gunner, heavy twin-engine dengan turret punggung dan pod bawah sayap (ref 3) menjadi lancer sekaligus bahan dasar bulwark, panel hex vertikal (ref 4) menjadi aegis. Warder diturunkan dari ref 3+4 sebagai bastion slab frontal yang pendek, drone adalah quad-pod tanpa sayap. Specter memakai varian delta crescent dari ref 5.
Tujuan: variasi musuh tidak lagi monoton. Pemain harus bisa membaca jenis musuh dari siluetnya dalam sepersekian detik di resolusi internal 384x216, dan setiap jenis harus menuntut respons berbeda. Mode roguelike (director/single) mendapat lapisan musuh sendiri: elite + affix + modifier perilaku, bukan sekadar angka stat.

## 1. Audit kondisi sekarang

### 1.1 Visual: satu model, beda warna

| Aspek | Sekarang | File |
|---|---|---|
| Model voxel | Semua musuh darat memakai satu fungsi `voxel()` yang sama (48x48x24). Bedanya hanya palet warna. | `src/sprites/AircraftSprite.ts:20-69` |
| Warder | Memakai atlas Aegis secara persis, bukan model sendiri. | `src/view/EnemyView.ts:112-114` |
| Drone | Model jet penuh berukuran sama, bukan drone. Tidak ada `renderScaleMul` khusus. | `src/sprites/SpritePalette.ts:113-125`, `EnemyView.ts:115-116` |
| Boss Bulwark & Specter | Model jet yang sama dengan palet BOSS, dibesarkan lewat scale saja (2.0 / 1.35). | `EnemyView.ts:103-104`, `src/sim/boss/BossDefs.ts:18-52` |
| Pengecualian yang sudah bagus | Carrier punya model voxel bespoke 128x128x40 (`CarrierModel.ts`), Iron Man punya rig sendiri. Keduanya tidak diubah oleh plan ini. | `src/sprites/CarrierModel.ts`, `src/entities/IronManRig.ts` |
| Afterburner | Api mesin digambar oleh `SpriteStackRenderer` dengan posisi hardcoded: dua nozzle di x = ±2.9, ekor di vf = -20. Model baru dengan jumlah/posisi mesin berbeda akan salah api. | `src/engine/SpriteStack.ts:242-273` |
| Renderer | `EnemyView` sudah memetakan kind ke renderer atlas per kind. Pola ini bisa dipakai ulang untuk kind dan model baru. | `src/view/EnemyView.ts:89-117` |

### 1.2 Perilaku: satu AI, tiga profil terbang

| Kind | HP / Shield | Senjata (`EnemyKinds.ts`) | Profil terbang |
|---|---|---|---|
| interceptor | 100 / 0 | `missile` (twin salvo) | default |
| striker | 60 / 0 | `cannon_burst` 3 bolt, telegraph 0.4s | cepat (sama dengan warder, drone) |
| laser_gunner | 120 / 0 | `laser` | jauh (sama dengan lancer) |
| lancer | 160 / 0 | `salvo4` (2x twin salvo instan = 4 rudal) | jauh |
| aegis | 100 / 80 | `missile` (shield kuat vs rudal, lemah vs cannon) | default |
| warder | 100 / 100 | `cannon_burst` (shield hanya bisa dipecahkan rudal) | cepat |
| drone | 20 / 0 | `light_cannon` 1 bolt lambat | cepat |

Sumber: `src/sim/enemies/EnemyKinds.ts`, cabang senjata di `src/entities/EnemyManager.ts:689-782`, profil di `EnemyManager.ts:23-96`.

Masalahnya bukan jumlah kind. Masalahnya jenis musuh hanya berbeda di angka dan di salah satu dari empat senjata yang dipakai bergantian. Semua memakai FSM terbang yang sama (approach, attack_run, extend, reposition), semua menembak dari posisi tengah badan, semua bolt musuh memakai damage yang sama (4 per bolt ke player, `Simulation.ts:1377`), rudal musuh selalu twin salvo yang sama (damage 50 di single, `GameMode.ts:56`, `Simulation.ts:592`), dan laser selalu satu pola charge yang sama (`LaserSystem.ts`). Tidak ada musuh yang menjaga jarak idealnya sendiri, tidak ada yang bermanuver tidak teratur, tidak ada formasi, tidak ada peran pendukung.

### 1.3 Roguelike: sisi player kaya, sisi musuh statis

Sisi player sekarang punya 27 buff, rarity, synergy, dan pool level yang diacak per slot (`RoguelikeManager.ts`, `LevelDefs.ts:161-185`). Sisi musuh hanya punya 5 modifier level yang semuanya scaling angka: storm, shielded_wave (+40 shield), swarm (drone tambahan), overcharged (+25% speed), hardened (+50% hull), diterapkan di `Simulation.applyLevelModifiersToNewEnemies` (`Simulation.ts:1241-1264`). Tidak ada elite, tidak ada mutasi per musuh, dan roster per slot selalu tetap dalam poolnya.

Kesimpulan audit, tiga akar monoton:

1. Satu siluet untuk semua musuh darat dan dua boss. Warna palet adalah satu-satunya pembeda visual.
2. Satu FSM terbang dan empat pola senjata yang dipakai bergantian. Perbedaan antar kind terasa sebagai perbedaan cooldown, bukan perbedaan cara melawan.
3. Sistem roguelike hanya memperkeras angka musuh. Tidak ada variasi perilaku atau bentuk musuh dari satu run ke run lain.

## 2. Prinsip desain

1. **Siluet dulu, warna belakangan.** Bentuk harus terbaca saat semua musuh digambar grayscale dan dilihat dari jauh. Palet yang ada dipertahankan dan disesuaikan, bukan diganti total.
2. **Satu kind = satu siluet + satu grammar serangan + satu counterplay.** Turunan wajar: interceptor dilawan dengan evade rudal, warder dilawan dengan rudal, aegis dilawan dengan cannon dan laser, laser_gunner dilawan dengan memotong garis charge, lancer dilawan dengan menjaga jarak dan menghancurkannya sebelum salvo selesai.
3. **Pakai ulang sistem yang ada.** `LaserSystem`, `MissileSystem`, bolt projectile, shield logic, FSM terbang, `VoxelKit.Sculpt`, dan peta renderer di `EnemyView` sudah cukup untuk sebagian besar variasi. Sistem baru dibuat hanya kalau sistem lama memang tidak bisa (lihat Fase 3 dan 4).
4. **Deterministik.** Semua randomisasi perilaku musuh memakai `SeededRandom` milik `EnemyManager` atau seed turunan. Tidak ada `Math.random()` di jalur sim.
5. **Gate director.** Perilaku musuh dasar (siluet dan serangan per kind) berlaku di semua mode karena membaca `EnemyKindId`. Lapisan roguelike (elite, affix, modifier perilaku baru) hanya aktif di director/single, mengikuti pola `synergiesEnabled` dan `hpResourceMode` yang sudah ada. Jalur legacy coop tidak berubah perilakunya.

## 3. Target per kind yang sudah ada

`EnemyKindId` yang ada dipertahankan agar roster level, save, dan snapshot lama tetap valid. Yang berubah adalah bentuk, cara terbang, dan cara menembak.

| Kind | Siluet baru | Serangan dan terbang baru | Counterplay utama |
|---|---|---|---|
| interceptor "Dart" | Badan panjang ramping, delta wing menyapu ke belakang di tengah badan, canard kecil di hidung, sirip vertikal tunggal, satu mesin tengah. Referensi baseline yang paling mirip jet player, tapi lebih panjang dan sempit. | Twin salvo dipertahankan sebagai baseline. Profil terbang default tidak berubah. | Evade rudal (QTE yang sudah ada). |
| striker "Wasp" | Badan pendek gemuk, sayap lurus lebar dan pendek, dua boom mesin menonjol di samping, pod gatling di bawah hidung, ekor ganda rendah, tanpa canard. | Burst diperpanjang menjadi 4 bolt dengan interval lebih rapat, memakai lead prediction 0.5 (menembak ke posisi player beberapa saat ke depan). Terbang menyamping: `repositionSide` diperbesar, attack_run menyerang dari offset samping. | Bergerak tegak lurus terhadap garis tembak, bukan terbang lurus. |
| laser_gunner | Badan sedang dengan dua pod kapasitor besar di samping (ujung emissive magenta), lensa sensor emissive besar di hidung, sayap belakang kecil. | Laser dipertahankan, tapi tracking berhenti lebih awal (di 60% charge, sekarang di sekitar 79%). Menjaga jarak: profil standoff, berusaha tetap di pita 650-950 dari player dan mundur kalau terlalu dekat. | Keluar dari garis beam selama charge, atau mendekat untuk membatalkan posisi idealnya. |
| lancer "Artillery" | Badan panjang dan lebar, sayap lurus sangat lebar, empat pod rudal terlihat jelas di bawah sayap (dua per sisi), hidung tumpul, dua mesin. Kind darat terbesar. | Salvo 4 rudal ditembakkan berurutan dengan jeda 0.45s, bukan instan. Hanya menembak dari jarak jauh (sampai 1500, sudah ada) dan tidak pernah commit ke jarak dekat. | Merusak urutan evade antar rudal, lalu menyerbu saat cooldown panjang. |
| aegis | Badan bulat dan lebar, sayap pendek melengkung, dua generator perisai berbentuk bola emissive cyan di ujung sayap, pelat depan. | Rudal dipertahankan. Shield tetap kuat vs rudal dan lemah vs cannon. Fase lanjutan (stretch, Fase 4): mengisi ulang shield kecil untuk sekutu terdekat secara berkala, menjadi target prioritas. | Cannon dan laser. Rudal dibuang ke seal peluru. |
| warder "Bastion" | Berbeda total dari aegis: blok lapis baja kotak bertumpuk, pelat hidung slab, tanpa canopy (sensor kecil saja), sayap stub pendek, dua menara bahu, strip emissive biru di tepi pelat. Palet sendiri, tidak lagi memakai palet aegis. | Burst diganti fan shot: 3 bolt menyebar dengan jeda sudut kecil, lead rendah. Shield hanya bisa dipecahkan rudal, dipertahankan karena itu identitasnya. | Rudal untuk membuka shield, lalu laser. Cannon sebelum shield pecah mubazir. |
| drone | Bukan jet lagi. Inti kecil di tengah, empat pod kipas di sudut pola X, mata sensor emissive merah, tanpa sayap panjang dan tanpa canopy. Skala render 0.55. | Light cannon dipertahankan. Terbang swarm: mengorbit player pada radius sekitar 300 dengan offset tangensial dan jitter kecil, bukan menembus lurus seperti sekarang. | Sekali tembak mati (HP 20), ancamannya jumlah dan posisi, bukan damage. |

Catatan skala: `Simulation` sudah menghitung radius hit cannon musuh sebagai `28 * (hitScaleMul ?? renderScaleMul ?? 1)` (`Simulation.ts:1202`). Jadi `scale` per kind di `EnemyKindDef` yang diterapkan ke `renderScaleMul` dan `hitScaleMul` saat spawn otomatis mengubah hitbox. Ini disengaja dipakai, bukan efek samping.

## 4. Boss: visual saja

Perilaku `BossController` tidak diubah di plan ini. Yang berubah hanya siluet Bulwark dan Specter, dari jet generik yang dibesarkan menjadi bentuk sendiri:

| Boss | Siluet baru |
|---|---|
| bulwark | Versi raksasa dari keluarga warder: blok lapis baja, menara bahu, pelat depan besar. Scale 2.0 dipertahankan, bentuknya sekarang sesuai namanya. |
| specter | Sayap sabit melengkung besar, badan ramping tanpa canopy, sensor ganda. Membaca sebagai pesawat siluman yang cepat, berlawanan dengan bulwark yang terbaca sebagai benteng. |
| carrier | Tidak berubah. Sudah punya model bespoke. |
| final (Iron Man) | Tidak berubah. Sudah punya rig sendiri. |

## 5. Kind baru: hanya dua dulu

Menambah kind murah kalau fondasinya generik, mahal kalau setiap kind butuh sistem baru. Plan ini menambah tepat dua kind baru di Fase 3, keduanya memakai sistem senjata yang diperumum di Fase 2:

| Kind baru | Peran | Stat awal (untuk tuning) | Serangan | Kenapa bukan yang lain dulu |
|---|---|---|---|---|
| `gunship` | Bruiser darat. Miniatur peran carrier versi darat. | HP 320, speed 92, turnRate 0.5, scale model besar | Fan cannon 5 bolt dengan telegraph 0.6s tiap 5s, ditambah twin salvo lambat memakai salvo gap yang sama dengan interceptor. Terbang sebagai heavy pass: lurus, lambat berbelok, tidak pernah menghindar. | Mengisi celah yang benar-benar kosong di roster: tidak ada musuh darat tanky non shield selain lancer yang justru rapuh di jarak dekat. Bomber dengan ranjau atau bom gravitasi ditunda karena `ProjectileSystem` belum punya gravitasi maupun damage per bolt (semua bolt musuh 4 damage). Itu proyek sistem terpisah, lihat §9. |
| `weaver` | Pengganggu yang sulit dikunci. | HP 80, speed 140, turnRate 1.25 | Rudal tunggal yang sering (cooldown sekitar 5.5s) dengan turnRate rudal lebih tinggi dan cruise lebih lambat, jadi lintasannya melengkung dan timing evade-nya berbeda dari twin salvo. Terbang dengan weave sinusoidal tegak lurus arah terbang. | Lawan langsung dari striker yang bisa diprediksi. Memberi alasan untuk buff lock dan cannon yang meleset, tanpa menambah senjata baru. |

Kind yang sengaja **tidak** ditambah dulu: bomber penjatuh ranjau, pesawat dukungan yang memanggil drone dari badan (butuh hook spawn baru di `EnemyManager` dan batas jumlah musuh yang aman), dan pesawat artileri rudal balistik (butuh mode guidance baru di `MissileSystem`). Ketiganya masuk daftar stretch di §9, bukan dibuang.

## 6. Arsitektur implementasi

### 6.1 Model voxel per kind

File baru: `src/sprites/EnemyModels.ts`.

- Setiap kind darat digambar sebagai fungsi bentuk murni `(X, F, Z) => string | null` memakai `Sculpt` dari `VoxelKit.ts` (frame 64x64x24, prim `ell`, `box`, `cylF`, `cylZ`, `cylX`), plus closure kustom untuk sayap menyapu dan melengkung yang tidak bisa diwakili box datar. `Sculpt.add` menerima prim arbitrer, jadi sayap delta dan sabit ditulis sebagai fungsi batas F terhadap |X|.
- Bentuk jet-like (interceptor, striker, laser_gunner, lancer, aegis, warder) boleh tetap memakai pendekatan parametrik versi umum dari `AircraftSprite.ts`, asalkan hasil akhirnya adalah fungsi bentuk per kind. Yang tidak boleh: satu fungsi yang sama untuk semua kind dengan parameter warna saja. Resep per kind di §3 yang menjadi acuan.
- Atlas dibuat lewat `makeVoxelAtlas` (`VoxelKit.ts:33`) dengan set emissive per kind (lensa laser_gunner, bola shield aegis, strip pelat warder, mata drone). Fungsi bentuk murni dan tanpa DOM, jadi bisa ditest headless seperti `CarrierModel`.
- Jet player, rescue jet, dan canopy logic di `AircraftSprite.ts` tidak disentuh. Model musuh adalah file baru.

### 6.2 Flame per model

`SpriteStackRenderer.buildAfterburnerVoxels` menghardcode dua nozzle di x = ±2.9 dan ekor di vf = -20. Tambahkan opsi konstruktor opsional, misalnya `flames?: { xs: number[]; tailF: number; vz: number } | false`, dengan default sama persis dengan perilaku sekarang agar player dan semua renderer lama tidak berubah. `EnemyView` memilih konfigurasi per kind: interceptor 1 titik tengah, drone `false` (kipas, bukan jet), gunship 4 titik, dan seterusnya.

Juga periksa `bufSize`: default renderer 256. Model besar seperti gunship dan bulwark kemungkinan butuh 384 atau 512 seperti carrier (`EnemyView.ts:95`). Ini keputusan per renderer saat konstruksi, mengikuti preseden carrier.

### 6.3 Registry visual

`EnemyView` tetap menjadi pemilik renderer. Peta yang ada diperluas: `kindRenderers` diisi dari definisi visual per kind (shape, palet, flame, bufSize), dibangun lazy seperti carrierRenderer sekarang. Warder berhenti memakai atlas aegis. Tidak ada atlas yang dibangun di startup untuk kind yang belum pernah muncul di layar.

### 6.4 Data per kind di sim

`EnemyKindDef` (`src/sim/enemies/EnemyKinds.ts`) diperluas dengan field sim murni:

- `scale`: diterapkan di `spawnRoster` ke `renderScaleMul` dan `hitScaleMul`.
- Parameter senjata per kind, menggantikan pembacaan angka yang tersebar di `EnemyManager`: jangkauan tembak, cooldown, lead factor, jumlah bolt, dan parameter salvo. Enum `EnemyWeaponKind` dipertahankan sebagai identitas senjata, angkanya pindah ke def agar bisa dituning dan ditest tanpa membaca cabang besar di `EnemyManager.update`.

Cabang senjata di `EnemyManager.ts:689-782` tetap menjadi satu-satunya tempat keputusan menembak. Yang berubah adalah sumber angkanya dan pilihan yang tersedia untuknya.

### 6.5 Generalisasi sistem senjata

Empat generalisasi kecil, semuanya backward compatible:

1. **`ProjectileSystem.fireEnemyBolt`** menerima opsi `{ speed, leadFactor, spreadFan?: { count, gapRad }, jitterRad }`. Default menghasilkan perilaku sekarang persis. Lead prediction butuh velocity target: `EnemyTarget` di `EnemyManager` sekarang hanya membawa posisi dan flag active, jadi field `velocity` ditambahkan dan diisi dari `PlayerSim.state.velocity` oleh `Simulation`. Jitter random harus datang dari rng milik pemanggil (`EnemyManager.rng`), bukan `Math.random()` di dalam `ProjectileSystem`.
2. **`MissileSystem.launchEnemyTwinSalvo`** diperumum menjadi salvo dengan opsi `{ count, staggerSec, turnRate, cruiseSpeed, lateralOffsets }`. Stagger diimplementasikan sebagai antrean tembak di `EnemyManager` (field pending per musuh: sisa rudal dan timer), bukan timer baru di `MissileSystem`, supaya snapshot musuh yang sudah ada tetap menampungnya lewat spread di `exportState`.
3. **`LaserSystem.startCharge`** menerima opsi `{ chargeDuration, fireDuration, tickDamage, trackFraction }`. `trackFraction` menggantikan konstanta "berhenti tracking 0.25s sebelum fire" yang sekarang tersembunyi di loop update. Default sama dengan perilaku sekarang.
4. **Damage per bolt (opsional, keputusan di §10).** Hari ini semua bolt musuh 4 damage dan `Projectile` tidak punya field damage. Fan shot gunship bisa dibedakan lewat jumlah bolt saja tanpa field ini. Field damage per bolt baru dibuat hanya kalau tuning membuktikan perlu, karena itu menyentuh `ProjectileState` dan snapshot projectile.

### 6.6 Profil terbang per kind

`flightProfile()` di `EnemyManager.ts:23-96` sekarang mengelompokkan kind ke tiga bucket. Plan ini membuatnya exhaustive per kind, lalu menambahkan perilaku khusus sebagai modifikasi titik target, bukan FSM baru:

- **Standoff** (laser_gunner, lancer): di mode approach, titik tujuan dibatasi ke pita jarak ideal dari player. Kalau player mendekat di bawah pita, desired yaw mengarah menjauh.
- **Weave** (weaver, dan semua musuh saat modifier weave_field di Fase 4): desired yaw ditambah `sin(phase) * amplitude`, phase turunan dari `e.id` dan waktu terbang, jadi deterministik tanpa field state baru.
- **Swarm orbit** (drone): di mode approach, titik tujuan adalah titik tangensial pada radius 300 dari player, berganti sisi mengikuti `e.id`.
- **Side strafing** (striker): reposition offset samping diperbesar dan attack_run menyerang melalui titik offset, bukan menembus player.

`collisionEvadeTimer` dan separation antar musuh yang sekarang ada tetap menimpa semua perilaku di atas. Perilaku khusus tidak boleh menonaktifkan penghindaran tabrakan.

## 7. Fase implementasi

### Fase 0: Fondasi tanpa perubahan perilaku

Ruang lingkup: generalisasi di §6.5 butir 1 sampai 3 dengan default identik perilaku sekarang, field `velocity` di `EnemyTarget`, field `scale` di `EnemyKindDef`, dan opsi flame di `SpriteStackRenderer`.

File sentuh: `ProjectileSystem.ts`, `MissileSystem.ts`, `LaserSystem.ts`, `EnemyKinds.ts`, `EnemyManager.ts`, `SpriteStack.ts`, `Simulation.ts` (mengisi velocity target).

Kriteria selesai: seluruh test suite hijau tanpa perubahan ekspektasi, dan tidak ada perbedaan perilaku yang bisa diamati. Fase ini murni membuka ruang untuk fase berikutnya.

Status implementasi: opsi `fireEnemyBolt` (aimPoint, fan yaw, jitter dari caller), `EnemyTarget.velocity`, `EnemyKindDef.scale` (+ penerapan di `spawnRoster`), dan opsi flame `SpriteStackRenderer` sudah masuk dengan default identik perilaku lama, ditest di `projectileSystem.test.ts` dan `enemyKinds.test.ts`. Generalisasi salvo (`MissileSystem`) dan parameter laser (`LaserSystem`) ditunda ke Fase 2 agar tidak ada kode generik yang belum terpakai.

### Fase 1: Siluet semua kind yang ada

Ruang lingkup: §3 dan §4. File baru `EnemyModels.ts`, palet warder sendiri di `SpritePalette.ts`, registry baru di `EnemyView.ts`, skala per kind diterapkan di `spawnRoster`.

Test baru: untuk setiap kind, fungsi bentuk murni menghasilkan bounding box dan jumlah voxel yang berbeda dari kind lain (test siluet grayscale), drone tidak punya canopy dan punya skala lebih kecil, warder tidak lagi berbagi atlas dengan aegis.

Verifikasi manual: matriks preview semua kind dari sudut atas dan belakang pada skala 1x, lalu dicek grayscale. Kalau dua siluet masih mirip saat grayscale, bentuknya direvisi sebelum lanjut. Ini gerbang keras Fase 1.

Status implementasi: selesai. `EnemyModels.ts` berisi bentuk bespoke per kind lewat `Sculpt` + prim kustom untuk sayap delta/crescent, sirip, dan panel hex, plus bentuk boss bulwark dan specter. `EnemyView` membangun atlas per kind secara lazy dengan flame dan bufSize per model. Drone tanpa api (flameLevel 0). Siluet diverifikasi lewat proyeksi bentuk dari tiga sumbu dan render asli `SpriteStackRenderer` (posisi api mesin benar per kind). Wreck musuh masih memakai renderer interceptor untuk semua kind, mengikuti perilaku lama yang juga memakai satu model generik; wreck per kind adalah pekerjaan lanjutan opsional.

### Fase 2: Serangan dan terbang yang berbeda

Ruang lingkup: §6.6 dan perubahan serangan di §3 untuk kind yang sudah ada. Striker dengan lead dan burst baru, warder fan shot, lancer salvo berurutan, laser_gunner tracking lebih awal dan standoff, drone swarm orbit, weaver belum masuk (Fase 3) tapi mekanisme weave dibuat di sini.

Test baru: hitung rudal yang aktif dan urutan waktu luncurnya untuk lancer (4 rudal, bukan 4 instan), fan shot warder menghasilkan 3 bolt dengan sudut berbeda, drone tetap di radius orbit dan tidak menembus player, perilaku director dan legacy sama untuk perubahan fase ini.

Status implementasi: selesai. Parameter senjata per kind sekarang tinggal di `EnemyKindDef.weaponParams` (`EnemyKinds.ts`) dan dibaca cabang senjata `EnemyManager`. Striker menembak burst 4 bolt dengan lead 0.5 dan terbang menyamping (`repositionSide` 340). Warder menembak satu fan volley 3 bolt (jeda 0.07 rad, lead 0.2) per telegraph 0.5s. Lancer memakai `MissileSystem.launchEnemyMissile` dengan antrean salvo berurutan 0.45s di `EnemyManager` (offset lateral bergantian), bukan lagi 2x twin salvo instan. `LaserSystem.startCharge` menerima `trackFraction`, laser_gunner memakai 0.6 (legacy 0.79, boss tidak berubah). Drone mengorbit pada ring 320 di mode approach, laser_gunner dan lancer menahan commit lalu mundur di dalam pita standoff masing-masing (650 / 800). Semua bolt musuh tetap 4 damage (keputusan §10 butir 1: variasi dari jumlah, sudut, dan lead, bukan damage per bolt). Mekanisme weave tidak dibuat di fase ini karena tidak ada pemakainya sampai weaver di Fase 3. Test di `src/entities/enemyBehavior.test.ts` dan tambahan di `laserSystem.test.ts`.

### Fase 3: Dua kind baru

Ruang lingkup: `gunship` dan `weaver` ditambahkan ke `EnemyKindId`, `ENEMY_KINDS`, bentuk di `EnemyModels.ts`, cabang senjata di `EnemyManager`, dan roster di `LevelDefs.ts` (gunship di slot mid dan late, weaver di slot early dan mid). `objectiveHint` baru ditulis dengan gaya yang sama seperti hint yang ada.

Yang harus dijaga: `MAX_PROJECTILES` 48 dan `MAX_MISSILES` 24. Fan shot gunship plus salvo lancer tidak boleh membuat pool kehabisan diam diam saat roster padat. Test menghitung pemakaian pool pada skenario roster terpadat.

Juga periksa semua tempat yang mengasumsikan daftar kind: `flightProfile` yang dibuat exhaustive, `PracticeDirector`, dan debug spawn. Compiler membantu di tempat bertipe switch exhaustive, sisanya dites.

Status implementasi: selesai. `gunship` (HP 320, fan cannon 5 bolt telegraph 0.6s sebagai senjata utama, twin missile sekunder pada siklus salvo gap yang sama dengan interceptor) dan `weaver` (HP 80, rudal tunggal turnRate 3.6/cruise 205 tiap 5-6s tanpa salvo gate, weave sinusoidal di mode approach berdasarkan waktu sim) masuk dengan bentuk bespoke dan palet sendiri di `EnemyModels.ts` serta `SpritePalette.ts`. Roster diperbarui: weaver di Wolf Pack, Laser Alley, Crosswind, Refuel Run, Emberstorm, dan append Crossfire; gunship di Hunters, Shield Wall, dan append Emberstorm. Jumlah eliminate pada level yang diubah tetap konsisten dengan roster. Test roster append Crossfire di `levelPool.test.ts` diperbarui mengikuti roster baru. Test baru di `enemyBehavior.test.ts` (fan dan rudal sekunder gunship, rudal weaver, weave, batas pool 48/24 pada roster campuran padat) dan metrik siluet baru di `enemyModels.test.ts`.

### Fase 4: Elite dan modifier perilaku (roguelike musuh)

Ruang lingkup lebih besar, dirinci di §8. File baru yang diusulkan: `src/sim/enemies/EnemyAffixes.ts`.

Status implementasi: selesai. Enam affix inti (armored, shielded, swift, regenerating, splitter, jamming) di `EnemyAffixes.ts`, di-roll dari stream khusus `SeededRandom(affixSeed)` yang terpisah dari rng posisi spawn, hanya di jalur director (`isHpResourceMode`, peluang 0% sebelum slot 5, 12% slot 5-7, 20% slot 8+, escort boss selalu 0). Spawn director meneruskan seed campuran run seed, slot, dan serial spawn dari `Simulation`. Splitter di-hook di `EnemyManager.destroyEnemy`, satu funnel untuk semua jalur kematian (cannon, rudal, chain, EMP zone), bukan di `onEnemyKilled` seperti usulan awal di §8.1, karena semua jalur itu memang bermuara di `damageEnemy` lalu `destroyEnemy`. Kamikaze sengaja tetap di luar, sesuai §8.1. Chevron affix digambar `EnemyView` di atas HP bar termasuk saat hull masih penuh. Snapshot jaringan tidak disentuh: affix hanya bisa lahir di director offline, dan jalur online legacy selalu kosong. Test di `enemyAffixes.test.ts`, `eliteModifiers.test.ts`, dan tambahan di `enemyBehavior.test.ts`.

### Fase 5 (opsional, hanya jika Fase 1 sampai 4 selesai dan stabil): dukungan dan formasi

Dua kandidat stretch, keduanya butuh perhatian jumlah musuh:

- Aegis pengisi shield sekutu terdekat.
- Formasi spawn: kelompok sejenis (misalnya interceptor dalam V, lancer berpasangan) muncul dari sudut dan jarak yang berkorelasi. Implementasi termurahnya hanya saat spawn, tanpa anchor formasi yang persisten, karena separation push 76 unit yang ada akan menyebarkannya secara alami setelah itu.

Status implementasi: selesai. Aegis mengisi +25 shield ke sekutu terdekat dalam 420 unit yang shield-nya belum penuh, siklus 6 detik (`supportTimer`). Spawn roster kini berkorelasi per entry roster: satu sudut dan jarak dasar per kelompok, anggota bergeser sepanjang busur 0.13 rad dengan jitter kecil, tetap di dalam amplop jarak lama 480-960. Test dukungan dan formasi ada di `enemyBehavior.test.ts`.

## 8. Lapisan roguelike musuh (Fase 4)

### 8.1 Elite dan affix per musuh

Affix adalah mutasi satu musuh. Elite adalah musuh dengan satu affix yang terlihat jelas. Affix yang diusulkan, semuanya dimutasi saat spawn sebisa mungkin agar cabang di update loop tetap sedikit:

| Affix | Efek | Tanda visual | Hook implementasi |
|---|---|---|---|
| armored | +60% HP, skala 1.12 | Tanda chevron emas di atas HP bar | Mutasi stat saat spawn, pola sama dengan modifier hardened |
| shielded | +60 shield | Chevron cyan | Mutasi shield saat spawn |
| swift | +20% speed, +15% turnRate | Chevron putih | Mutasi stat saat spawn |
| regenerating | +2 HP/s setelah 4 detik tanpa damage, sampai HP maks | Chevron hijau | Butuh timer damage terakhir per musuh (field baru). Tick kecil di update loop. |
| splitter | Saat mati, meledak menjadi 2 drone | Chevron oranye | Hook di jalur kematian `Simulation.onEnemyKilled`. Butuh helper `spawnDroneAt` di `EnemyManager` karena `spawnRoster` selalu menempatkan musuh di sekitar player. |
| jamming | Rudal yang ditembakkannya +40% turnRate | Chevron ungu | Field pada musuh dibaca saat launch salvo di Fase 2. |

Kamikaze tidak masuk daftar affix inti. Versi drone yang menabrak dan meledak butuh jalur damage baru dari `EnemyManager` ke player (musuh saat ini tidak bisa memberi damage langsung selain lewat senjata), plus event baru. Itu layak sebagai stretch terpisah setelah splitter terbukti aman, bukan bagian dari fase ini.

Peluang elite hanya di director. Ini keputusan sadar: affix tidak boleh mengubah keseimbangan coop legacy yang rosternya tidak dikendalikan director. Peluang awal untuk tuning: slot 5 ke atas 12%, slot 8 ke atas 20%, escort boss 0%. Roll harus deterministik dari seed run. `EnemyManager` tidak tahu run seed maupun nomor slot, jadi `Simulation` (handler spawn director) yang melempar dadu dan meneruskan hasil sebagai opsi ke `spawnAdditionalRoster`, misalnya `{ eliteChance, affixSeed }`. Jangan memakai stream rng spawn yang sama untuk affix, karena mengubah urutan roll akan menggeser semua posisi spawn sesudahnya.

Tanda visual elite bukan atlas baru per kombinasi kind x affix (itu ledakan jumlah atlas). `EnemyView` sudah menggambar HP bar dan shield bar di atas musuh. Chevron affix digambar di tempat yang sama, dalam gaya pixel shapes yang sama. Skala 1.12 hanya untuk armored, affix lain tidak mengubah skala.

Field `affix` pada `EnemyAircraft` ikut tersimpan lewat spread di `exportState`. Untuk snapshot jaringan, periksa `src/sim/Snapshot.ts` dan codec enemy: kalau kind atau field musuh tidak dibawa ke replica, replica akan menggambar visual default. Ini batas yang sudah ada untuk kind visual hari ini, dan Fase 4 tidak boleh memperparah tanpa memperbaikinya sekalian. Kalau field baru masuk ke wire snapshot, `PROTOCOL_VERSION` naik mengikuti aturan yang sudah berlaku.

### 8.2 Modifier level perilaku baru

Mengikuti pola `LevelModifierDefinition` yang ada, ditambah `rewardBonus` untuk yang keras:

| Modifier | Efek | Hook |
|---|---|---|
| barrage | Semua cooldown senjata musuh di wave itu dikali 0.7 | `applyLevelModifiersToNewEnemies` di `Simulation.ts:1241`, pola yang sama dengan shielded dan hardened |
| weave_field | Semua musuh mendapat jink weave | Field `jinkAmp` yang diset `applyLevelModifiersToNewEnemies`, dipakai mekanisme weave yang sama dengan weaver |
| elite_pack | Satu musuh pertama di wave dijamin elite | Override roll affix untuk musuh pertama |

Modifier lama tidak diubah. Storm tetap soal cuaca di layer view dan bukan urusan sim, sesuai catatan recon roguelike yang sudah ada di repo.

## 9. Risiko dan batasan

1. **Pool senjata.** `MAX_PROJECTILES` 48 dan `MAX_MISSILES` 24 adalah batas keras dengan kegagalan diam diam (spawn ditolak). Semua penambahan tembakan (fan shot, burst 4, salvo berurutan) harus diuji melawan roster terpadat, terutama level dengan appendRoster.
2. **Ukuran model dan buffer.** Renderer default `bufSize` 256. Model lebar seperti gunship dan bulwark harus diuji tidak terpotong, dan dinaikkan ke 384 atau 512 bila perlu, mengikuti preseden carrier.
3. **Flame yang salah posisi lebih buruk dari tanpa flame.** Setiap model baru wajib mendeklarasikan konfigurasi flame-nya di Fase 1. Model yang tidak jelas mesinnya (drone, weaver) memakai `flames: false` dan `flameLevel: 0` dari `EnemyView`.
4. **Hitbox ikut skala.** Drone skala 0.55 membuat radius hitnya sekitar 15 unit, dan HP 20 berarti tetap sekali tembak cannon. Lancer dan gunship yang besar lebih mudah kena. Keseimbangan skala dan HP harus dites bersamaan, tidak terpisah.
5. **Pool level dan hint.** Roster baru mengubah rasa slot 5 sampai 9. `objectiveHint` yang mengacu nama kind lama harus diperbarui, dan test `levelDirector` yang mengunci roster lama akan berubah ekspektasinya secara sadar.
6. **Determinisme.** Jitter tembakan, weave, dan roll affix semuanya harus berasal dari seed. Satu saja `Math.random()` di jalur ini merusak reproduosibilitas run dari seed yang sama.
7. **Performa render.** Satu renderer per kind sudah ada sekarang. Plan ini tidak menambah jumlah draw call per musuh selain chevron elite di Fase 4, yang digambar hanya untuk musuh elite.

## 10. Keputusan terbuka

Tiga keputusan ini menentukan ruang lingkup beberapa fase, dan sebaiknya diputuskan sebelum fase terkait dimulai:

1. **Damage per bolt.** SELESAI DIPUTUSKAN di Fase 2: semua tetap 4 damage, variasi dari jumlah, sudut, dan lead.
2. **Bomber sebagai stretch.** MASIH TERBUKA dan belum dikerjakan. Tetap kandidat masa depan di luar plan ini.
3. **Aegis pengisi shield.** SELESAI DIPUTUSKAN di Fase 5: diimplementasikan (+25 shield ke sekutu terdekat tiap 6 detik) dengan test.

## 11. Verifikasi per fase

| Fase | Bukti yang wajib ada sebelum lanjut |
|---|---|
| 0 | Test suite hijau tanpa perubahan ekspektasi. Tidak ada perubahan perilaku di preview. |
| 1 | Test bentuk per kind (bbox dan occupancy berbeda), matriks preview grayscale terbaca, warder dan drone benar-benar berbeda dari aegis dan jet. |
| 2 | Test sim untuk urutan salvo lancer, fan warder, orbit drone, dan standoff laser_gunner. |
| 3 | Test roster baru di level terkait, test pemakaian pool senjata pada roster terpadat, hint objective tampil untuk kind baru. |
| 4 | Test determinisme affix dari seed yang sama, test gate director (coop tidak pernah mendapat elite), chevron terlihat di atas HP bar pada preview. |

Tidak ada fase yang selesai hanya karena kode terkompilasi. Setiap fase menyentuh rasa permainan, jadi verifikasi manual di browser (dev server, mode single director) adalah bagian dari kriteria selesai, di samping test.
