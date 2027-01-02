"use client";

import { useEffect, useState } from "react";

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

export default function InstallAppButton() {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [open, setOpen] = useState(false);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setDeferred(event as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setDeferred(null);
      setOpen(false);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  async function install() {
    if (deferred) {
      await deferred.prompt();
      const choice = await deferred.userChoice;
      if (choice.outcome === "accepted") setInstalled(true);
      setDeferred(null);
      return;
    }
    setOpen(true);
  }

  if (installed) return null;

  return (
    <>
      <button className="btn install-btn" type="button" onClick={() => install()} title="Install UMAIR_FX on this device">
        Install App
      </button>
      {open ? (
        <div className="install-modal" role="dialog" aria-modal="true" aria-labelledby="install-title">
          <div className="install-card">
            <div className="install-brand">
              <img className="brand-logo" src="/logo.png" alt="UMAIR_FX logo, the owner holding a phone" width={48} height={48} />
              <h2 id="install-title">Install UMAIR_FX</h2>
            </div>
            <p>
              On Android Chrome, use the browser menu and choose <strong>Install app</strong> or <strong>Add to Home screen</strong>.
              On iPhone Safari, tap Share, then <strong>Add to Home Screen</strong>.
            </p>
            <button className="btn primary" type="button" onClick={() => setOpen(false)}>
              Got it
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
