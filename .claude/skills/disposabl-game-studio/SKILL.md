---
name: disposabl-game-studio
description: Native GPU Game Studio — builds console-grade 3D/2.5D/2D games on Exact's native GPU engine (Metal/Vulkan/WebGPU) with Rapier 3D physics, 5-channel PBR assets, HDR IBL lighting, water/volumetric shafts, custom WGSL render hooks, full-screen split touch input, and 6 physics invariants.
---

# Disposabl Game Studio — Native GPU, Rapier 3D Physics & AAA Craft

Every game uses Exact's native GPU engine (`exact-game` + `exact-game-physics`) compiling to Metal, Vulkan, and WebGPU. Never build a game as an SVG/DOM or Canvas 2D web app, and never name the engine, physics library, renderer, or graphics API in player-facing text (title screens, menus, OG cards, store listings, or launch posts).

## 1. Mandatory Manifest, Orientation & Full-Bleed Edge-to-Edge Setup

- **`apps/apps/app.json`:**
  ```json
  {
    "display": "fullscreen",
    "orientation": "landscape",
    "game": {
      "assets": true,
      "audio": true,
      "render": {
        "crate": "my-game-render",
        "hooks": "MyHooks",
        "shaders": "shaders::SHADERS",
        "workers": false
      }
    }
  }
  ```
  Use `"orientation": "landscape"` for side-scrollers, 3D platformers, racers, shooters, and strategy games; `"portrait"` only for vertical-first genres. Remove `"render"` only if no custom WGSL hooks are used.
- **`apps/apps/logic/Cargo.toml`:** `workspace = "../.shells"`, depending on `exact-game`, `exact-game-physics.workspace = true`, and `serde`. (`logic/` must never depend on the `render/` crate.)
- **Full-bleed canvas & quiet HUD (`apps/apps/app.contract`):**
  - Set `viewport-fit="cover"` on the root (and `-exact-safe-area="none"` on the game route and canvas) with `<canvas surface=world(...) position="absolute" inset=0 width="100%" height="100%">` so the 3D world fills 100% of every screen edge-to-edge with zero letterboxing or blue/black strips.
  - Apply safe-area insets (`var(--exact-safe-area-inset-*)` + `148px` trailing top-right clearance on unfolded wide foldables) strictly to interactive HUD controls. Set `pointer-events="none"` on every non-interactive HUD wrapper so overlays never swallow canvas touches.
  - **HUD & Title Budget (`disposabl-taste-brand` §0):** Title screen shows only the game title over the live 3D world + `Play` (+ `Continue` if a save exists), with settings/pass behind one `⋯` button (no upsell on the title screen). In-game HUD has `≤ 3` elements and `≤ 6` words. Pause menu has `≤ 5` items.

## 2. Mandatory Rapier 3D Physics (`exact-game-physics`)

All collisions, ground detection, slopes, moving platforms, and combat use `exact-game-physics` — zero hand-rolled AABB checks:

- Static world geometry uses `Collider::of(&mesh)` or `Shape::heightfield(...)` with `SOLID_MASK`.
- Player locomotion uses `CapsuleController` with snap-to-ground, step-climb, coyote time (`0.11s`), jump buffering (`0.12s`), variable jump cut, and hit-stop/screen-shake juice.
- Enemy and hazard separation separates stomp hurtboxes (`vy < 0` and player feet above enemy waist) from side/body contact damage (`ENEMY_MASK`), with clean knockback and brief invulnerability frames.
- Follow `logic/` determinism lints: use `exact_game::math::*` (not `f32::sin/cos`), `w.rand`/`w.rng` (not ambient rand), and deterministic entity iteration.

## 3. Console-Grade 3D Visuals: 5-Channel PBR, HDR IBL, Terrain, Water & VFX

Never ship flat untextured primitive spheres/boxes on bare planes.

