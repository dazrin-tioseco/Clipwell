import { useEffect, useState } from "react";
import ImportScreen from "./screens/ImportScreen";
import ProcessingScreen from "./screens/ProcessingScreen";
import EditorScreen from "./screens/EditorScreen";
import type { MediaInfo, Transcript, EditState, Project } from "./lib/pipeline";
import { FilmIcon, SunIcon, MoonIcon, PlusIcon } from "./components/icons";

type Theme = "dark" | "light";

export default function App() {
  const [theme, setTheme] = useState<Theme>("dark");
  const [media, setMedia] = useState<MediaInfo | null>(null);
  const [transcript, setTranscript] = useState<Transcript | null>(null);
  const [initialEdit, setInitialEdit] = useState<EditState | undefined>(undefined);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  function reset() {
    setInitialEdit(undefined);
    setTranscript(null);
    setMedia(null);
  }

  function importFresh(m: MediaInfo) {
    setInitialEdit(undefined);
    setMedia(m);
  }

  function loadProject(p: Project) {
    setMedia(p.media);
    setInitialEdit(p.edit);
    setTranscript(p.transcript);
  }

  let stage = "Phase 2 · editor";
  let screen;
  if (!media) {
    stage = "Phase 1 · import";
    screen = <ImportScreen onImported={importFresh} onProjectLoaded={loadProject} />;
  } else if (!transcript) {
    stage = "Phase 1 · transcription";
    screen = <ProcessingScreen media={media} onBack={reset} onEdit={setTranscript} />;
  } else {
    screen = (
      <EditorScreen
        media={media}
        transcript={transcript}
        initial={initialEdit}
        onBack={() => setTranscript(null)}
      />
    );
  }

  return (
    <div className="stage">
      <span className="bubble" style={{ width: 150, height: 150, top: 40, left: "3%" }} />
      <span className="bubble" style={{ width: 74, height: 74, bottom: 70, right: "6%" }} />

      <div className="app">
        <div className="titlebar">
          <div className="brand">
            <span className="logo">
              <FilmIcon size={15} />
            </span>
            Clipwell
          </div>
          <div className="tb-right">
            {media && (
              <button className="btn ghost" onClick={reset}>
                <PlusIcon size={15} /> New clip
              </button>
            )}
            <button
              className="btn icon ghost"
              onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
              aria-label="Toggle theme"
            >
              {theme === "dark" ? <SunIcon size={17} /> : <MoonIcon size={17} />}
            </button>
          </div>
        </div>

        {screen}
      </div>

      <p className="credit">{stage}</p>
    </div>
  );
}
