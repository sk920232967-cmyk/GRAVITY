interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechCtor = new () => SpeechRecognitionLike;

export function getSpeechRecognitionCtor(): SpeechCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechCtor;
    webkitSpeechRecognition?: SpeechCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

export interface SpeechController {
  start: () => void;
  stop: () => void;
}

export function createSpeechController(options: {
  lang?: string;
  onStart?: () => void;
  onTranscript: (finalChunk: string, interimChunk: string) => void;
  onError: (message: string) => void;
  onEnd: () => void;
}): SpeechController {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) {
    return {
      start: () =>
        options.onError(
          "Voice input is not supported in this browser. Try Chrome, Edge, or Safari."
        ),
      stop: () => {},
    };
  }

  let recognition: SpeechRecognitionLike | null = null;
  let stoppedManually = false;

  return {
    start() {
      stoppedManually = false;
      try {
        recognition = new Ctor();
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.maxAlternatives = 1;
        // Leaving lang unset or using navigator.language when specified lets browser detect/honor spoken locale
        if (options.lang && options.lang !== "auto") {
          recognition.lang = options.lang;
        } else if (typeof navigator !== "undefined" && navigator.language) {
          recognition.lang = navigator.language;
        }

        recognition.onstart = () => {
          options.onStart?.();
        };

        recognition.onresult = (event) => {
          let finalText = "";
          let interimText = "";
          for (let i = event.resultIndex; i < event.results.length; i += 1) {
            const res = event.results[i];
            const transcript = res[0]?.transcript || "";
            if (res.isFinal) {
              finalText += transcript;
            } else {
              interimText += transcript;
            }
          }
          options.onTranscript(finalText, interimText);
        };

        recognition.onerror = (event) => {
          if (stoppedManually && event.error === "aborted") return;
          const map: Record<string, string> = {
            "not-allowed":
              "Microphone permission denied. Please allow microphone access in your browser.",
            "service-not-allowed":
              "Speech recognition service is blocked by the browser.",
            "no-speech": "No speech detected. Please speak clearly and try again.",
            "audio-capture": "No microphone device was found.",
            network: "Speech recognition requires an active network connection.",
          };
          options.onError(
            map[event.error] || `Voice input error (${event.error}).`
          );
        };

        recognition.onend = () => {
          options.onEnd();
        };

        recognition.start();
      } catch {
        options.onError("Could not start voice input. Check microphone permissions.");
        options.onEnd();
      }
    },
    stop() {
      stoppedManually = true;
      try {
        recognition?.stop();
      } catch {
        // Ignore if already stopped
      }
    },
  };
}
