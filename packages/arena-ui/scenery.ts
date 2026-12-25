// A static pixel landscape. Draw once at game resolution, independently of the simulation.
export function scenery(w: number, h: number, theme: number) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const c = canvas.getContext('2d')!
  let seed = 725 + theme
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  function box(x: number, y: number, width: number, height: number, color: string) {
    c.fillStyle = color
    c.fillRect(Math.floor(x), Math.floor(y), Math.ceil(width), Math.ceil(height))
  }
  // All edges in this scene snap to a grid of two canvas pixels.
  c.scale(2, 2)
  const palettes = [
    ['#302965', '#794ca5', '#e37fa2', '#ffb381', '#ffd593', '#fff5be'],
    ['#171e52', '#3e4087', '#8660b1', '#de89b2', '#ffc4a7', '#fff4dc'],
    ['#123c70', '#316f9e', '#60bbc9', '#ffd29c', '#ffddba', '#fffbd5'],
  ]
  const sky = palettes[theme]
  const gradient = c.createLinearGradient(0, 0, 0, 108)
  sky.slice(0, 5).forEach((color, i) => gradient.addColorStop([0, 0.29, 0.56, 0.78, 1][i], color))
  c.fillStyle = gradient
  c.fillRect(0, 0, 408, 168)
  for (let i = 0; i < 105; i++) {
    const x = rand() * 408,
      y = rand() * 59
    box(x, y, 1, 1, '#fff1d47d')
    if (i % 11 === 0) {
      box(x - 1, y, 3, 1, '#fff3dbbd')
      box(x, y - 1, 1, 3, '#fff3dbbd')
    }
  }
  const sunX = [258, 162, 271][theme],
    sunY = [64, 46, 65][theme]
  const glow = c.createRadialGradient(sunX, sunY, 10, sunX, sunY, 86)
  glow.addColorStop(0, '#ffdf8670')
  glow.addColorStop(1, '#ffc58900')
  c.fillStyle = glow
  c.fillRect(0, 0, 408, 168)
  function disc(r: number, color: string) {
    for (let y = -r; y <= r; y++) {
      const offset = Math.round(Math.sqrt(r * r - y * y))
      box(sunX - offset, sunY + y, offset * 2, 1, color)
    }
  }
  disc(31, '#fffacf15')
  disc(28, '#fffacf24')
  disc(25, sky[5])
  if (theme === 1)
    for (let i = 0; i < 7; i++)
      box(sunX - 14 + rand() * 28, sunY - 14 + rand() * 28, rand() * 4 + 1, 2, '#f5caaf99')

  function cloud(x: number, y: number, width: number, height: number) {
    let base = 0
    for (let i = 0; i < width; i++) {
      const u = i / width
      base += (rand() - 0.5) * 1.5
      const v = Math.max(
        0,
        Math.sin(u * Math.PI) * (0.56 + 0.22 * Math.cos(u * 17) + 0.19 * Math.sin(u * 29)) * height +
          base,
      )
      if (v > 0) {
        box(x + i, y - v, 1, Math.round(v) + 1, '#ffc5b0aa')
        if (v > 2) box(x + i, y - v + 2, 1, Math.round(v) - 1, theme === 2 ? '#ffe9c1' : '#d887ad')
      }
    }
    for (let i = 0; i < 6; i++)
      box(x + rand() * width - 10, y + rand() * 7, rand() * 32 + 8, 1, '#ffdba5aa')
  }
  for (const [x, y, a, b] of [
    [-18, 46, 85, 22],
    [72, 62, 65, 14],
    [158, 39, 41, 8],
    [283, 56, 91, 21],
    [367, 30, 63, 11],
    [194, 72, 49, 6],
    [16, 78, 82, 18],
    [289, 79, 62, 16],
  ])
    cloud(x, y, a, b)
  for (let i = 0; i < 11; i++) box(rand() * 408, 57 + rand() * 35, 20 + rand() * 35, 1, '#ffe5a272')
  for (let i = 0; i < 5; i++) {
    const x = 202 + i * 6,
      y = 48 + Math.sin(i * 1.2) * 3
    box(x, y, 1, 1, '#724782')
    box(x + 1, y + 1, 2, 1, '#724782')
    box(x + 3, y, 1, 1, '#724782')
  }

  // Jagged ridges with a sunlit face and stepped streaks of snow.
  function ridge(points: number[], dark: string, light: string, snow?: string) {
    let noise = 0
    for (let i = 0; i < points.length - 2; i += 2) {
      const [x0, y0, x1, y1] = points.slice(i, i + 4)
      for (let x = x0; x < x1; x++) {
        noise = noise * 0.82 + rand() * 2 - 1
        const y = Math.floor(y0 + ((x - x0) / (x1 - x0)) * (y1 - y0) + noise)
        box(x, y, 1, 168 - y, dark)
        const lit = x < sunX ? y0 < y1 : y0 > y1
        if (lit) {
          const size = (y0 < y1 ? x - x0 : x1 - x) * 0.82 + noise * 2
          box(x, y, 1, Math.max(1, size + rand() * 4), light)
          if (snow && y < 83) box(x, y, 1, Math.max(1, (83 - y) * 0.6 + noise * 3 + rand() * 4), snow)
        }
      }
    }
  }
  ridge(
    [
      0, 91, 44, 74, 92, 94, 132, 68, 157, 84, 184, 70, 214, 93, 235, 80, 272, 98, 315, 68, 337, 76, 378,
      59, 408, 77,
    ],
    '#a3659c',
    '#e494a4',
    '#ffb69c',
  )
  ridge(
    [
      0, 82, 32, 92, 85, 55, 102, 73, 111, 68, 128, 87, 138, 83, 173, 110, 196, 94, 213, 88, 239, 103,
      279, 99, 294, 86, 309, 91, 350, 51, 364, 70, 375, 66, 408, 98,
    ],
    theme === 2 ? '#526791' : '#674d90',
    theme === 2 ? '#9aa4be' : '#a269a4',
    '#ef9fa5',
  )
  function pine(x: number, y: number, height: number, color: string) {
    for (let i = 0; i < height; i++) {
      const half = Math.floor(i * 0.21 * (1 - (i % 4) * 0.1))
      box(x - half, y - height + i, 1 + half * 2, 1, color)
    }
  }
  for (let layer = 0; layer < 3; layer++) {
    const color = ['#503d7c', '#332e64', '#201f47'][layer]
    for (let x = 0; x < 408; x++) {
      const y =
        105 +
        layer * 21 +
        Math.sin(x / 59 + layer) * 12 +
        Math.sin(x / 22 + layer) * 6 -
        Math.max(0, 64 - x) * 0.48
      box(x, y, 1, 168 - y, color)
      if (rand() < 0.45) pine(x, y + 2, Math.ceil(rand() * (9 + layer * 9) + 5), color)
      if (layer === 1 && rand() < 0.08) box(x, y + rand() * 8, 1, 1, '#ffce83')
    }
  }
  // A distant relay tower and its warning light.
  const tx = theme === 1 ? 324 : 37
  for (let y = 51; y <= 101; y++) {
    const a = Math.floor((y - 51) / 9)
    box(tx - a, y, 1, 1, '#3e326b')
    box(tx + a, y, 1, 1, '#3e326b')
    if (y % 5 === 0) box(tx - a - 1, y, 3 + a * 2, 1, '#3e326b')
    box(tx + Math.sin(y * 0.6) * a, y, 1, 1, '#3e326b')
  }
  box(tx, 46, 1, 10, '#3e326b')
  box(tx - 1, 45, 3, 2, '#ffad8c')
  box(tx, 45, 1, 2, '#fff4d4')
  return canvas
}
