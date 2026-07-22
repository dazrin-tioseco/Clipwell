import { useEffect, useState } from "react";
import ImportScreen from "./screens/ImportScreen";
import { FilmIcon, SunIcon, MoonIcon } from "./components/icons";

type Theme = "dark" | "light";

export default function App() {
  const [theme, setTheme] = useState<Theme>("dark");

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

        <ImportScreen />
      </div>

      <p className="credit">Phase 0 · import shell</p>
    </div>
  );
}
