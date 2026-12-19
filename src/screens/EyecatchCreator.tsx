import { useCallback, useEffect, useRef, useState } from 'react'
import { useAppStore } from '../store/useAppStore'
import { useSlideBack } from '../hooks/useSlideBack'
import { useBottomSheet } from '../hooks/useBottomSheet'
import { scheduleIdbSync } from '../utils/idbSync'
import { storage } from '../utils/storage'
import { CUSTOM_KEY_PREFIX } from '../characters'

const CW = 1280
const CH = 670

// Background image storage
const BG_OUT_W = 960
const BG_OUT_H = Math.round(BG_OUT_W * CH / CW)  // 502
const BG_CROP_W = 640
const BG_CROP_H = Math.round(BG_CROP_W * CH / CW)  // 335
const BG_MAX = 5
const BG_DB_NAME = 'EcBgDB'
const BG_STORE = 'ec_bg_images'

interface BgImage {
  id: string
  dataUrl: string  // WebP data URL
  createdAt: string
}

// Image stamp storage
const STAMP_IMG_OUT = 512
const STAMP_CROP_W = 320
const STAMP_CROP_H = 320
const STAMP_MAX = 10
const STAMP_DB_NAME = 'EcStampDB'
const STAMP_STORE = 'ec_stamp_images'

interface StampImage {
  id: string
  dataUrl: string  // WebP data URL (square)
  createdAt: string
}

interface BgCropState {
  offsetX: number; offsetY: number; scale: number
  dragging: boolean; lastX: number; lastY: number; pinchDist: number
}

function openBgDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(BG_DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(BG_STORE, { keyPath: 'id' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function openStampDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(STAMP_DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STAMP_STORE, { keyPath: 'id' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function BgCropPanel({ src, onConfirm, onCancel }: {
  src: string; onConfirm: (dataUrl: string) => void; onCancel: () => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const cropRef = useRef<BgCropState>({ offsetX: 0, offsetY: 0, scale: 1, dragging: false, lastX: 0, lastY: 0, pinchDist: 0 })
  const [loaded, setLoaded] = useState(false)

  const redraw = useCallback(() => {
    const canvas = canvasRef.current; const img = imgRef.current
    if (!canvas || !img) return
    const ctx = canvas.getContext('2d')!
    const { offsetX, offsetY, scale } = cropRef.current
    ctx.clearRect(0, 0, BG_CROP_W, BG_CROP_H)
    ctx.fillStyle = '#888'; ctx.fillRect(0, 0, BG_CROP_W, BG_CROP_H)
    ctx.drawImage(img, offsetX, offsetY, img.width * scale, img.height * scale)
    ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 2
    ctx.strokeRect(1, 1, BG_CROP_W - 2, BG_CROP_H - 2)
  }, [])

  useEffect(() => {
    const img = new Image()
    img.onload = () => {
      imgRef.current = img
      const fitScale = Math.max(BG_CROP_W / img.width, BG_CROP_H / img.height)
      cropRef.current = {
        offsetX: (BG_CROP_W - img.width * fitScale) / 2,
        offsetY: (BG_CROP_H - img.height * fitScale) / 2,
        scale: fitScale, dragging: false, lastX: 0, lastY: 0, pinchDist: 0,
      }
      setLoaded(true)
    }
    img.src = src
  }, [src])

  useEffect(() => { if (loaded) redraw() }, [loaded, redraw])

  useEffect(() => {
    const canvas = canvasRef.current; if (!canvas || !loaded) return
    const h = (e: TouchEvent) => { if (cropRef.current.dragging || e.touches.length >= 2) e.preventDefault() }
    canvas.addEventListener('touchmove', h, { passive: false })
    return () => canvas.removeEventListener('touchmove', h)
  }, [loaded])

  const scaled = (dx: number, dy: number) => {
    const r = canvasRef.current?.getBoundingClientRect()
    if (!r) return { dx, dy }
    return { dx: dx * (BG_CROP_W / r.width), dy: dy * (BG_CROP_H / r.height) }
  }

  const zoom = (next: number) => {
    const cx = BG_CROP_W / 2, cy = BG_CROP_H / 2
    const { offsetX, offsetY, scale } = cropRef.current
    const s = Math.max(0.1, Math.min(20, next)); const f = s / scale
    cropRef.current.scale = s
    cropRef.current.offsetX = cx + (offsetX - cx) * f
    cropRef.current.offsetY = cy + (offsetY - cy) * f
    redraw()
  }

  const onMouseDown = (e: React.MouseEvent) => { cropRef.current.dragging = true; cropRef.current.lastX = e.clientX; cropRef.current.lastY = e.clientY }
  const onMouseMove = (e: React.MouseEvent) => {
    if (!cropRef.current.dragging) return
    const { dx, dy } = scaled(e.clientX - cropRef.current.lastX, e.clientY - cropRef.current.lastY)
    cropRef.current.offsetX += dx; cropRef.current.offsetY += dy
    cropRef.current.lastX = e.clientX; cropRef.current.lastY = e.clientY; redraw()
  }
  const stopDrag = () => { cropRef.current.dragging = false }
  const onWheel = (e: React.WheelEvent) => { e.preventDefault(); zoom(cropRef.current.scale * (e.deltaY > 0 ? 0.9 : 1.1)) }

  const onTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 1) {
      cropRef.current.dragging = true; cropRef.current.lastX = e.touches[0].clientX; cropRef.current.lastY = e.touches[0].clientY
    } else if (e.touches.length === 2) {
      cropRef.current.dragging = false
      cropRef.current.pinchDist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY)
    }
  }
  const onTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 1 && cropRef.current.dragging) {
      const { dx, dy } = scaled(e.touches[0].clientX - cropRef.current.lastX, e.touches[0].clientY - cropRef.current.lastY)
      cropRef.current.offsetX += dx; cropRef.current.offsetY += dy
      cropRef.current.lastX = e.touches[0].clientX; cropRef.current.lastY = e.touches[0].clientY; redraw()
    } else if (e.touches.length === 2) {
      const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY)
      if (cropRef.current.pinchDist > 0) zoom(cropRef.current.scale * (d / cropRef.current.pinchDist))
      cropRef.current.pinchDist = d
    }
  }

  const handleConfirm = () => {
    const img = imgRef.current; if (!img) return
    const out = document.createElement('canvas'); out.width = BG_OUT_W; out.height = BG_OUT_H
    const ctx = out.getContext('2d')!
    const r = BG_OUT_W / BG_CROP_W
    const { offsetX, offsetY, scale } = cropRef.current
    ctx.drawImage(img, offsetX * r, offsetY * r, img.width * scale * r, img.height * scale * r)
    onConfirm(out.toDataURL('image/webp', 0.85))
  }

  return (
    <div className="bg-crop-overlay" onClick={onCancel}>
      <div className="bg-crop-panel" onClick={e => e.stopPropagation()}>
        <div className="bg-crop-header">
          <span className="eyecatch-section-title" style={{ margin: 0 }}>背景画像のトリミング</span>
          <button className="icon-btn" onClick={onCancel} aria-label="キャンセル">✕</button>
        </div>
        <p className="bg-crop-hint">ドラッグで位置調整・ピンチ/スクロールでズーム</p>
        <div className="bg-crop-canvas-wrap">
          <canvas
            ref={canvasRef} width={BG_CROP_W} height={BG_CROP_H}
            style={{ width: '100%', height: 'auto', display: 'block', cursor: 'grab', touchAction: 'none' }}
            onMouseDown={onMouseDown} onMouseMove={onMouseMove} onMouseUp={stopDrag} onMouseLeave={stopDrag}
            onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={stopDrag}
            onWheel={onWheel}
          />
        </div>
        <div className="bg-crop-actions">
          <button className="btn-secondary" onClick={onCancel}>キャンセル</button>
          <button className="btn-primary" onClick={handleConfirm} disabled={!loaded}>決定</button>
        </div>
      </div>
    </div>
  )
}

