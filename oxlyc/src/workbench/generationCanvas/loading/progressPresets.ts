// Palettes and shader parameters from the approved loading prototype.
export const BASE = {
  scale: 9.5, amount: .085, lag: .55, echo: .055, bloom: 1, jitter: .3, grain: .01,
  frontIn: -.15, frontOut: .25, feather: 1, churn: 1, ripple: 1, falloff: 1,
  trails: 3, trailGlow: 1, haze: 1, vignette: 1, pulse: .28, pulseRate: 3, stagger: .18,
  cellSize: 1, fill: 1, density: 1, turbulence: 1, sparkle: 1,
  background: '#131020',
  color1: '#1A0F47', color2: '#4C3399', color3: '#A88CFF', color4: '#4794FF',
  color5: '#C7E6FF', color6: '#0F3DB2', color7: '#4794FF',
  captionColor: '#94808C', titleColor: '#FFFFFF',
};

export const STYLES = [
  { id:'hex', sid:0, label:'Hex', presets:{ frontIn:-.15, frontOut:.25, pulse:.28, pulseRate:3, stagger:.18, scale:9.5, background:'#131020', color1:'#1A0F47', color2:'#4C3399', color3:'#A88CFF', captionColor:'#94808C' } },
  { id:'slosh', sid:1, label:'Slosh', presets:{ frontIn:-.12, frontOut:.12, amount:.135, lag:1.4, echo:.082, bloom:.95, background:'#10131B', color1:'#040819', color2:'#061645', color3:'#0F3DB2', color4:'#4794FF', color5:'#C7E6FF', color6:'#0F3DB2', color7:'#4794FF', captionColor:'#7D8797' } },
  { id:'smoke', sid:2, label:'Smoke', presets:{ frontIn:-.35, frontOut:.55, scale:1.3, background:'#131019', color1:'#1A1229', color2:'#6B38B8', color3:'#E0C7FF', captionColor:'#848D7C' } },
  { id:'spring', sid:3, label:'Spring', presets:{ frontIn:-.12, frontOut:.12, amount:.105, lag:.42, echo:.055, bloom:1, background:'#181311', color1:'#190602', color2:'#401204', color3:'#AD3308', color4:'#FF7A24', color5:'#FFD69E', color6:'#AD3308', color7:'#FF7A24', captionColor:'#8F817A' } },
  { id:'drops', sid:4, label:'Drops', presets:{ frontIn:-.3, frontOut:.3, scale:110, jitter:.3, background:'#12160F', color1:'#0E2405', color2:'#2E850F', color3:'#B2FF59', captionColor:'#847F94' } },
  { id:'bands', sid:5, label:'Bands', presets:{ frontIn:-.12, frontOut:.12, scale:9, amount:.072, lag:.5, echo:.048, bloom:1, background:'#1B1C1E', color1:'#0B0E16', color2:'#1C263D', color3:'#526B9E', color4:'#B8D9FF', color5:'#F5FCFF', color6:'#526B9E', color7:'#B8D9FF', captionColor:'#8B9099' } },
  { id:'threads', sid:6, label:'Threads', presets:{ frontIn:-.1, frontOut:.3, stagger:.32, scale:64, background:'#170F14', color1:'#290817', color2:'#FF5EB0', color3:'#FFD9F2', captionColor:'#8F8083' } },
  { id:'diamond', sid:7, label:'Diamond', presets:{ frontIn:-.18, frontOut:.3, pulse:.25, pulseRate:2.8, stagger:.16, scale:7.5, background:'#181012', color1:'#130B0E', color2:'#B83354', color3:'#FF8F6E', color4:'#FFCCB8', captionColor:'#7C8D85' } },
  { id:'grain', sid:8, label:'Grain', presets:{ frontIn:-.3, frontOut:.4, scale:150, background:'#141118', color1:'#4C248C', color2:'#B280FF', color3:'#EBD9FF', captionColor:'#8A8C92' } },
  { id:'liquid', sid:9, label:'Liquid', presets:{ frontIn:-.12, frontOut:.12, amount:.085, lag:.55, echo:.055, bloom:1, background:'#212124', color1:'#090B16', color2:'#0B194A', color3:'#0E4FC7', color4:'#42B8FA', color5:'#A3EDFF', color6:'#1354C2', color7:'#338FE0', captionColor:'#84868C' } },
];
