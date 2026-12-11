# Plan: Animasi Eject Khusus Mech Trooper (bukan animasi jet)

Status: **sudah diimplementasikan** termasuk wreck mech tumbling (Langkah 6 fase 2): unit lama jatuh sebagai wreck selama ±0.9 detik pertama eject sementara pengganti belum muncul, pengganti baru masuk dari atas frame setelahnya, dan wreck mech berdiam di tanah ±2.5 detik setelah impact sebelum hilang. Catatan implementasi: `character` ikut di state ejection dan codec (`PROTOCOL_VERSION` 6 → 7), dan `RescueCamera` mendapat `subjectScale` khusus mech karena framing pilot terlalu dekat untuk ukuran mech (2.4 saat hull mech masih diskala 1.5; diturunkan ke 1.6 setelah hull mech disamakan ke ukuran jet lewat `MECH_HULL_SCALE = 1.0` di `MechTrooperModel.ts`).
Konteks: karakter Mech Trooper adalah hull kosmetik di atas flight model yang sama (`src/sim/PlayerSim.ts:13-14,75-76`), tetapi animasi eject-ed-nya sekarang selalu memakai urutan jet: canopy membuka, pilot keluar dengan parasut, lalu rescue jet menjemput. Di mech tidak ada pilot: unit yang hancur dibuang, lalu **unit pengganti baru datang dari langit dengan pose hover, berubah pose ke flight, dan meluncur pergi**. Plan ini membuat varian eject khusus robot tanpa mengubah kontrak timeline, kamera, audio, dan network yang sudah ada.

## 1. Kondisi sekarang (audit)

| Aspek | Sekarang | File |
|---|---|---|
| Entry eject | `EjectionSequence.start(crashPos, yaw, opts)` dipanggil dari 5 tempat di sim (3 jalur kematian player + `retryRun` + `forceEjection` debug). Tidak ada info karakter yang diteruskan. | `src/sim/Simulation.ts:1020,1078,1132,1217,1250` |
| Timeline | Murni fungsi dari `elapsed`: eject 0–0.9s, parachute 0.9–3.6s, rendezvous 3.6–5.0s, boarding 5.0–5.7s, closing 5.7–6.3s, departure 6.3–8.0s (`RESCUE_TIMELINE.TOTAL = 8.0`). | `src/entities/EjectionSequence.ts:22-29,201-285` |
| Fase eject jet | Canopy swing terbuka 0.3s, pilot launch dengan backflip `pilotPitch = -2π·ease`, lalu parasut voxel + sway pendulum yang meredam ke 0 sebelum boarding. | `EjectionSequence.ts:123-140,210-241,575-758` |
| Rescue jet | Hermite swoop dari off-screen ke bawah pilot, boarding (pilot turun ke kursi), closing (canopy menutup), departure akselerasi ke handoff speed 220. | `EjectionSequence.ts:143-199` |
| Kontrak selesai | `completeEjection` menaruh player di `finalPos/finalYaw/finalPitch` dengan `speed = 220`. Di coop, posisi akhir diganti ke belakang teammate terdekat. | `src/sim/Simulation.ts:1147-1191` |
| Kamera | `RescueCamera` cinematic track pilot lalu jet; fokus diambil dari `getFocusPosition()` (pilot saat eject/parachute, jet sesudahnya) dan `getPilotPosition()/getJetPosition()`. | `src/camera/RescueCamera.ts`, `src/view/Presenter.ts:395-399,511,829-836` |
| Audio | Loop rescue jet spatial mengikuti `getJetPosition()/getJetSpeed()`, flyby saat fase rendezvous/departure, departure vapor particle saat departure. | `Presenter.ts:401-437` |
| HUD | Teks per fase di `PHASE_MESSAGES` (EJECTING PILOT!, PARACHUTE DEPLOYED…, dst), keyed hanya oleh `ejectionPhase`. | `src/components/HudOverlay.tsx:21-26,600-602` |
| Network | State eject diexport sebagai `{active, elapsed, origin, yaw, totalDuration?, heightMul?}` dan direkonstruksi di client sebagai fungsi murni. Field `character` per player **sudah** ada di snapshot. | `EjectionSequence.ts:343-364`, `src/sim/Snapshot.ts:19,61,81,111` |
| Wreck | Saat mati, `WreckSystem` me-spawn wreck berbentuk jet (canopy ikut terbuka) untuk semua karakter. | `Simulation.ts:1007,1066,1120`, `src/entities/WreckSystem.ts:3-8` |
| Model robot | `MechTrooperModel` hanya tahu pose statis `stand`/`hover`/`fly` (bodyPitch, arm/leg angles, flame hand/foot/back per pose) plus offset `pitch`/`roll` tambahan. Belum ada pose blending maupun override flame per-frame. | `src/sprites/MechTrooperModel.ts:22-57` |
| Render eject | `collectRenderables` di `EjectionSequence` menggambar rescue jet + pilot duduk/berdiri + canopy parasut. Cabang karakter belum ada. | `EjectionSequence.ts:407-567` |

