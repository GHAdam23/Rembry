import { useEffect, useRef, useState } from 'react';
import { Modal } from './common';
import { Icon } from './Icon';
import { serialCandidates } from '../lib/serial';

export type ScanMode = 'barcode' | 'text';

const PRODUCT_FORMATS = ['ean_13', 'upc_a', 'upc_e', 'ean_8'] as const;

/** A US UPC-A read as EAN-13 has a leading 0; show it the way it's printed. */
const tidyCode = (v: string) => (/^0\d{12}$/.test(v) ? v.slice(1) : v);

type Detector = { detect: (src: ImageBitmapSource) => Promise<{ rawValue: string; format: string }[]> };

/** Native BarcodeDetector where the browser has one, else a bundled WebAssembly reader. */
async function getDetector(formats?: readonly string[]): Promise<Detector> {
  const native = (globalThis as { BarcodeDetector?: { new (o?: object): Detector; getSupportedFormats(): Promise<string[]> } }).BarcodeDetector;
  if (native) {
    try {
      const supported = await native.getSupportedFormats();
      const want = formats ? formats.filter((f) => supported.includes(f)) : supported;
      if (want.length) return new native({ formats: want });
    } catch {
      /* fall through to the ponyfill */
    }
  }
  const [{ BarcodeDetector, prepareZXingModule }, wasm] = await Promise.all([
    import('barcode-detector/ponyfill'),
    import('zxing-wasm/reader/zxing_reader.wasm?url'),
  ]);
  prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasm.default : prefix + path) } });
  return new BarcodeDetector(formats ? { formats: [...formats] as never } : undefined) as unknown as Detector;
}

let ocrWorker: Promise<import('tesseract.js').Worker> | null = null;
async function ocr(canvas: HTMLCanvasElement): Promise<string> {
  if (!ocrWorker) {
    ocrWorker = import('tesseract.js').then(async (T) => {
      const w = await T.createWorker('eng');
      await w.setParameters({ tessedit_pageseg_mode: T.PSM.SPARSE_TEXT, preserve_interword_spaces: '1' });
      return w;
    });
    ocrWorker.catch(() => (ocrWorker = null));
  }
  const w = await ocrWorker;
  const r = await w.recognize(canvas);
  return r.data.text;
}

