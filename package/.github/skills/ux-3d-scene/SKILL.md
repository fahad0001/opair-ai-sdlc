---
name: ux-3d-scene
description: "Use when a view needs a 3D scene (for example with react-three-fiber): performance budget, accessibility fallback, and testable states."
license: MIT
---

# 3D scenes

## Decide first
Use 3D when depth carries information (configurators, spatial or scientific data, games, a product whose form matters). Avoid it for decoration, navigation or essential text. Ask: what would a static image fail to explain?

## React Three Fiber essentials
- Versions: `@react-three/fiber` v9 pairs with React 19 (v8 with React 18); install `three` (+ `@types/three`).
- `<Canvas dpr={[1, 2]} frameloop="demand">` for scenes that are static between interactions; call `invalidate()` on change.
- `useFrame((state, delta) => { ref.current.rotation.y += delta * 0.3 })` — mutate refs; **never setState inside useFrame**; allocate vectors/materials outside the loop.
- Repeated objects: `InstancedMesh` or drei `<Instances>`.
- Assets: `useGLTF` / `useTexture` inside `<Suspense>` with a lightweight fallback; preload; compress geometry (Draco/meshopt) and textures (KTX2).
- drei helpers instead of hand-rolling: `OrbitControls`, `Environment`, `ContactShadows`, `Bounds`, `Html`, `Text`, `AdaptiveDpr`, `PerformanceMonitor`.
- Physics with `@react-three/rapier`; state with zustand to avoid React re-render storms.
- R3F disposes on unmount; use `dispose={null}` only for shared resources you manage.
- Post-processing is expensive: budget it and switch it off on low-power devices.

## Budgets (starting points)
Mobile: ≤100 draw calls, ≤150k triangles, ≤32 MB textures. Desktop: ≤300 draw calls, ≤1M triangles, ≤128 MB.

## Accessibility and fallback
- `<Canvas aria-label="…" role="img">` plus the same information as text nearby; the design check flags canvases without it.
- Keyboard or button controls for camera and selection; no focus traps.
- Reduced motion: stop auto-rotation and camera tweens; show a still frame.
- Feature-detect WebGL; render a static image or 2D view when unavailable.
Verify frame time on a mid-range phone (or throttled CPU) and record it as evidence.