function BgPickerPanel({ images, selectedId, max, onSelect, onAddFile, onDelete, onClose }: {
  images: BgImage[]; selectedId: string | null; max: number
  onSelect: (id: string | null) => void; onAddFile: (f: File) => void
  onDelete: (id: string) => void; onClose: () => void
}) {
  const { closing, handleClose, sheetRef, dragHandleProps } = useBottomSheet(onClose)
  const fileRef = useRef<HTMLInputElement>(null)

  return (
    <div className={`eyecatch-history-overlay${closing ? ' closing' : ''}`} onClick={handleClose}>
      <div
        ref={sheetRef}
        className={`eyecatch-history-panel${closing ? ' sheet-leaving' : ''}`}
        onClick={e => e.stopPropagation()}
        style={{ gap: 0 }}
      >
        <div className="sheet-drag-handle-area" {...dragHandleProps}><div className="sheet-drag-handle" /></div>
        <div className="eyecatch-history-header">
          <span className="eyecatch-section-title" style={{ margin: 0 }}>背景画像</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: '0.8rem', color: 'var(--text-light)' }}>{images.length}/{Number.isFinite(max) ? max : '∞'}</span>
            <button className="icon-btn" onClick={handleClose} aria-label="閉じる">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
              </svg>
            </button>
          </div>
        </div>
        <div className="bg-picker-list">
          <button className={`bg-picker-item${selectedId === null ? ' selected' : ''}`} onClick={() => { onSelect(null); handleClose() }}>
            <div className="bg-picker-thumb bg-picker-none">なし</div>
            <span className="bg-picker-label">画像なし</span>
          </button>
          {images.map(img => (
            <div key={img.id} className="bg-picker-row">
              <button className={`bg-picker-item${selectedId === img.id ? ' selected' : ''}`} onClick={() => { onSelect(img.id); handleClose() }}>
                <img src={img.dataUrl} className="bg-picker-thumb" alt="" />
                <span className="bg-picker-label">{new Date(img.createdAt).toLocaleDateString('ja-JP')}</span>
              </button>
              <button className="bg-picker-del" onClick={() => onDelete(img.id)} aria-label="削除">✕</button>
            </div>
          ))}
        </div>
        {images.length < max && (
          <div style={{ padding: '8px 0 4px' }}>
            <button className="btn-secondary wide" onClick={() => fileRef.current?.click()}>＋ 背景画像を追加</button>
            <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }}
              onChange={e => {
                const f = e.target.files?.[0]; e.target.value = ''
                if (f) { handleClose(); setTimeout(() => onAddFile(f), 260) }
              }} />
          </div>
        )}
      </div>
    </div>
  )
}
function StampCropPanel({ src, onConfirm, onCancel }: {
  src: string; onConfirm: (dataUrl: string) => void; onCancel: () => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const cropRef = useRef<BgCropState>({ offsetX: 0, offsetY: 0, scale: 1, dragging: false, lastX: 0, lastY: 0, pinchDist: 0 })
  const [loaded, setLoaded] = useState(false)

  const redraw = useCallback(() => {
    const canvas = canvasRef.current; const img = imgRef.current
    if (!canvas || !img) return
    const ctx = canvas.getContext('2d')!
    const { offsetX, offsetY, scale } = cropRef.current
    ctx.clearRect(0, 0, STAMP_CROP_W, STAMP_CROP_H)
    ctx.fillStyle = '#888'; ctx.fillRect(0, 0, STAMP_CROP_W, STAMP_CROP_H)
    ctx.drawImage(img, offsetX, offsetY, img.width * scale, img.height * scale)
    ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 2
    ctx.strokeRect(1, 1, STAMP_CROP_W - 2, STAMP_CROP_H - 2)
  }, [])

  useEffect(() => {
    const img = new Image()
    img.onload = () => {
      imgRef.current = img
      const fitScale = Math.max(STAMP_CROP_W / img.width, STAMP_CROP_H / img.height)
      cropRef.current = {
        offsetX: (STAMP_CROP_W - img.width * fitScale) / 2,
        offsetY: (STAMP_CROP_H - img.height * fitScale) / 2,
        scale: fitScale, dragging: false, lastX: 0, lastY: 0, pinchDist: 0,
      }
      setLoaded(true)
    }
    img.src = src
  }, [src])

  useEffect(() => { if (loaded) redraw() }, [loaded, redraw])

  useEffect(() => {
    const canvas = canvasRef.current; if (!canvas || !loaded) return
    const h = (e: TouchEvent) => { if (cropRef.current.dragging || e.touches.length >= 2) e.preventDefault() }
    canvas.addEventListener('touchmove', h, { passive: false })
    return () => canvas.removeEventListener('touchmove', h)
  }, [loaded])

  const scaled = (dx: number, dy: number) => {
    const r = canvasRef.current?.getBoundingClientRect()
    if (!r) return { dx, dy }
    return { dx: dx * (STAMP_CROP_W / r.width), dy: dy * (STAMP_CROP_H / r.height) }
  }

  const zoom = (next: number) => {
    const cx = STAMP_CROP_W / 2, cy = STAMP_CROP_H / 2
    const { offsetX, offsetY, scale } = cropRef.current
    const s = Math.max(0.1, Math.min(20, next)); const f = s / scale
    cropRef.current.scale = s
    cropRef.current.offsetX = cx + (offsetX - cx) * f
    cropRef.current.offsetY = cy + (offsetY - cy) * f
    redraw()
  }

  const onMouseDown = (e: React.MouseEvent) => { cropRef.current.dragging = true; cropRef.current.lastX = e.clientX; cropRef.current.lastY = e.clientY }
  const onMouseMove = (e: React.MouseEvent) => {
    if (!cropRef.current.dragging) return
    const { dx, dy } = scaled(e.clientX - cropRef.current.lastX, e.clientY - cropRef.current.lastY)
    cropRef.current.offsetX += dx; cropRef.current.offsetY += dy
    cropRef.current.lastX = e.clientX; cropRef.current.lastY = e.clientY; redraw()
  }
  const stopDrag = () => { cropRef.current.dragging = false }
  const onWheel = (e: React.WheelEvent) => { e.preventDefault(); zoom(cropRef.current.scale * (e.deltaY > 0 ? 0.9 : 1.1)) }

  const onTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 1) {
      cropRef.current.dragging = true; cropRef.current.lastX = e.touches[0].clientX; cropRef.current.lastY = e.touches[0].clientY
    } else if (e.touches.length === 2) {
      cropRef.current.dragging = false
      cropRef.current.pinchDist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY)
    }
  }
  const onTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 1 && cropRef.current.dragging) {
      const { dx, dy } = scaled(e.touches[0].clientX - cropRef.current.lastX, e.touches[0].clientY - cropRef.current.lastY)
      cropRef.current.offsetX += dx; cropRef.current.offsetY += dy
      cropRef.current.lastX = e.touches[0].clientX; cropRef.current.lastY = e.touches[0].clientY; redraw()
    } else if (e.touches.length === 2) {
      const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY)
      if (cropRef.current.pinchDist > 0) zoom(cropRef.current.scale * (d / cropRef.current.pinchDist))
      cropRef.current.pinchDist = d
    }
  }

  const handleConfirm = () => {
    const img = imgRef.current; if (!img) return
    const out = document.createElement('canvas'); out.width = STAMP_IMG_OUT; out.height = STAMP_IMG_OUT
    const ctx = out.getContext('2d')!
    const r = STAMP_IMG_OUT / STAMP_CROP_W
    const { offsetX, offsetY, scale } = cropRef.current
    ctx.drawImage(img, offsetX * r, offsetY * r, img.width * scale * r, img.height * scale * r)
    onConfirm(out.toDataURL('image/webp', 0.85))
  }

  return (
    <div className="bg-crop-overlay" onClick={onCancel}>
      <div className="bg-crop-panel" onClick={e => e.stopPropagation()}>
        <div className="bg-crop-header">
          <span className="eyecatch-section-title" style={{ margin: 0 }}>画像スタンプのトリミング</span>
          <button className="icon-btn" onClick={onCancel} aria-label="キャンセル">✕</button>
        </div>
        <p className="bg-crop-hint">ドラッグで位置調整・ピンチ/スクロールでズーム</p>
        <div className="bg-crop-canvas-wrap">
          <canvas
            ref={canvasRef} width={STAMP_CROP_W} height={STAMP_CROP_H}
            style={{ width: '100%', height: 'auto', display: 'block', cursor: 'grab', touchAction: 'none' }}
            onMouseDown={onMouseDown} onMouseMove={onMouseMove} onMouseUp={stopDrag} onMouseLeave={stopDrag}
            onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={stopDrag}
            onWheel={onWheel}
          />
        </div>
        <div className="bg-crop-actions">
          <button className="btn-secondary" onClick={onCancel}>キャンセル</button>
          <button className="btn-primary" onClick={handleConfirm} disabled={!loaded}>決定</button>
        </div>
      </div>
    </div>
  )
}

function StampPickerPanel({ images, pendingId, max, onSelect, onAddFile, onDelete, onClose }: {
  images: StampImage[]; pendingId: string | null; max: number
  onSelect: (id: string) => void; onAddFile: (f: File) => void
  onDelete: (id: string) => void; onClose: () => void
}) {
  const { closing, handleClose, sheetRef, dragHandleProps } = useBottomSheet(onClose)
  const fileRef = useRef<HTMLInputElement>(null)

  return (
    <div className={`eyecatch-history-overlay${closing ? ' closing' : ''}`} onClick={handleClose}>
      <div
        ref={sheetRef}
        className={`eyecatch-history-panel${closing ? ' sheet-leaving' : ''}`}
        onClick={e => e.stopPropagation()}
        style={{ gap: 0 }}
      >
        <div className="sheet-drag-handle-area" {...dragHandleProps}><div className="sheet-drag-handle" /></div>
        <div className="eyecatch-history-header">
          <span className="eyecatch-section-title" style={{ margin: 0 }}>画像スタンプ</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: '0.8rem', color: 'var(--text-light)' }}>{images.length}/{Number.isFinite(max) ? max : '∞'}</span>
            <button className="icon-btn" onClick={handleClose} aria-label="閉じる">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
              </svg>
            </button>
          </div>
        </div>
        <div className="stamp-picker-grid">
          {images.map(img => (
            <div key={img.id} className="stamp-picker-wrap">
              <button
                className={`stamp-picker-item${pendingId === img.id ? ' selected' : ''}`}
                onClick={() => { onSelect(img.id); handleClose() }}
              >
                <img src={img.dataUrl} className="stamp-picker-img" alt="" />
              </button>
              <button className="stamp-picker-del" onClick={() => onDelete(img.id)} aria-label="削除">✕</button>
            </div>
          ))}
          {images.length < max && (
            <button className="stamp-picker-add" onClick={() => fileRef.current?.click()}>＋</button>
          )}
        </div>
        <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }}
          onChange={e => {
            const f = e.target.files?.[0]; e.target.value = ''
            if (f) { handleClose(); setTimeout(() => onAddFile(f), 260) }
          }} />
      </div>
    </div>
  )
}

const HANDLE_R = 9
const ROT_OFFSET = 40
const STAMP_MASK_URL = `${import.meta.env.BASE_URL}assets/images/stamps/stamp-mask.png`
const HISTORY_KEY = 'ec_history'
const HISTORY_MAX = 10
const DEFAULT_TEXT_COLOR = '#222222'
const DEFAULT_STAMP_COLOR = '#e85d7a'
const DEFAULT_TEXT_SIZE = 80
const STAMP_ASPECT = 474 / 512  // stamp-mask.png natural aspect ratio

const BORDER_PADS = [
  { label: '枠線なし', val: null },
  { label: '端（0px）', val: 0 },
  { label: '30px内側', val: 30 },
  { label: '50px内側', val: 50 },
] as const

const BORDER_WIDTHS = [2, 4, 8, 16, 24]

const EMOJIS = [
  '❤️','🧡','💛','💚','💙','💜','🖤','🤍','💕','💖','💘','💝','⭐','🌟','💫','✨','🔥','💯',
  '🎉','🎊','🎈','🎀','🎁','🎆','🎇','🧨','🪅','🎗️','🎑','🎏',
  '🌸','🌺','🌻','🌹','🌷','🌼','💐','🍀','☘️','🌿','🌱','🌲','🌳','🌴','🍁','🍂','🍃','🌾',
  '☀️','🌈','❄️','⛄','🌊','💧','☄️','🌙','🌞','🌤️','⛅',
  '🐶','🐱','🐰','🦊','🐻','🐼','🐨','🐯','🦁','🐮','🐷','🐸','🐔','🐧','🦆','🦉','🦋','🐝','🐞','🐢','🐙','🐬','🐳','🐘','🦒','🦓','🦔','🐿️',
  '🍎','🍊','🍋','🍇','🍓','🫐','🍒','🍑','🍍','🥝','🍅','🥑','🌽','🍄','🍞','🥐','🧁','🍰','🎂','🍭','🍬','🍫','🍿','🍕','🍔','🍣','🍜','🍵','☕','🧋','🥂','🍷',
  '🎨','🎵','🎶','🎤','🎧','🎸','🎹','🎺','🎷','🎻','🎬','🎭','🎮','🎲','♟️','⚽','🏀','🎾','🏓','🎱','🥊','🎿','🏊','🚵','🚴',
  '🚀','🛸','✈️','🚁','🚗','🚲','🛴','🛹','🚢','⛵','🚤','🪂','🚂','🚄','🏎️','🏍️','🛵','🚌','🚑','🚒','🚜',
  '📚','📖','📝','✏️','🖊️','🖌️','🖍️','💡','📷','📸','🎥','💻','📱','⚙️','📌','🗂️',
  '💥','💢','💦','💨',
]

