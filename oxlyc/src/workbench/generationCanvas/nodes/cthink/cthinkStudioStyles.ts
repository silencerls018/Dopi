// This portal may belong to a second document. Keep its styles with the mounted studio.
export const studioStyles = `
@keyframes cthink-selected-matrix-flow {
  0% { transform: translate3d(-18px, 12px, 0); opacity: .38; }
  45% { opacity: .68; }
  100% { transform: translate3d(19px, -11px, 0); opacity: .42; }
}
.cthink-model-selected::after {
  content: '';
  position: absolute;
  inset: -24px;
  pointer-events: none;
  background-image:
    radial-gradient(circle, rgba(134, 255, 215, .72) 1.15px, transparent 1.7px),
    linear-gradient(105deg, transparent 22%, rgba(184, 255, 232, .16) 48%, transparent 72%);
  background-size: 13px 13px, 100% 100%;
  mask-image: linear-gradient(90deg, #000, rgba(0,0,0,.58) 72%, transparent);
  will-change: transform, opacity;
  animation: cthink-selected-matrix-flow 4.8s linear infinite alternate;
}
.cthink-model-selected {
  background: linear-gradient(105deg, rgba(87,225,181,.13), rgba(255,255,255,.035) 44%, rgba(255,255,255,.012));
}
.cthink-model-selected::before {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: linear-gradient(115deg, rgba(255,255,255,.13), transparent 28%, transparent 68%, rgba(118,255,215,.055));
  box-shadow: inset 0 1px 0 rgba(255,255,255,.13), inset 0 -1px 0 rgba(255,255,255,.025);
}
.cthink-model-frosted {
  background: linear-gradient(110deg, rgba(255,255,255,.025), rgba(255,255,255,.012));
  box-shadow: inset 0 1px 0 rgba(255,255,255,.025);
}
.cthink-result-frosted {
  box-shadow: inset 0 1px 0 rgba(255,255,255,.055), inset 0 0 70px rgba(255,255,255,.018), 0 18px 60px rgba(0,0,0,.22);
}
@keyframes cthink-progress-scan {
  0% { transform: translateX(-18px); opacity: 0; }
  18% { opacity: .95; }
  82% { opacity: .95; }
  100% { transform: translateX(18px); opacity: 0; }
}
.cthink-progress-track {
  position: relative;
  height: 14px;
  overflow: hidden;
  border-radius: 3px;
  background-color: rgba(255,255,255,.025);
  background-image: radial-gradient(circle, rgba(255,255,255,.16) 1.45px, transparent 1.9px);
  background-size: 9px 9px;
  background-position: 1px 2px;
  box-shadow: inset 0 1px 0 rgba(255,255,255,.045), inset 0 -1px 0 rgba(0,0,0,.38);
}
.cthink-progress-fill {
  position: relative;
  height: 100%;
  min-width: 0;
  overflow: hidden;
  background-color: rgba(78,229,181,.08);
  background-image: radial-gradient(circle, rgba(154,255,221,.96) 1.65px, transparent 2.05px);
  background-size: 9px 9px;
  background-position: 1px 2px;
  filter: drop-shadow(0 0 5px rgba(91,244,196,.4));
}
.cthink-progress-fill::after {
  content: '';
  position: absolute;
  top: 0;
  right: -9px;
  width: 27px;
  height: 100%;
  background: linear-gradient(90deg, transparent, rgba(225,255,245,.92), transparent);
  animation: cthink-progress-scan 1.15s ease-in-out infinite;
}
.cthink-progress-fill[data-state='error'] {
  background-color: rgba(248,113,113,.08);
  background-image: radial-gradient(circle, rgba(248,113,113,.92) 1.65px, transparent 2.05px);
  filter: drop-shadow(0 0 5px rgba(248,113,113,.34));
}
.cthink-progress-fill[data-state='complete'] {
  background-color: rgba(110,231,183,.1);
}
.cthink-model-selected > * {
  position: relative;
  z-index: 1;
}
@media (prefers-reduced-motion: reduce) {
  .cthink-model-selected::after { animation: none; }
  .cthink-progress-fill::after { animation: none; }
}
`
