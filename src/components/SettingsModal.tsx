import React, { useEffect, useState } from 'react';
import type { AgyStatus, AiProviderMode, PetSettings, RenderMode } from '../types/pet';
import { checkAgyStatus } from '../services/tauriBridge';

interface SettingsModalProps {
  open: boolean;
  settings: PetSettings;
  onSave: (next: PetSettings) => void;
  onClose: () => void;
}

const PROVIDER_OPTIONS: Array<{ value: AiProviderMode; label: string; desc: string }> = [
  {
    value: 'antigravity_cli',
    label: 'Antigravity 订阅模式（agy CLI）',
    desc: '人工手动发消息时调用本机官方 agy -p，直接复用你的 Antigravity 个人订阅额度（不走额外 API 计费，严禁后台轮询）。',
  },
  {
    value: 'ollama',
    label: '本地 Ollama（完全免费离线）',
    desc: '连接本机 Ollama（默认 http://127.0.0.1:11434/v1），零 API 成本，极速日常陪伴。',
  },
  {
    value: 'openai_compat',
    label: '自定义 OpenAI 兼容接口',
    desc: '兼容任意 OpenAI 格式中转或自建推理服务。',
  },
  {
    value: 'gemini_api',
    label: 'Google Gemini API（AI Studio Key）',
    desc: '直连 Google AI Studio 官方 REST 接口。',
  },
  {
    value: 'offline',
    label: '纯本地语录模式（零模型消耗）',
    desc: '日常互动零 Token 消耗，同时仍完整保留 Antigravity Hooks/MCP 实时状态联动。',
  },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  onSave,
  onClose,
}) => {
  const [draft, setDraft] = useState<PetSettings>(settings);
  const [agyStatus, setAgyStatus] = useState<AgyStatus | null>(null);

  useEffect(() => {
    setDraft(settings);
    if (open) {
      void checkAgyStatus().then(setAgyStatus);
    }
  }, [open, settings]);

  if (!open) return null;

  const currentInfo = PROVIDER_OPTIONS.find((o) => o.value === draft.provider);

  return (
    <div className="glass-panel settings-panel" data-pet-ui="true">
      <div className="panel-header">
        <span className="panel-title">✦ 桌宠与反重力联动设置</span>
        <button type="button" className="icon-btn" onClick={onClose}>
          ✕
        </button>
      </div>

      <div className="settings-body">
        <div className="field-group">
          <label>AI 陪伴对话引擎</label>
          <select
            value={draft.provider}
            onChange={(e) =>
              setDraft((prev) => ({
                ...prev,
                provider: e.target.value as AiProviderMode,
              }))
            }
          >
            {PROVIDER_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          {currentInfo && <div className="field-hint">{currentInfo.desc}</div>}
        </div>

        {draft.provider === 'antigravity_cli' && (
          <div className="sub-card">
            <div className="status-row">
              <span>本机 agy CLI 检测：</span>
              <strong className={agyStatus?.available ? 'ok' : 'warn'}>
                {agyStatus?.available
                  ? `已就绪 (${agyStatus.resolvedPath})`
                  : '未检测到（需先安装并登录 agy，或改用 Ollama / 本地模式）'}
              </strong>
            </div>
            <div className="field-row">
              <div className="field-group">
                <label>agy 命令路径</label>
                <input
                  type="text"
                  value={draft.agyPath}
                  onChange={(e) => setDraft({ ...draft, agyPath: e.target.value })}
                  placeholder="agy"
                />
              </div>
              <div className="field-group">
                <label>指定模型（留空走默认）</label>
                <input
                  type="text"
                  value={draft.agyModel}
                  onChange={(e) => setDraft({ ...draft, agyModel: e.target.value })}
                  placeholder="如 flash / 留空"
                />
              </div>
            </div>
          </div>
        )}

        {(draft.provider === 'ollama' ||
          draft.provider === 'openai_compat' ||
          draft.provider === 'gemini_api') && (
          <div className="sub-card">
            {draft.provider !== 'gemini_api' && (
              <div className="field-group">
                <label>接口 Base URL</label>
                <input
                  type="text"
                  value={draft.apiBaseUrl}
                  onChange={(e) => setDraft({ ...draft, apiBaseUrl: e.target.value })}
                  placeholder="http://127.0.0.1:11434/v1"
                />
              </div>
            )}
            <div className="field-row">
              <div className="field-group">
                <label>模型名称</label>
                <input
                  type="text"
                  value={draft.modelName}
                  onChange={(e) => setDraft({ ...draft, modelName: e.target.value })}
                  placeholder={
                    draft.provider === 'gemini_api' ? 'gemini-2.5-flash' : 'qwen2.5:7b'
                  }
                />
              </div>
              {draft.provider !== 'ollama' && (
                <div className="field-group">
                  <label>API Key</label>
                  <input
                    type="password"
                    value={draft.apiKey}
                    onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
                    placeholder="sk-... / AIza..."
                  />
                </div>
              )}
            </div>
          </div>
        )}

        <div className="sub-card">
          <div className="field-group">
            <label>立绘渲染引擎</label>
            <select
              value={draft.renderMode}
              onChange={(e) =>
                setDraft({ ...draft, renderMode: e.target.value as RenderMode })
              }
            >
              <option value="live2d_rig">Live2D 实时分件骨骼（眼球追踪 + 眨眼 + 弹簧物理）</option>
              <option value="sprite">经典 5 态整图立绘（含抱黑猫 / 亮肉垫完整姿势）</option>
            </select>
          </div>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={draft.eyeFollowEnabled}
              onChange={(e) => setDraft({ ...draft, eyeFollowEnabled: e.target.checked })}
            />
            全屏鼠标视线与转头跟随（Live2D 模式）
          </label>
        </div>

        <div className="field-row">
          <div className="field-group">
            <label>猫娘缩放：{Math.round(draft.petScale * 100)}%</label>
            <input
              type="range"
              min="0.75"
              max="1.3"
              step="0.05"
              value={draft.petScale}
              onChange={(e) =>
                setDraft({ ...draft, petScale: parseFloat(e.target.value) })
              }
            />
          </div>
          <div className="field-group toggle-col">
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={draft.floatEnabled}
                onChange={(e) => setDraft({ ...draft, floatEnabled: e.target.checked })}
              />
              反重力轻浮空效果
            </label>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={draft.dndMode}
                onChange={(e) => setDraft({ ...draft, dndMode: e.target.checked })}
              />
              勿扰模式（静默 Hooks）
            </label>
          </div>
        </div>

        <div className="sub-card">
          <div className="status-row">
            <span>Antigravity 本地联动端口：</span>
            <strong className="ok">http://127.0.0.1:{agyStatus?.bridgePort ?? 17890}</strong>
          </div>
          <div className="field-hint">
            运行 <code>antigravity-integration/install-antigravity-link.ps1</code>{' '}
            一键安装插件后，Antigravity 的任务思考、工具报错、完成汇报与 MCP 控宠均完全零额外费用实时联动！
          </div>
        </div>
      </div>

      <div className="settings-footer">
        <button type="button" className="btn-secondary" onClick={onClose}>
          取消
        </button>
        <button
          type="button"
          className="btn-primary"
          onClick={() => {
            onSave(draft);
            onClose();
          }}
        >
          保存设置
        </button>
      </div>
    </div>
  );
};
