import { useEffect, useState } from "react";
import ImportScreen from "./screens/ImportScreen";
import ProcessingScreen from "./screens/ProcessingScreen";
import HighlightsScreen from "./screens/HighlightsScreen";
import EditorScreen from "./screens/EditorScreen";
import SettingsModal from "./components/SettingsModal";
import type { MediaInfo, Transcript, EditState, Project, Highlight } from "./lib/pipeline";
import { FilmIcon, SunIcon, MoonIcon, PlusIcon, GearIcon } from "./components/icons";

type Theme = "dark" | "light";
type Mode = "import" | "processing" | "highlights" | "editor";

export default function App() {
  const [theme, setTheme] = useState<Theme>("dark");
  const [media, setMedia] = useState<MediaInfo | null>(null);
  const [transcript, setTranscript] = useState<Transcript | null>(null);
  const [highlights, setHighlights] = useState<Highlight[] | null>(null);
  const [editorInitial, setEditorInitial] = useState<EditState | undefined>(undefined);
  const [mode, setMode] = useState<Mode>("import");
  const [settings, setSettings] = useState(false);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  function reset() {
    setMedia(null);
    setTranscript(null);
    setHighlights(null);
    setEditorInitial(undefined);
    setMode("import");
  }

  function importFresh(m: MediaInfo) {
    setTranscript(null);
    setHighlights(null);
    setEditorInitial(undefined);
    setMedia(m);
    setMode("processing");
  }

  function loadProject(p: Project) {
    setMedia(p.media);
    setTranscript(p.transcript);
    setHighlights(null);
    setEditorInitial(p.edit);
    setMode("editor");
  }

  function pickHighlight(h: Highlight) {
    setEditorInitial({
      inPt: h.start,
      outPt: h.end,
      zoom: 1,
      cx: 0.5,
      cy: 0.5,
      captionsOn: true,
      color: "#79ec7f",
      fontScale: 1,
    });
    setMode("editor");
  }

  let screen;
  if (mode === "import" || !media) {
    screen = <ImportScreen onImported={importFresh} onProjectLoaded={loadProject} />;
  } else if (mode === "processing") {
    screen = (
      <ProcessingScreen
        media={media}
        cached={transcript ?? undefined}
        onBack={reset}
        onTranscript={setTranscript}
        onFindHighlights={() => setMode("highlights")}
        onEditWhole={() => {
          setEditorInitial(undefined);
          setMode("editor");
        }}
      />
    );
  } else if (mode === "highlights" && transcript) {
    screen = (
      <HighlightsScreen
        media={media}
        transcript={transcript}
        cached={highlights ?? undefined}
        onCached={setHighlights}
        onPick={pickHighlight}
        onBack={() => setMode("processing")}
        onEditWhole={() => {
          setEditorInitial(undefined);
          setMode("editor");
        }}
        onNeedKey={() => setSettings(true)}
      />
    );
  } else if (mode === "editor" && transcript) {
    screen = (
      <EditorScreen
        media={media}
        transcript={transcript}
        initial={editorInitial}
        onBack={() => setMode(highlights ? "highlights" : "processing")}
      />
    );
  } else {
    screen = <ImportScreen onImported={importFresh} onProjectLoaded={loadProject} />;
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
            <button className="btn icon ghost" onClick={() => setSettings(true)} aria-label="Settings">
              <GearIcon size={17} />
            </button>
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

      <p className="credit">Phase 3 · auto-highlights</p>

      {settings && <SettingsModal onClose={() => setSettings(false)} />}
    </div>
  );
}
