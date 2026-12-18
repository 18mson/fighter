# AGENTS.md — Panduan Kerja AI (Mode Hemat Konteks)

Dokumen ini membatasi ruang baca AI agar *context window* tetap kecil (< 28K token untuk model lokal MLX seperti MiMo-9B) dan respons tetap cepat.

## 1. Aturan Wajib (Token Budget)
- **DILARANG** melakukan *scan* seluruh folder `src/` atau membaca banyak file sekaligus tanpa diminta secara eksplisit.
- **DILARANG** membaca file/folder berikut:
  - `node_modules/`, `dist/`, `build/`, `.git/`, `__MACOSX/`
  - `package-lock.json`, `*.lock`, `.DS_Store`, `._*`
  - File `*.test.ts` kecuali user secara eksplisit meminta perbaikan/pembuatan unit test.
- **Wajib Selektif:** Fokus hanya pada **1–2 file** yang relevan dengan tugas. Gunakan pencarian teks terarah (*grep/search*) sebelum membuka file.
- **File Besar (> 30KB):** Jangan baca seluruh isi file sekaligus jika tidak perlu. Baca hanya bagian fungsi/rentang baris yang relevan pada file-file berikut:
  - `src/sim/Simulation.ts` (~67KB)
  - `src/core/game.test.ts` (~52KB)
  - `src/view/Presenter.ts` (~45KB)
  - `src/entities/EnemyManager.ts` (~41KB)
  - `src/components/OnlineMenu.tsx` (~39KB)
  - `src/entities/MissileSystem.ts` (~39KB)
  - `src/components/HudOverlay.tsx` (~35KB)
  - `src/entities/EjectionSequence.ts` (~35KB)

## 1b. Alur Data Utama (*Cheat Sheet*)
- `InputManager` -> `Game.ts` (`handleFrozenState` / `update`) -> `Simulation.ts` (*pure simulation*, **tanpa** audio/UI) -> `SimEvent[]` -> `Presenter.ts` (`onSimStep` / `handleEvent` / `updateEvadeRing`) -> `SoundEngine`, `gameStore`, & `Renderer`.
- Seluruh pemicu audio (`SoundEngine`) berada di `src/view/Presenter.ts`, bukan di `Simulation.ts` atau `MissileSystem.ts`.
- Fungsi kunci cepat:
  - `Game.ts`: `handleFrozenState()`, `update()`, `destroy()`
  - `Simulation.ts`: `step()`, `damagePlayer()`, `playerDamageMult()`, `chainMissileExplosion()`
  - `Presenter.ts`: `onSimStep()`, `handleEvent()`, `updateEvadeRing()`, `silenceAudio()`, `destroy()`
  - `SoundEngine.ts`: `unlock()`, `update()`, `setPaused()`, `dispose()`, `syncMissileWarning()`, `stopMissileWarning()`

## 2. Peta Arsitektur `src/` (Navigasi Cepat)
Gunakan peta ini untuk langsung menuju file yang tepat tanpa menjelajah folder:

- **Entry & UI React (`src/components/`, `src/store/`)**
  - Entry: `src/App.tsx`, `src/main.tsx`, `src/types.ts`, `src/style.css`
  - State: `gameStore.ts`, `characterStore.ts`, `practiceStore.ts`, `appStore.ts`
  - UI Overlay: `HudOverlay.tsx`, `src/components/hud/HudModals.tsx`, `BuffModal.tsx`, `CharacterSelect.tsx`, `OnlineMenu.tsx`, `src/components/menu/MenuPrimitives.tsx`, `src/components/menu/MobileMenuLayout.tsx`, `GameOverModal.tsx`, `MobileControls.tsx`, `ControlsPanel.tsx`
- **Core Game Loop & Input (`src/core/`)**
  - Loop & Config: `Game.ts`, `GameLoop.ts`, `GameConfig.ts`, `RoguelikeManager.ts`, `BuffCatalog.ts` (katalog statis buff & sinergi), `PracticeDirector.ts`
  - Input: `InputManager.ts`, `LocalInputSource.ts`, `GamepadSource.ts`, `KeyBindings.ts`
