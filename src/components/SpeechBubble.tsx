import React from 'react';
import type { PetMood } from '../types/pet';

interface SpeechBubbleProps {
  text: string;
  title?: string;
  mood: PetMood;
  visible: boolean;
  onDismiss: () => void;
}

export const SpeechBubble: React.FC<SpeechBubbleProps> = ({
  text,
  title,
  mood,
  visible,
  onDismiss,
}) => {
  if (!visible || !text) return null;

  return (
    <div
      className={`speech-bubble mood-${mood}`}
      data-pet-ui="true"
      onClick={onDismiss}
      title="点击关闭气泡"
    >
      {title && <div className="speech-title">✦ {title}</div>}
      <div className="speech-text">{text}</div>
    </div>
  );
};
