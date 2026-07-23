import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type WheelEvent,
} from "react";
import {
  fileSrc,
  allWords,
  exportClip,
  onExportProgress,
  pickSavePath,
  makeProxy,
  onProxyProgress,
  saveProject,
  formatTimecode,
} from "../lib/pipeline";
import type { MediaInfo, Transcript, EditState, Project } from "../lib/pipeline";
import {
  PlayIcon,
  PauseIcon,
  DownloadIcon,
  BackIcon,
  SaveIcon,
} from "../components/icons";

const HIGHLIGHTS = ["#79ec7f", "#33d6e0", "#ffd36a", "#ff8fb0", "#ffffff"];
const MIN_ZOOM = 0.3; // smallest crop fraction => ~3.3x max zoom-in

const clamp = (v: number, a: number, b: number) => Math.min(Math.max(v, a), b);

export default function EditorScreen({
  media,
  transcript,
  onBack,
  initial,
}: {
  media: MediaInfo;
  transcript: Transcript;
  onBack: () => void;
  initial?: EditState;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<null | { mode: "pan" | "resize"; sx: number; sy: number; scx: number; scy: number }>(null);
  const [boxW, setBoxW] = useState(320);
  const words = useMemo(() => allWords(transcript), [transcript]);

  const duration = media.duration_secs ?? 0;
  const [current, setCurrent] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [inPt, setInPt] = useState(initial?.inPt ?? 0);
  const [outPt, setOutPt] = useState(initial?.outPt ?? Math.min(duration || 60, 60));
  const [zoom, setZoom] = useState(initial?.zoom ?? 1);
  const [cx, setCx] = useState(initial?.cx ?? 0.5);
  const [cy, setCy] = useState(initial?.cy ?? 0.5);
  const [captionsOn, setCaptionsOn] = useState(initial?.captionsOn ?? true);
  const [color, setColor] = useState(initial?.color ?? HIGHLIGHTS[0]);
  const [fontScale, setFontScale] = useState(initial?.fontScale ?? 1);

  const [exporting, setExporting] = useState(false);
  const [pct, setPct] = useState(0);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState<null | "in" | "out">(null);

  const [proxy, setProxy] = useState<string | null>(null);
  const [proxyPct, setProxyPct] = useState(0);
  const [proxyErr, setProxyErr] = useState<string | null>(null);
  const [videoErr, setVideoErr] = useState(false);
  const proxyStarted = useRef(false);

  useEffect(() => {
    if (proxyStarted.current) return;
    proxyStarted.current = true;
    let un: (() => void) | undefined;
    onProxyProgress(setProxyPct).then((u) => (un = u));
    makeProxy(media.path)
      .then(setProxy)
      .catch((e) => setProxyErr(String(e)));
    return () => {
      if (un) un();
    };
  }, [media.path]);

  const videoSrc = proxy ?? (proxyErr ? media.path : null);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) setBoxW(e.contentRect.width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [videoSrc]);

  // --- crop geometry (9:16 locked) ------------------------------------------
  const srcAspect = media.width && media.height ? media.width / media.height : 16 / 9;
  const K = 9 / 16 / srcAspect; // fw = K * fh
  const maxFw = Math.min(K, 1);
  const maxFh = Math.min(1 / K, 1);
  const fw = zoom * maxFw;
  const fh = zoom * maxFh;
  const ccx = clamp(cx, fw / 2, 1 - fw / 2);
  const ccy = clamp(cy, fh / 2, 1 - fh / 2);
  const fx = ccx - fw / 2;
  const fy = ccy - fh / 2;

  function normPt(clientX: number, clientY: number) {
    const el = boxRef.current;
    if (!el) return { nx: 0.5, ny: 0.5 };
    const r = el.getBoundingClientRect();
    return { nx: (clientX - r.left) / r.width, ny: (clientY - r.top) / r.height };
  }

  function startPan(e: PointerEvent<HTMLDivElement>) {
    frameRef.current?.setPointerCapture(e.pointerId);
    const { nx, ny } = normPt(e.clientX, e.clientY);
    dragRef.current = { mode: "pan", sx: nx, sy: ny, scx: ccx, scy: ccy };
  }

  function startResize(e: PointerEvent<HTMLDivElement>) {
    e.stopPropagation();
    frameRef.current?.setPointerCapture(e.pointerId);
    const { nx, ny } = normPt(e.clientX, e.clientY);
    dragRef.current = { mode: "resize", sx: nx, sy: ny, scx: ccx, scy: ccy };
  }

  function onFrameMove(e: PointerEvent<HTMLDivElement>) {
    const d = dragRef.current;
    if (!d) return;
    const { nx, ny } = normPt(e.clientX, e.clientY);
    if (d.mode === "pan") {
      setCx(clamp(d.scx + (nx - d.sx), fw / 2, 1 - fw / 2));
      setCy(clamp(d.scy + (ny - d.sy), fh / 2, 1 - fh / 2));
    } else {
      const half = Math.max(Math.abs(ny - d.scy), Math.abs(nx - d.scx) / K);
      const nfh = clamp(2 * half, MIN_ZOOM * maxFh, maxFh);
      setZoom(nfh / maxFh);
    }
  }

  function endDrag() {
    dragRef.current = null;
  }

  function onWheelZoom(e: WheelEvent<HTMLDivElement>) {
    // Scroll up = zoom in (smaller crop fraction); down = zoom out.
    const factor = e.deltaY > 0 ? 1.1 : 1 / 1.1;
    setZoom((z) => clamp(z * factor, MIN_ZOOM, 1));
  }

  // --- transport / timeline -------------------------------------------------
  const dur = duration || outPt || 1;
  const toPct = (t: number) => `${(Math.min(t, dur) / dur) * 100}%`;

  function seek(t: number) {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = clamp(t, 0, dur);
  }

  function togglePlay() {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      if (v.currentTime < inPt || v.currentTime >= outPt) v.currentTime = inPt;
      void v.play();
    } else {
      v.pause();
    }
  }

  function onTimeUpdate() {
    const v = videoRef.current;
    if (!v) return;
    if (v.currentTime >= outPt) {
      v.pause();
      v.currentTime = outPt;
    }
    setCurrent(v.currentTime);
  }

  function fracX(clientX: number): number {
    const el = trackRef.current;
    if (!el) return 0;
    const r = el.getBoundingClientRect();
    return clamp((clientX - r.left) / r.width, 0, 1);
  }

  function onHandleMove(e: PointerEvent<HTMLDivElement>) {
    if (!drag) return;
    const t = fracX(e.clientX) * dur;
    if (drag === "in") setInPt(Math.min(t, outPt - 0.3));
    else setOutPt(Math.max(t, inPt + 0.3));
  }

  const currentSeg = transcript.segments.find((s) => current >= s.start && current < s.end);

  // --- export ---------------------------------------------------------------
  const W = media.width ?? 0;
  const H = media.height ?? 0;
  const toEven = (n: number) => Math.max(2, Math.floor(n / 2) * 2);

  async function doExport() {
    if (!W || !H) {
      setError("Missing video dimensions — can't compute the vertical crop.");
      return;
    }
    const cropW = toEven(fw * W);
    const cropH = toEven(fh * H);
    const cropX = clamp(toEven(fx * W), 0, W - cropW);
    const cropY = clamp(toEven(fy * H), 0, H - cropH);

    const base = media.name.replace(/\.[^.]+$/, "");
    const outPath = await pickSavePath(`${base}-clip.mp4`);
    if (!outPath) return;

    setError(null);
    setDone(null);
    setExporting(true);
    setPct(0);
    const un = await onExportProgress(setPct);
    try {
      const saved = await exportClip({
        srcPath: media.path,
        outPath,
        start: inPt,
        end: outPt,
        cropX,
        cropY,
        cropW,
        cropH,
        captions: captionsOn,
        words,
        highlightColor: color,
        fontScale,
      });
      setDone(saved);
    } catch (e) {
      setError(String(e));
    } finally {
      un();
      setExporting(false);
    }
  }

  async function doSaveProject() {
    const base = media.name.replace(/\.[^.]+$/, "");
    const edit: EditState = { inPt, outPt, zoom, cx: ccx, cy: ccy, captionsOn, color, fontScale };
    const project: Project = { version: 1, media, transcript, edit };
    try {
      const saved = await saveProject(`${base}.clipwell.json`, project);
      if (saved) {
        setError(null);
        setDone(saved);
      }
    } catch (e) {
      setError(String(e));
    }
  }

  const clipLen = Math.max(0, outPt - inPt);
  const capFont = Math.max(9, fw * boxW * 0.055 * fontScale);

  return (
    <div className="editor">
      <div className="ed-top">
        <main className="ed-main">
          <div className="videostage">
            {videoSrc ? (
              <div className="videobox" ref={boxRef} onWheel={onWheelZoom}>
                <video
                  ref={videoRef}
                  src={fileSrc(videoSrc)}
                  preload="auto"
                  onTimeUpdate={onTimeUpdate}
                  onPlay={() => setPlaying(true)}
                  onPause={() => setPlaying(false)}
                  onClick={togglePlay}
                  onError={() => {
                    console.error("preview <video> failed to load:", fileSrc(videoSrc));
                    setVideoErr(true);
                  }}
                />
                <div
                  className="crop-box"
                  ref={frameRef}
                  style={{ left: `${fx * 100}%`, top: `${fy * 100}%`, width: `${fw * 100}%`, height: `${fh * 100}%` }}
                  onPointerDown={startPan}
                  onPointerMove={onFrameMove}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                >
                  <div className="crop-handle tl" onPointerDown={startResize} />
                  <div className="crop-handle tr" onPointerDown={startResize} />
                  <div className="crop-handle bl" onPointerDown={startResize} />
                  <div className="crop-handle br" onPointerDown={startResize} />
                  {captionsOn && currentSeg && (
                    <div className="cap-live" style={{ fontSize: `${capFont}px` }}>
                      <div className="cap-text">
                        {currentSeg.words.length > 0 ? (
                          currentSeg.words.map((w, i) => {
                            const active = current >= w.start && current < w.end;
                            return (
                              <span key={i} className={active ? "hl" : ""} style={active ? { color } : undefined}>
                                {w.text}{" "}
                              </span>
                            );
                          })
                        ) : (
                          <span>{currentSeg.text}</span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
                {videoErr && <div className="video-err">Preview couldn't load in the webview.</div>}
              </div>
            ) : (
              <div className="preparing-inner">
                <div className="spinner" />
                <p className="lbl" style={{ margin: 0 }}>Preparing preview</p>
                <div className="bar" style={{ width: 220 }}>
                  <i style={{ width: `${Math.max(4, proxyPct)}%` }} />
                </div>
                <p className="sub" style={{ margin: 0, fontSize: 11 }}>
                  Transcoding a lightweight copy for smooth editing…
                </p>
              </div>
            )}
          </div>

          <div className="transport">
            <span className="tc">{formatTimecode(current)}</span>
            <button className="play" onClick={togglePlay} aria-label={playing ? "Pause" : "Play"}>
              {playing ? <PauseIcon size={17} /> : <PlayIcon size={17} />}
            </button>
            <span className="tc">{formatTimecode(dur)}</span>
          </div>
        </main>

        <aside className="ed-inspector">
          <p className="lbl">Captions</p>
          <div className="ins-group">
            <div className="toggle-row">
              <span style={{ fontSize: 13 }}>Karaoke captions</span>
              <button className={"btn" + (captionsOn ? " primary" : "")} onClick={() => setCaptionsOn((v) => !v)}>
                {captionsOn ? "On" : "Off"}
              </button>
            </div>
            {words.length === 0 && (
              <p className="sub" style={{ fontSize: 11 }}>
                No word timings in this transcript — captions will be skipped.
              </p>
            )}
          </div>

          <p className="lbl">Highlight color</p>
          <div className="ins-group swatches">
            {HIGHLIGHTS.map((c) => (
              <button
                key={c}
                className={"sw" + (c === color ? " on" : "")}
                style={{ background: c }}
                onClick={() => setColor(c)}
                aria-label={`Highlight ${c}`}
              />
            ))}
          </div>

          <div className="ins-group">
            <div className="rl">
              <span>Caption size</span>
              <span>{Math.round(fontScale * 100)}%</span>
            </div>
            <input
              type="range"
              min={0.7}
              max={1.4}
              step={0.05}
              value={fontScale}
              onChange={(e) => setFontScale(Number(e.target.value))}
            />
          </div>

          <p className="lbl">Reframe (9:16)</p>
          <div className="ins-group">
            <div className="rl">
              <span>Zoom</span>
              <span>{(1 / zoom).toFixed(1)}×</span>
            </div>
            <input
              type="range"
              min={1}
              max={Number((1 / MIN_ZOOM).toFixed(2))}
              step={0.05}
              value={1 / zoom}
              onChange={(e) => setZoom(1 / Number(e.target.value))}
            />
            <button
              className="btn"
              style={{ width: "100%", justifyContent: "center", marginTop: 8 }}
              onClick={() => {
                setZoom(1);
                setCx(0.5);
                setCy(0.5);
              }}
            >
              Reset frame
            </button>
            <p className="sub" style={{ fontSize: 11, marginTop: 8 }}>
              Drag the box to move · drag a corner to zoom.
            </p>
          </div>

          <div className="ins-group">
            {exporting ? (
              <>
                <div className="rl">
                  <span>Exporting…</span>
                  <span>{pct}%</span>
                </div>
                <div className="bar">
                  <i style={{ width: `${Math.max(3, pct)}%` }} />
                </div>
              </>
            ) : (
              <button className="btn primary" style={{ width: "100%", justifyContent: "center" }} onClick={doExport}>
                <DownloadIcon size={15} /> Export clip
              </button>
            )}
          </div>

          {!exporting && (
            <div className="ins-group">
              <button
                className="btn"
                style={{ width: "100%", justifyContent: "center" }}
                onClick={doSaveProject}
              >
                <SaveIcon size={15} /> Save project
              </button>
            </div>
          )}

          {done && <p className="ok">Saved to {done}</p>}
          {error && <p className="err">{error}</p>}
        </aside>
      </div>

      <div className="timeline-wrap">
        <div className="tl-toolbar">
          <button className="btn icon ghost" onClick={onBack} aria-label="Back to transcript">
            <BackIcon size={16} />
          </button>
          <button className="btn" onClick={() => setInPt(current)}>
            Set in
          </button>
          <button className="btn" onClick={() => setOutPt(Math.max(current, inPt + 0.3))}>
            Set out
          </button>
          <span className="hint">drag the aqua handles to trim</span>
          <span className="tc">
            {formatTimecode(inPt)} – {formatTimecode(outPt)} · {clipLen.toFixed(1)}s
          </span>
        </div>

        <div
          className="tl-track"
          ref={trackRef}
          onPointerDown={(e) => {
            if (drag) return;
            seek(fracX(e.clientX) * dur);
          }}
        >
          <div className="tl-trim" style={{ left: 0, width: toPct(inPt) }} />
          <div className="tl-trim" style={{ right: 0, left: toPct(outPt) }} />
          <div className="tl-selection" style={{ left: toPct(inPt), width: `${((outPt - inPt) / dur) * 100}%` }} />
          <div className="tl-playhead" style={{ left: toPct(current) }} />
          <div
            className="tl-handle"
            style={{ left: toPct(inPt) }}
            onPointerDown={(e) => {
              e.stopPropagation();
              (e.target as HTMLElement).setPointerCapture(e.pointerId);
              setDrag("in");
            }}
            onPointerMove={onHandleMove}
            onPointerUp={() => setDrag(null)}
          />
          <div
            className="tl-handle"
            style={{ left: toPct(outPt) }}
            onPointerDown={(e) => {
              e.stopPropagation();
              (e.target as HTMLElement).setPointerCapture(e.pointerId);
              setDrag("out");
            }}
            onPointerMove={onHandleMove}
            onPointerUp={() => setDrag(null)}
          />
        </div>
      </div>
    </div>
  );
}