### A. Asset & Material Rules (Compiler-Verified Engine Traps)
1. **Rich geometry:** Author baked `art/*.glb` models or multi-mesh, multi-material, UV-mapped, vertex-colored `World::generated_model("name.model", Model { .. })` with beveled silhouettes and expressive landmarks. Match terrain visuals 1:1 with Rapier via `Shape::heightfield(rows, cols, heights, scale) -> (MeshData, Shape)`.
2. **5-Channel PBR textures (flat stem namespace):** `exact-game-bake` strips subdirectories into flat `"<stem>.tex"` names — keep every PNG stem unique across folders and list every standalone `.tex` in `Game::ASSETS`:
   - `art/textures/<mat>_albedo.png` → sRGB albedo (`"<mat>_albedo.tex"`)
   - `art/textures/<mat>_emissive.png` → sRGB glow (`"<mat>_emissive.tex"`)
   - `art/data/<mat>_normal.png` → linear tangent-space normal (`"<mat>_normal.tex"`)
   - `art/data/<mat>_mr.png` → linear packed **G = roughness, B = metallic, A = clearcoat mask** (`"<mat>_mr.tex"`, `clearcoat_mask_from_alpha: true`)
   - `art/data/<mat>_ao.png` → linear ambient occlusion (`"<mat>_ao.tex"`)
   - `art/data/rgbm/sky_ibl.png` → linear HDR equirectangular IBL skybox (`"sky_ibl.tex"`)
3. **Avoid glossy chrome spheres:** `MaterialData::default()` sets `metallic: 1.0, roughness: 1.0` (glTF multiplier convention). On any matte material without a `metallic_roughness_texture`, **explicitly set `metallic: 0.0`**. Remember `Material::rgb` and light RGB arrays are **linear** (use `Material::hex` or `Material::srgb` for sRGB colors).
4. **Anti-noise surface craft:** Never paint repeating high-frequency dash/grid grass, striped water, or identical stamp clouds. Layer macro + micro seamless 256–512px textures, break tiling with per-vertex linear RGBA macro tinting (`MeshData.colors`) and varied `uv_transforms`, and compose varied soft cloud clusters blended by height fog.
5. **Articulated characters & winding:** Build stylized, chunky silhouettes with readable heads, eyes, and gear via `Rig::new().sides(12).bone(...).limb(...).spine(...)` (or baked `.glb`), attach rigid hats/scarves/weapons with `SocketFollow`, add 2-bone `Ik` limb grounding, drive `Animator` cross-fades with `"step"` footfall markers, and verify outward **CCW winding** (`(b - a).cross(c - a).dot(n) > 0`) before enabling `MeshOutline` (note: `MeshOutline` is refused on `AlphaMode::Mask`/`Blend` and `CustomMaterial`).

### B. Console Lighting, Water, Volumetric Shafts & Particles (Copy-Paste Reference)
```rust
// Explicit HDR IBL + ACES + Height Fog + Bloom + 3-Cascade 2048^2 CSM + High SSAO
// (Explicitly inserting Shadows & AmbientOcclusion preserves mobile shadows under Quality::Auto)
w.insert_resource(Environment {
    exposure: 1.05,
    tone_mapping: ToneMapping::Aces,
    fog: Some(Fog::new(0.011, 0.08)),
    bloom: Some(Bloom { threshold: 1.0, intensity: 0.14, radius: 1.5 }),
    ..Default::default()
});
w.insert_resource(EnvironmentMap {
    texture: "sky_ibl.tex".into(),
    intensity: 1.15,
    rgbm: 8.0, // f32 HDR range multiplier (0.0 = non-RGBM), NOT bool
    visible: true,
    rotation: 0.0,
});
w.insert_resource(Shadows {
    resolution: 2048, distance: 65.0, cascades: 3, softness: 1.5,
    filter: ShadowFilter::ReceiverPlane, cache_static: true, ..Default::default()
});
w.insert_resource(AmbientOcclusion { radius: 0.65, intensity: 0.9, quality: AoQuality::High });

// Key sun + cool sky fill + clustered local lights (up to 256)
w.spawn_named("sun", (
    Transform::at(28., 42., 24.).looking_at(Vec3::ZERO, Vec3::Y),
    DirectionalLight { color: [1.0, 0.92, 0.78], illuminance: 18_000., shadows: true },
));
w.spawn_named("sky_fill", (
    Transform::at(-24., 16., -20.).looking_at(Vec3::ZERO, Vec3::Y),
    DirectionalLight { color: [0.35, 0.52, 0.85], illuminance: 3_200., shadows: false },
));

// Built-in Ray-Plane Water + Waves + Caustics + 24-Step Volumetric Shafts
w.insert_resource(Water {
    height: -0.4, color: [0.02, 0.14, 0.18], clarity: 0.88,
    waves: Waves { amplitude: 0.03, wavelength: 2.4, speed: 0.7 },
    caustics: Some(Caustics { strength: 0.45, scale: 1.6 }),
    shafts: Some(Shafts { intensity: 0.65, length: 0.55 }),
});

// 65k-Particle WorldSpace Emitter + Soft Stretched Flipbooks
w.spawn_named("spark_fx", (
    Transform::default(),
    WorldSpace::default(),
    Emitter { rate: 0., lifetime: 0.45, speed: 4.5, spread: 1.2, gravity: Vec3::new(0., -9., 0.),
              size: [0.22, 0.04], additive: true, bound: [-40., -5., -40., 40., 30., 40.], ..Emitter::default() },
    ParticleLook { texture: "fx_sparks.tex".into(), atlas: [4, 2], fps: 0., stretch: 0.06, soft: 0.3 },
));
```
- **Custom WGSL Render Hooks (`game.render`):** Use `CustomMaterial` (paired `forward` + `shadow` pipelines with `exact-game-render:material` & `material_shadows` preludes) for wind-swaying foliage or triplanar cliffs, and `Hooks::post` (`Needs::HDR_POST | Needs::FINAL_DEPTH`) for subtle filmic grading or boost vignette before tonemapping.

