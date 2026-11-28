/// <reference types="vite/client" />
/** Compile-time edition flag; normal builds retain all existing workspaces. */
export const CANVAS_EDITION = import.meta.env.VITE_OXLYC_EDITION === 'canvas'