interface EcItem {
  id: string
  type: 'emoji' | 'kyumouka' | 'text' | 'chara' | 'imgstamp'
  emoji: string
  text: string
  x: number
  y: number
  size: number
  rotation: number
  color: string
  bold: boolean
  charaKey?: string
  pose?: 'normal' | 'write' | 'rest'
  imgStampId?: string
  // text styling (optional; absent = plain legacy look)
  fillType?: 'solid' | 'gradient' | 'pattern'
  gradColor?: string
  pattern?: 'dots' | 'stripes' | 'check' | 'stars' | 'hearts'
  patternColor?: string
  strokeWidth?: number
  strokeColor?: string
  strokeWidth2?: number
  strokeColor2?: string
  shadowOn?: boolean
  shadowColor?: string
  warp?: 'none' | 'arch-up' | 'arch-down' | 'wave'
  warpAmount?: number
}

interface DragState {
  itemId: string
  mode: 'move' | 'resize' | 'rotate'
  startX: number
  startY: number
  origX: number
  origY: number
  origSize: number
}

interface HistoryEntry {
  ts: string
  bgColor: string
  bgImageId?: string | null
  borderPad: number | null
  borderWidth: number
  borderColor: string
  items: EcItem[]
  thumbnail?: string
}

function nid() { return Math.random().toString(36).slice(2, 8) }

function getHandles(item: EcItem, sc: number) {
  const hs = (item.size / 2) * sc
  const cx = item.x * sc, cy = item.y * sc
  const rot = item.rotation * Math.PI / 180
  const cos = Math.cos(rot), sin = Math.sin(rot)
  const r = (lx: number, ly: number) => ({ x: cx + lx * cos - ly * sin, y: cy + lx * sin + ly * cos })
  return { tl: r(-hs,-hs), tr: r(hs,-hs), bl: r(-hs,hs), br: r(hs,hs), tm: r(0,-hs), rh: r(0,-(hs+ROT_OFFSET)) }
}

function drawStampWithMask(ctx: CanvasRenderingContext2D, maskImg: HTMLImageElement, color: string, size: number) {
  const nw = maskImg.naturalWidth || size
  const nh = maskImg.naturalHeight || size
  const sc = size / Math.max(nw, nh)
  const w = Math.round(nw * sc)
  const h = Math.round(nh * sc)
  const off = document.createElement('canvas')
  off.width = w; off.height = h
  const oc = off.getContext('2d')!
  oc.fillStyle = color
  oc.fillRect(0, 0, w, h)
  oc.globalCompositeOperation = 'destination-in'
  oc.drawImage(maskImg, 0, 0, w, h)
  ctx.drawImage(off, -w/2, -h/2)
}

function charImgSrc(charKey: string, pose: string): string {
  if (charKey.startsWith(CUSTOM_KEY_PREFIX)) {
    const id = charKey.slice(CUSTOM_KEY_PREFIX.length)
    const companion = storage.loadCustomCompanions().find(c => c.id === id)
    return companion ? (companion as unknown as Record<string, string>)[pose] ?? '' : ''
  }
  return `${import.meta.env.BASE_URL}assets/images/characters/${charKey}/${pose}.png`
}


// ---------- styled text (袋文字・柄・グラデ・影・変形) ----------
const _measureCtx = document.createElement('canvas').getContext('2d')!

function textFont(item: EcItem): string {
  return `${item.bold ? '900' : '400'} ${item.size}px sans-serif`
}
function strokeTotal(item: EcItem): number {
  return (item.strokeWidth ?? 0) + (item.strokeWidth2 ?? 0)
}
function warpExtra(item: EcItem): number {
  const a = (item.warpAmount ?? 50) / 100
  if (item.warp === 'arch-up' || item.warp === 'arch-down') return a * item.size * 0.55
  if (item.warp === 'wave') return a * item.size * 0.3
  return 0
}

function makePattern(item: EcItem): HTMLCanvasElement {
  const tile = Math.max(12, Math.round(item.size / 3))
  const c = document.createElement('canvas'); c.width = tile; c.height = tile
  const g = c.getContext('2d')!
  g.fillStyle = item.color; g.fillRect(0, 0, tile, tile)
  g.fillStyle = item.patternColor ?? '#ffffff'
  g.strokeStyle = item.patternColor ?? '#ffffff'
  const kind = item.pattern ?? 'dots'
  if (kind === 'dots') {
    const r = tile / 6
    for (const [cx, cy] of [[0, 0], [tile, 0], [0, tile], [tile, tile], [tile / 2, tile / 2]]) {
      g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill()
    }
  } else if (kind === 'stripes') {
    g.lineWidth = tile / 4
    for (let d = -tile; d < tile * 2; d += tile / 2) {
      g.beginPath(); g.moveTo(d, tile + 2); g.lineTo(d + tile + 2, -2); g.stroke()
    }
  } else if (kind === 'check') {
    g.fillRect(0, 0, tile / 2, tile / 2); g.fillRect(tile / 2, tile / 2, tile / 2, tile / 2)
  } else if (kind === 'stars') {
    const star = (cx: number, cy: number, r: number) => {
      g.beginPath()
      for (let i = 0; i < 10; i++) {
        const rr = i % 2 === 0 ? r : r * 0.45
        const ang = -Math.PI / 2 + (i * Math.PI) / 5
        const px = cx + rr * Math.cos(ang), py = cy + rr * Math.sin(ang)
        if (i === 0) g.moveTo(px, py); else g.lineTo(px, py)
      }
      g.closePath(); g.fill()
    }
    star(tile / 2, tile / 2, tile / 3); star(0, 0, tile / 5); star(tile, tile, tile / 5)
  } else if (kind === 'hearts') {
    const heart = (cx: number, cy: number, r: number) => {
      g.beginPath()
      g.moveTo(cx, cy + r * 0.9)
      g.bezierCurveTo(cx - r * 1.3, cy, cx - r * 0.7, cy - r * 1.1, cx, cy - r * 0.35)
      g.bezierCurveTo(cx + r * 0.7, cy - r * 1.1, cx + r * 1.3, cy, cx, cy + r * 0.9)
      g.fill()
    }
    heart(tile / 2, tile / 2, tile / 3.2); heart(0, 0, tile / 5); heart(tile, tile, tile / 5)
  }
  return c
}

function measureStyledText(item: EcItem): { w: number; h: number; midY: number } {
  _measureCtx.font = textFont(item)
  const tw = item.text ? _measureCtx.measureText(item.text).width : 0
  const st = strokeTotal(item)
  const pad = st + item.size * 0.25 + (item.shadowOn ? item.size * 0.12 : 0)
  const we = warpExtra(item)
  const w = Math.ceil(tw + pad * 2)
  const h = Math.ceil(item.size * 1.3 + we * 2 + pad * 2)
  return { w, h, midY: h / 2 }
}

function paintGlyph(
  ctx: CanvasRenderingContext2D, item: EcItem, text: string,
  x: number, y: number, rot: number, pattern: CanvasPattern | null,
) {
  const w1 = item.strokeWidth ?? 0
  const w2 = item.strokeWidth2 ?? 0
  ctx.save(); ctx.translate(x, y); ctx.rotate(rot)
  ctx.font = textFont(item)
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'; ctx.miterLimit = 2
  if (item.shadowOn) {
    ctx.shadowColor = (item.shadowColor ?? '#000000') + '59'
    ctx.shadowOffsetX = item.size * 0.05
    ctx.shadowOffsetY = item.size * 0.07
    ctx.shadowBlur = item.size * 0.03
  }
  if (w2 > 0) {
    ctx.strokeStyle = item.strokeColor2 ?? '#222222'
    ctx.lineWidth = (w1 + w2) * 2
    ctx.strokeText(text, 0, 0)
  }
  ctx.shadowColor = 'transparent'; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0; ctx.shadowBlur = 0
  if (w1 > 0) {
    ctx.strokeStyle = item.strokeColor ?? '#ffffff'
    ctx.lineWidth = w1 * 2
    ctx.strokeText(text, 0, 0)
  }
  if (item.fillType === 'gradient') {
    const gr = ctx.createLinearGradient(0, -item.size / 2, 0, item.size / 2)
    gr.addColorStop(0, item.color); gr.addColorStop(1, item.gradColor ?? '#ffffff')
    ctx.fillStyle = gr
  } else if (item.fillType === 'pattern' && pattern) {
    ctx.fillStyle = pattern
  } else {
    ctx.fillStyle = item.color
  }
  ctx.fillText(text, 0, 0)
  ctx.restore()
}

// Draws the text item centered at (0,0) in the caller's transform.
function renderStyledText(ctx: CanvasRenderingContext2D, item: EcItem) {
  if (!item.text) return
  const pattern = item.fillType === 'pattern' ? ctx.createPattern(makePattern(item), 'repeat') : null
  const warp = item.warp ?? 'none'
  if (warp === 'none') { paintGlyph(ctx, item, item.text, 0, 0, 0, pattern); return }
  const a = (item.warpAmount ?? 50) / 100
  _measureCtx.font = textFont(item)
  const chars = [...item.text]
  const widths = chars.map(ch => _measureCtx.measureText(ch).width)
  const total = widths.reduce((p, c) => p + c, 0)
  let cx = -total / 2
  chars.forEach((ch, i) => {
    const x = cx + widths[i] / 2; cx += widths[i]
    const t = total > 0 ? Math.max(-1, Math.min(1, x / (total / 2))) : 0
    let dy = 0, rot = 0
    if (warp === 'arch-up') { dy = -a * item.size * 0.55 * (1 - t * t); rot = (t * a * 0.5) }
    else if (warp === 'arch-down') { dy = a * item.size * 0.55 * (1 - t * t); rot = (-t * a * 0.5) }
    else if (warp === 'wave') { dy = a * item.size * 0.3 * Math.sin(t * Math.PI * 1.2); rot = a * 0.3 * Math.cos(t * Math.PI * 1.2) }
    paintGlyph(ctx, item, ch, x, dy, rot, pattern)
  })
}