## 4. Full-Screen Split Touch Input, Mode-Aware Hints & Honest Commerce

Never trap touch controls inside tiny corner hitboxes or show keyboard keys on touch devices:

```rust
fn actions() -> Actions {
    Actions::new()
        .stick("move", Stick::wasd().or_arrows().or_pad(Pad::Left).or_touch(Region::Left))
        .button("jump", &["Space", "GamepadSouth"])
        .button_touch("jump", Region::Right)
        .hold("dash", &["ShiftLeft", "GamepadEast"], 0.2)
}
```
- `Region::Left` anchors a floating 60pt stick at finger-down **anywhere** on the left half; `Region::Right` registers jumps **anywhere** on the right half. Read `input.pointer_events()` on `Region::Right` for swipe/hold dash or camera gestures.
- Switch HUD hints live from `exactViewport().pointer` (`"coarse"` = touch, `"fine"` = keyboard/mouse) and `getGamepads()`. Dismiss each onboarding hint only after the player actually completes that action.
- **Silent-first phone rule:** Stay silent until the first user gesture, and make grounding shadows, enemy telegraphs, hit flashes, and touch feedback fully legible with sound muted.
- **Honest pass & sharing:** Paid passes and Restore Purchases follow `disposabl-pricing-monetization` §4 (`@exact/purchases`; empty restore leaves content locked). Shared run links follow Law 6 (`shares` table in Convex, opening in a fresh profile; call it a *replay* only if the recipient can play it back).

## 5. Six Mandatory Physics & Placement Invariants (`logic/tests/physics_invariants.rs`)

Run `bun exact.mjs test-rust` and pass all 6 before any visual review:

1. **Sustained Wall-Stop:** Running into a solid wall/pipe for 120+ ticks never penetrates or clips through (`x` stays strictly outside collider).
2. **Ground & Slope Support:** Standing on flat ground, ledges, and heightfield slopes stays stably grounded without sinking or jittering.
3. **Jump Arc & Overhead Ceiling:** Jump reaches designed platform height and cleanly cancels upward velocity on overhead block contact.
4. **Enemy Ground Contact Damage:** Walking into an enemy at ground level deals damage + knockback (never passes harmlessly through).
5. **Aerial Stomp Resolution:** Descending onto an enemy from above defeats/damages the enemy and grants upward bounce without hurting the player.
6. **Zero Collectible / Prop Geometry Intersection:** Sweep every spawned coin, relic, checkpoint, and enemy spawn with `physics::overlap(..., SOLID_MASK)` — must be **empty** (zero items embedded inside balconies, walls, or terrain), with positive ground clearance where expected.

Verify live in browser automation under **both** `prefer pointer fine` (keyboard) and `prefer pointer coarse` (drag arbitrary mid-left points, tap arbitrary mid-right points — away from corners — verifying movement, jump, zero keyboard-only strings, and silent start).
