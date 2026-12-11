# Plan: Dual Marking + Tembak Rudal Dua Tangan untuk Mech Trooper

Status: **sudah diimplementasikan**.
Target perilaku: mech bisa **marking 2 musuh sekaligus** dan **menembak 2 rudal sekaligus** (satu per tangan). Saat F ditekan, tangan mengarahkan dulu (aim) ke musuh lalu menembak — ada delay aim yang disengaja, bukan rudal instan. Setiap tangan punya cooldown sendiri. Jika hanya 1 musuh yang ter-marking dan kedua tangan siap, tangan terdekat yang dipakai untuk aim dan menembak.

## 1. Kondisi sekarang (audit)

| Aspek | Sekarang | File |
|---|---|---|
| Lock slot | Satu slot saja: `lockTargetId`, `lockTargetKind`, `lockTimer` di weapons. `resetLock()` mengosongkan id + timer. | `src/sim/PlayerSim.ts:26-30,53-57,96-99` |
| Pencarian kandidat | `findLockCandidate` memilih **musuh terdekat** di dalam cone depan (`MIN_DOT = 0.86`, range 40–1150), fungsi murni. | `src/sim/LockOn.ts:16-45` |
| Marking | Target yang sama harus jadi kandidat penuh 1.0s × `lockTimeMul`; ganti target me-reset timer. Selama `missileCooldown > 0`, lock dikosongkan paksa tiap frame. | `src/sim/Simulation.ts:744-786` |
| Tembak rudal | Saat `lockTimer` penuh dan `intent.fireMissile` (F, held) aktif: `launchPlayerMissile` dari posisi pesawat, cooldown global 2.8s, lalu lock di-reset (harus marking ulang 1s untuk tembakan berikutnya). | `Simulation.ts:761-778`, `src/sim/InputIntent.ts:14` |
| Spawn rudal | Dari pylon bergantian kiri/kanan pesawat (±9 lateral, +8 maju, −5 bawah), arah awal dari yaw/pitch pesawat, ramp 0.5s lalu homing. | `src/entities/MissileSystem.ts:315-350` |
| Boost | `isBoosting` saat input boost ditekan, meter tidak lockout, dan meter > 0.04. Ada hysteresis lockout. | `src/entities/AircraftPhysics.ts:57-71` |
| Evade | Barrel roll: `barrelRollTimer` berjalan selama roll, attitude berputar penuh. | `AircraftPhysics.ts:98-` |
| Aim lengan (sudah ada untuk boss) | `solveArmAim` menyelesaikan pitch/abduction/elbow dua sendi agar tangan tepat di target (clamp reach), `armChain` FK ke posisi tangan, `bodyVecToWorld/worldVecToBody` konversi frame. Sim yang menyelesaikan, renderer menerima joints jadi. | `src/entities/IronManKinematics.ts:44-171`, `src/sim/boss/BossController.ts:104-151` |
| Model mech | Pose statis (`stand/hover/cruise/fly`) + blend antar pose + override flame. **Belum ada override aim per lengan.** Semua panggilan (in-game, eject, preview) lewat `MechTrooperModel.render`. | `src/sprites/MechTrooperModel.ts:22-76,139-` |
| Renderer mech | Satu instance dipakai untuk player lokal dan semua remote mech. Pose di-blend cruise → fly berdasarkan `isBoosting` (disimpan per-state). | `src/entities/MechPlayerRenderer.ts:12-60`, `src/rendering/RenderPipeline.ts:173,222` |
| Snapshot | Weapons ter-encode sebagai tuple numerik; karakter ada di field terpisah. `PROTOCOL_VERSION = 9`. | `src/net/codec.ts:58-113,143-185`, `src/sim/Snapshot.ts:19-33,61-81` |
| HUD lock | Satu reticle per target (`renderLockReticle`, bracket menyusut + diamond saat terkunci), progress dari `lockProgress` tunggal di HUD state. | `src/ui/HUD.ts:363-404`, `src/view/Presenter.ts:894,922-923` |
| Wingman | Drone memprioritaskan `lockTargetId` aktif sebagai target tembaknya. | `Simulation.ts:696-697` |

