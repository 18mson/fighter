# Checklist: Fighter MP Ops Deck (home menu)

Legenda: [x] selesai dan sudah diuji di harness (Chromium headless) | [~] sebagian | [ ] belum

## Fase 0: Kalibrasi referensi
- [x] Stage tetap 1372×784, semua koordinat di ruang ini, di-scale "contain" ke viewport
- [x] Quad 4 sudut untuk 18 elemen (`layout.ts`, `DEFAULT_PANELS`)
- [x] Token warna (`TOKENS` di `layout.ts`)
- [x] Alat kalibrasi onion-skin: `F2` atau `?calibrate=1` (slider opacity, drag sudut, Alt+panah nudge, Copy JSON, Reset)
- [ ] Tuning quad oleh kamu dengan alat kalibrasi (posisi sekarang hasil pengukuran saya, belum dipasangkan mata ke mata; keypad, rooms, dan globe paling mungkin perlu digeser)

## Fase 1: Sistem PerspectivePanel
- [x] Homografi 4 titik → CSS `matrix3d` (`homography.ts`)
- [x] Unit test homografi (4 test lulus)
- [x] Hit-test tetap native: klik mouse di tengah tombol miring terbukti memicu handler
- [x] Panel di-render pada ukuran native lalu di-warp

## Fase 2: Scene background
- [x] Langit sunset + awan piksel, laut dengan glint animasi dan kolom matahari
- [x] Dek carrier dengan garis (kuning, merah, putih), struktur pulau di kanan
- [x] 4 jet di barisan belakang (prosedural, dua menghadap kanan, dua menghadap kiri)
- [x] 12 kru dek bergerak (bob, sway, lambaian)
- [x] Parallax halus mengikuti mouse (hanya lapisan jauh; furnitur dan panel tetap terpaku)
- [x] Render low-res (1 px = 2 unit stage) + upscale nearest-neighbor, layer di-cache, 30 FPS
- [~] Jet memakai sprite poligon, belum sedetail referensi (livery, rudal, kokpit)
- [ ] Jet memakai ulang sprite-stack M1 dari game (saat ini terpisah supaya menu mandiri)

## Fase 3: Furnitur / konsol
- [x] Kabinet kiri + monitor CRT, meja tengah miring, pedestal globe, pedestal kanan, kaki hologram
- [x] Dibuat prosedural (B), bukan crop dari gambar: gambar referensi sudah memuat UI yang "terpanggang", jadi crop bersih tidak mungkin tanpa inpainting dan hak pakai aset AI belum jelas
- [~] Detail tekstur dan baut masih lebih sederhana dari referensi

## Fase 4: Hologram panel statis
- [x] Title, Host Match, Match Settings, Find Rooms, label-label, border cyan glow, fill teal, scanline, flicker
- [x] Teks salah di gambar dikoreksi: "Find Seems" → "Find Rooms", "Pilot:Profile" → "Pilot Profile"
- [~] Font memakai stack `VT323, Silkscreen, Press Start 2P, monospace`; font piksel belum dibundel, jadi tampilan bergantung font sistem

## Fase 5: Interaktivitas
- [x] Join with Code: keypad klik + keyboard fisik, display 6 slot, validasi (min 4 karakter), Enter/Join
- [x] Match Settings: toggle Team Mode, dial End Condition, slider Limit Value, deskripsi dinamis
- [x] Rules dikirim ke `handlers.host('pvp', name, rules)` (diuji: teams, limit, killLimit, timeLimitSeconds)
- [x] Find Rooms: loading, kosong, error, lobby mati, daftar + tombol Join, Refresh, auto-refresh 5 detik
- [x] Profile: nama pilot tersimpan (localStorage), avatar piksel, klik ganti warna seragam
- [x] Hover, pressed, dan focus-visible; navigasi Tab
- [x] Suara klik (WebAudio kecil)
- [x] Transisi keluar: zoom + fade 380 ms (dilewati bila prefers-reduced-motion)
- [ ] Opsi "Score Limit": tampil tapi dinonaktifkan karena `PvpRules` belum punya mode skor (perlu perubahan sim)
- [ ] Navigasi gamepad
- [ ] State menu di Zustand (saat ini state lokal di dalam `showOnlineMenu`, cukup untuk satu layar)

