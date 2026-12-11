# Plan: Wingman Drone Orbit Dinamis + Deteksi Kapal Musuh Terdekat

Status: **sudah diimplementasikan** (semua musuh hidup jadi kandidat target, termasuk boss). Verifikasi: `src/sim/wingmanDrone.test.ts` hijau, `npm run build` lolos. Catatan: snapshot jaringan ikut berubah, `PROTOCOL_VERSION` di `src/net/codec.ts` naik 4 → 5 (field wingmen ditambahkan di akhir tuple player), lalu 5 → 6 saat karakter Mech Trooper ditambahkan.
Buff terkait: `wingman_drone` di `src/core/RoguelikeManager.ts:189` (maks. 2 drone per player).

## 1. Kondisi sekarang (audit)

| Aspek | Sekarang | File |
|---|---|---|
| Posisi drone | Formasi tetap: kiri/kanan player (±21 samping, 6 belakang, `z+6`) + bob `sin(time*4)`. Murni turunan dari `position + yaw` player saat render — **tidak ada state di sim**. | `src/entities/WingmanRenderer.ts:20-24` |
| Orientasi badan | Selalu mengikuti `yaw` player. | `WingmanRenderer.ts:25-29` |
| Target tembakan | Musuh hidup **terdekat dari player** (bukan dari drone), maks. 560 unit. | `src/sim/Simulation.ts:705-715` |
| Muzzle | Titik formasi tetap (wingman kiri), tanpa bob — bisa meleset dari drone yang digambar. | `Simulation.ts:684-688` |
| Damage | `8 * wingmanCount` sekaligus dari satu tembakan/`wingmanShot` tiap 1.2s. | `Simulation.ts:720,727` |
| Intercept misil | Dari muzzle formasi yang sama, tiap 2.4s, radius 420 dari player. | `Simulation.ts:692-695` |
| State per player | Hanya `wingmanShotTimer` + `wingmanInterceptTimer`. | `src/sim/PlayerSim.ts:51-52` |
| Coop/remote | Renderer remote juga diturunkan dari posisi+yaw pesawatnya; tidak ada data drone di snapshot. | `src/rendering/RenderPipeline.ts:219-229`, `src/sim/Snapshot.ts:13-29` |

Kesimpulan: untuk orbit + deteksi + rotasi menghadap target yang **sinkron host/klien dan deterministik**, posisi drone harus naik dari renderer menjadi state sim milik `Simulation`.

## 2. Desain target

### 2.1 State drone (baru, di sim)

Baru: `src/sim/WingmanDrone.ts`

```ts
export interface WingmanDroneState {
  position: Vector3;      // posisi sim otoritatif (bukan turunan renderer)
  yaw: number;            // arah badan drone ter-smooth
  pitch: number;          // 0 saat idle, ke target saat engage
  orbitAngle: number;     // sudut orbit RELATIF terhadap yaw player
  orbitRadius: number;    // per drone: 26 / 34 (drone ke-2 lebih luar)
  orbitSpeed: number;     // rad/s, drone ke-2 berlawanan arah / fase beda
  targetId: EntityId;     // -1 = tidak ada target
  retargetTimer: number;  // scan ulang tiap 0.25s, bukan tiap frame
  shotTimer: number;
  interceptTimer: number;
}
```

Player: `wingmen: WingmanDroneState[]` di `PlayerSim` (timer lama per-player dihapus/dipindah ke sini).

### 2.2 Gerak orbit (idle)

- `orbitAngle += orbitSpeed * dt` terus-menerus (selalu berputar, tidak berhenti saat player diam).
- Posisi target orbit dalam frame lokal player (konvensi game: forward = `(sin yaw, cos yaw)`, right = `(cos yaw, -sin yaw)` — sama seperti `LockOn.ts:28-30` dan `WingmanRenderer.ts:20-29`):

```ts
desired = playerPos
  + right * (sin(orbitAngle) * orbitRadius)
  + forward * (cos(orbitAngle) * orbitRadius)
  + z: playerPos.z + 6 + sin(simTime * 3 + index * π) * 2
```

