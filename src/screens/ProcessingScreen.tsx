import { useEffect, useRef, useState } from "react";
import {
  extractAudio,
  transcribe,
  onStage,
  onTranscribeProgress,
  formatTimecode,
} from "../lib/pipeline";
import type { MediaInfo, Transcript, Stage } from "../lib/pipeline";
import { CheckIcon, WaveIcon, SparklesIcon, ArrowRightIcon } from "../components/icons";

type Phase = "extracting-audio" | "transcribing" | "done" | "error";

export default function ProcessingScreen({
  media,
  onBack,
}: {
  media: MediaInfo;
  onBack: () => void;
}) {
  const [phase, setPhase] = useState<Phase>("extracting-audio");
  const [pct, setPct] = useState(0);
  const [transcript, setTranscript] = useState<Transcript | null>(null);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    // React 18 StrictMode mounts effects twice in dev — run the pipeline once.
    if (started.current) return;
    started.current = true;

    let unStage: (() => void) | undefined;
    let unProg: (() => void) | undefined;

    onStage((s: Stage) => setPhase(s)).then((u) => (unStage = u));
    onTranscribeProgress((p) => setPct(p)).then((u) => (unProg = u));

    (async () => {
      try {
        const audioPath = await extractAudio(media.path);
        const t = await transcribe(audioPath);
        setTranscript(t);
        setPhase("done");
      } catch (e) {
        setError(String(e));
        setPhase("error");
      }
    })();

    return () => {
      if (unStage) unStage();
      if (unProg) unProg();
    };
  }, [media.path]);

  const audioDone = phase !== "extracting-audio";
  const transcribeDone = phase === "done";

  return (
    <div className="screen">
      <section className="pad">
        <p className="lbl">{transcribeDone ? "Transcript" : "Analyzing"}</p>
        <h2 className="t">{media.name}</h2>
        <p className="sub">Runs entirely on your machine.</p>

        {phase !== "done" && (
          <div className="proccard">
            <div className="procstep">
              <span className={"st-ic " + (audioDone ? "done" : "now")}>
                {audioDone ? <CheckIcon size={16} /> : <WaveIcon size={16} />}
              </span>
              <div className="st-body">
                <div className="st-head">
                  <b>Extract audio</b>
                  <span>{audioDone ? "done" : "working…"}</span>
                </div>
              </div>
            </div>

            <div className="procstep">
              <span
                className={
                  "st-ic " +
                  (phase === "transcribing" ? "now" : audioDone ? "wait" : "wait")
                }
              >
                <SparklesIcon size={16} />
              </span>
              <div className="st-body">
                <div className="st-head">
                  <b>Transcribe speech</b>
                  <span>
                    {phase === "transcribing"
                      ? `${pct}%`
                      : audioDone
                        ? "starting…"
                        : "queued"}
                  </span>
                </div>
                {phase === "transcribing" && (
                  <div className="bar">
                    <i style={{ width: `${Math.max(3, pct)}%` }} />
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {error && <p className="err" style={{ marginTop: 16 }}>{error}</p>}

        {transcript && (
          <>
            <div className="transcript">
              {transcript.segments.map((s, i) => (
                <div className="seg" key={i}>
                  <span className="tcode">{formatTimecode(s.start)}</span>
                  <span className="stext">{s.text}</span>
                </div>
              ))}
            </div>
            <div className="actions" style={{ marginTop: 16 }}>
              <button className="btn" onClick={onBack}>
                Start over
              </button>
              <button
                className="btn primary"
                onClick={() =>
                  setError("Highlight detection + editing arrive in Phases 2–3.")
                }
              >
                Find highlights <ArrowRightIcon size={15} />
              </button>
            </div>
          </>
        )}

        {(phase === "error" || (!transcript && phase === "done")) && (
          <div className="actions" style={{ marginTop: 16 }}>
            <button className="btn" onClick={onBack}>
              Start over
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
