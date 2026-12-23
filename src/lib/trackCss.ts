export const TRACK_CSS = `
.trk-base{fill:none;stroke:#55585a;stroke-width:8;stroke-linecap:butt}
.trk-base.ghost{stroke:#4c8bf5}
.trk-ties{fill:none;stroke:#3e4042;stroke-width:8;stroke-dasharray:1.2 2.8}
.trk-rail{fill:none;stroke:#c9cdd1;stroke-width:0.9}
.trk-inactive .trk-rail{stroke:#8d9195}
.trk-inactive .trk-base{stroke:#6a6d70}
.trk-sel{fill:none;stroke:var(--accent,#1a73e8);stroke-width:11;stroke-linecap:round;opacity:.85}
.trk-warn{fill:none;stroke:#f9ab00;stroke-width:11;stroke-linecap:round;opacity:.8}
.trk-over{fill:none;stroke:#d93025;stroke-width:11;stroke-linecap:round;opacity:.75}
.hits path{fill:none;stroke:transparent;stroke-linecap:round;cursor:grab}
.end .touch,.lever .touch{fill:transparent;stroke:none}
.end .dot{fill:#d93025;stroke:#fff;stroke-width:0.6;cursor:pointer}
.end.active .dot{fill:var(--accent,#1a73e8)}
.end-arrow{fill:none;stroke:#fff;stroke-linecap:round;stroke-linejoin:round}
.gap{stroke:#d93025;stroke-dasharray:2 1.5}
.lever{cursor:pointer}
.lever-bg{fill:#fff;stroke:var(--accent,#1a73e8);stroke-width:.8}
.lever-bg.div{fill:#fce8b2;stroke:#e37400}
.lever text{fill:#202124;font-family:system-ui,sans-serif;font-weight:700;pointer-events:none}
.room-label{fill:var(--room-label,#5f6368);font-family:system-ui,sans-serif}
`