Kesimpulan audit:

1.  Karakter sudah tersedia di sim (`PlayerSim.character`) dan sudah tersinkron lewat snapshot, tetapi tidak pernah diteruskan ke `EjectionSequence`.
2.  Semua infrastruktur di sekitar eject (timeline 8s, kamera, audio, handoff speed 220, network state) bersifat generik dan bisa dipakai ulang. Yang perlu bercabang hanya **trajectory + pose + render + teks HUD** di dalam `EjectionSequence`.
3.  `MechTrooperModel` perlu dua kemampuan kecil tambahan (pose blending dan override flame) supaya animasi robot bisa diekspresikan. Keduanya aditif dan tidak mengubah preview yang sudah ada.

## 2. Desain target

### 2.1 Keputusan arsitektur

**Satu kelas `EjectionSequence` dengan branch karakter**, bukan kelas paralel baru. Alasan:

- Kontrak publik yang dipakai tempat lain (`isActive`, `getPhase`, `getElapsed`, `getFocusPosition`, `getJetPosition`, `getJetSpeed`, `getRemainingSeconds`, `exportState/importState`) tetap sama persis, jadi `Presenter`, `RescueCamera`, HUD, dan network tidak perlu tahu soal robot kecuali teks HUD.
- Invariant "pure function of (origin, yaw, elapsed, character, totalDuration, heightMul)" tetap dijaga, sehingga replay network dari `importState` identik di host dan client.
- Branch pilot yang sudah teruji (test di `src/core/game.test.ts:336+` dan `src/audio/rescueJetEnvelope.test.ts`) tidak berubah sama sekali.

Karakter masuk lewat opsi yang sudah ada polanya:

```ts
start(crashPos: Vector3, yaw: number, opts?: {
  totalDuration?: number;
  heightMul?: number;
  character?: CharacterId; // default 'pilot' (kompatibel dengan test & pemanggil lama)
}): void
```

`PlayerSim` meneruskan `character`-nya di kelima pemanggilan `start`. `exportState/importState` membawa field opsional yang sama (lihat Langkah 5 soal codec).

### 2.2 Narasi eject robot (unit pengganti turun dari langit)

Di mech tidak ada pilot, canopy, parasut, atau kursi untuk dijemput, dan unit yang hancur tidak diperbaiki maupun dipakai lagi. Narasinya: **unit lama hancur di titik crash, lalu unit pengganti baru datang langsung dari langit dengan pose hover, berubah pose ke flight, dan meluncur pergi**. Dari momen handoff, sim mengendalikan unit pengganti sebagai player (tidak ada perbedaan mekanik; ini murni urutan respawn). Fokus kamera selalu di unit pengganti.

