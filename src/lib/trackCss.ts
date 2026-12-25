export const TRACK_CSS = `
.trk-base{fill:none;stroke:#5d6164;stroke-width:8;stroke-linecap:butt}
.trk-base.ghost{stroke:#4c8bf5}
.trk-ties{fill:none;stroke:#4a4d50;stroke-width:8;stroke-dasharray:1.2 2.8}
.trk-rail{fill:none;stroke:#c9cdd1;stroke-width:0.9}
.trk-inactive .trk-rail{stroke:#8d9195}
.trk-inactive .trk-base{stroke:#6a6d70}
.trk-joint{fill:none;stroke:#17181a;stroke-width:.65}
.rim{fill:none;stroke-width:13;stroke-linecap:butt}
.tint{fill:none;stroke-width:8;stroke-linecap:butt;opacity:.38}
.m-sel{stroke:var(--accent,#1a73e8)}
.m-warn{stroke:#f29900}
.m-over{stroke:#d93025}
.stem{stroke:#5f6368;stroke-width:.8}
.box{fill:var(--accent,#1a73e8);fill-opacity:.12;stroke:var(--accent,#1a73e8)}
.joint-hint{fill:none;stroke:#34a853}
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