## Fase 6: Globe hologram
- [x] Globe dot-matrix berputar, benua prosedural, scanline sweep
- [x] Ping per room dari daftar lobby (posisi deterministik dari kode room)
- [ ] Ping saat diklik/hover room menyorot titik di globe

## Fase 7: Polish ke ~90%
- [x] Vignette + scanline + tint sunset menutup seluruh viewport
- [x] Ambient: lampu konsol berkedip, cincin pedestal berdenyut, bloom di bawah globe
- [x] Layout diuji di 1372×784, 1920×1080, 2400×900 (ultra-wide), 844×390 (HP landscape)
- [~] HP portrait: hanya muncul pesan "Rotate to landscape" (belum ada layout khusus)
- [ ] Perbandingan visual akhir dengan onion-skin dan koreksi warna/ukuran oleh kamu
- [ ] Transisi "kamera turun ke dek" yang menyambung ke M3 (sekarang zoom + fade sederhana)

## Perubahan di luar menu (perlu kamu tahu)
- [x] Kode room diganti dari 5 karakter alfanumerik ke **6 digit angka** (`PeerRoom.ts`) supaya keypad bisa memasukkan semua kode; test `peer.test.ts` disesuaikan. Keyboard fisik masih menerima huruf, jadi kode lama 5 huruf tetap bisa dipakai.
- [x] API publik `OnlineMenu.ts` tidak berubah (`showOnlineMenu`, `createBanner`, `OnlineMenuHandlers`), jadi `main.ts` tidak perlu diubah.

## Verifikasi yang belum bisa saya lakukan
- [ ] Jalankan di proyek utuh: `src.zip` tidak berisi `package.json`, `index.html`, atau dependensi (peerjs, supabase), jadi menu diuji di harness terpisah. Jalankan `npm test` dan `npm run dev` di proyekmu.
- [ ] Salin `public/menu/reference.jpg` (hanya dipakai alat kalibrasi; aman dihapus di produksi)

## Putaran 2: perbaikan perspektif dan posisi (desktop)
- [x] Semua elemen yang menempel ke permukaan kini diturunkan dari **satu bidang bersama** (`geometry.ts`), dipakai oleh scene dan panel sekaligus, jadi tidak bisa lagi "melayang"
- [x] TV: layar sekarang di bidang muka CRT yang sama dengan bezel, duduk menjorok ke dalam (dinding dalam kiri dan lantai tampak), sudut membulat, kilau kaca, dan vignette tepi; TV berdiri di atas tutup kabinet
- [x] Tombol Enter / Join dan keypad dipetakan di bidang meja: garis bawah dan sisi kirinya sejajar tepi meja (diuji: titik hilang tepi keypad sama dengan tepi meja)
- [x] Tombol Training Deck: tutup pedestal dan muka depan berbagi tepi yang sama, plat tombol berada di bidang tutup, sisi kanan yang salah dihapus
- [x] Pedestal globe berdiri di bidang meja (bukan elips lepas), globe melayang tepat di atasnya
- [x] Layar kode diletakkan di muka tegak rumah display di atas meja, label "Join with Code" mengikuti kemiringannya
- [x] Test geometri (5 test) dan klik mouse asli di tengah tombol miring tetap memicu handler
- [ ] Rumah display, kabinet, dan pedestal masih kotak sederhana; tekstur dan detail belum
- [ ] Kotak "Find Rooms" masih kecil dan tumpang tindih dengan kaki globe (belum disentuh di putaran ini)
- Catatan: kunci simpanan kalibrasi dinaikkan ke `fm-layout-v2`, jadi hasil kalibrasi lama (kalau ada) tidak terpakai.