| Fase (timeline sama) | Pilot (sekarang) | Mech Trooper (target) |
|---|---|---|
| `eject` 0–0.9s | Canopy terbuka, pilot launch + backflip 2π | Unit lama meledak di titik crash (explosion + spark yang sudah ada; wreck tumbling adalah pekerjaan `WreckSystem`, lihat 2.6). Unit pengganti **masuk dari atas frame** di pose `hover` dengan back+foot flames penuh, mulai turun. Unit baru utuh: tidak ada tumble, tidak ada sputter. |
| `parachute` 0.9–3.6s → **hover descent** | Parasut terbuka, turun dengan sway pendulum yang meredam | Pengganti turun dari langit ke titik hover rendah di atas titik crash: drift maju pelan + turun, kaki menekuk di pose `hover`, foot thruster berdenyut mengatur kecepatan turun, sway yang sama dipakai sebagai wobble stabilisasi yang meredam ke 0 sebelum conversion. |
| `rendezvous` 3.6–5.0s → **arrival + pose conversion** | Rescue jet swoop ke bawah pilot | Pengganti tiba di titik hover, mulai blend pose `hover` → `fly`: badan merataan dari tegak ke horizontal, back+foot flames naik. Tidak ada craft kedua. |
| `boarding` 5.0–5.7s → **launch burn** | Pilot turun masuk kokpit | Pose `fly` penuh, akselerasi 55 → 75 (angka sama dengan boarding jet). |
| `closing` 5.7–6.3s → **flight systems ready** | Canopy menutup | Akselerasi lanjut 75 → 105, flame cruise. |
| `departure` 6.3–8.0s | Rescue jet akselerasi ke 220 + vapor trail | Unit pengganti meluncur ke handoff 220 (angka sama persis), vapor trail terpancar dari posisinya. |

Kontrak akhir tidak berubah: `finalSpeed = 220`, `finalPitch = 0`, `finalYaw = yaw crash`, `finalPos` = posisi unit pengganti di akhir Hermite departure. Jadi `completeEjection` di sim tidak perlu diubah, termasuk jalur coop (teleport ke belakang teammate setelah unit pengganti meluncur) dan varian durasi coop (`totalDuration: 3.0, heightMul: 1.65`).

Semantik getter selama branch mech (nama method lama dipertahankan demi kompatibilitas):

- `getPilotPosition()` → posisi unit pengganti (dipakai kamera & shadow).
- `getJetPosition()` → posisi unit pengganti juga (dipakai audio loop, vapor, dan handoff).
- `getFocusPosition()` → unit pengganti di semua fase (unit lama yang meledak bukan aktor sequence ini; ia tugasnya wreck. Tidak ada perpindahan fokus pilot → jet, jadi kamera justru lebih stabil daripada versi jet).
- `getJetSpeed()` → selama hover descent bernilai kecepatan turun dari trajectory; sesudah conversion kurva yang sama (55/75/105/220) agar audio tidak lompat.

### 2.3 Trajectory unit pengganti

Baru: `computeMechLocal(t)` khusus branch mech, memakai konstanta dan bentuk kurva yang sudah ada supaya kontinuitas terjamin:

1.  **Descent 0–5.0s**: unit pengganti spawn di langit tepat di atas titik hover (`f = f5 - 2`, `u = 85·heightMul`) lalu turun dengan Hermite ke titik hover akhir descent. Kamera cinematic untuk mech berdiam di anchor hover (`RescueCamera.getMechAnchorPosition`) selama descent, sehingga unit masuk dari tepi atas frame dan turun ke tengah; tracking mech baru dimulai saat conversion (3.6–5.0s). Titik akhir descent sengaja disamakan dengan anchor rendezvous lama (`f5, u5` dari `computeJetLocal`: posisi pilot di t=5.0 minus drop boarding), dengan slope vertikal 0 di ujung (hover stabil). Sway lateral `r` memakai rumus lama (`sin((t-EJECT_END)·2.1)·4.2·swayFade`, redam habis di 3.6s) yang dibaca sebagai wobble stabilisasi thruster. `computePilotLocal` lama tidak dipakai ulang apa adanya karena arahnya terbalik (pilot naik dulu lalu turun; pengganti sudah mulai dari atas dan hanya turun).
2.  **Conversion + departure 5.0–8.0s**: pakai template Hermite `computeJetLocal` yang sama (boarding → closing → departure, kecepatan integral 55 → 75 → 105 → 220) yang di-anchor ke titik akhir descent. Implementasi paling sederhana: cabang mech menghitung path-nya sendiri dengan rumus yang sama dan anchor tersebut, atau `computeJetLocal` direfaktor menerima anchor. Kuncinya hanya kontinuitas posisi dan slope di t=5.0, yang bisa diuji via test unit (lihat Langkah 7).