function renderCanvas(
  canvas: HTMLCanvasElement,
  bgColor: string, bgImg: HTMLImageElement | null,
  borderPad: number | null, borderWidth: number, borderColor: string,
  items: EcItem[], stampImg: HTMLImageElement | null,
  charaImgCache: Map<string, HTMLImageElement>,
  customImgCache: Map<string, HTMLImageElement>,
) {
  const ctx = canvas.getContext('2d'); if (!ctx) return
  ctx.clearRect(0, 0, CW, CH)
  if (bgImg && bgImg.complete && bgImg.naturalWidth > 0) {
    ctx.drawImage(bgImg, 0, 0, CW, CH)
  } else {
    ctx.fillStyle = bgColor; ctx.fillRect(0, 0, CW, CH)
  }
  if (borderPad !== null) {
    const p = borderPad + borderWidth / 2
    ctx.strokeStyle = borderColor; ctx.lineWidth = borderWidth
    ctx.strokeRect(p, p, CW - p*2, CH - p*2)
  }
  for (const item of items) {
    ctx.save(); ctx.translate(item.x, item.y); ctx.rotate(item.rotation*Math.PI/180)
    if (item.type === 'kyumouka') {
      if (stampImg && stampImg.complete && stampImg.naturalWidth > 0)
        drawStampWithMask(ctx, stampImg, item.color, item.size)
    } else if (item.type === 'chara') {
      const k = `${item.charaKey}_${item.pose}`
      const img = charaImgCache.get(k)
      if (img && img.complete && img.naturalWidth > 0) {
        const aspect = img.naturalHeight / img.naturalWidth
        const w = item.size
        const h = w * aspect
        ctx.drawImage(img, -w/2, -h/2, w, h)
      }
    } else if (item.type === 'text') {
      renderStyledText(ctx, item)
    } else if (item.type === 'imgstamp') {
      const img = item.imgStampId ? customImgCache.get(item.imgStampId) : undefined
      if (img && img.complete && img.naturalWidth > 0) {
        ctx.drawImage(img, -item.size / 2, -item.size / 2, item.size, item.size)
      }
    } else {
      ctx.font = `${item.size}px serif`
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
      ctx.fillText(item.emoji, 0, 0)
    }
    ctx.restore()
  }
}

function loadHistory(): HistoryEntry[] {
  try { return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]') } catch { return [] }
}
function persistHistory(entries: HistoryEntry[]) {
  localStorage.setItem(HISTORY_KEY, JSON.stringify(entries))
}


// Text layer — renders styled text to a <canvas> so preview matches export exactly
function TextLayer({ item, scale, baseStyle, onPointerDown, onPointerMove, onPointerUp, onPointerCancel }: {
  item: EcItem; scale: number
  baseStyle: React.CSSProperties
  onPointerDown: (e: React.PointerEvent) => void
  onPointerMove: (e: React.PointerEvent) => void
  onPointerUp: () => void; onPointerCancel: () => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const m = measureStyledText(item)
  useEffect(() => {
    const canvas = canvasRef.current; if (!canvas) return
    const ctx = canvas.getContext('2d'); if (!ctx) return
    ctx.clearRect(0, 0, m.w, m.h)
    ctx.save(); ctx.translate(m.w / 2, m.midY)
    renderStyledText(ctx, item)
    ctx.restore()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.text, item.size, item.bold, item.color, item.fillType, item.gradColor, item.pattern, item.patternColor, item.strokeWidth, item.strokeColor, item.strokeWidth2, item.strokeColor2, item.shadowOn, item.shadowColor, item.warp, item.warpAmount, m.w, m.h, m.midY])
  return (
    <canvas
      ref={canvasRef}
      width={m.w} height={m.h}
      style={{ ...baseStyle, width: m.w * scale, height: m.h * scale, cursor: 'move', display: 'block' }}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove}
      onPointerUp={onPointerUp} onPointerCancel={onPointerCancel}
    />
  )
}

// Stamp layer — draws to a <canvas> element directly (most reliable cross-browser)
function KyumoukaLayer({ item, scale, stampImg, baseStyle, onPointerDown, onPointerMove, onPointerUp, onPointerCancel }: {
  item: EcItem; scale: number; stampImg: HTMLImageElement | null
  baseStyle: React.CSSProperties
  onPointerDown: (e: React.PointerEvent) => void
  onPointerMove: (e: React.PointerEvent) => void
  onPointerUp: () => void; onPointerCancel: () => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    if (!stampImg) return
    const draw = () => {
      const canvas = canvasRef.current; if (!canvas) return
      if (stampImg.naturalWidth === 0) return
      const sz = item.size * scale
      const W = Math.round(sz)
      const H = Math.round(sz * STAMP_ASPECT)
      canvas.width = W
      canvas.height = H
      canvas.style.width = W + 'px'
      canvas.style.height = H + 'px'
      const ctx = canvas.getContext('2d'); if (!ctx) return
      ctx.fillStyle = item.color
      ctx.fillRect(0, 0, W, H)
      ctx.globalCompositeOperation = 'destination-in'
      ctx.drawImage(stampImg, 0, 0, W, H)
    }
    if (!stampImg.complete) {
      stampImg.addEventListener('load', draw, { once: true })
      return () => stampImg.removeEventListener('load', draw)
    }
    draw()
  }, [item.size, item.color, scale, stampImg])

  return (
    <canvas
      ref={canvasRef}
      style={{ ...baseStyle, display: 'block', cursor: 'move' }}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove}
      onPointerUp={onPointerUp} onPointerCancel={onPointerCancel}
    />
  )
}

// Separate component so useBottomSheet resets each time the panel is opened
function HistoryPanel({ history, onLoad, onClose }: {
  history: HistoryEntry[]
  onLoad: (entry: HistoryEntry) => void
  onClose: () => void
}) {
  const { closing, handleClose, sheetRef, dragHandleProps } = useBottomSheet(onClose)
  return (
    <div className={`eyecatch-history-overlay${closing ? ' closing' : ''}`} onClick={handleClose}>
      <div
        ref={sheetRef}
        className={`eyecatch-history-panel${closing ? ' sheet-leaving' : ''}`}
        onClick={e => e.stopPropagation()}
      >
        <div className="sheet-drag-handle-area" {...dragHandleProps}>
          <div className="sheet-drag-handle"/>
        </div>
        <div className="eyecatch-history-header">
          <span className="eyecatch-section-title" style={{margin:0}}>履歴</span>
          <button className="icon-btn" onClick={handleClose} aria-label="閉じる">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>
        {history.length === 0 ? (
          <p className="eyecatch-history-empty">まだ履歴がありません。ダウンロード時に自動保存されます。</p>
        ) : history.map((entry, i) => (
          <button key={i} className="eyecatch-history-item" onClick={() => { onLoad(entry); handleClose() }}>
            {entry.thumbnail
              ? <img src={entry.thumbnail} className="eyecatch-history-thumb" alt=""/>
              : <span className="eyecatch-history-swatch" style={{background:entry.bgColor}}/>
            }
            <span className="eyecatch-history-ts">{entry.ts}</span>
            <span className="eyecatch-history-arrow">›</span>
          </button>
        ))}
      </div>
    </div>
  )
}

