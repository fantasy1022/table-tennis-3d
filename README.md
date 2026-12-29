# Table Tennis 3D (TAIPEI ARENA)

A semi-realistic 3D TV-broadcast-style table tennis web game built with **TypeScript + Three.js + Vite**, playable on both desktop and mobile browsers.

## Features
- **TAIPEI ARENA Broadcast Staging**: Dark grand slam arena with terraced spectator stands, overhead spotlight truss + volumetric cones, animated glowing perimeter LED sponsor boards (`TAIPEI ARENA`, `WTT GRAND SMASH`, `PRO SPIN`, `TAIWAN OPEN`), tournament teal court mat, ITTF-proportioned 2.74m × 1.525m × 0.76m table, fine-mesh 15.25cm net, and side umpire desk with live flipboard.
- **Rigged 3D Humanoid Athletes**: Bundled MIT-licensed `Xbot.glb` (`public/models/Xbot.glb`) with distinct team kits (`C. Lin 🇹🇼` vs `K. Sato 🇯🇵`, `L. Chen 🇨🇳`, `T. Lindholm 🇸🇪`), 3D shakehand paddle attached to the right-hand bone, and procedural athletic skeletal animations (ready bounce, lateral footwork lean, forehand/backhand drive, chop, topspin loop, smash, serve toss, celebration).
- **3 Broadcast Cameras (`C` or top-right `CAM` button)**: `BROADCAST`, `WTT SIDE`, and `OVER SHOULDER`.
- **60Hz Fixed-Timestep 3D Physics**: Gravity, quadratic drag, Magnus spin curve, spin-coupled table bounce restitution/friction, net cord & mesh collisions, projected contact shadow, color-coded glowing trajectory ribbon trails, and bounce/impact VFX.
- **ITTF Match Rules & AI**: Quick 5-point game or Best-of-3 to 11 points (serve alternates every 2 points; Deuce alternates every 1 point, win by 2) across 3 AI difficulties (`新手 Rookie`, `進階 Pro`, `職業 World Class`).
- **Procedural Web Audio Sound Engine**: Zero external audio files; paddle hits tuned per shot/timing, wooden table bounce, net clip, point chime, and stadium applause.

## Controls
- **Move & Aim**: `WASD` / Arrow Keys (Desktop) or bottom-left `MOVE` Virtual Joystick (Touch/Mobile)
- **Shots**:
  - `J` / `HIT` — Crisp drive (快攻)
  - `K` / `CHOP` — Backspin chop (削球)
  - `L` / `TOPSPIN` — Heavy topspin loop (拉弧圈)
  - `Space` / `SMASH` — Power smash (扣殺; pulses gold on high smashable balls)
- **Camera**: `C` or top-right `CAM` button
- **Audio / Pause**: `M` (Mute), `Esc` / `P` (Pause / Menu)

## Development
```bash
npm install
npm run dev       # Local dev server
npm run typecheck # TypeScript type check
npm test          # Vitest unit tests (rules & physics)
npm run build     # Production build
```

## Bundled 3D Model License & Mixamo Drop-In Replacement
- **Bundled Asset**: `public/models/Xbot.glb`
- **Source**: Three.js official repository (`examples/models/gltf/Xbot.glb`)
- **License**: MIT License (Three.js / Mixamo sample humanoid rig)
- **Replacing with a Custom Mixamo `.glb`**:
  1. Export any humanoid character in Mixamo T-pose as `.glb` into `public/models/` (standard `mixamorig:*` or unprefixed Mixamo bone names are both auto-mapped in `src/scene/PlayerRig.ts`).
  2. Update `DEFAULT_PLAYER_MODEL` in `src/scene/PlayerRig.ts`:
     ```ts
     export const DEFAULT_PLAYER_MODEL: PlayerModelConfig = {
       url: './models/your-athlete.glb',
       scale: 1.0, // optional scale override if not ~1.8m tall
     };
     ```
  3. Zero external runtime network requests are used; all assets load locally from `public/`.
