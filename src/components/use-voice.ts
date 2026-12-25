"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** Speech in and out with the browser's own engines, so there is no extra service, key or cost. */
type Recognition = {
  lang: string; interimResults: boolean; start(): void; stop(): void; abort(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
};

export function useVoice(onHeard: (text: string) => void) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState("");
  const [speaks, setSpeaks] = useState(false);
  const [problem, setProblem] = useState("");
  const recognition = useRef<Recognition | null>(null);
  const callback = useRef(onHeard);
  callback.current = onHeard;

  useEffect(() => {
    const w = window as unknown as Record<string, new () => Recognition>;
    setSupported(!!(w.SpeechRecognition ?? w.webkitSpeechRecognition));
    return () => {
      recognition.current?.abort();
      window.speechSynthesis?.cancel();
    };
  }, []);

  const toggle = useCallback(() => {
    if (recognition.current) return recognition.current.stop();
    const w = window as unknown as Record<string, new () => Recognition>;
    const Engine = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Engine) return;
    window.speechSynthesis?.cancel();
    const r = new Engine();
    // Indian English also understands everyday Hinglish such as "kuch teekha".
    r.lang = "en-IN";
    r.interimResults = true;
    let final = "";
    r.onresult = (e) => {
      const all = Array.from(e.results);
      final = all.filter((x) => x.isFinal).map((x) => x[0]!.transcript).join(" ");
      setHeard(all.map((x) => x[0]!.transcript).join(" "));
    };
    r.onerror = (e) => setProblem(e.error === "not-allowed" ? "Allow the microphone to order by voice." : e.error === "no-speech" ? "I didn't hear anything. Tap the mic and try again." : "Voice isn't working right now. You can type instead.");
    r.onend = () => {
      recognition.current = null;
      setListening(false);
      setHeard("");
      if (final.trim()) {
        setSpeaks(true);
        callback.current(final.trim());
      }
    };
    recognition.current = r;
    setProblem("");
    setListening(true);
    r.start();
  }, []);

  const speak = useCallback((text: string) => {
    if (!window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text.replace(/₹\s?([\d,]+)/g, "$1 rupees").replace(/[*_#]/g, ""));
    u.lang = "en-IN";
    window.speechSynthesis.speak(u);
  }, []);

  const toggleSpeaks = useCallback(() => {
    window.speechSynthesis?.cancel();
    setSpeaks((s) => !s);
  }, []);

  return { supported, listening, heard, toggle, speaks, toggleSpeaks, speak, problem };
}
