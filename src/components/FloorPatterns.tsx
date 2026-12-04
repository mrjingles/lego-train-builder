/** SVG <pattern> definitions for floor textures. Units: studs (1 stud = 0.8 cm). */
export function FloorPatterns() {
  return (
    <defs>
      <pattern id="floor-parkett" width="120" height="40" patternUnits="userSpaceOnUse">
        <rect width="120" height="40" fill="#c08a52" />
        <rect y="0" width="60" height="10" fill="#b77f47" />
        <rect x="60" y="10" width="60" height="10" fill="#c79461" />
        <rect x="30" y="20" width="60" height="10" fill="#b0773f" />
        <rect x="-30" y="30" width="60" height="10" fill="#c48d58" />
        <rect x="90" y="30" width="60" height="10" fill="#c48d58" />
        <path d="M0 10H120M0 20H120M0 30H120M60 0V10M0 10V20M30 20V30M90 20V30M30 30V40" stroke="#8b5a2b" strokeWidth="0.4" />
      </pattern>
      <pattern id="floor-laminat" width="240" height="25" patternUnits="userSpaceOnUse">
        <rect width="240" height="25" fill="#e2cfa8" />
        <rect x="0" width="150" height="12.5" fill="#dcc79c" />
        <path d="M0 12.5H240M150 0V12.5M70 12.5V25" stroke="#b9a175" strokeWidth="0.4" />
        <path d="M10 4 C60 6 100 2 140 5 M80 18 C130 20 180 16 230 19" stroke="#cfb88a" strokeWidth="0.5" fill="none" />
      </pattern>
      <pattern id="floor-teppich" width="6" height="6" patternUnits="userSpaceOnUse">
        <rect width="6" height="6" fill="#8d8f93" />
        <circle cx="1.5" cy="1.5" r="0.9" fill="#9a9ca0" />
        <circle cx="4.5" cy="4.2" r="0.8" fill="#818387" />
      </pattern>
      <pattern id="floor-teppichBlau" width="6" height="6" patternUnits="userSpaceOnUse">
        <rect width="6" height="6" fill="#3f5a8a" />
        <circle cx="1.5" cy="1.5" r="0.9" fill="#4a679a" />
        <circle cx="4.5" cy="4.2" r="0.8" fill="#36507d" />
      </pattern>
      <pattern id="floor-fliesen" width="37.5" height="37.5" patternUnits="userSpaceOnUse">
        <rect width="37.5" height="37.5" fill="#e9e7e2" />
        <path d="M0 0H37.5M0 0V37.5" stroke="#bdb9b0" strokeWidth="0.8" />
      </pattern>
      <pattern id="floor-beton" width="50" height="50" patternUnits="userSpaceOnUse">
        <rect width="50" height="50" fill="#a9a8a4" />
        <circle cx="10" cy="12" r="1" fill="#9a9995" />
        <circle cx="33" cy="28" r="1.4" fill="#b4b3af" />
        <circle cx="22" cy="41" r="0.8" fill="#97968f" />
      </pattern>
      <pattern id="floor-tisch" width="400" height="30" patternUnits="userSpaceOnUse">
        <rect width="400" height="30" fill="#9c6b3f" />
        <path d="M0 8 C100 10 200 5 400 9 M0 20 C120 18 260 24 400 21" stroke="#87592f" strokeWidth="0.8" fill="none" />
        <path d="M0 30H400" stroke="#6f4823" strokeWidth="0.6" />
      </pattern>
      <pattern id="floor-grundplatte" width="1" height="1" patternUnits="userSpaceOnUse">
        <rect width="1" height="1" fill="#4b9f4a" />
        <circle cx="0.5" cy="0.5" r="0.3" fill="#58ad56" />
      </pattern>
    </defs>
  )
}
