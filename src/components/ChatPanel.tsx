import React, { useEffect, useRef, useState } from 'react';
import type { ChatMessage, PetNote, PetSettings } from '../types/pet';

interface ChatPanelProps {
  open: boolean;
  messages: ChatMessage[];
  notes: PetNote[];
  settings: PetSettings;
  isSending: boolean;
  onSend: (text: string) => void;
  onAddNote: (text: string) => void;
  onToggleNote: (id: string) => void;
  onDeleteNote: (id: string) => void;
  onOpenSettings: () => void;
  onClose: () => void;
}

const PROVIDER_BADGE: Record<PetSettings['provider'], string> = {
  antigravity_cli: '✦ Antigravity 订阅',
  ollama: '✦ 本地 Ollama',
  openai_compat: '✦ 自定义接口',
  gemini_api: '✦ Gemini API',
  offline: '✦ 零耗电本地',
};

export const ChatPanel: React.FC<ChatPanelProps> = ({
  open,
  messages,
  notes,
  settings,
  isSending,
  onSend,
  onAddNote,
  onToggleNote,
  onDeleteNote,
  onOpenSettings,
  onClose,
}) => {
  const [tab, setTab] = useState<'chat' | 'notes'>('chat');
  const [input, setInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (tab === 'chat' && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages, open, tab]);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || isSending) return;
    setInput('');
    onSend(trimmed);
  };

  const handleNoteSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = noteInput.trim();
    if (!trimmed) return;
    setNoteInput('');
    onAddNote(trimmed);
  };

  return (
    <div className="glass-panel chat-panel" data-pet-ui="true">
      <div className="panel-header">
        <div className="panel-title-group">
          <span className="panel-title">Gemini 陪伴舱</span>
          <button
            type="button"
            className="provider-pill"
            onClick={onOpenSettings}
            title="点击切换对话引擎与设置"
          >
            {PROVIDER_BADGE[settings.provider]}
          </button>
        </div>
        <div className="panel-actions">
          <button
            type="button"
            className={`tab-btn ${tab === 'chat' ? 'active' : ''}`}
            onClick={() => setTab('chat')}
          >
            对话
          </button>
          <button
            type="button"
            className={`tab-btn ${tab === 'notes' ? 'active' : ''}`}
            onClick={() => setTab('notes')}
            title="便签会被 Antigravity MCP 工具 pet_get_status 读取"
          >
            便签({notes.filter((n) => !n.done).length})
          </button>
          <button type="button" className="icon-btn" onClick={onOpenSettings} title="设置">
            ⚙
          </button>
          <button type="button" className="icon-btn" onClick={onClose} title="收起">
            ✕
          </button>
        </div>
      </div>

      {tab === 'chat' ? (
        <>
          <div className="chat-list" ref={listRef}>
            {messages.map((m) => (
              <div key={m.id} className={`chat-row role-${m.role}`}>
                <div className="chat-bubble">{m.text}</div>
              </div>
            ))}
            {isSending && (
              <div className="chat-row role-assistant">
                <div className="chat-bubble typing">✦ 猫娘思考中……</div>
              </div>
            )}
          </div>

          <form className="chat-input-bar" onSubmit={handleSubmit}>
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="跟哈基米聊点什么，或问个小问题..."
              disabled={isSending}
            />
            <button type="submit" disabled={isSending || !input.trim()}>
              发送
            </button>
          </form>
        </>
      ) : (
        <>
          <div className="notes-tip">
            ✦ 这里的便签会实时同步给 Antigravity（通过 MCP 工具 <code>pet_get_status</code> 读取）
          </div>
          <div className="notes-list">
            {notes.length === 0 && (
              <div className="empty-tip">还没有便签，记一条待办给铲屎官和反重力吧~</div>
            )}
            {notes.map((n) => (
              <div key={n.id} className={`note-item ${n.done ? 'done' : ''}`}>
                <label>
                  <input
                    type="checkbox"
                    checked={n.done}
                    onChange={() => onToggleNote(n.id)}
                  />
                  <span>{n.text}</span>
                </label>
                <button
                  type="button"
                  className="note-del"
                  onClick={() => onDeleteNote(n.id)}
                  title="删除"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
          <form className="chat-input-bar" onSubmit={handleNoteSubmit}>
            <input
              type="text"
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              placeholder="新增一条桌面便签..."
            />
            <button type="submit" disabled={!noteInput.trim()}>
              记下
            </button>
          </form>
        </>
      )}
    </div>
  );
};