### 2.4 Pose dan flame mech

Dua penambahan kecil di `MechTrooperModel`, keduanya opsional dan default-compatible:

1.  **Pose blending**: parameter baru `poseBlend?: { to: MechPose; t: number }` pada `MechDrawParams`. Di dalam `render`, `PoseDef` hasil = lerp semua field numerik antara pose aktif dan `to` berdasarkan `smoothstep01(t)`. PoseDef memang hanya berisi angka, jadi lerp murah dan tidak menyentuh preview lama (tanpa `poseBlend`, perilaku identik).
2.  **Override flame**: parameter baru `flames?: { hand?: number; foot?: number; back?: number }` berupa multiplier 0–1.2 atas flame pose, dipakai untuk denyut foot thruster saat hover descent (`0.5 + 0.5·sin(t·6)` berkedip) dan flare back+foot saat pose conversion (naik ke ~1.1 lalu cruise). Unit pengganti utuh, jadi tidak ada sputter/rusak.

Render unit pengganti selama eject memakai `MechTrooperModel.render` langsung (bukan `MechPlayerRenderer`, karena itu terikat ke `AircraftState` dan `projectPoint` milik player hidup), dengan:

- `relativeYaw = wrapAngle(jetYaw - cameraYaw)` (sama seperti rescue jet),
- `pitch`/`roll` ekstra dari fase: roll = sway saat hover descent, pitch ekstra 0 (unit baru stabil sejak muncul, tidak tumble),
- `scale` disamakan dengan ukuran mech in-game saat handoff agar tidak ada pop di akhir sequence: `proj.scale × 1.04 × 1.5` (faktor yang sama dengan chase view di `MechPlayerRenderer.ts:35`; `EjectionSequence.collectRenderables` saat ini tidak menerima `cameraMode`, jadi memakai faktor chase dan menerima selisih kecil di overhead, atau parameter `cameraMode` ditambahkan bila pop terlihat di overhead),
- shadow tanah: pakai blob dither yang sudah ada untuk pilot (lingkaran kecil), diperbesar untuk ukuran mech.

### 2.5 HUD dan audio

- **HUD**: `PHASE_MESSAGES` di `HudOverlay.tsx` bercabang per karakter. Teks mech yang diusulkan: eject = `MECH DESTROYED // REPLACEMENT INBOUND`, hover descent = `REPLACEMENT UNIT DESCENDING`, arrival = `REPLACEMENT ARRIVING…`, launch burn = `LAUNCH BURN`, flight ready = `FLIGHT SYSTEMS READY`, departure = `REPLACEMENT DEPARTING // STANDBY`. `Presenter` perlu meneruskan karakter player lokal ke HUD data (jalur yang sama dengan `ejectionPhase` di `Presenter.ts:866,922`), atau `EjectionSequence` mengekspos getter karakter yang dibaca Presenter.
- **Audio**: loop spatial yang sudah ada (`setRescueJet` dengan posisi + speed) dipakai ulang apa adanya untuk fase launch burn ke depan, dengan posisi = unit pengganti. Selama hover descent loop bisa dimatikan (`setRescueJet(null)` khusus branch mech sebelum conversion) karena unit masih jauh di atas; bunyi phase-transition yang sudah ada tetap dipakai. Tidak perlu aset suara baru untuk fase 1.
- **Departure vapor**: `Presenter` memancarkan vapor di `getJetPosition()` saat fase departure, otomatis bekerja untuk mech karena getter mengembalikan posisi mech.