Kesimpulan audit:

1.  Fondasi aim lengan **sudah ada dan teruji** dari boss: solver IK dua sendi + FK tangan yang sama persis dengan yang dipakai model mech (joint layout mech = kinematics yang sama). Mech tinggal memakai jalur yang sama: sim menyelesaikan, renderer menggambar.
2.  Yang benar-benar baru hanya tiga hal: **slot marking kedua**, **state per tangan (aim + cooldown + assignment)**, dan **render reticle ganda**. Sisanya (cone, homing rudal, input F) dipakai ulang.
3.  Branch pilot (jet) tidak boleh berubah sama sekali: semua perilaku dual hanya aktif bila `character === 'mech-trooper'`.

## 2. Desain target

### 2.1 Marking dua slot

- `PlayerSim.weapons` mendapat slot kedua di samping slot lama, atau lebih bersih: array dua slot
  ```ts
  locks: [LockSlot, LockSlot] // LockSlot = { targetId, targetKind, timer }
  ```
  Slot lama dipertahankan sebagai slot 1 agar snapshot/codec dan wingman preference tidak berubah bentuk di luar penambahan field baru.
- Pencarian kandidat jadi jamak: `findLockCandidates` mengembalikan kandidat terurut (terdekat dulu) di cone yang sama. Slot yang kosong diisi kandidat terurut pertama yang belum dipakai slot lain. Slot yang sudah terisi **sticky**: targetnya dipertahankan selama masih valid (hidup, dalam range, masih di cone); timernya hanya jalan saat target yang sama tetap jadi kandidat. Slot kosong baru terisi kandidat berikutnya — jadi marking dua musuh berjalan paralel, masing-masing 1.0s.
- Slot yang targetnya mati/keluar cone/range dikosongkan (timer reset). Tidak ada pertukaran slot otomatis yang mengacak assignment tangan (lihat 2.3).
- Selama kondisi global menghalangi lock (fase ejecting/respawn), kedua slot dikosongkan seperti perilaku lama.

### 2.2 State per tangan

Baru di `PlayerSim` (khusus mech, tapi disimpan untuk semua agar snapshot seragam bentuknya):

```ts
interface MechArmState {
  cooldown: number;        // detik tersisa sampai tangan bisa aim lagi
  aimTimer: number;        // progres aim 0..AIM_TIME (0 = idle)
  targetId: EntityId;      // target assignment saat ini (-1 = bebas)
  targetKind: LockTargetKind;
  joints: ArmJointAngles;  // hasil solve terakhir, untuk renderer & muzzle
}
mechArms: { left: MechArmState; right: MechArmState }
```

- Hand state adalah state sim otoritatif (bukan turunan renderer), sama seperti wingman drone. Renderer hanya menggambar `joints` dari snapshot/state.
- `aimTimer` hanya jalan untuk tangan yang sedang assigned ke target yang masih valid.

### 2.3 Assignment tangan → target (aturan penugasan)

Assignment dihitung di sim. Setiap frame, untuk tangan yang **idle dan cooldown habis**, bila ada slot yang **sudah full-marked** dan F sedang ditahan/ditekan (lihat 2.4):

| Kondisi | Penugasan |
|---|---|
| 2 target ter-marking, 2 tangan bebas | Satu tangan per musuh, kombinasi termurah dari dua kemungkinan permutasi. Biaya = seberapa jauh sudut bahu harus berubah dari pose saat ini ke solusi aim target itu (dari `solveArmAim`, selisih pitch+abduction terhadap pose berjalan). Ini mencegah tangan menyilang. |
| 1 target ter-marking, 2 tangan bebas | **Tangan terdekat** yang aim dan menembak (biaya aim terkecil). Tangan satunya tetap idle (tidak ikut menembak target yang sama). |
| 1 target ter-marking, tangan terdekat sedang cooldown | Tangan satunya yang aim (assignment dihitung ulang hanya untuk tangan idle). |
| 2 target ter-marking, 1 tangan bebas | Tangan bebas aim ke target dengan biaya terkecil; target lain tetap ter-marking menunggu tangan satunya siap. |
| Tangan sedang aiming | Assignment **sticky**: tidak ditukar di tengah jalan kecuali targetnya invalid (mati/keluar range/lewat ke belakang badan, `bodyF < -0.2`). |

