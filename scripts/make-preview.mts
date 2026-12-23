// Builds the square preview (MP4 and GIF) for posts and the README from card images that make-media.mts saved:
// a carousel with the next and previous cards peeking in, ending on the install command. Needs ffmpeg.
//   pnpm tsx scripts/make-preview.mts --cards a.png,b.png --out <folder> [--name cahoots-preview]
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { chromium } from 'playwright'

const { values } = parseArgs({ options: { cards: { type: 'string' }, out: { type: 'string' }, name: { type: 'string', default: 'cahoots-preview' } } })
if (!values.cards || !values.out) {
  console.error('Usage: pnpm tsx scripts/make-preview.mts --cards a.png,b.png --out <folder>')
  process.exit(2)
}
const cards = values.cards.split(',')
const out = path.resolve(values.out)
mkdirSync(out, { recursive: true })
const frames = mkdtempSync(path.join(os.tmpdir(), 'cahoots-preview-'))
const FPS = 30
const SLIDE = 16 // frames
const HOLD = 1500 // ms on a number card
const READ = 3400 // ms on a story card
const END = 2800

const src = (f: string) => `data:image/png;base64,${readFileSync(f).toString('base64')}`
const html = `<!doctype html><style>
*{margin:0;box-sizing:border-box}body{width:1080px;height:1080px;overflow:hidden;background:#1b1512;position:relative}
.s{position:absolute;left:50%;top:50%;width:558px;height:992px;margin:-496px 0 0 -279px;border-radius:30px;overflow:hidden;will-change:transform}
.s img{width:100%;height:100%;display:block}
.end{background:#ff6a3d;color:#1f0e08;display:flex;flex-direction:column;justify-content:center;padding:0 44px;font-family:Fraunces,Georgia,serif}
.end h1{font-size:118px;letter-spacing:-.04em;font-weight:800;line-height:1}
.end p{font-size:39px;line-height:1.25;margin:26px 0 54px}
.end code{font:600 32px ui-monospace,Menlo,monospace;background:#1f0e08;color:#ffc833;padding:24px 0;border-radius:14px;text-align:center;letter-spacing:-.02em}
</style><body>${cards.map((c) => `<div class="s"><img src="${src(c)}"></div>`).join('')}
<div class="s end"><h1>Cahoots</h1><p>See what you built with Claude&nbsp;Code this year.</p><code>npx @cahoots/cli</code></div>
<script>
const els=[...document.querySelectorAll('.s')]
window.at=(p)=>els.forEach((e,i)=>{const d=i-p,a=Math.min(Math.abs(d),2)
e.style.transform='translateX('+d*545+'px) scale('+(1-a*.13)+') rotate('+d*3.2+'deg)'
e.style.zIndex=String(100-Math.round(a*10));e.style.filter='brightness('+(1-Math.min(a,1)*.45)+')'})
at(0)</script>`
const browser = await chromium.launch()
const list: string[] = []
try {
  const page = await browser.newPage({ viewport: { width: 1080, height: 1080 } })
  await page.setContent(html, { waitUntil: 'load' })
  let n = 0
  const shot = async (p: number, seconds: number) => {
    await page.evaluate((v) => (window as unknown as { at(p: number): void }).at(v), p)
    const file = path.join(frames, `${String(n++).padStart(4, '0')}.png`)
    await page.screenshot({ path: file })
    list.push(`file '${file}'\nduration ${seconds.toFixed(4)}`)
  }
  const ease = (x: number) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2)
  for (let i = 0; i <= cards.length; i++) {
    const ms = i === cards.length ? END : /story/.test(path.basename(cards[i])) ? READ : HOLD
    await shot(i, ms / 1000)
    if (i < cards.length) for (let k = 1; k < SLIDE; k++) await shot(i + ease(k / SLIDE), 1 / FPS)
  }
  list.push(list[list.length - 1].split('\n')[0]) // concat needs the last file twice to honour its duration
} finally {
  await browser.close()
}
const txt = path.join(frames, 'list.txt')
writeFileSync(txt, list.join('\n') + '\n')
const base = path.join(out, values.name as string)
const input = ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', txt]
execFileSync('ffmpeg', [...input, '-vf', `fps=${FPS},format=yuv420p`, '-c:v', 'libx264', '-crf', '16', '-preset', 'medium', '-movflags', '+faststart', `${base}.mp4`])
execFileSync('ffmpeg', [...input, '-vf', 'fps=15,scale=720:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=256:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle', '-loop', '0', `${base}.gif`])
console.log(`${base}.mp4\n${base}.gif`)
