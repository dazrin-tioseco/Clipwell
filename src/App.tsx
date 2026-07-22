import { useEffect, useState } from "react";
import ImportScreen from "./screens/ImportScreen";
import ProcessingScreen from "./screens/ProcessingScreen";
import type { MediaInfo } from "./lib/pipeline";
import { FilmIcon, SunIcon, MoonIcon } from "./components/icons";

type Theme = "dark" | "light";

export default function App() {
  const [theme, setTheme] = useState<Theme>("dark");
  const [media, setMedia] = useState<MediaInfo | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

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
            <button
              className="btn icon ghost"
              onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
              aria-label="Toggle theme"
            >
              {theme === "dark" ? <SunIcon size={17} /> : <MoonIcon size={17} />}
            </button>
          </div>
        </div>

        {media ? (
          <ProcessingScreen media={media} onBack={() => setMedia(null)} />
        ) : (
          <ImportScreen onImported={setMedia} />
        )}
      </div>

      <p className="credit">Phase 1 · transcription</p>
    </div>
  );
}
