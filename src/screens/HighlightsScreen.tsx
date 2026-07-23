import { useEffect, useRef, useState } from "react";
import { findHighlights, hasApiKey, formatTimecode } from "../lib/pipeline";
import type { MediaInfo, Transcript, Highlight } from "../lib/pipeline";
import { BoltIcon, ArrowRightIcon, SparklesIcon } from "../components/icons";

const TAG_COLORS: Record<string, string> = {
  Talking: "#8f7fdd",
  Gameplay: "#d8703f",
  Reaction: "#c79320",
  Insight: "#33d6e0",
  Mixed: "#2ba876",
};

export default function HighlightsScreen({
  media,
  transcript,
  cached,
  onCached,
  onPick,
  onBack,
  onEditWhole,
  onNeedKey,
}: {
  media: MediaInfo;
  transcript: Transcript;
  cached?: Highlight[];
  onCached: (h: Highlight[]) => void;
  onPick: (h: Highlight) => void;
  onBack: () => void;
  onEditWhole: () => void;
  onNeedKey: () => void;
}) {
  const [highlights, setHighlights] = useState<Highlight[] | null>(cached ?? null);
  const [loading, setLoading] = useState(!cached);
  const [error, setError] = useState<string | null>(null);
  const [needKey, setNeedKey] = useState(false);
  const started = useRef(false);

  async function run() {
    setError(null);
    setNeedKey(false);
    if (!(await hasApiKey())) {
      setNeedKey(true);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const hs = await findHighlights(transcript, media.duration_secs ?? 0);
      setHighlights(hs);
      onCached(hs);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (!cached) void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="screen">
      <section className="pad">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div>
            <p className="lbl">Auto-highlights</p>
            <h2 className="t">Suggested clips</h2>
            <p className="sub">
              {highlights
                ? `${highlights.length} moments Claude picked · ranked by hook strength`
                : "Claude is reading your transcript for the best moments."}
            </p>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn" onClick={onBack}>
              Back
            </button>
            <button className="btn" onClick={onEditWhole}>
              Edit whole recording
            </button>
          </div>
        </div>

        {needKey && (
          <div className="proccard" style={{ textAlign: "center" }}>
            <p className="sub" style={{ marginTop: 0 }}>
              Add your Claude API key to find highlights automatically.
            </p>
            <div className="actions" style={{ justifyContent: "center", marginTop: 12 }}>
              <button className="btn primary" onClick={onNeedKey}>
                Open settings
              </button>
            </div>
          </div>
        )}

        {loading && (
          <div className="preparing" style={{ marginTop: 18 }}>
            <div className="spinner" />
            <p className="lbl" style={{ margin: 0 }}>
              Finding highlights
            </p>
            <p className="sub" style={{ margin: 0, fontSize: 11 }}>
              Analyzing the transcript with Claude…
            </p>
          </div>
        )}

        {error && (
          <>
            <p className="err" style={{ marginTop: 16 }}>
              {error}
            </p>
            <div className="actions" style={{ marginTop: 12 }}>
              <button className="btn primary" onClick={run}>
                Try again
              </button>
            </div>
          </>
        )}

        {highlights && highlights.length === 0 && !loading && (
          <p className="sub" style={{ marginTop: 18 }}>
            Claude didn't find strong highlights in this recording. You can still edit the whole thing.
          </p>
        )}

        {highlights && highlights.length > 0 && (
          <div className="hl-grid">
            {highlights.map((h, i) => {
              const color = TAG_COLORS[h.tag] ?? "#2ba876";
              const dur = Math.round(h.end - h.start);
              return (
                <div className="hl-card" key={i} onClick={() => onPick(h)}>
                  <div className="hl-top">
                    <span className="hl-tag" style={{ background: color }}>
                      {h.tag}
                    </span>
                    <span className="hl-score">
                      <BoltIcon size={13} /> {h.score}
                    </span>
                  </div>
                  <div className="hl-title">{h.title}</div>
                  <div className="hl-reason">{h.reason}</div>
                  <div className="hl-foot">
                    <span className="hl-time">
                      {formatTimecode(h.start)}–{formatTimecode(h.end)} · {dur}s
                    </span>
                    <span className="hl-open">
                      Edit <ArrowRightIcon size={13} />
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {!needKey && !loading && !highlights && !error && (
          <div className="actions" style={{ marginTop: 16 }}>
            <button className="btn primary" onClick={run}>
              <SparklesIcon size={15} /> Find highlights
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