### 2.6 Wreck unit lama

Unit lama yang hancur adalah aktor terpisah dari unit pengganti: ia jatuh sebagai wreck, sementara pengganti turun dari langit. Saat ini kematian player selalu me-spawn wreck jet (`WreckSystem` hanya tahu renderer jet), dan wreck pesawat di bawah robot akan terlihat salah. Keputusan fase 1 yang diusulkan: **untuk mech, jangan spawn wreck jet** (cukup explosion + spark yang sudah ada; unit pengganti yang langsung turun dari langit tetap terbaca jelas). Fase 2 yang direkomendasikan menyusul: wreck mech yang jatuh berputar memakai `MechTrooperModel` pose `fly` dengan spin pitch/roll yang sudah ada di struct wreck (perlu flag karakter di `WreckState` dan penyesuaian snapshot/codec wreck), supaya unit lama terlihat jatuh terpisah dari pengganti.

## 3. Langkah implementasi

### Langkah 1 — Plumbing karakter ke `EjectionSequence` (tanpa perubahan visual)

- `src/entities/EjectionSequence.ts`: tambah field `character: CharacterId = 'pilot'`, terima `opts.character` di `start()` dan `importState()`, ikutkan di `exportState()`. Tambah `getCharacter()`.
- `src/sim/Simulation.ts`: kelima pemanggilan `ejection.start(...)` meneruskan `{ character: p.character, ...optsExisting }` (baris 1020, 1078, 1132, 1217, 1250).
- `src/sim/Snapshot.ts`: tipe `ejection` di snapshot dapat field opsional `character`. **Investigation point**: periksa encoding ejection di `src/net/codec.ts`. Bila ejection diencode field-per-field di tuple player, tambah satu field dan naikkan `PROTOCOL_VERSION`. Bila ternyata `character` player sudah terkirim lebih dulu dan urutan import di client (`Snapshot.ts:111`, `p.ejection.importState` dipanggil setelah `p.character` di-set), cukup terima field opsional dengan fallback ke karakter player yang sudah ada dan tidak perlu bump versi.
- Verifikasi: sim dan snapshot tests hijau, network smoke test hijau, tidak ada perubahan visual (branch masih pilot untuk semua).

### Langkah 2 — Pose blending dan override flame di `MechTrooperModel`

- `src/sprites/MechTrooperModel.ts`: 
  - `MechDrawParams` tambah `poseBlend?: { to: MechPose; t: number }` dan `flames?: { hand?: number; foot?: number; back?: number }`.
  - Di `render()`, hitung `def` efektif: bila `poseBlend`, lerp tiap field `PoseDef` antara `MECH_POSES[pose]` dan `MECH_POSES[to]` dengan `smoothstep01(clamp(t))`; kalikan `hand/foot/back` dengan multiplier `flames` (clamp 0–1.2) sebelum dipakai. Tanpa parameter baru, hasil byte-identical dengan sekarang.
- Verifikasi: render `/mech` (semua pose lama) dan CharacterSelect tidak berubah; test baru untuk lerp (t=0 identik pose asal, t=1 identik pose tujuan).

### Langkah 3 — Branch trajectory mech di `EjectionSequence`

