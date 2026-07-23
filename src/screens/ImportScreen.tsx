import { useEffect, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import {
  probeMedia,
  pickVideo,
  fileSrc,
  formatSize,
  formatDuration,
  resolutionLabel,
  openProject,
} from "../lib/pipeline";
import type { MediaInfo, Project } from "../lib/pipeline";
import { UploadIcon, ArrowRightIcon, FolderIcon } from "../components/icons";

export default function ImportScreen({
  onImported,
  onProjectLoaded,
}: {
  onImported: (media: MediaInfo) => void;
  onProjectLoaded: (project: Project) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const [media, setMedia] = useState<MediaInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load(path: string) {
    setError(null);
    try {
      setMedia(await probeMedia(path));
    } catch (e) {
      setError(String(e));
    }
  }

  // Native OS file drops arrive through the Tauri webview, not the DOM.
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    getCurrentWebview()
      .onDragDropEvent((event) => {
        const t = event.payload.type;
        if (t === "enter" || t === "over") {
          setDragging(true);
        } else if (t === "leave") {
          setDragging(false);
        } else if (t === "drop") {
          setDragging(false);
          const paths = event.payload.paths;
          if (paths && paths.length > 0) void load(paths[0]);
        }
      })
      .then((u) => {
        unlisten = u;
      });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  async function browse() {
    const p = await pickVideo();
    if (p) void load(p);
  }

  async function loadProject() {
    setError(null);
    try {
      const project = await openProject();
      if (project) onProjectLoaded(project);
    } catch (e) {
      setError(`That project couldn't be opened: ${e}`);
    }
  }

  if (media) {
    return (
      <div className="screen">
        <section className="pad">
          <p className="lbl">Imported</p>
          <h2 className="t">{media.name}</h2>
          <p className="sub">
            {formatDuration(media.duration_secs)} · {resolutionLabel(media)} ·{" "}
            {formatSize(media.size_bytes)}
          </p>
          <div className="preview">
            <video src={fileSrc(media.path)} controls />
          </div>
          <div className="actions">
            <button className="btn" onClick={() => setMedia(null)}>
              Choose another
            </button>
            <button className="btn primary" onClick={() => onImported(media)}>
              Transcribe <ArrowRightIcon size={15} />
            </button>
          </div>
          {error && (
            <p className="err" style={{ marginTop: 14 }}>
              {error}
            </p>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="screen">
      <section className="pad">
        <p className="lbl">New project</p>
        <h2 className="t">Turn a recording into shorts</h2>
        <p className="sub">Drop a long OBS capture — it never leaves your computer.</p>

        <div
          className={"dropbig" + (dragging ? " drag" : "")}
          onClick={browse}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") void browse();
          }}
        >
          <div className="dropring">
            <UploadIcon size={30} />
          </div>
          <h3>Drop your recording here</h3>
          <p>or click to browse</p>
          <div className="fmts">
            <span className="chip">.mkv</span>
            <span className="chip">.mp4</span>
            <span className="chip">.mov</span>
            <span className="chip">.flv</span>
          </div>
        </div>

        <div style={{ display: "flex", justifyContent: "center" }}>
          <button className="btn" onClick={loadProject}>
            <FolderIcon size={15} /> Open a saved project
          </button>
        </div>

        {error && <p className="err" style={{ marginTop: 14 }}>{error}</p>}
      </section>
    </div>
  );
}
