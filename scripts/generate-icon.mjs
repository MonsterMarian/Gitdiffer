import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const outPath = resolve(__dirname, '../build/icon.ico')

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii')
  const lenBuf = Buffer.alloc(4)
  lenBuf.writeUInt32BE(data.length, 0)
  const crcInput = Buffer.concat([typeBuf, data])
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(crcInput), 0)
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf])
}

function createRgbaIcon(size) {
  const rgba = Buffer.alloc(size * size * 4)

  const setPixel = (x, y, r, g, b, a = 255) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return
    const idx = (y * size + x) * 4
    rgba[idx] = r
    rgba[idx + 1] = g
    rgba[idx + 2] = b
    rgba[idx + 3] = a
  }

  const distPointToSegment = (px, py, x1, y1, x2, y2) => {
    const dx = x2 - x1
    const dy = y2 - y1
    const lenSq = dx * dx + dy * dy
    if (lenSq === 0) return Math.hypot(px - x1, py - y1)
    let t = ((px - x1) * dx + (py - y1) * dy) / lenSq
    t = Math.max(0, Math.min(1, t))
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))
  }

  const radius = size * 0.2
  const pad = size * 0.05

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Rounded square mask
      const left = pad + radius
      const right = size - pad - radius
      const top = pad + radius
      const bottom = size - pad - radius

      const cx = x < left ? left : x > right ? right : x
      const cy = y < top ? top : y > bottom ? bottom : y
      const dEdge = Math.hypot(x - cx, y - cy)

      const inside =
        x >= pad &&
        x <= size - pad &&
        y >= pad &&
        y <= size - pad &&
        (x >= left && x <= right ? true : y >= top && y <= bottom ? true : dEdge <= radius)

      if (!inside) {
        setPixel(x, y, 0, 0, 0, 0)
        continue
      }

      // Base background: slashunderscore / S/_ave obsidian #09090b -> #151519
      const t = y / size
      let r = Math.round(21 - t * 10)
      let g = Math.round(21 - t * 10)
      let b = Math.round(25 - t * 10)

      // Subtle border highlight (#32323a)
      if (
        dEdge > radius - 3 &&
        (x < left || x > right) &&
        (y < top || y > bottom)
      ) {
        r = 50
        g = 50
        b = 58
      } else if (x < pad + 3 || x > size - pad - 3 || y < pad + 3 || y > size - pad - 3) {
        r = 50
        g = 50
        b = 58
      }

      // Git branch / diff graphic
      const mainX = size * 0.34
      const topY = size * 0.26
      const botY = size * 0.74
      const branchX = size * 0.66
      const branchTopY = size * 0.34
      const midY = size * 0.56
      const stroke = size * 0.044

      // Vertical trunk line (Amber #fbbf24)
      if (distPointToSegment(x, y, mainX, topY, mainX, botY) <= stroke) {
        r = 251
        g = 191
        b = 36
      }

      // Branch curve / split line (Emerald #4ade80)
      if (
        distPointToSegment(x, y, mainX, midY, branchX, branchTopY + size * 0.06) <= stroke ||
        distPointToSegment(x, y, branchX, branchTopY, branchX, branchTopY + size * 0.07) <= stroke
      ) {
        r = 74
        g = 222
        b = 128
      }

      // Nodes
      const nodeR = size * 0.075
      const innerR = size * 0.036
      const dTop = Math.hypot(x - mainX, y - topY)
      const dBot = Math.hypot(x - mainX, y - botY)
      const dBr = Math.hypot(x - branchX, y - branchTopY)

      if (dTop <= nodeR || dBot <= nodeR) {
        r = 251
        g = 191
        b = 36
        if (dTop <= innerR || dBot <= innerR) {
          r = 14
          g = 14
          b = 17
        }
      }
      if (dBr <= nodeR) {
        r = 74
        g = 222
        b = 128
        if (dBr <= innerR) {
          r = 14
          g = 14
          b = 17
        }
      }

      setPixel(x, y, r, g, b, 255)
    }
  }
  return rgba
}

function encodePng(size, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const rowStride = size * 4 + 1
  const raw = Buffer.alloc(rowStride * size)
  for (let y = 0; y < size; y++) {
    raw[y * rowStride] = 0 // filter type 0
    rgba.copy(raw, y * rowStride + 1, y * size * 4, (y + 1) * size * 4)
  }
  const idat = deflateSync(raw, { level: 9 })

  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

const size = 256
const pngBuf = encodePng(size, createRgbaIcon(size))

// ICO header (6 bytes) + 1 ICONDIRENTRY (16 bytes) + PNG payload
const header = Buffer.alloc(6)
header.writeUInt16LE(0, 0) // reserved
header.writeUInt16LE(1, 2) // type = 1 (ICO)
header.writeUInt16LE(1, 4) // count = 1 image

const entry = Buffer.alloc(16)
entry[0] = 0 // width 256 -> 0
entry[1] = 0 // height 256 -> 0
entry[2] = 0 // color palette
entry[3] = 0 // reserved
entry.writeUInt16LE(1, 4) // color planes
entry.writeUInt16LE(32, 6) // bits per pixel
entry.writeUInt32LE(pngBuf.length, 8) // size of PNG data
entry.writeUInt32LE(6 + 16, 12) // offset to image data

mkdirSync(dirname(outPath), { recursive: true })
writeFileSync(outPath, Buffer.concat([header, entry, pngBuf]))
console.log(`Generated ${outPath} (${pngBuf.length + 22} bytes)`)