export function EyecatchCreator() {
  const goTo = useAppStore(s => s.goTo)
  const user = useAppStore(s => s.user)
  const githubToken = useAppStore(s => s.githubToken)
  const { closing, handleBack } = useSlideBack(() => goTo('home'))

  const charKey = user?.character ?? 'kuma'

  // 背景画像・画像スタンプの登録上限は、もともとローカル（IndexedDB）だけに
  // 保存する前提の容量制限だった。GitHub連携済みならGitHub側に保管されるため
  // 実質無制限にしてよい（仕様書のGitHub連携の切り口を参照）。
  const bgMax = githubToken ? Infinity : BG_MAX
  const stampMax = githubToken ? Infinity : STAMP_MAX

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<DragState | null>(null)
  const scaleRef = useRef(1)
  const itemsRef = useRef<EcItem[]>([])
  const selectedIdRef = useRef<string | null>(null)
  const pendingEmojiRef = useRef<string | null>(null)
  const pendingCharaRef = useRef<'normal' | 'write' | 'rest' | null>(null)
  const pendingCustomRef = useRef<string | null>(null)
  const charKeyRef = useRef(charKey)
  const textModeRef = useRef(false)
  const modeRef = useRef<'stamp' | 'edit'>('stamp')
  const editingIdRef = useRef<string | null>(null)
  const editingIdRef2 = useRef<string | null>(null)
  const stampImgRef = useRef<HTMLImageElement | null>(null)
  const charaImgCacheRef = useRef<Map<string, HTMLImageElement>>(new Map())
  const customImgCacheRef = useRef<Map<string, HTMLImageElement>>(new Map())
  const editInputRef = useRef<HTMLInputElement>(null)
  const editTextRef = useRef('')
  const lastTapRef = useRef<{ id: string; time: number } | null>(null)

  const [scale, setScale] = useState(1)
  const [bgColor, setBgColor] = useState('#ffffff')
  const [borderPad, setBorderPad] = useState<number | null>(null)
  const [borderWidth, setBorderWidth] = useState(4)
  const [borderColor, setBorderColor] = useState('#000000')
  const [items, setItems] = useState<EcItem[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [pendingEmoji, setPendingEmoji] = useState<string | null>(null)
  const [pendingChara, setPendingChara] = useState<'normal' | 'write' | 'rest' | null>(null)
  const [showPosePicker, setShowPosePicker] = useState(false)
  const [textMode, setTextMode] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const [history, setHistory] = useState<HistoryEntry[]>(loadHistory)
  const [mode, setMode] = useState<'stamp' | 'edit'>('stamp')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editText, setEditText] = useState('')
  const [saveImageUrl, setSaveImageUrl] = useState<string | null>(null)

  // Background image state
  const [bgImageId, setBgImageId] = useState<string | null>(null)
  const [bgImages, setBgImages] = useState<BgImage[]>([])
  const [showBgPicker, setShowBgPicker] = useState(false)
  const [bgCropSrc, setBgCropSrc] = useState<string | null>(null)
  const bgImgRef = useRef<HTMLImageElement | null>(null)
  const [bgImgVersion, setBgImgVersion] = useState(0)

  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [showClearConfirm, setShowClearConfirm] = useState(false)

  // Image stamp state
  const [customStampImages, setCustomStampImages] = useState<StampImage[]>([])
  const [showStampPicker, setShowStampPicker] = useState(false)
  const [stampCropSrc, setStampCropSrc] = useState<string | null>(null)
  const [pendingCustom, setPendingCustom] = useState<string | null>(null)

  scaleRef.current = scale
  itemsRef.current = items
  selectedIdRef.current = selectedId
  pendingEmojiRef.current = pendingEmoji
  pendingCharaRef.current = pendingChara
  pendingCustomRef.current = pendingCustom
  charKeyRef.current = charKey
  textModeRef.current = textMode
  modeRef.current = mode
  editingIdRef.current = editingId
  editingIdRef2.current = editingId
  editTextRef.current = editText

  const ensureCharaImg = (key: string, pose: string): HTMLImageElement => {
    const k = `${key}_${pose}`
    const cache = charaImgCacheRef.current
    if (!cache.has(k)) {
      const img = new Image()
      img.src = charImgSrc(key, pose)
      cache.set(k, img)
    }
    return cache.get(k)!
  }

  useEffect(() => {
    const img = new Image()
    img.src = STAMP_MASK_URL
    stampImgRef.current = img
  }, [])

  useEffect(() => {
    const el = wrapRef.current; if (!el) return
    const update = () => { const s = el.offsetWidth / CW; setScale(s); scaleRef.current = s }
    update()
    const ro = new ResizeObserver(update); ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Canvas shows bg + border only; items are rendered as DOM layers
  useEffect(() => {
    const canvas = canvasRef.current; if (!canvas) return
    const ctx = canvas.getContext('2d'); if (!ctx) return
    ctx.clearRect(0, 0, CW, CH)
    const bgImg = bgImgRef.current
    if (bgImg && bgImg.complete && bgImg.naturalWidth > 0) {
      ctx.drawImage(bgImg, 0, 0, CW, CH)
    } else {
      ctx.fillStyle = bgColor; ctx.fillRect(0, 0, CW, CH)
    }
    if (borderPad !== null) {
      const p = borderPad + borderWidth / 2
      ctx.strokeStyle = borderColor; ctx.lineWidth = borderWidth
      ctx.strokeRect(p, p, CW - p*2, CH - p*2)
    }
  }, [bgColor, borderPad, borderWidth, borderColor, bgImgVersion])

  // Live-sync editText into the item while editing
  useEffect(() => {
    if (!editingId) return
    setItems(prev => prev.map(it => it.id === editingId ? { ...it, text: editText } : it))
  }, [editText, editingId])

  useEffect(() => {
    if (editingId) setTimeout(() => editInputRef.current?.focus(), 50)
  }, [editingId])

  // Load custom stamp images from IndexedDB on mount
  useEffect(() => {
    openStampDB().then(db => {
      const req = db.transaction(STAMP_STORE, 'readonly').objectStore(STAMP_STORE).getAll()
      req.onsuccess = () => {
        const stamps = (req.result as StampImage[]).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        setCustomStampImages(stamps)
        stamps.forEach(s => {
          const img = new Image(); img.src = s.dataUrl
          customImgCacheRef.current.set(s.id, img)
        })
      }
    }).catch(() => {})
  }, [])

  const saveStampImage = async (dataUrl: string) => {
    const entry: StampImage = { id: Math.random().toString(36).slice(2, 10), dataUrl, createdAt: new Date().toISOString() }
    const db = await openStampDB()
    await new Promise<void>((res, rej) => {
      const req = db.transaction(STAMP_STORE, 'readwrite').objectStore(STAMP_STORE).put(entry)
      req.onsuccess = () => res(); req.onerror = () => rej(req.error)
    })
    const img = new Image(); img.src = dataUrl
    customImgCacheRef.current.set(entry.id, img)
    setCustomStampImages(prev => [...prev, entry])
    scheduleIdbSync('stampImages')
  }

  const deleteStampImage = async (id: string) => {
    const db = await openStampDB()
    await new Promise<void>((res, rej) => {
      const req = db.transaction(STAMP_STORE, 'readwrite').objectStore(STAMP_STORE).delete(id)
      req.onsuccess = () => res(); req.onerror = () => rej(req.error)
    })
    customImgCacheRef.current.delete(id)
    setCustomStampImages(prev => prev.filter(s => s.id !== id))
    if (pendingCustom === id) { setPendingCustom(null); pendingCustomRef.current = null }
    scheduleIdbSync('stampImages', id)
  }

  // Load bg images from IndexedDB on mount
  useEffect(() => {
    openBgDB().then(db => {
      const req = db.transaction(BG_STORE, 'readonly').objectStore(BG_STORE).getAll()
      req.onsuccess = () => setBgImages((req.result as BgImage[]).sort((a, b) => a.createdAt.localeCompare(b.createdAt)))
    }).catch(() => {})
  }, [])

  // Load bg image element when selection changes
  useEffect(() => {
    if (!bgImageId) { bgImgRef.current = null; setBgImgVersion(v => v + 1); return }
    const found = bgImages.find(b => b.id === bgImageId)
    if (!found) { bgImgRef.current = null; setBgImgVersion(v => v + 1); return }
    const img = new Image()
    img.onload = () => { bgImgRef.current = img; setBgImgVersion(v => v + 1) }
    img.src = found.dataUrl
  }, [bgImageId, bgImages])

  const saveBgImage = async (dataUrl: string) => {
    const entry: BgImage = { id: Math.random().toString(36).slice(2, 10), dataUrl, createdAt: new Date().toISOString() }
    const db = await openBgDB()
    await new Promise<void>((res, rej) => {
      const req = db.transaction(BG_STORE, 'readwrite').objectStore(BG_STORE).put(entry)
      req.onsuccess = () => res(); req.onerror = () => rej(req.error)
    })
    setBgImages(prev => [...prev, entry])
    setBgImageId(entry.id)
    scheduleIdbSync('bgImages')
  }

  const deleteBgImage = async (id: string) => {
    const db = await openBgDB()
    await new Promise<void>((res, rej) => {
      const req = db.transaction(BG_STORE, 'readwrite').objectStore(BG_STORE).delete(id)
      req.onsuccess = () => res(); req.onerror = () => rej(req.error)
    })
    setBgImages(prev => prev.filter(b => b.id !== id))
    if (bgImageId === id) setBgImageId(null)
    scheduleIdbSync('bgImages', id)
  }

  const confirmEditStable = () => {
    const id = editingIdRef2.current; if (!id) return
    const trimmed = editTextRef.current.trim()
    setItems(prev =>
      trimmed
        ? prev.map(it => it.id === id ? { ...it, text: trimmed } : it)
        : prev.filter(it => it.id !== id)
    )
    setEditingId(null); editingIdRef.current = null; editingIdRef2.current = null
    setEditText(''); editTextRef.current = ''
  }
  const confirmEdit = confirmEditStable

  const switchMode = (m: 'stamp' | 'edit') => {
    confirmEditStable()
    if (m === 'stamp') { setSelectedId(null); selectedIdRef.current = null }
    else {
      setPendingEmoji(null); setTextMode(false)
      setPendingChara(null); pendingCharaRef.current = null
      setPendingCustom(null); pendingCustomRef.current = null
      setShowPosePicker(false)
    }
    setMode(m); modeRef.current = m
  }

  const startDrag = (e: React.PointerEvent, item: EcItem, dragMode: DragState['mode']) => {
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    dragRef.current = {
      itemId: item.id, mode: dragMode,
      startX: e.clientX, startY: e.clientY,
      origX: item.x, origY: item.y, origSize: item.size,
    }
  }

  const onDragMove = (e: React.PointerEvent) => {
    const drag = dragRef.current; if (!drag) return
    const rect = wrapRef.current?.getBoundingClientRect(); if (!rect) return
    const sc = scaleRef.current
    setItems(prev => prev.map(it => {
      if (it.id !== drag.itemId) return it
      if (drag.mode === 'move') return {
        ...it,
        x: drag.origX + (e.clientX - drag.startX) / sc,
        y: drag.origY + (e.clientY - drag.startY) / sc,
      }
      if (drag.mode === 'resize') {
        const cx = drag.origX * sc + rect.left
        const cy = drag.origY * sc + rect.top
        return { ...it, size: Math.max(20, Math.hypot(e.clientX - cx, e.clientY - cy) * Math.SQRT2 / sc) }
      }
      if (drag.mode === 'rotate') {
        const cx = drag.origX * sc + rect.left
        const cy = drag.origY * sc + rect.top
        return { ...it, rotation: Math.atan2(e.clientY - cy, e.clientX - cx) * 180 / Math.PI + 90 }
      }
      return it
    }))
  }
  const onDragUp = () => { dragRef.current = null }

  const bringToFront = (id: string) => {
    setItems(prev => {
      const idx = prev.findIndex(it => it.id === id)
      if (idx < 0 || idx === prev.length - 1) return prev
      const next = [...prev]
      const [item] = next.splice(idx, 1)
      return [...next, item]
    })
  }

  const onItemDown = (e: React.PointerEvent, item: EcItem) => {
    e.stopPropagation()
    if (modeRef.current !== 'edit') return

    // Double-tap to bring to front
    const now = Date.now()
    const last = lastTapRef.current
    if (last && last.id === item.id && now - last.time < 300) {
      lastTapRef.current = null
      bringToFront(item.id)
      return
    }
    lastTapRef.current = { id: item.id, time: now }

    if (editingIdRef.current && editingIdRef.current !== item.id) confirmEditStable()
    setSelectedId(item.id); selectedIdRef.current = item.id
    if (item.type === 'text') {
      setEditingId(item.id); editingIdRef.current = item.id; editingIdRef2.current = item.id
      setEditText(item.text); editTextRef.current = item.text
      setTimeout(() => editInputRef.current?.focus(), 50)
      return
    }
    startDrag(e, item, 'move')
  }

  const onHandleDown = (e: React.PointerEvent, item: EcItem, hMode: 'resize' | 'rotate') => {
    e.stopPropagation()
    startDrag(e, item, hMode)
  }

  const onWrapDown = (e: React.PointerEvent) => {
    if (editingIdRef.current) confirmEditStable()
    if (modeRef.current === 'edit') { setSelectedId(null); selectedIdRef.current = null; return }
    const rect = wrapRef.current?.getBoundingClientRect(); if (!rect) return
    const sc = scaleRef.current
    const cx = (e.clientX - rect.left) / sc
    const cy = (e.clientY - rect.top) / sc
    if (pendingEmojiRef.current !== null) {
      setItems(prev => [...prev, { id:nid(), type:'emoji', emoji:pendingEmojiRef.current!, text:'', x:cx, y:cy, size:120, rotation:0, color:'#000', bold:false }])
    } else if (pendingCharaRef.current !== null) {
      const pose = pendingCharaRef.current
      const key = charKeyRef.current
      ensureCharaImg(key, pose)
      setItems(prev => [...prev, { id:nid(), type:'chara', emoji:'', text:'', x:cx, y:cy, size:300, rotation:0, color:'#000', bold:false, charaKey:key, pose }])
    } else if (pendingCustomRef.current !== null) {
      const imgStampId = pendingCustomRef.current
      setItems(prev => [...prev, { id: nid(), type: 'imgstamp', emoji: '', text: '', x: cx, y: cy, size: 200, rotation: 0, color: '#000', bold: false, imgStampId }])
    } else if (textModeRef.current) {
      const id = nid()
      setItems(prev => [...prev, { id, type:'text', emoji:'', text:'', x:cx, y:cy, size:DEFAULT_TEXT_SIZE, rotation:0, color:DEFAULT_TEXT_COLOR, bold:false }])
      setSelectedId(id); selectedIdRef.current = id
      setEditingId(id); editingIdRef.current = id; editingIdRef2.current = id
      setEditText(''); editTextRef.current = ''
      setTextMode(false); textModeRef.current = false
      setMode('edit'); modeRef.current = 'edit'
      setTimeout(() => editInputRef.current?.focus(), 50)
    }
  }

  function placeKyumouka() {
    const id = nid()
    const item: EcItem = { id, type:'kyumouka', emoji:'', text:'', x:CW/2, y:CH/2, size:600, rotation:0, color:DEFAULT_STAMP_COLOR, bold:false }
    setItems(prev => [...prev.filter(it => it.type!=='kyumouka'), item])
    setSelectedId(id); selectedIdRef.current = id
    setPendingEmoji(null); setTextMode(false)
    setMode('edit'); modeRef.current = 'edit'
  }

  const clear = () => {
    setItems([]); setSelectedId(null); selectedIdRef.current = null
    setPendingEmoji(null); setTextMode(false)
    setPendingChara(null); pendingCharaRef.current = null
    setShowPosePicker(false)
    setEditingId(null); editingIdRef.current = null; editingIdRef2.current = null
    setEditText(''); editTextRef.current = ''
  }

  const download = () => {
    const canvas = canvasRef.current; if (!canvas) return
    if (editingId) confirmEdit()
    const snapshot = itemsRef.current
    const ts = new Date().toLocaleString('ja-JP', {year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})
    setSelectedId(null)
    setTimeout(() => {
      // Composite all layers to canvas for download
      renderCanvas(canvas, bgColor, bgImgRef.current, borderPad, borderWidth, borderColor, snapshot, stampImgRef.current, charaImgCacheRef.current, customImgCacheRef.current)
      const dataUrl = canvas.toDataURL('image/png')
      const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
      if (isIOS) {
        setSaveImageUrl(dataUrl)
      } else {
        const a = document.createElement('a'); a.href = dataUrl; a.download = 'eyecatch.png'; a.click()
      }
      // Thumbnail at 1/4 scale for history preview
      const tw = Math.round(CW / 4), th = Math.round(CH / 4)
      const tc = document.createElement('canvas'); tc.width = tw; tc.height = th
      tc.getContext('2d')?.drawImage(canvas, 0, 0, tw, th)
      const thumbnail = tc.toDataURL('image/jpeg', 0.72)
      // Restore canvas to bg+border only
      const ctx = canvas.getContext('2d')
      if (ctx) {
        ctx.clearRect(0, 0, CW, CH)
        ctx.fillStyle = bgColor; ctx.fillRect(0, 0, CW, CH)
        if (borderPad !== null) {
          const p = borderPad + borderWidth / 2
          ctx.strokeStyle = borderColor; ctx.lineWidth = borderWidth
          ctx.strokeRect(p, p, CW - p*2, CH - p*2)
        }
      }
      setHistory(prev => {
        const entry: HistoryEntry = { ts, bgColor, bgImageId, borderPad, borderWidth, borderColor, items: snapshot, thumbnail }
        const next = [entry, ...prev].slice(0, HISTORY_MAX)
        persistHistory(next); return next
      })
    }, 50)
  }

  const loadFromHistory = (entry: HistoryEntry) => {
    setBgColor(entry.bgColor); setBgImageId(entry.bgImageId ?? null)
    setBorderPad(entry.borderPad)
    setBorderWidth(entry.borderWidth ?? 4); setBorderColor(entry.borderColor)
    setItems(entry.items)
    setSelectedId(null); selectedIdRef.current = null
    setEditingId(null); editingIdRef.current = null; editingIdRef2.current = null
    setEditText(''); editTextRef.current = ''
  }

  const updateSelItem = (patch: Partial<EcItem>) =>
    setItems(prev => prev.map(it => it.id === selectedId ? {...it, ...patch} : it))

  const selItem = items.find(it => it.id === selectedId)
  const isPlacing = mode === 'stamp' && (pendingEmoji !== null || textMode || pendingChara !== null || pendingCustom !== null)

  // SVG handles for the selected item — shown whenever selected in edit mode
  let svgHandles: React.ReactNode = null
  if (selItem && mode === 'edit') {
    const h = getHandles(selItem, scale)
    const hs = (selItem.size / 2) * scale
    const cx = selItem.x * scale, cy = selItem.y * scale
    const rot = selItem.rotation * Math.PI / 180
    const cos = Math.cos(rot), sin = Math.sin(rot)
    const rp = (lx: number, ly: number) => `${cx+lx*cos-ly*sin},${cy+lx*sin+ly*cos}`
    const box = `${rp(-hs,-hs)} ${rp(hs,-hs)} ${rp(hs,hs)} ${rp(-hs,hs)}`
    svgHandles = (
      <svg style={{position:'absolute',inset:0,width:'100%',height:'100%',overflow:'visible',pointerEvents:'none',zIndex:10}}>
        <polygon points={box} fill="none" stroke="#3b82f6" strokeWidth={2} strokeDasharray="5 4"/>
        <line x1={h.tm.x} y1={h.tm.y} x2={h.rh.x} y2={h.rh.y} stroke="#3b82f6" strokeWidth={1.5}/>
        {[h.tl,h.tr,h.bl,h.br].map((p,i) => (
          <circle key={i} cx={p.x} cy={p.y} r={HANDLE_R} fill="white" stroke="#3b82f6" strokeWidth={2}
            style={{pointerEvents:'all', cursor:'nwse-resize'} as React.CSSProperties}
            onPointerDown={(e: React.PointerEvent<SVGCircleElement>) => onHandleDown(e as unknown as React.PointerEvent, selItem, 'resize')}
            onPointerMove={(e: React.PointerEvent<SVGCircleElement>) => onDragMove(e as unknown as React.PointerEvent)}
            onPointerUp={onDragUp} onPointerCancel={onDragUp}
          />
        ))}
        <circle cx={h.rh.x} cy={h.rh.y} r={HANDLE_R} fill="#3b82f6"
          style={{pointerEvents:'all', cursor:'grab'} as React.CSSProperties}
          onPointerDown={(e: React.PointerEvent<SVGCircleElement>) => onHandleDown(e as unknown as React.PointerEvent, selItem, 'rotate')}
          onPointerMove={(e: React.PointerEvent<SVGCircleElement>) => onDragMove(e as unknown as React.PointerEvent)}
          onPointerUp={onDragUp} onPointerCancel={onDragUp}
        />
      </svg>
    )
  }

  return (
    <div className={`screen-scroll eyecatch-screen${closing ? ' screen-slide-out' : ''}`}>
      <div className="subscreen-header">
        <div className="subscreen-title-row">
          <button className="back-btn" onClick={handleBack}>‹</button>
          <h2 className="subscreen-title">アイキャッチ作成</h2>
        </div>
        <div className="eyecatch-header-actions">
          <button className="icon-btn" onClick={() => setShowClearConfirm(true)} aria-label="クリア">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
              <path d="M10 11v6M14 11v6"/><path d="M9 6V4h6v2"/>
            </svg>
          </button>
          <button className="icon-btn" onClick={() => setShowHistory(true)} aria-label="履歴">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>
            </svg>
          </button>
          <button className="btn-primary eyecatch-dl-btn" onClick={download}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
              <polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>
            </svg>
            DL
          </button>
        </div>
      </div>

      {/* Canvas area — canvas shows bg+border; items are DOM layers on top */}
      <div
        className="eyecatch-canvas-wrap"
        ref={wrapRef}
        style={{ cursor: isPlacing ? 'crosshair' : 'default' }}
        onPointerDown={onWrapDown}
      >
        <canvas
          ref={canvasRef}
          width={CW} height={CH}
          style={{ width:'100%', height:'auto', display:'block', pointerEvents:'none' }}
        />

        {/* DOM item layers */}
        {items.map(item => {
          const isEditing = editingId === item.id
          const baseStyle: React.CSSProperties = {
            position: 'absolute',
            left: item.x * scale,
            top: item.y * scale,
            transform: `translate(-50%,-50%) rotate(${item.rotation}deg)`,
            userSelect: 'none',
            touchAction: 'none',
            pointerEvents: mode === 'edit' ? 'auto' : 'none',
            zIndex: isEditing ? 8 : 3,
          }

          if (item.type === 'emoji') {
            return (
              <div key={item.id}
                style={{...baseStyle, fontSize:item.size*scale, lineHeight:1, cursor:'move'}}
                onPointerDown={e=>onItemDown(e,item)} onPointerMove={onDragMove}
                onPointerUp={onDragUp} onPointerCancel={onDragUp}>
                {item.emoji}
              </div>
            )
          }

          if (item.type === 'kyumouka') {
            return (
              <KyumoukaLayer
                key={item.id}
                item={item} scale={scale} stampImg={stampImgRef.current}
                baseStyle={baseStyle}
                onPointerDown={e=>onItemDown(e,item)} onPointerMove={onDragMove}
                onPointerUp={onDragUp} onPointerCancel={onDragUp}
              />
            )
          }

          if (item.type === 'chara') {
            const src = charImgSrc(item.charaKey ?? 'kuma', item.pose ?? 'normal')
            return (
              <img key={item.id}
                src={src}
                style={{ ...baseStyle, width: item.size * scale, height: 'auto', cursor: 'move', display: 'block' }}
                draggable={false}
                onPointerDown={e=>onItemDown(e,item)} onPointerMove={onDragMove}
                onPointerUp={onDragUp} onPointerCancel={onDragUp}
              />
            )
          }

          if (item.type === 'imgstamp') {
            const stampData = customStampImages.find(s => s.id === item.imgStampId)
            if (!stampData) return null
            return (
              <img key={item.id}
                src={stampData.dataUrl}
                style={{ ...baseStyle, width: item.size * scale, height: item.size * scale, cursor: 'move', display: 'block', objectFit: 'cover', borderRadius: 0 }}
                draggable={false}
                onPointerDown={e => onItemDown(e, item)} onPointerMove={onDragMove}
                onPointerUp={onDragUp} onPointerCancel={onDragUp}
              />
            )
          }

          if (item.type === 'text') {
            if (isEditing) {
              return (
                <div key={item.id} style={{...baseStyle, display:'flex', flexDirection:'column', alignItems:'center'}}>
                  {/* Drag grip — drag this to move the text item */}
                  <div
                    style={{width:48,height:10,background:'#3b82f6',borderRadius:5,cursor:'grab',touchAction:'none',marginBottom:6,flexShrink:0}}
                    onPointerDown={e=>{e.stopPropagation();startDrag(e,item,'move')}}
                    onPointerMove={onDragMove} onPointerUp={onDragUp} onPointerCancel={onDragUp}
                  />
                  <input
                    ref={editInputRef}
                    className="eyecatch-text-inline-input"
                    style={{
                      fontSize: Math.max(12, item.size*scale),
                      fontWeight: item.bold?900:400,
                      color: item.color,
                      minWidth: Math.max(80, (editText.length||4)*item.size*scale*0.55+32),
                    }}
                    value={editText}
                    onChange={e=>{setEditText(e.target.value);editTextRef.current=e.target.value}}
                    onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();confirmEdit()}}}
                    onPointerDown={e=>e.stopPropagation()}
                    placeholder="テキスト"
                  />
                </div>
              )
            }
            if (item.text) {
              return (
                <TextLayer
                  key={item.id}
                  item={item} scale={scale} baseStyle={baseStyle}
                  onPointerDown={e=>onItemDown(e,item)} onPointerMove={onDragMove}
                  onPointerUp={onDragUp} onPointerCancel={onDragUp}
                />
              )
            }
            return (
              <div key={item.id} style={{
                ...baseStyle,
                fontSize: item.size*scale,
                fontWeight: item.bold?900:400,
                color: item.color,
                whiteSpace: 'nowrap',
                lineHeight: 1.2,
                cursor: 'pointer',
              }}
                onPointerDown={e=>onItemDown(e,item)} onPointerMove={onDragMove}
                onPointerUp={onDragUp} onPointerCancel={onDragUp}>
                {mode==='edit' ? '▎' : ''}
              </div>
            )
          }
          return null
        })}

        {/* SVG handles — resize corners + rotate */}
        {svgHandles}
      </div>

      {/* Mode toggle */}
      <div className="eyecatch-mode-row">
        <button className={`eyecatch-mode-tab${mode==='stamp'?' active':''}`} onClick={()=>switchMode('stamp')}>スタンプ追加</button>
        <button className={`eyecatch-mode-tab${mode==='edit'?' active':''}`} onClick={()=>switchMode('edit')}>編集</button>
      </div>

      {/* Selected item float bar */}
      {selItem && mode === 'edit' && (
        <div className="eyecatch-sel-bar">
          <span className="eyecatch-sel-label">選択中</span>
          {(selItem.type==='kyumouka'||selItem.type==='text') && (
            <label className="eyecatch-color-lbl">
              <span className="eyecatch-color-dot" style={{background:selItem.color}}/>
              <span>色</span>
              <input type="color" value={selItem.color} onChange={e=>updateSelItem({color:e.target.value})}/>
            </label>
          )}
          {selItem.type==='text' && (
            <button
              className={`eyecatch-mode-btn${selItem.bold?' active':''}`}
              style={{fontWeight:900, padding:'4px 10px'}}
              onClick={()=>updateSelItem({bold:!selItem.bold})}
            >B</button>
          )}
          {editingId && (
            <button className="btn-primary" style={{fontSize:13,padding:'4px 12px'}} onClick={confirmEdit}>確定</button>
          )}
          <button className="btn-secondary eyecatch-del-btn" onClick={() => setShowDeleteConfirm(true)}>
            削除
          </button>
          <button className="icon-btn" onClick={()=>{confirmEditStable();setSelectedId(null);selectedIdRef.current=null}} aria-label="選択解除">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>
      )}


      {/* Text style panel */}
      {selItem && selItem.type === 'text' && mode === 'edit' && (
        <div className="eyecatch-section">
          <p className="eyecatch-section-title">文字の装飾</p>
          <div className="eyecatch-row" style={{ flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            <span style={{ fontSize: 12, color: 'var(--text-sub)' }}>プリセット</span>
            <button className="eyecatch-mode-btn" onClick={() => updateSelItem({ fillType: 'solid', strokeWidth: 10, strokeColor: '#ffffff', strokeWidth2: 0, shadowOn: false, warp: 'none' })}>しろフチ袋文字</button>
            <button className="eyecatch-mode-btn" onClick={() => updateSelItem({ fillType: 'pattern', pattern: 'dots', patternColor: '#ffffff', strokeWidth: 10, strokeColor: '#ffffff', strokeWidth2: 0, shadowOn: true })}>柄＋フチ</button>
            <button className="eyecatch-mode-btn" onClick={() => updateSelItem({ fillType: 'gradient', gradColor: '#ffffff', strokeWidth: 8, strokeColor: '#ffffff', strokeWidth2: 8, strokeColor2: '#ff7b9c', shadowOn: true })}>グラデ二重フチ</button>
            <button className="eyecatch-mode-btn" onClick={() => updateSelItem({ fillType: 'solid', strokeWidth: 0, strokeWidth2: 0, shadowOn: false, warp: 'none' })}>装飾なし</button>
          </div>
          <div className="eyecatch-row" style={{ flexWrap: 'wrap', gap: 6, alignItems: 'center', marginTop: 8 }}>
            <span style={{ fontSize: 12, color: 'var(--text-sub)' }}>塗り</span>
            {([['solid', '単色'], ['gradient', 'グラデ'], ['pattern', '柄']] as const).map(([v, lbl]) => (
              <button key={v} className={`eyecatch-mode-btn${(selItem.fillType ?? 'solid') === v ? ' active' : ''}`} onClick={() => updateSelItem({ fillType: v })}>{lbl}</button>
            ))}
            {(selItem.fillType ?? 'solid') === 'gradient' && (
              <label className="eyecatch-color-lbl">
                <span className="eyecatch-color-dot" style={{ background: selItem.gradColor ?? '#ffffff' }} />
                <span>もう1色</span>
                <input type="color" value={selItem.gradColor ?? '#ffffff'} onChange={e => updateSelItem({ gradColor: e.target.value })} />
              </label>
            )}
            {(selItem.fillType ?? 'solid') === 'pattern' && (
              <>
                {([['dots', 'ドット'], ['stripes', 'ストライプ'], ['check', 'チェック'], ['stars', '星'], ['hearts', 'ハート']] as const).map(([v, lbl]) => (
                  <button key={v} className={`eyecatch-mode-btn${(selItem.pattern ?? 'dots') === v ? ' active' : ''}`} onClick={() => updateSelItem({ pattern: v })}>{lbl}</button>
                ))}
                <label className="eyecatch-color-lbl">
                  <span className="eyecatch-color-dot" style={{ background: selItem.patternColor ?? '#ffffff' }} />
                  <span>柄の色</span>
                  <input type="color" value={selItem.patternColor ?? '#ffffff'} onChange={e => updateSelItem({ patternColor: e.target.value })} />
                </label>
              </>
            )}
          </div>
          <div className="eyecatch-row" style={{ flexWrap: 'wrap', gap: 6, alignItems: 'center', marginTop: 8 }}>
            <span style={{ fontSize: 12, color: 'var(--text-sub)' }}>フチ</span>
            <input type="range" min={0} max={40} step={1} value={selItem.strokeWidth ?? 0} onChange={e => updateSelItem({ strokeWidth: Number(e.target.value) })} style={{ flex: '0 1 110px' }} />
            <span style={{ fontSize: 12, minWidth: 22 }}>{selItem.strokeWidth ?? 0}</span>
            <label className="eyecatch-color-lbl">
              <span className="eyecatch-color-dot" style={{ background: selItem.strokeColor ?? '#ffffff' }} />
              <input type="color" value={selItem.strokeColor ?? '#ffffff'} onChange={e => updateSelItem({ strokeColor: e.target.value })} />
            </label>
            <span style={{ fontSize: 12, color: 'var(--text-sub)' }}>二重フチ</span>
            <input type="range" min={0} max={40} step={1} value={selItem.strokeWidth2 ?? 0} onChange={e => updateSelItem({ strokeWidth2: Number(e.target.value) })} style={{ flex: '0 1 110px' }} />
            <span style={{ fontSize: 12, minWidth: 22 }}>{selItem.strokeWidth2 ?? 0}</span>
            <label className="eyecatch-color-lbl">
              <span className="eyecatch-color-dot" style={{ background: selItem.strokeColor2 ?? '#222222' }} />
              <input type="color" value={selItem.strokeColor2 ?? '#222222'} onChange={e => updateSelItem({ strokeColor2: e.target.value })} />
            </label>
          </div>
          <div className="eyecatch-row" style={{ flexWrap: 'wrap', gap: 6, alignItems: 'center', marginTop: 8 }}>
            <span style={{ fontSize: 12, color: 'var(--text-sub)' }}>影</span>
            <button className={`eyecatch-mode-btn${selItem.shadowOn ? ' active' : ''}`} onClick={() => updateSelItem({ shadowOn: !selItem.shadowOn })}>{selItem.shadowOn ? 'あり' : 'なし'}</button>
            {selItem.shadowOn && (
              <label className="eyecatch-color-lbl">
                <span className="eyecatch-color-dot" style={{ background: selItem.shadowColor ?? '#000000' }} />
                <input type="color" value={selItem.shadowColor ?? '#000000'} onChange={e => updateSelItem({ shadowColor: e.target.value })} />
              </label>
            )}
            <span style={{ fontSize: 12, color: 'var(--text-sub)', marginLeft: 8 }}>変形</span>
            {([['none', 'なし'], ['arch-up', 'アーチ上'], ['arch-down', 'アーチ下'], ['wave', '波']] as const).map(([v, lbl]) => (
              <button key={v} className={`eyecatch-mode-btn${(selItem.warp ?? 'none') === v ? ' active' : ''}`} onClick={() => updateSelItem({ warp: v })}>{lbl}</button>
            ))}
            {(selItem.warp ?? 'none') !== 'none' && (
              <>
                <input type="range" min={0} max={100} step={5} value={selItem.warpAmount ?? 50} onChange={e => updateSelItem({ warpAmount: Number(e.target.value) })} style={{ flex: '0 1 110px' }} />
                <span style={{ fontSize: 12, minWidth: 22 }}>{selItem.warpAmount ?? 50}</span>
              </>
            )}
          </div>
        </div>
      )}

      {/* Canvas settings */}
      <div className="eyecatch-section">
        <p className="eyecatch-section-title">
          キャンバス設定
          {pendingChara && <span className="eyecatch-placing-hint"> — 相棒スタンプ選択中・キャンバスをタップして配置</span>}
        </p>
        <div className="eyecatch-row" style={{flexWrap:'wrap',gap:10}}>
          {!bgImageId && (
            <label className="eyecatch-color-lbl">
              <span className="eyecatch-color-dot" style={{background:bgColor}}/>
              <span>背景色</span>
              <input type="color" value={bgColor} onChange={e=>setBgColor(e.target.value)}/>
            </label>
          )}
          <button className={`eyecatch-mode-btn${bgImageId ? ' active' : ''}`} onClick={() => setShowBgPicker(true)}>
            {bgImageId ? '背景画像 ✓' : '背景画像'}
          </button>
          <label className="eyecatch-inline-label">
            <span>枠線</span>
            <select className="eyecatch-select" value={borderPad??'none'}
              onChange={e=>setBorderPad(e.target.value==='none'?null:Number(e.target.value))}>
              {BORDER_PADS.map(opt=>(
                <option key={opt.label} value={opt.val??'none'}>{opt.label}</option>
              ))}
            </select>
          </label>
          {borderPad !== null && (
            <>
              <label className="eyecatch-inline-label">
                <span>太さ</span>
                <select className="eyecatch-select" value={borderWidth} onChange={e=>setBorderWidth(Number(e.target.value))}>
                  {BORDER_WIDTHS.map(w=><option key={w} value={w}>{w}px</option>)}
                </select>
              </label>
              <label className="eyecatch-color-lbl">
                <span className="eyecatch-color-dot" style={{background:borderColor}}/>
                <span>枠線色</span>
                <input type="color" value={borderColor} onChange={e=>setBorderColor(e.target.value)}/>
              </label>
            </>
          )}
        </div>
        <div className="eyecatch-row" style={{gap:8,marginTop:6}}>
          <button className="eyecatch-stamp-icon-btn" onClick={placeKyumouka} title="休もっかスタンプを配置" aria-label="休もっかスタンプを配置">
            <span className="eyecatch-stamp-mini" style={{backgroundColor:DEFAULT_STAMP_COLOR}}/>
          </button>
          <button
            className={`eyecatch-mode-btn${textMode?' active':''}`}
            onClick={()=>{
              const next=!textMode; setTextMode(next); setPendingEmoji(null)
              setPendingChara(null); pendingCharaRef.current=null; setShowPosePicker(false)
              if(next&&mode==='edit')switchMode('stamp')
            }}
            title="テキストを配置"
          >T</button>
          <button
            className={`eyecatch-stamp-icon-btn${pendingChara!==null||showPosePicker?' active':''}`}
            onClick={()=>{
              setShowPosePicker(prev=>!prev)
              setPendingEmoji(null); setTextMode(false)
              if(mode==='edit')switchMode('stamp')
            }}
            title="相棒スタンプを配置"
            aria-label="相棒スタンプを配置"
          >
            <img src={charImgSrc(charKey,'normal')} style={{width:26,height:26,objectFit:'contain'}} alt=""/>
          </button>
        </div>
        {showPosePicker && (
          <div className="eyecatch-pose-picker">
            {(['normal','write','rest'] as const).map(pose=>{
              const labels={normal:'ふつう',write:'かく',rest:'やすむ'}
              return (
                <button
                  key={pose}
                  className={`eyecatch-pose-btn${pendingChara===pose?' active':''}`}
                  onClick={()=>{
                    const wasActive=pendingChara===pose
                    setPendingChara(wasActive?null:pose)
                    pendingCharaRef.current=wasActive?null:pose
                    setShowPosePicker(false)
                    if(!wasActive){
                      setPendingEmoji(null); setTextMode(false)
                      if(mode==='edit')switchMode('stamp')
                    }
                  }}
                >
                  <img src={charImgSrc(charKey,pose)} className="eyecatch-pose-img" alt={pose}/>
                  <span>{labels[pose]}</span>
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* Emoji picker */}
      <div className="eyecatch-section">
        <p className="eyecatch-section-title">
          絵文字
          {pendingEmoji && <span className="eyecatch-placing-hint"> — {pendingEmoji} 選択中・キャンバスをタップして配置</span>}
        </p>
        <div className="eyecatch-emoji-grid">
          {EMOJIS.map(em=>(
            <button key={em} className={`eyecatch-emoji-btn${pendingEmoji===em?' active':''}`}
              onClick={()=>{
                setPendingEmoji(prev=>prev===em?null:em)
                setTextMode(false)
                setPendingChara(null); pendingCharaRef.current=null; setShowPosePicker(false)
                if(mode==='edit')switchMode('stamp')
              }}>
              {em}
            </button>
          ))}
        </div>
      </div>

      {/* Image stamp section */}
      <div className="eyecatch-section">
        <p className="eyecatch-section-title">
          画像スタンプ
          {pendingCustom && <span className="eyecatch-placing-hint"> — 選択中・キャンバスをタップして配置</span>}
        </p>
        {customStampImages.length === 0 ? (
          <button className="btn-secondary wide" onClick={() => setShowStampPicker(true)}>＋ 画像スタンプを追加</button>
        ) : (
          <div className="stamp-thumb-row">
            {customStampImages.map(s => (
              <button
                key={s.id}
                className={`stamp-thumb-btn${pendingCustom === s.id ? ' active' : ''}`}
                onClick={() => {
                  const next = pendingCustom === s.id ? null : s.id
                  setPendingCustom(next); pendingCustomRef.current = next
                  setTextMode(false); setPendingEmoji(null)
                  setPendingChara(null); pendingCharaRef.current = null; setShowPosePicker(false)
                  if (mode === 'edit') switchMode('stamp')
                }}
              >
                <img src={s.dataUrl} className="stamp-thumb-img" alt="" />
              </button>
            ))}
            {customStampImages.length < stampMax && (
              <button className="stamp-thumb-add" onClick={() => setShowStampPicker(true)}>＋</button>
            )}
          </div>
        )}
      </div>

      {saveImageUrl && (
        <div className="eyecatch-save-overlay" onClick={() => setSaveImageUrl(null)}>
          <div className="eyecatch-save-panel" onClick={e => e.stopPropagation()}>
            <p className="eyecatch-save-hint">画像を長押しして「写真に保存」してください</p>
            <img src={saveImageUrl} className="eyecatch-save-img" alt="アイキャッチ"/>
            <button className="btn-secondary wide" onClick={() => setSaveImageUrl(null)}>閉じる</button>
          </div>
        </div>
      )}

      {showHistory && (
        <HistoryPanel
          history={history}
          onLoad={loadFromHistory}
          onClose={() => setShowHistory(false)}
        />
      )}

      {showBgPicker && (
        <BgPickerPanel
          images={bgImages}
          selectedId={bgImageId}
          max={bgMax}
          onSelect={id => setBgImageId(id)}
          onAddFile={f => setBgCropSrc(URL.createObjectURL(f))}
          onDelete={deleteBgImage}
          onClose={() => setShowBgPicker(false)}
        />
      )}

      {bgCropSrc && (
        <BgCropPanel
          src={bgCropSrc}
          onConfirm={dataUrl => { saveBgImage(dataUrl); URL.revokeObjectURL(bgCropSrc); setBgCropSrc(null) }}
          onCancel={() => { URL.revokeObjectURL(bgCropSrc); setBgCropSrc(null) }}
        />
      )}

      {showClearConfirm && (
        <div className="ec-confirm-overlay" onClick={() => setShowClearConfirm(false)}>
          <div className="ec-confirm-panel" onClick={e => e.stopPropagation()}>
            <p className="ec-confirm-msg">すべてのアイテムをクリアしますか？</p>
            <div className="ec-confirm-actions">
              <button className="btn-secondary" onClick={() => setShowClearConfirm(false)}>キャンセル</button>
              <button className="btn-primary" style={{ background: '#e85d7a', borderColor: '#e85d7a' }} onClick={() => {
                clear(); setShowClearConfirm(false)
              }}>クリア</button>
            </div>
          </div>
        </div>
      )}

      {showDeleteConfirm && (
        <div className="ec-confirm-overlay" onClick={() => setShowDeleteConfirm(false)}>
          <div className="ec-confirm-panel" onClick={e => e.stopPropagation()}>
            <p className="ec-confirm-msg">このアイテムを削除しますか？</p>
            <div className="ec-confirm-actions">
              <button className="btn-secondary" onClick={() => setShowDeleteConfirm(false)}>キャンセル</button>
              <button className="btn-primary" style={{ background: '#e85d7a', borderColor: '#e85d7a' }} onClick={() => {
                setItems(prev => prev.filter(it => it.id !== selectedId))
                setSelectedId(null); selectedIdRef.current = null
                setShowDeleteConfirm(false)
              }}>削除</button>
            </div>
          </div>
        </div>
      )}

      {showStampPicker && (
        <StampPickerPanel
          images={customStampImages}
          pendingId={pendingCustom}
          max={stampMax}
          onSelect={id => { setPendingCustom(id); pendingCustomRef.current = id; if (mode === 'edit') switchMode('stamp') }}
          onAddFile={f => setStampCropSrc(URL.createObjectURL(f))}
          onDelete={deleteStampImage}
          onClose={() => setShowStampPicker(false)}
        />
      )}

      {stampCropSrc && (
        <StampCropPanel
          src={stampCropSrc}
          onConfirm={dataUrl => { saveStampImage(dataUrl); URL.revokeObjectURL(stampCropSrc); setStampCropSrc(null) }}
          onCancel={() => { URL.revokeObjectURL(stampCropSrc); setStampCropSrc(null) }}
        />
      )}
    </div>
  )
}
