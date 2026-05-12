import { useState, useRef, useEffect } from "react";
import "./SpeakerDropdown.css";

interface SpeakerDropdownProps {
  chunkIndex: number;
  currentSpeaker: string;
  knownSpeakers: string[];
  onAssign: (chunkIndex: number, speakerName: string) => void;
  onClose: () => void;
}

export default function SpeakerDropdown({
  chunkIndex,
  currentSpeaker,
  knownSpeakers,
  onAssign,
  onClose,
}: SpeakerDropdownProps) {
  const [value, setValue] = useState(currentSpeaker);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const confirm = () => {
    const name = value.trim();
    if (name) {
      onAssign(chunkIndex, name);
    }
    onClose();
  };

  return (
    <div className="speaker-dropdown" data-testid="speaker-dropdown">
      <input
        ref={inputRef}
        className="speaker-dropdown__input"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") confirm();
          if (e.key === "Escape") onClose();
        }}
        placeholder="Speaker name"
        data-testid="speaker-dropdown-input"
      />
      {knownSpeakers.length > 0 && (
        <ul className="speaker-dropdown__list">
          {knownSpeakers
            .filter((s) => s !== value)
            .map((s) => (
              <li
                key={s}
                className="speaker-dropdown__option"
                onClick={() => { setValue(s); onAssign(chunkIndex, s); onClose(); }}
              >
                {s}
              </li>
            ))}
        </ul>
      )}
      <button className="speaker-dropdown__confirm" onClick={confirm}>
        ✓
      </button>
    </div>
  );
}
