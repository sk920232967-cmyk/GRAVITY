import React from "react";
import { GravityLogo } from "./GravityLogo";

interface WelcomeScreenProps {
  onSelectPrompt: (prompt: string) => void;
}

const STARTER_PROMPTS = [
  {
    label: "Explain a concept clearly",
    desc: "Break down quantum entanglement with math and intuition",
    prompt:
      "Explain quantum entanglement intuitively, and include the Bell state equation.",
  },
  {
    label: "Write clean production code",
    desc: "TypeScript debounce hook with cleanup and types",
    prompt:
      "Write a reusable TypeScript React useDebounce hook with proper cleanup and an example.",
  },
  {
    label: "Multilingual conversation",
    desc: "Hindi, Hinglish, Spanish, or any language naturally",
    prompt:
      "Hinglish mein samjhao ki neural networks kaise seekhte hain, simple example ke saath.",
  },
  {
    label: "Analyze images & documents",
    desc: "Click + below to attach images, PDFs, or text files",
    prompt:
      "What file formats and image analysis tasks can you help me with?",
  },
];

export const WelcomeScreen: React.FC<WelcomeScreenProps> = ({
  onSelectPrompt,
}) => {
  return (
    <section className="welcome-screen" aria-label="Welcome to GRAVITY">
      <div className="welcome-emblem neu-raised">
        <GravityLogo size={40} />
      </div>

      <h1 className="welcome-title">GRAVITY</h1>

      <p className="welcome-subtitle">
        Ask anything in any language, attach images or documents for deep
        analysis, or speak directly using your microphone.
      </p>

      <div className="starter-grid">
        {STARTER_PROMPTS.map((item) => (
          <button
            key={item.label}
            type="button"
            className="neu-btn starter-card"
            onClick={() => onSelectPrompt(item.prompt)}
          >
            <span className="starter-card-label">{item.label}</span>
            <span className="starter-card-desc">{item.desc}</span>
          </button>
        ))}
      </div>
    </section>
  );
};