- Posisi asli mengejar `desired` dengan `expLerpVec3(pos, desired, 8, dt)` (util sudah ada di `MathUtils.ts:66`) supaya tidak teleport/kaku saat player manuver.
- Clamp: `z` tidak lebih rendah dari `terrain.getGroundHeightAt(x, y) + 4` (terrain query tersedia di sim, `Simulation.ts:23,249`). Jika jarak ke `desired` > 120 (player boost/teleport), snap lerp dipercepat, jangan dibiarkan tertinggal permanen.
- Drone ke-2: fase awal `orbitAngle + π`, `orbitSpeed` berlawanan arah, radius lebih besar — supaya tidak pernah tabrakan/overlap.

### 2.3 Deteksi "kapal musuh terdekat"

Fungsi murni baru (echo `findLockCandidate` di `LockOn.ts`): `findNearestEnemy(dronePos, enemies, { maxRange })` → musuh hidup terdekat **dari drone**, termasuk boss Carrier (kapal induk, `bossId === 'carrier'`).

Prioritas target per drone:

1. Misil musuh masuk → mode intercept (perilaku lama, dipindah per-drone).
2. Target lock-on player sendiri bila masih hidup & dalam jangkauan drone (focus fire, terasa kooperatif).
3. Musuh terdekat dari drone dalam `DETECT_RANGE = 700`.
4. Tidak ada → orbit idle.

Anti-flicker (penting):

- Pertahankan target sekarang selama hidup & jarak < `DETECT_RANGE * 1.25` (hysteresis); ganti hanya bila target baru ≥20% lebih dekat.
- Target mati/hancur → langsung scan ulang di tick berikutnya.
- Boss ber-shield (Carrier saat escort drone hidup) tetap boleh ditembak—damage sudah ditolak `isBossShielded()` di `Simulation.ts:721`—tapi drone tetap menghadapinya.

### 2.4 Rotasi menghadap target ("berotasi")

Dua lapis rotasi, dua-duanya di sim pakai `expLerpAngle` (`MathUtils.ts:37`):

- **Rotasi posisi orbit saat engage:** `orbitAngle` tidak lagi bebas — di-blend ke bearing player→target (`atan2(dx, dy) - playerYaw`, dibungkus `wrapAngle`) ditambah offset fase per drone (drone 1 di sektor target, drone 2 di sektor berlawanan). Hasilnya drone tetap mengelilingi player, tapi menyelaraskan diri ke arah kapal musuh terdekat. Orbit bebas melambat (×0.25) saat engage, bukan berhenti total.
- **Rotasi badan drone:** saat engage, `yaw → atan2(dx, dy)`, `pitch → atan2(dz, jarakHorizontal)` ke target (speed ~7/s). Saat idle, badan menghadap arah tangensial orbit (arah gerak), bukan arah player — ini yang bikin terlihat berputar dinamis.
- Roll/bank visual turunan dari laju perubahan yaw (renderer saja, opsional fase 4).

### 2.5 Menembak

- Per drone: `shotTimer` sendiri, tembak bila target ≤ `WEAPON_RANGE = 560` dari **drone**, cooldown 1.2s, damage **8 per drone** (mengoreksi lump-sum `8 * count` sekarang; total DPS sama).
- Event `wingmanShot.from` = **posisi drone di sim** (bukan titik formasi) — menghapus mismatch renderer↔sim yang sekarang.
- Intercept misil: drone terdekat ke misil yang bertugas, cooldown 2.4s (tetap).

## 3. Perubahan per file