- Di `evaluateAt`, cabang awal: bila `character === 'mech-trooper'`, jalankan `evaluateMechAt(t)` baru, selain itu jalur pilot lama tidak disentuh.
- `evaluateMechAt` menyimpan state tambahan khusus mech: `mechPose`, `mechPoseTo`, `mechBlendT`, `mechFlames {hand, foot, back}`, `mechPitch`, `mechRoll`. Semua diturunkan murni dari `t` (tidak ada akumulasi state), menjaga invariant network replay.
  - 0–0.9s: unit pengganti muncul di langit di atas titik crash (posisi awal `computeMechLocal`), pose `hover` penuh sejak t=0, back+foot flames penuh; `mechRoll` dari sway descent. Tidak ada tumble dan tidak ada sputter (unit baru utuh; yang tumble adalah wreck unit lama di `WreckSystem`).
  - 0.9–3.6s: hover descent berlanjut, sway meredam ke 0; foot flames berdenyut mengatur turun, hand flames mati, back flames cruise rendah.
  - 3.6–5.0s: tiba di titik hover (anchor `f5/u5`); pose blend `hover` → `fly` selama jendela ini, back+foot flames naik ke penuh; posisi beralih dari descent path ke departure path tanpa lompatan.
  - 5.0–8.0s: pose `fly`, pitch ekstra 0, flames cruise lalu burst departure; posisi melanjutkan Hermite yang sama persis seperti rescue jet (55 → 75 → 105 → 220).
- `getFocusPosition()`: branch mech selalu mengembalikan posisi mech.
- `getJetPosition()/getJetSpeed()`: branch mech mengembalikan posisi dan speed mech (setelah 3.6s dari recovery path; sebelum itu dari descent path).
- Verifikasi: kontinuitas posisi dan slope vertikal di t=5.0 (tidak ada lompatan descent → departure), `update()` selesai di `finalSpeed = 220`, branch pilot tidak berubah (test lama hijau).

### Langkah 4 — Render branch mech di `collectRenderables`

- Di `EjectionSequence`, tambah `mechModel: MechTrooperModel | null` lazy-init di `ensureRenderers()` (guard `document` sama seperti renderer lain).
- Cabang `character === 'mech-trooper'`:
  - Render unit pengganti memakai `MechTrooperModel.render` dengan pose/blend/flames/pitch/roll dari Langkah 3 (`hover` saat descent, blend ke `fly` saat conversion), `relativeYaw` sama, scale `proj.scale × 1.04 × 1.5`. Unit pengganti adalah satu-satunya aktor mech di sequence ini.
  - Tidak menggambar rescue jet, canopy, pilot, maupun parasut. Unit lama yang hancur tidak digambar di sini (itu tugas wreck, lihat Langkah 6).
  - Shadow tanah: pakai ulang blob dither pilot dengan radius disesuaikan ukuran mech.
  - Occlusion check (`isOccluded`, tolerance 16/20) dipakai ulang apa adanya.
- RenderPipeline tidak berubah: ia sudah memanggil `collectRenderables` ejection untuk player lokal dan remote; branch ada di dalam kelas.
- Verifikasi visual: screenshot `/mech` tidak terdampak; screenshot in-game lewat debug `forceEjection` dengan karakter mech di t≈0.5s (pengganti masuk dari langit), 2.0s (hover descent), 4.3s (conversion ke fly), 7.5s (departure), dibandingkan dengan pilot di sudut yang sama.

### Langkah 5 — Snapshot/codec untuk karakter eject

- Selesaikan investigation point di Langkah 1.
- Bila codec perlu field baru: tambah encoding karakter eject di tuple player, naikkan `PROTOCOL_VERSION` di `src/net/codec.ts`, perbarui test codec (`src/net/net.test.ts` snapshot lossless + deaths/respawn) dan network smoke test (`src/core/online.smoke.test.ts`).
- Bila cukup membaca karakter dari field player yang sudah ada: pastikan urutan `importState` di client meng-set `p.character` sebelum `p.ejection.importState`, dan tetap terima `character` opsional di state eject agar host lama/tamu tidak crash.

### Langkah 6 — HUD, audio, wreck