Catatan: biaya kedekatan dihitung dari geometri bahu→target di body frame, bukan jarak dunia, supaya sesuai dengan yang sebenarnya dilihat pemain sebagai "tangan terdekat".

### 2.4 Urutan tembak: aim dulu, baru rudal (trade-off delay)

Urutan untuk satu tangan:

1.  **Marking** (kedua slot paralel, 1.0s) — sama seperti sekarang.
2.  **Tekan/tahan F** → assignment (2.3), tangan mulai berputar ke target. `solveArmAim` menyelesaikan joints baru tiap frame; joints dismooth menuju solusi dengan rate yang sama dengan progres aim, jadi lengan terlihat mengarahkan diri secara fisik, bukan snap.
3.  **Aim selesai** (`aimTimer >= AIM_TIME`, lihat 2.5) → rudal meluncur dari tangan itu juga frame itu, cooldown tangan itu mulai, assignment tangan itu lepas. Slot marking target **tetap** (tidak seperti jet yang reset): target yang sama bisa ditembak lagi begitu tangan siap + aim lagi, selama masih valid.
4.  **Cooldown per tangan** berjalan lagi setelah tembak. Tangan lain tidak terpengaruh sama sekali.

Keputusan input (koreksi dari audit awal): F di game aslinya adalah **edge** sekali tekan per frame (`wasJustPressed`/`wasVirtualPressed`/`tapped` di `LocalInputSource`/`GamepadSource`, di-carry antar-tick oleh `HostSession.carryEdges`), bukan held — pilot bekerja karena rudalnya instan saat edge tiba ketika lock penuh. Jadi untuk mech, edge F **me-latch** aim di sim: tekan F sekali saat slot ter-marking penuh, tangan yang bebas ditugaskan aim dan aim itu jalan sendiri sampai menembak (tidak dibatalkan saat intent kembali false di tick berikutnya). Setiap edge baru menugaskan tangan bebas yang tersisa (mis. tangan kedua untuk target kedua). Edge yang tiba sebelum marking penuh tidak melakukan apa-apa, sama seperti pilot.

Angka awal (dial yang bisa dituning):

- `AIM_TIME = 0.45s` — delay khas antara tekan F dan rudal meluncur untuk satu tangan. Untuk dua tangan yang menembak bersamaan, keduanya menyelesaikan aim dalam jendela yang sama, jadi volley ganda meluncur hampir bersamaan (selisih hanya dari perbedaan sudut awal).
- `HAND_COOLDOWN = 2.0s` per tangan — dua tangan berarti tembakan beruntun lebih cepat dari jet (2.8s global + marking ulang 1.0s), yang diimbangi oleh delay aim di setiap tembakan. Siklus 1 target oleh 1 tangan = 2.0 + 0.45 ≈ 2.45s, sedikit lebih cepat dari jet (±3.8s termasuk marking ulang), disengaja sebagai keunggulan hull mech, bisa diturunkan nanti bila terlalu kuat.

### 2.5 Boost dan evade saat menembak (solusi)

Dua kondisi ini mengubah pose tangan secara fisik (lengan menyapu ke belakang saat boost; badan berputar penuh saat evade), jadi keduanya harus punya aturan eksplisit:

**Saat boost (`isBoosting`):**

