import { lazy, Suspense, useEffect, useState } from "react";

const ChatPage = lazy(() => import("./pages/ChatPage").then((module) => ({ default: module.ChatPage })));

const CHAT_PATH = "/chat";
const VOICE_PATH = "/voice";
const DIAGNOSTICS_PATH = "/voice-diagnostics";

type AppPath = typeof CHAT_PATH | typeof VOICE_PATH | typeof DIAGNOSTICS_PATH;

function currentPath(): AppPath {
  if (window.location.pathname === CHAT_PATH) return CHAT_PATH;
  if (window.location.pathname === DIAGNOSTICS_PATH) return DIAGNOSTICS_PATH;
  return VOICE_PATH;
}

export default function App() {
  const [path, setPath] = useState<AppPath>(currentPath);

  useEffect(() => {
    const syncPath = () => setPath(currentPath());
    window.addEventListener("popstate", syncPath);
    return () => window.removeEventListener("popstate", syncPath);
  }, []);

  useEffect(() => {
    const current = window.location.pathname;
    if (current === "/" || current === "/voice-prototype" || (current === DIAGNOSTICS_PATH && !import.meta.env.DEV)) {
      window.history.replaceState(null, "", VOICE_PATH);
    }
  }, []);

  function navigate(nextPath: AppPath, replace = false): void {
    if (nextPath === path) return;
    if (replace) window.history.replaceState(null, "", nextPath);
    else window.history.pushState(null, "", nextPath);
    setPath(nextPath);
  }

  return (
    <Suspense fallback={<main className="flex h-full items-center justify-center bg-abyss text-sm text-muted" role="status">Opening TIA...</main>}>
      <ChatPage
        mode={path === CHAT_PATH ? "chat" : "voice"}
        diagnosticsMode={path === DIAGNOSTICS_PATH && import.meta.env.DEV}
        onNavigateVoice={() => navigate(VOICE_PATH)}
        onNavigateChat={() => navigate(CHAT_PATH)}
      />
    </Suspense>
  );
}