| File | Perubahan |
|---|---|
| `src/sim/WingmanDrone.ts` *(baru)* | Tipe state, konstanta tuning, `createWingmanStates()`, `desiredOrbitPosition()`, `findNearestEnemy()`, `stepWingmanDrone()` murni (posisi/orientasi/target) |
| `src/sim/PlayerSim.ts` | Tambah `wingmen: WingmanDroneState[]`; hapus `wingmanShotTimer`/`wingmanInterceptTimer` |
| `src/sim/Simulation.ts` | Tulis ulang `stepWingmen` (`:677-731`): sinkronkan jumlah drone dengan `progression.modifiers.wingmanCount` (spawn di posisi orbit, buang yang kelebihan), per drone jalankan deteksi→orbit→hadap→tembak/intercept. Tetap dihormati syarat lama: hanya saat `phase === 'alive'`, `mode.enemiesEnabled`, dan fase level `combat`/`boss` untuk tembakan (orbit tetap jalan di luar itu) |
| `src/entities/WingmanRenderer.ts` | Signature baru: terima `readonly WingmanDroneState[]` + pisahkan *posisi* (dari sim) vs *yaw/pitch model* (pitch dibatasi, mis. ×0.35, karena model voxel digambar dari proyeksi 3D). Bob dihapus dari posisi (sudah ada di sim); animasi rotor tetap pakai `time` visual |
| `src/rendering/RenderPipeline.ts` | `scene.wingmanCount: number` → `scene.localWingmen: readonly WingmanDroneState[]`; remote membaca `other.wingmen` (`:219`) |
| `src/view/Presenter.ts` | Isi scene dari `local.wingmen` (`:1041`) |
| `src/sim/Snapshot.ts` | `PlayerSnapshot.wingmen: WingmanDroneState[]` + export/import di `takeSnapshot`/`applyPlayerSnapshot`, agar coop & remote player sinkron |
| `src/core/RoguelikeManager.ts:192` | Deskripsi buff diperbarui, mis. *"Escort drone orbits you, engages the nearest enemy ship, 8 damage / 1.2s, intercepts missiles"* |
| `src/sim/SimEvents.ts` | Tidak berubah — `wingmanShot { from, to }` sudah cukup |

## 4. Tahapan implementasi

1. **Fase 1 — State + orbit idle (sim saja).** `WingmanDrone.ts` + `PlayerSim.wingmen` + `stepWingmen` versi orbit (belum menembak dari drone). Verifikasi: drone mengelilingi player yang diam maupun bermanuver, radius konstan.
2. **Fase 2 — Deteksi & rotasi.** `findNearestEnemy` + hysteresis + blend orbit ke bearing target + rotasi badan. Verifikasi: musuh masuk radius 700 → drone menghadap & menyelaraskan orbit; musuh mati → kembali orbit bebas.
3. **Fase 3 — Tembakan per drone + snapshot.** Ganti muzzle/damage per drone, intercept per drone, serialisasi snapshot, wiring renderer lokal+remote. Verifikasi: tracer keluar persis dari badan drone di layar; player remote terlihat punya drone yang sama.
4. **Fase 4 — Tuning/polish (opsional).** Bank/roll dari yaw-rate, kecepatan orbit adaptif saat boost player, garis bantu deteksi di debug panel.

## 5. Test

Baru `src/sim/wingmanDrone.test.ts` + update `simulation.test.ts:307-346` (test lama mengasumsikan muzzle formasi — diganti):

- Orbit: `|drone - player|` = `orbitRadius` ± toleransi setelah settling; `orbitAngle` maju terus selama 3 detik.
- Dua drone tidak pernah overlap (jarak antar-drone > 10 selalu).
- Deteksi: dari dua musuh, drone memilih yang terdekat **dari drone**; hysteresis menahan target meski musuh lain sedikit lebih dekat.
- Rotasi: yaw drone konvergen ke bearing target < 0.1 rad dalam ±1 detik; kembali tangensial saat target hilang.
- Tembak: `wingmanShot.from` ≈ posisi drone di sim; damage per drone = 8.
- Intercept misil dari posisi drone; snapshot round-trip menjaga posisi/target drone; apply snapshot lama (tanpa field `wingmen`) tidak crash → fallback bentuk formasi awal.

## 6. Kriteria selesai

- Drone terus berputar mengelilingi player dalam semua kondisi terbang (termasuk cockpit/chase).
- Kapal musuh terdekat (pesawat musuh maupun Carrier) terdeteksi ≤700, drone berotasi menyelaraskan diri & menghadapnya, menembak ≤560.
- Tidak ada drift antara posisi drone di sim dan yang digambar; sinkron di mode coop.
- `npm test` hijau, termasuk test wingman lama yang diperbarui.

## 7. Asumsi & pertanyaan terbuka

1. "Kapal musuh" diartikan **semua entitas musuh hidup** (pesawat + Carrier boss), bukan khusus kapal laut — di game ini tidak ada entitas ship selain Carrier. Bila maksudnya hanya Carrier, `findNearestEnemy` tinggal memfilter `isBoss`.
2. Radius orbit 26/34 dan kecepatan 0.6 rad/s adalah nilai awal tuning, bukan keputusan final.
3. Drone **tidak bisa dihancurkan** (sama seperti sekarang) — hanya escort visual/penyerang. Bila ingin drone bisa mati, itu fitur terpisah di luar plan ini.