- Aim **tidak dibatalkan**. Tangan yang aim berayun keluar dari pose boost (meninggalkan sapuan ke belakang), tangan satunya tetap di pose boost. Flame tangan yang sedang aim mati (thrusternya dipakai untuk stabilisasi aim, bukan dorongan) — ini juga sinyal visual yang jelas bahwa tangan itu sedang bekerja.
- Sebagai trade-off kecepatan: `AIM_TIME` dikali **1.6** saat boosting (±0.72s), karena lengan harus berayun lebih jauh dari pose boost. Boost meter sendiri tidak disedot oleh aim (tidak ada biaya ganda).
- Urutan transisinya mengikuti animasi yang sudah ada: blend cruise → fly saat boost mulai, lalu lengan yang aim menyimpang dari pose fly itu selama aim (override di atas pose blend, lihat 2.7).

**Saat evade (barrel roll, `barrelRollTimer > 0`):**

- Aim **dibekukan**, tidak direset: `aimTimer` tidak bertambah selama roll, dan rudal tidak bisa diluncurkan di tengah roll. Setelah roll selesai, aim yang sama dilanjutkan dari progres terakhir.
- Alasan: mengharuskan reset total akan menghukum pemain dua kali (roll sudah menghindar, lalu harus aim dari nol), sementara membiarkan launch di tengah roll akan menembakkan rudal dari tangan yang sedang berputar liar. Freeze adalah jalan tengah; solver tetap menghitung ulang joints tiap frame dari body frame yang berputar, jadi setelah roll, lengan sudah menghadap target lagi dan sisa aim singkat.
- Bila target mati/keluar saat roll, assignment batal seperti biasa (lihat 2.4).

**Kombinasi boost + evade:** kalikan keduanya — selama roll aim beku (multiplier 0), setelah roll selesai faktor boost 1.6 tetap berlaku selama masih boosting.

### 2.6 Batal aim (tanpa cooldown)

Aim batal dan tangan kembali idle (tanpa cooldown, tanpa rudal) bila salah satu terjadi:

- Target mati, keluar dari range 1150, atau pesawat sendiri masuk fase ejecting/respawning.
- Target berada di belakang badan (`bodyF < -0.2` dari posisi pesawat) secara persisten — tangan tidak bisa menjangkau ke belakang, jadi lebih baik batal daripada menembak ke arah yang salah.
- (Bukan karena F dilepas: intent F adalah edge sesaat, aim yang sudah di-latch jalan terus.)
- Pemain beralih karakter (hanya terjadi di menu, bukan mid-sortie, jadi ini hanya untuk keamanan state).

### 2.7 Aim solving dan rendering lengan

- **Sim** (`Simulation.stepMechArms`, hanya untuk player mech): untuk setiap tangan yang assigned, transformasikan posisi target ke body frame (`worldVecToBody` dengan yaw/pitch/roll pesawat), selesaikan `solveArmAim`, lalu smooth joints menuju solusi. Simpan joints dan posisi tangan dunia (FK `armChain` + `bodyVecToWorld`, pola yang sama dengan `BossController.solveAimJoints`) ke state tangan.
- **Model**: `MechDrawParams` mendapat override per lengan, mis.
  ```ts
  armAim?: { left?: ArmJointAngles; right?: ArmJointAngles }
  ```
  Bila diberikan untuk satu sisi, `armChain` sisi itu memakai pitch/abduction/elbow dari override (bukan dari pose), termasuk flame tangan mengikuti arah forearm hasil aim. Tanpa override, perilaku lama persis.
- **Renderer**: `MechPlayerRenderer` meneruskan `joints` dari state player (lokal dan remote sama, karena keduanya membaca dari sim/snapshot). Blend pose cruise → fly saat boost tetap jalan di bawahnya; lengan yang aim menyimpang dari pose blend itu, lengan lainnya tetap mengikuti pose.
- **Eject tidak berubah**: sequence eject tidak pernah aiming, jadi tidak mengisi override apa pun.

### 2.8 Tembak dari tangan

