# React Bits backgrounds in Dopi

Copyright (c) 2026 David Haz. [MIT + Commons Clause](../../../public/canvas-scenes/light/React-Bits-LICENSE.md). The license is copied with the public assets. These components are used within the Dopi application.

The JSX files come from [React Bits src/content/Backgrounds](https://github.com/DavidHDev/react-bits/tree/cce4edecaebd447b2c44f79d9678b1b0967fd6b3/src/content/Backgrounds). Keep the original rendering programs and math together with each upstream component. The settings come from the [matching demo and preset files](https://github.com/DavidHDev/react-bits/tree/cce4edecaebd447b2c44f79d9678b1b0967fd6b3/src/demo/Backgrounds). See demoSettings.ts. Hyperspeed uses Cyberpunk on a dark background. Threads uses the Silk preset, with pointer support enabled as in the demo.

The Dopi host supplies sizing CSS, a restricted event target, frame scheduling, pixel density and static fallback reporting. It releases WebGL resources on unmount and requests a low-power GPU for Three.js. No global clock, DOM or event APIs are patched. The original shaders, camera, light trails, lighting and physics are retained. These files should be reviewed against the pinned version when updating upstream.

Canvas motion overrides live in `src/workbench/generationCanvas/components/lightScenes/canvasMotion.ts`. When updating upstream, retain the input adapters for Aurora (bounded interaction strength and smooth re-entry), Iridescence and Light Rays (clear tracking on leave so their built-in easing returns to neutral).
