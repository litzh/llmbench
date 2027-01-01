import type { FormalProject } from '../../lib/formal'

// The three diagrams use the same axonometric grid.
function Tile({
  x,
  y,
  z = 0,
  colors,
  size = 1,
  height = 21,
}: {
  x: number
  y: number
  z?: number
  colors: string[]
  size?: number
  height?: number
}) {
  const w = 20 * size,
    h = 10 * size
  return (
    <g
      transform={'translate(' + (x - y) * 20 + ',' + ((x + y) * 10 - z * 21 - height) + ')'}
      strokeLinejoin="round"
    >
      <path d={`M${-w} 0L0 ${h}V${h + height}L${-w} ${height}Z`} fill={colors[1]} />
      <path d={`M${w} 0L0 ${h}V${h + height}L${w} ${height}Z`} fill={colors[2]} />
      <path
        d={`M0 ${-h}L${w} 0 0 ${h} ${-w} 0Z`}
        fill={colors[0]}
        stroke="#ffffff"
        strokeOpacity=".55"
        strokeWidth=".85"
      />
      <path d={`M0 ${h}v${height}`} stroke="#fff" opacity=".25" />
    </g>
  )
}

const jade = ['#5bd1b9', '#168f82', '#10675f']
const pearl = ['#ffffff', '#b8e5dd', '#7ac7b7']
const coral = ['#ff978a', '#ef645e', '#c94554']
const corn = ['#ffd86a', '#f0a33b', '#dc7f2b']
const blue = ['#79c4ff', '#387ddd', '#2159b0']

function MazeArt() {
  return (
    <g transform="translate(190,52)">
      <path d="M-155 78L-8 151Q0 155 8 151L155 78V69H-155Z" fill="#188978" />
      <path d="M0 -8L155 69 0 146-155 69Z" fill="#86cfbf" />
      {['####.G#', '#..#..#', '#..R#.#', '#.#.Y.#', '#..#..#', '#.....#', '##.#.##'].map(
        (line, y) =>
          [...line].map((c, x) => {
            const pos = 'translate(' + (x - y) * 22 + ',' + ((x + y) * 11 + 2) + ')'
            const color = c === 'R' ? coral : c === 'Y' ? corn : c === '#' ? jade : pearl
            return (
              <g key={x + '-' + y} transform={pos}>
                <Tile
                  x={0}
                  y={0}
                  colors={color}
                  height={c === '#' ? 26 : c === 'R' ? 22 : 6}
                  size={1.08}
                />
                {c === 'Y' && (
                  <>
                    <ellipse rx="13" ry="7" cy="-10" fill="#c97c18" />
                    <ellipse
                      rx="13"
                      ry="7"
                      cy="-13"
                      fill="#ffd346"
                      stroke="#fff"
                      strokeWidth="1.5"
                    />
                  </>
                )}
                {c === 'G' && (
                  <g strokeLinecap="round">
                    <ellipse cy="-7" rx="8" ry="4" fill="#6ec2aa" />
                    <path d="M0 -8V-55" stroke="#155551" strokeWidth="3.4" />
                    <path d="M1 -54L32 -47L22 -41L31 -33L1 -36Z" fill="#ff6758" />
                  </g>
                )}
                {((x === 2 && y === 5) ||
                  (x === 3 && y === 5) ||
                  (x === 4 && y === 5) ||
                  (x === 4 && y === 4)) && <ellipse cy="-7" rx="4" ry="2.4" fill="#16927a" />}
              </g>
            )
          }),
      )}
      <g transform="translate(-90,64)" stroke="#103d45" strokeWidth="2.8">
        <ellipse cy="5" rx="23" ry="9" fill="#123c3f" stroke="none" opacity=".23" />
        <rect x="-12" y="-16" width="24" height="22" rx="8" fill="white" />
        <path d="M1 -34V-49" strokeLinecap="round" />
        <circle cx="1" cy="-49" r="4.6" fill="#ffdf6d" />
        <rect x="-21" y="-40" width="42" height="33" rx="14" fill="#fbffff" />
        <rect x="-11" y="-33" width="28" height="18" rx="8" stroke="none" fill="#173f46" />
        <path d="M-4 -26v4M9 -26v4" stroke="#83f9d6" strokeWidth="3.7" strokeLinecap="round" />
      </g>
    </g>
  )
}