/** Copies (part of) a frame to a canvas, scaled up and in greyscale for OCR. */
function frameToCanvas(src: CanvasImageSource, sw: number, sh: number, crop?: { x: number; y: number; w: number; h: number }): HTMLCanvasElement {
  const c = crop ?? { x: 0, y: 0, w: sw, h: sh };
  const scale = Math.min(2, 2000 / c.w);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(c.w * scale);
  canvas.height = Math.round(c.h * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.filter = 'grayscale(1) contrast(1.4)';
  ctx.drawImage(src, c.x, c.y, c.w, c.h, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/**
 * Camera scanner. "barcode" reads a product barcode (UPC/EAN) continuously.
 * "text" photographs a label, reads it (barcodes too) and lets you pick or fix the serial number.
 */
export function ScannerModal({ mode, onResult, onClose }: { mode: ScanMode; onResult: (v: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [camError, setCamError] = useState<string | null>(null);
  const [status, setStatus] = useState<string>('Starting camera…');
  const [shot, setShot] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<string[] | null>(null);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  // Callers pass inline functions; keep the latest without restarting the camera loop.
  const cb = useRef({ onResult, onClose });
  cb.current = { onResult, onClose };

  // camera
  useEffect(() => {
    let s: MediaStream | null = null;
    let alive = true;
    if (!navigator.mediaDevices?.getUserMedia) {
      setCamError('This browser can’t open the camera here.');
      return;
    }
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false })
      .then((st) => {
        if (!alive) return st.getTracks().forEach((t) => t.stop());
        s = st;
        setStream(st);
        if (video.current) {
          video.current.srcObject = st;
          void video.current.play();
        }
        setStatus(mode === 'barcode' ? 'Point at the barcode' : 'Fit the label in the box, then tap Capture');
      })
      .catch((e) => setCamError(e?.name === 'NotAllowedError' ? 'Camera permission was denied.' : 'No camera available.'));
    return () => {
      alive = false;
      s?.getTracks().forEach((t) => t.stop());
    };
  }, [mode]);

  // continuous barcode detection
  useEffect(() => {
    if (mode !== 'barcode' || !stream) return;
    let stop = false;
    let timer = 0;
    getDetector(PRODUCT_FORMATS)
      .then((det) => {
        const tick = async () => {
          if (stop) return;
          const v = video.current;
          if (v && v.readyState >= 2) {
            try {
              const found = await det.detect(v);
              if (found[0]?.rawValue && !stop) {
                navigator.vibrate?.(60);
                cb.current.onResult(tidyCode(found[0].rawValue));
                cb.current.onClose();
                return;
              }
            } catch {
              /* keep trying */
            }
          }
          timer = window.setTimeout(tick, 250);
        };
        void tick();
      })
      .catch(() => setStatus('Couldn’t load the barcode reader. Type the number instead.'));
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [mode, stream]);

  const analyse = async (src: CanvasImageSource, w: number, h: number, crop?: { x: number; y: number; w: number; h: number }) => {
    setBusy(true);
    try {
      const full = frameToCanvas(src, w, h);
      setShot((crop ? frameToCanvas(src, w, h, crop) : full).toDataURL('image/jpeg', 0.8));
      if (mode === 'barcode') {
        setStatus('Looking for a barcode…');
        const det = await getDetector(PRODUCT_FORMATS);
        const found = await det.detect(full);
        if (found[0]) {
          onResult(tidyCode(found[0].rawValue));
          onClose();
        } else setStatus('No barcode found in that photo. Try again closer, with good light.');
        return;
      }
      setStatus('Reading the label… (the first time takes a few seconds)');
      const det = await getDetector().catch(() => null);
      const codes = det ? (await det.detect(full).catch(() => [])).map((b) => b.rawValue) : [];
      const text = await ocr(crop ? frameToCanvas(src, w, h, crop) : full);
      const list = serialCandidates(text, codes);
      setCandidates(list);
      setValue(list[0] ?? '');
      setStatus(list.length ? 'Is this the serial number? Tap the right one or fix it.' : 'Couldn’t find a serial number. Type it, or retake with the label filling the box.');
    } catch (e) {
      setStatus(`Couldn’t read it: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const capture = () => {
    const v = video.current;
    if (!v || v.readyState < 2) return;
    const w = v.videoWidth;
    const h = v.videoHeight;
    // The guide box covers the middle 84% × 40% of the view.
    void analyse(v, w, h, { x: w * 0.08, y: h * 0.3, w: w * 0.84, h: h * 0.4 });
  };

  const fromFile = async (f: File | undefined) => {
    if (!f) return;
    const bmp = await createImageBitmap(f);
    await analyse(bmp, bmp.width, bmp.height);
  };

  const retake = () => {
    setShot(null);
    setCandidates(null);
    setStatus(mode === 'barcode' ? 'Point at the barcode' : 'Fit the label in the box, then tap Capture');
  };

  return (
    <Modal
      title={mode === 'barcode' ? 'Scan barcode' : 'Scan serial number'}
      onClose={onClose}
      footer={
        <>
          <label className="btn">
            <Icon name="upload" size={16} /> {camError ? 'Take or choose a photo' : 'Use a photo'}
            <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => void fromFile(e.target.files?.[0])} />
          </label>
          <span className="grow" />
          {candidates ? (
            <>
              <button className="btn" onClick={retake}>
                Retake
              </button>
              <button
                className="btn primary"
                disabled={!value.trim()}
                onClick={() => {
                  onResult(value.trim());
                  onClose();
                }}
              >
                <Icon name="check" size={16} /> Use this
              </button>
            </>
          ) : (
            mode === 'text' &&
            !camError && (
              <button className="btn primary" onClick={capture} disabled={busy || !stream}>
                <Icon name="camera" size={16} /> Capture
              </button>
            )
          )}
        </>
      }
    >
      <div className="scanner">
        {shot && (candidates || busy) ? (
          <img className="scanner-shot" src={shot} alt="Captured label" />
        ) : camError ? (
          <div className="scanner-empty">
            <p>{camError}</p>
            <p className="muted small">You can still take or choose a photo.</p>
          </div>
        ) : (
          <div className="scanner-view">
            <video ref={video} playsInline muted />
            <div className={`scanner-guide ${mode}`} />
          </div>
        )}
        <p className={`scanner-status ${busy ? 'busy' : ''}`}>{status}</p>
        {candidates && (
          <>
            {candidates.length > 0 && (
              <div className="chips">
                {candidates.map((c) => (
                  <button key={c} type="button" className={`chip ${c === value ? 'on' : ''}`} onClick={() => setValue(c)}>
                    {c}
                  </button>
                ))}
              </div>
            )}
            <label className="stack">
              Serial number
              <input value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" spellCheck={false} />
            </label>
          </>
        )}
      </div>
    </Modal>
  );
}

/** A small button that opens the scanner and hands back what it read. */
export function ScanButton({ mode, onResult, label }: { mode: ScanMode; onResult: (v: string) => void; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn small scan-btn" onClick={() => setOpen(true)} title={mode === 'barcode' ? 'Scan barcode with camera' : 'Read a label with the camera'}>
        <Icon name={mode === 'barcode' ? 'barcode' : 'camera'} size={14} /> {label ?? 'Scan'}
      </button>
      {open && <ScannerModal mode={mode} onResult={onResult} onClose={() => setOpen(false)} />}
    </>
  );
}