- Rudal meluncur dari posisi tangan dunia hasil FK di frame tembak, dengan arah awal dari tangan ke target: yaw/pitch awal missile diambil dari vektor hand→target saat launch, bukan dari yaw/pitch pesawat. Untuk itu `launchPlayerMissile` perlu opsi spawn eksplisit (posisi + arah), atau path baru `launchFromHand(origin, dirToTarget, targetId, speed, owner)`. Offset pylon bergantian khusus jet tidak dipakai untuk mech.
- Event `missileLaunched` tetap dipancarkan per rudal dengan posisi = posisi tangan, supaya audio/partikel di presenter tidak berubah bentuknya. Dua tangan menembak di frame yang sama menghasilkan dua event, dua rudal homing normal.

### 2.9 Snapshot dan codec

Field baru per player (di-encode sebagai tambahan di akhir tuple player, setelah field lama):

- Slot 2: `lock2TargetId`, `lock2TargetKind`, `lock2Timer` (3 angka).
- Per tangan (×2): `cooldown`, `aimTimer`, `targetId`, `targetKind`, joints `pitch/abduction/elbow` (8 angka per tangan).

`PROTOCOL_VERSION` naik satu angka. Bila nilai default semua zero/-1 untuk pemain jet, tambahan bandwidth diabaikan secara praktis karena snapshot sudah berbentuk array JSON numerik dan delta-based. Urutan import tidak masalah karena state ejection tidak terlibat di sini; yang penting `character` player sudah diset sebelum renderer membaca arms (sudah terjadi di `applyPlayerSnapshot`).

### 2.10 HUD dan audio

- **Reticle ganda**: `renderLockReticle` dipanggil per slot yang sedang marking/terkunci, dengan progress masing-masing. Saat slot sudah ter-assign ke tangan, reticle slot itu diberi kode warna per tangan (mis. cyan untuk kiri, amber untuk kanan) yang sama dengan indikator cooldown tangan di HUD.
- **Indikator tangan** di HUD: dua pip kecil (KIRI/KANAN) di dekat crosshair yang menunjukkan, per tangan: siap (penuh), sedang aim (terisi mengikuti `aimTimer/AIM_TIME`), atau cooldown (berkedip/kosong). Ini cara pemain membaca kenapa satu rudal meluncur dan satunya tidak.
- **Audio**: bunyi lock lama dipakai per slot (marking penuh di slot mana pun memicu tick yang sama). Bunyi launch memakai event `missileLaunched` yang sudah ada, per rudal. Suara aim khusus tidak wajib di fase 1.

## 3. Langkah implementasi

### Langkah 1 — Dual marking (slot kedua, tanpa aim)

- `src/sim/LockOn.ts`: tambah `findLockCandidates` (versi jamak dari fungsi yang sama, terurut jarak).
- `src/sim/PlayerSim.ts`: tambah slot kedua di weapons (default kosong).
- `src/sim/Simulation.ts`: `stepLockOn` khusus mech mengelola dua slot secara paralel (sticky per slot, pengisian dari kandidat terurut, pengosongan saat invalid). Jalur pilot tidak diubah sama sekali.
- Verifikasi: unit test slot (dua target di cone terisi berurutan, target mati mengosongkan slotnya saja, slot tidak bertukar target).

### Langkah 2 — Aim state dan assignment per tangan

- `PlayerSim`: tambah `mechArms` (kiri/kanan) sesuai 2.2.
- `Simulation`: fungsi murni assignment (2.3) — terpisah dan bisa ditest tanpa sim penuh: input daftar slot ter-marking + status tangan (cooldown/aiming), output assignment per tangan.
- Verifikasi: unit test semua kasus tabel 2.3 (2 target/2 tangan, 1 target terdekat, terdekat cooldown, 1 tangan bebas/2 target, sticky selama aiming).

### Langkah 3 — Aim solving, penembakan dari tangan, boost/evade rules