function BoxArt() {
  return (
    <g transform="translate(190,109)">
      <g stroke="#7971cc" strokeWidth="2" fill="none" strokeLinecap="round">
        <path d="M-136-37H-118Q-108-37-108-27V-9Q-108 0-96 0H98Q110 0 110-9V-27Q110-37 120-37H136M-136 37H-118Q-108 37-108 27V10Q-108 0-96 0M99 0Q110 0 110 10V27Q110 37 120 37H136" />
        <path d="M-136 0H-110M109 0H136M-93 -5l6 5-6 5M91 -5l6 5-6 5" />
      </g>
      {[-1, 1].map((k) => (
        <g key={k} transform={'translate(' + k * 144 + ',0)'}>
          <circle cy={k * 37} r="10" fill="#7976e9" />
          <rect x="-9" y={k * -37 - 9} width="18" height="18" rx="3" fill="#3cbfaa" />
          <path d="M0 -11L11 9H-11Z" fill="#ffa647" />
        </g>
      ))}
      <path d="M-87 51L0 8 108 60 22 102Z" fill="#605db4" opacity=".18" />
      <path d="M0-81L76-43V42L0 81-76 42V-43Z" fill="#25224e" />
      <path d="M-76-43L0-5V81L-76 42Z" fill="#514e92" />
      <path d="M-76-43L0-81L76-43L0-5Z" fill="#837fcb" />
      <path d="M-76-43L0-5L76-43M0-5V81" fill="none" stroke="#c6bfff" strokeWidth="2" />
      <path d="M-35-43L0-60L35-43L0-26Z" stroke="#b4b1fc" strokeWidth="2" fill="#6866af" />
      <path
        d="M-54-4C-54-25-20-6-20 10C-20 26-38 15-38 30"
        stroke="white"
        strokeWidth="8"
        strokeLinecap="round"
        fill="none"
      />
      <ellipse cx="-38" cy="42" rx="4.5" ry="5.5" fill="white" />
      <g transform="matrix(1 -.5 0 1 21 13)" strokeWidth="4" strokeLinecap="round">
        <path d="M0 0H33M0 11H22M0 22H33" stroke="#8581c9" />
        <circle cx="1" cy="43" r="3" fill="#71f4c6" />
        <circle cx="11" cy="43" r="3" fill="#71f4c6" />
      </g>
    </g>
  )
}

function RotationArt() {
  const blocks = [
    [0, 0, 0],
    [1, 0, 0],
    [2, 0, 0],
    [0, 1, 0],
    [0, 2, 0],
    [0, 2, 1],
    [0, 2, 2],
    [2, 0, 1],
    [3, 0, 1],
    [3, 1, 1],
    [3, 1, 2],
  ]
  return (
    <g transform="translate(178,121)">
      <path d="M-107 16L-14 64 90 19 133 44 38 92-110 40Z" opacity=".14" fill="#497cd1" />
      <g stroke="#4b86c6" strokeWidth="2" fill="none" strokeLinecap="round">
        <path d="M-108 23C-170-27-106-69 -22-75" strokeDasharray="4 6" />
        <path d="M-32-81L-20-75L-30-67" />
        <path d="M147-6C170 22 121 56 62 66" />
        <path d="M69 56L59 67L72 72" />
      </g>
      <g transform="translate(-6,10) scale(1.58)">
        {blocks.map(([x, y, z], i) => (
          <Tile
            key={i}
            x={x - 0.5}
            y={y - 0.5}
            z={z}
            size={0.99}
            colors={
              i === 6 || i === 10
                ? corn
                : i === 5 || i === 7
                  ? ['#f1fbff', '#b0d7f8', '#689fc9']
                  : blue
            }
          />
        ))}
      </g>
    </g>
  )
}
export default function ProjectArt({ id }: { id: FormalProject }) {
  return (
    <svg className="fc-art" viewBox="0 0 380 228" aria-hidden="true">
      <defs>
        <pattern id={'dots-' + id} width="16" height="16" patternUnits="userSpaceOnUse">
          <circle cx="8" cy="8" r=".85" fill="currentColor" opacity=".26" />
        </pattern>
      </defs>
      <rect width="380" height="228" fill={'url(#dots-' + id + ')'} />
      <g stroke="currentColor" strokeWidth="1.6" opacity=".6">
        <path d="M33 28h10m-5-5v10M330 195h10m-5-5v10M322 39h8m-4-4v8M49 185h8m-4-4v8" />
      </g>
      {id === 'switchmaze' ? <MazeArt /> : id === 'blackbox' ? <BoxArt /> : <RotationArt />}
    </svg>
  )
}