- **HUD** (`src/components/HudOverlay.tsx`, `src/view/Presenter.ts`): `PHASE_MESSAGES` mendapat varian mech; Presenter meneruskan karakter lokal ke HUD data (mengikuti jalur `ejectionPhase` yang sudah ada di `Presenter.ts:866,922,983`). Fase internal tetap nama lama (`parachute`, `boarding`, …) supaya tidak menyentuh kamera/audio/tests; hanya teks yang bercabang.
- **Audio** (`Presenter.ts:401-437`): tidak ada perubahan wajib. Loop rescue dipakai untuk launch burn ke depan (posisi = unit pengganti). Selama hover descent loop dimatikan khusus branch mech (`setRescueJet(null)` sebelum conversion) karena unit masih jauh di atas.
- **Wreck unit lama** (`src/sim/Simulation.ts` tiga titik spawn): bila `p.character === 'mech-trooper'`, fase 1 lewati `wrecks.spawn` untuk player (jangan wreck jet). Fase 2 yang direkomendasikan: wreck mech tumbling di `WreckSystem` (flag karakter di `WreckState`, render via `MechTrooperModel` pose `fly`, spin pitch/roll yang sudah ada di struct wreck) supaya unit lama terlihat jatuh terpisah sementara pengganti turun dari langit.

### Langkah 7 — Test dan verifikasi akhir

Unit/integration test baru (mengikuti pola test eject yang sudah ada):

- `src/core/game.test.ts` (atau file test eject terpisah): 
  - kontinuitas posisi mech di batas fase (0.9, 3.6, 5.0, 5.7, 6.3) dalam toleransi kecil,
  - `update` sampai selesai menghasilkan `finalSpeed 220`, `finalPitch 0`, `finalYaw` = yaw start,
  - `exportState → importState` round-trip mempertahankan karakter dan posisi render yang sama,
  - branch pilot tidak berubah (test lama tetap hijau tanpa modifikasi ekspektasi).
- Test pose blend di `src/sprites/mechTrooper.test.ts`: t=0 dan t=1 identik pose asal/tujuan.
- Visual checklist manual (screenshot, bukan hanya klaim): pilot vs mech di t=0.5 (pengganti masuk dari langit)/2.0 (hover descent)/4.3 (conversion)/7.5 (departure) dari kamera chase dan overhead; CharacterSelect dan `/mech` tidak berubah; coop `totalDuration 3.0` dengan mech; retry run dengan mech; remote mech eject terlihat benar di client (host me-start, client import).

## 4. Risiko dan hal yang perlu diputuskan

1.  **Pop di handoff**: eject mech berakhir di pose `fly` pitch 0 speed 220, lalu sim langsung me-render player hidup juga sebagai `fly`. Pop hanya mungkin dari selisih scale (eject memakai faktor chase 1.04, in-game overhead memakai 0.96). Mitigation: samakan faktor lewat parameter `cameraMode` bila screenshot overhead menunjukkan lompatan ukuran.
2.  **Tidak ada pilot maupun craft penjemput** (keputusan desain, bukan kekurangan): unit lama dibuang, unit pengganti turun dari langit. Konsekuensinya spawn pengganti harus terbaca sebagai "datang dari langit", bukan pop-in: mitigation-nya spawn jauh di atas titik crash (di luar frame kamera cinematic khas) dengan descent cepat di awal, sehingga ia masuk frame dari atas secara natural. Perlu dicek via screenshot t=0–0.5s dari kamera chase; bila masih terlihat pop, turunkan kecepatan masuk atau naikkan `u` spawn.
3.  **Wreck unit lama**: fase 1 melewatkan wreck untuk mech (hanya ledakan unit lama + pengganti turun). Fase 2 menambahkan wreck mech tumbling supaya unit lama terlihat jatuh terpisah (lihat Langkah 6); tanpa itu, momen ledakan ke pengganti turun masih terbaca karena explosion event yang sudah ada.
4.  **Codec**: satu-satunya risiko kompatibilitas network. Diselesaikan di Langkah 1/5 sebelum branch visual apa pun dirilis, supaya tidak ada state setengah jalan di antara host dan client.