- `Simulation.stepMechArms`: tick cooldown, jalankan assignment untuk tangan idle saat F dan ada slot penuh, hitung joints per frame (`solveArmAim` + smoothing), majukan `aimTimer` dengan multiplier boost/evade (2.5), batalkan sesuai 2.6.
- Saat aim selesai: `launchPlayerMissile` dengan spawn dari tangan (opsi spawn eksplisit di `MissileSystem`, offset pylon dilewati untuk mech), set cooldown tangan itu, lepas assignmentnya. Slot marking target tidak direset.
- `MechPlayerRenderer` + `MechTrooperModel`: override `armAim` per lengan (2.7). Pose blend boost tetap di bawahnya.
- Verifikasi: integrasi sim — mech dengan dua target menembak dua rudal hampir bersamaan dari posisi tangan yang berbeda; satu target hanya satu rudal dari tangan terdekat; boost menunda aim; roll membekukan aim lalu lanjut; target mati di tengah aim membatalkan tanpa cooldown.

### Langkah 4 — Snapshot/codec

- `Snapshot.ts` + `codec.ts`: encode field slot 2 dan kedua tangan (2.9), naikkan `PROTOCOL_VERSION`.
- Verifikasi: codec round-trip lossless untuk player mech dengan arms aktif; test multiplayer tetap hijau.

### Langkah 5 — HUD reticle ganda dan indikator tangan

- `src/ui/HUD.ts` + `HudOverlay.tsx` + plumbing di `Presenter` (key hash HUD ditambah isi slot/tangan): reticle per slot dengan warna per tangan, pip cooldown/aim per tangan, progress marking per slot.
- Verifikasi visual: dua musuh dalam cone menunjukkan dua reticle menyusut bersamaan; saat aiming, pip tangan yang bekerja terisi, setelah tembak pip itu kosong selama cooldown sedangkan pip lain tetap siap.

### Langkah 6 — Test dan tuning akhir

- Pertahankan test lama pilot hijau tanpa perubahan ekspektasi (branch pilot tidak disentuh).
- Visual checklist: aim terlihat di kedua lengan dari chase cam; rudal keluar dari kepalan, bukan dari badan; boost sambil menembak (aim lebih lambat, satu tangan menyimpang dari sapuan boost); evade di tengah aim (aim lanjut setelah roll, tidak ada rudal di tengah roll); remote mech terlihat aiming yang sama di client.

## 4. Risiko dan keputusan yang perlu dikonfirmasi

1.  **Keseimbangan**: mech dengan dua tangan berpotensi DPS rudal tertinggi. Angka awal di plan (aim 0.45s, cooldown per tangan 2.0s, slot tetap ter-marking setelah tembak) sengaja dibuat bisa dituning dari konstanta di satu tempat. Bila terlalu kuat, tuas yang paling tidak terasa adalah menaikkan `HAND_COOLDOWN`, bukan memperlambat aim.
2.  **Slot tetap ter-marking setelah tembak**: ini yang membuat mech lebih kuat dari jet secara beruntun. Alternatifnya slot ikut direset setelah ditembak (seperti jet) — plan ini memilih slot tetap, karena assignment tangan jadi lebih mudah dibaca pemain. Bisa dibalik di satu tempat bila playtest menunjukkan terlalu kuat.
3.  **Aim saat boost**: plan memilih aim selalu bisa dilakukan saat boost dengan penalti waktu 1.6x, bukan melarang aim saat boost. Ini menjaga kedua sistem tetap bisa dipakai bersamaan tanpa mode yang terasa menolak input.
4.  **Evade membekukan aim**: dipilih daripada membatalkan, supaya evade tetap menjadi alat bertahan tanpa menghukum progres serangan yang sudah separuh jalan. Amortisasi waktunya mirip dengan reset, hanya terasa lebih adil.
5.  **Remote rendering**: joints aim ikut snapshot per frame, jadi client menggambar lengan yang sama persis dengan host tanpa menyelesaikan ulang. Biaya bandwidth dua tangan kecil dibanding state yang sudah ada.