- **Simulasi & Logika Gameplay (`src/sim/`)**
  - Inti: `Simulation.ts`, `GameMode.ts` (aturan mode & `missileDamage`/`cannonDamage`), `CombatMath.ts` (multiplier & chain-target math), `EmpSystem.ts`, `LockOnSystem.ts`, `PlayerSim.ts`, `LevelDirector.ts`, `WingmanDrone.ts`, `MechArms.ts`, `LockOn.ts`, `HealthRegen.ts`
  - Boss & Level: `src/sim/boss/BossController.ts`, `BossDefs.ts`, `src/sim/levels/LevelDefs.ts`, `MissionTypes.ts`
  - Musuh: `src/sim/enemies/EnemyKinds.ts`, `EnemyAffixes.ts`, `LaserSystem.ts`
- **Entitas & Fisika (`src/entities/`)**
  - Pesawat/Mech/Rig: `Aircraft.ts`, `AircraftPhysics.ts`, `IronManRig.ts`, `IronManKinematics.ts`, `MechPlayerRenderer.ts`, `WingmanRenderer.ts`
  - Senjata/Efek Entitas: `MissileSystem.ts`, `ThreatDetector.ts` (TTI & *incoming evade ring*), `ProjectileSystem.ts`, `EnemyManager.ts`, `WreckSystem.ts`, `EjectionSequence.ts`
- **Rendering, Camera & View (`src/rendering/`, `src/engine/`, `src/view/`, `src/camera/`)**
  - Engine Canvas/Pixel: `CanvasRenderer.ts`, `PixelBuffer.ts`, `Projection.ts`, `DepthSorter.ts`, `SpriteStack.ts`
  - Pipeline & Raycaster: `RenderPipeline.ts`, `TerrainRaycaster.ts`, `AtmosphereRenderer.ts`, `LightingConfig.ts`, `Palette.ts`, `Dither.ts`
  - View & Camera: `Presenter.ts`, `AudioDirector.ts` (routing `SimEvent` ke `SoundEngine`), `HudSync.ts` (sinkronisasi state HUD & debug ke `gameStore`), `EnemyView.ts`, `TimeDilation.ts`, `CameraController.ts`, `ChaseCamera.ts`, `CockpitCamera.ts`, `MechCockpitCamera.ts`, `BossCinematicCamera.ts`, `HeadTracker.ts`
- **World, Sprites & VFX (`src/world/`, `src/sprites/`, `src/effects/`)**
  - Dunia/Awan: `World.ts`, `IslandGenerator.ts`, `TerrainAtlas.ts`, `CloudGenerator.ts`, `CloudVoxels.ts`, `CloudRaster.ts`, `CloudCarve.ts`
  - Sprite Voxel: `VoxelKit.ts`, `AircraftSprite.ts`, `CarrierModel.ts`, `EnemyModels.ts`, `IronManSprite.ts`, `MechTrooperModel.ts`, `MechTrooperSprite.ts`
  - Partikel: `ParticleSystem.ts`
- **UI Kanvas & Cockpit (`src/ui/`)**
  - `HUD.ts`, `MobileControls.ts`, `OnlineMenu.ts`, `SettingsPanel.ts`, `DebugPanel.ts`
  - Cockpit: `src/ui/cockpit/CockpitRenderer.ts`, `src/ui/cockpit/CockpitShell.ts`, `MechCockpitRenderer.ts`
  - Menu Scene: `src/ui/menu/scene.ts`, `globe.ts`, `layout.ts`, `useMenuGamepadNav.ts`
- **Audio (`src/audio/`)**
  - `SoundEngine.ts`, `SfxSynth.ts` (sintesis one-shot SFX)
- **Multiplayer / Networking (`src/net/`)**
  - `HostSession.ts`, `ClientSession.ts`, `OnlineHostDriver.ts`, `OnlineClientDriver.ts`, `PeerRoom.ts`, `codec.ts`, `interpolate.ts`
  - Lobby: `src/net/lobby/SupabaseLobby.ts`, `InMemoryLobby.ts`, `HostLobbyLink.ts`

## 3. Alur Kerja Edit yang Diharapkan
1. Pahami permintaan user -> identifikasi **1–2 file target** dari peta di atas.
2. Jika file target berukuran besar, tanyakan atau cari nama fungsi spesifiknya dulu—jangan membaca seluruh file.
3. Lakukan perubahan minimal yang langsung menyelesaikan masalah (jangan memodifikasi file lain yang tidak diminta).
4. Setelah selesai, berikan ringkasan singkat (3–5 baris) tentang file dan baris yang diubah.