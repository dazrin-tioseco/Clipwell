import { useEffect, useState } from "react";
import { setApiKey, hasApiKey } from "../lib/pipeline";

export default function SettingsModal({ onClose }: { onClose: () => void }) {
  const [key, setKey] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    hasApiKey().then(setSaved).catch(() => {});
  }, []);

  async function save() {
    if (!key.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await setApiKey(key.trim());
      setSaved(true);
      setKey("");
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-scrim" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <p className="lbl">Settings</p>
        <h2 className="t">Claude API key</h2>
        <p className="sub">
          Auto-highlights use Claude to read your transcript and pick the best moments. The key is
          stored locally on this machine.{" "}
          {saved && <span style={{ color: "var(--accent-2)" }}>A key is currently saved.</span>}
        </p>

        <div className="row" style={{ marginTop: 16 }}>
          <input
            type="password"
            placeholder="sk-ant-..."
            value={key}
            onChange={(e) => setKey(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void save();
            }}
            style={{
              width: "100%",
              height: 38,
              borderRadius: 10,
              border: "1px solid var(--line-2)",
              background: "var(--glass)",
              color: "var(--ink)",
              padding: "0 12px",
              fontFamily: "var(--font-mono)",
              fontSize: 13,
            }}
          />
        </div>

        {error && <p className="err">{error}</p>}

        <p className="sub" style={{ fontSize: 11, marginTop: 10 }}>
          Get a key at console.anthropic.com → API keys. A few cents per recording.
        </p>

        <div className="actions" style={{ marginTop: 16 }}>
          <button className="btn" onClick={onClose}>
            Close
          </button>
          <button className="btn primary" onClick={save} disabled={busy || !key.trim()}>
            {busy ? "Saving…" : saved ? "Replace key" : "Save key"}
          </button>
        </div>
      </div>
    </div>
  );
}
