import React from 'react';
import type { BridgeEventPayload, PetMood } from '../types/pet';

interface PreviewToolbarProps {
  currentMood: PetMood;
  onSelectMood: (mood: PetMood) => void;
  onSimulateBridgeEvent: (payload: BridgeEventPayload) => void;
}

export const PreviewToolbar: React.FC<PreviewToolbarProps> = ({
  currentMood,
  onSelectMood,
  onSimulateBridgeEvent,
}) => {
  const moods: Array<{ id: PetMood; label: string }> = [
    { id: 'idle', label: '傲娇待机' },
    { id: 'happy', label: '抱猫开心' },
    { id: 'angry', label: '焊窗炸毛' },
    { id: 'sleepy', label: '犯困打盹' },
    { id: 'dragged', label: '被拎悬空' },
  ];

  return (
    <div className="preview-toolbar" data-pet-ui="true">
      <div className="preview-badge">浏览器预览调试栏（打包 Tauri .exe 后自动隐藏）</div>
      <div className="preview-row">
        <span>状态预览：</span>
        {moods.map((m) => (
          <button
            key={m.id}
            type="button"
            className={currentMood === m.id ? 'active' : ''}
            onClick={() => onSelectMood(m.id)}
          >
            {m.label}
          </button>
        ))}
      </div>
      <div className="preview-row">
        <span>模拟反重力联动：</span>
        <button
          type="button"
          onClick={() =>
            onSimulateBridgeEvent({
              source: 'antigravity-hook',
              event: 'thinking',
              mood: 'idle',
              bubble: '……哼，Antigravity 正在深度思考中！',
            })
          }
        >
          Hook: 思考中
        </button>
        <button
          type="button"
          onClick={() =>
            onSimulateBridgeEvent({
              source: 'antigravity-hook',
              event: 'tool_error',
              mood: 'angry',
              bubble: '门都没有！窗都给他焊死！这边工具报错啦！',
            })
          }
        >
          Hook: 工具报错
        </button>
        <button
          type="button"
          onClick={() =>
            onSimulateBridgeEvent({
              source: 'antigravity-hook',
              event: 'turn_done',
              mood: 'happy',
              bubble: '活干完啦！还是跟着铲屎官舒服~♡',
            })
          }
        >
          Hook: 任务完工
        </button>
        <button
          type="button"
          onClick={() =>
            onSimulateBridgeEvent({
              source: 'antigravity-mcp',
              event: 'mcp_notify',
              mood: 'happy',
              title: 'MCP 主动控宠',
              bubble: '测试全部通过！铲屎官快奖励小鱼干~♡',
            })
          }
        >
          MCP: 主动冒泡
        </button>
      </div>
    </div>
  );
};
