export type ThemeId = 'standard' | 'cyber'

export type Theme = {
  id: ThemeId
  name: string
  /** Colors shown in the picker. */
  swatches: string[]
  /** Colors for the routes over the switches, in order. */
  routeColors: string[]
}

export const THEMES: Theme[] = [
  {
    id: 'standard',
    name: 'Standard',
    swatches: ['#1a73e8', '#d01012', '#e8eaed'],
    routeColors: ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#42d4f4', '#f032e6', '#bfef45', '#469990', '#9a6324', '#800000', '#000075'],
  },
  {
    // Ortlieb Cyber Line: neon "Cyber Pink" and electric "Cyber Blue" on black.
    // Ortlieb publishes no color codes, so these are approximated from product photos.
    id: 'cyber',
    name: 'Ortlieb Cyber Line',
    swatches: ['#ff2d8f', '#1f4dff', '#16171c'],
    routeColors: ['#ff2d8f', '#1f4dff', '#ff8ac4', '#5ec8ff', '#c41a6e', '#0b2fb0', '#ffd1e6', '#a9c4ff', '#9b3dff', '#00c2d8', '#ff5fa8', '#3a66ff'],
  },
]

export const themeById = (id: string | null | undefined): Theme => THEMES.find((t) => t.id === id) ?? THEMES[0]
