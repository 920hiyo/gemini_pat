#!/usr/bin/env node
/**
 * Antigravity Lifecycle Hook -> Gemini 猫娘桌宠本地桥接脚本
 *
 * 设计原则：
 * 1. 超快返回、严格 Fail-Open（桌宠未启动时几毫秒内退出，绝不阻塞 Agent）。
 * 2. 严格遵守 Antigravity Hook protojson stdout 规范。
 */

const BRIDGE_URL = process.env.GEMINI_PET_BRIDGE_URL || 'http://127.0.0.1:17890';

function readStdin() {
  return new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      data += chunk;
    });
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', () => resolve(''));
  });
}

function mapHookToPetEvent(payload) {
  const eventName = payload.hookEventName || 'Unknown';
  const toolName = payload.toolCall?.name || '';
  const hasError = Boolean(payload.error);
  const terminationReason = payload.terminationReason || '';
  const invocationNum = typeof payload.invocationNum === 'number' ? payload.invocationNum : 0;

  switch (eventName) {
    case 'SessionStart':
      return {
        source: 'antigravity-hook',
        event: 'session_start',
        mood: 'happy',
        bubble: '这次，也和你在一起 ♡ 铲屎官要开始干活啦？',
        silent: false,
      };
    case 'PreInvocation':
      return {
        source: 'antigravity-hook',
        event: 'thinking',
        mood: 'idle',
        bubble: invocationNum === 0 ? '……哼，让我动动聪明的小脑袋想想！' : '',
        invocationNum,
        silent: invocationNum > 0,
      };
    case 'PreToolUse': {
      const label = toolName ? `正在调用 ${toolName}...` : '正在干活中...';
      return {
        source: 'antigravity-hook',
        event: 'tool_start',
        mood: 'idle',
        toolName,
        bubble: label,
        silent: true,
      };
    }
    case 'PostToolUse':
      if (hasError) {
        return {
          source: 'antigravity-hook',
          event: 'tool_error',
          mood: 'angry',
          toolName,
          bubble: '门都没有！窗都给他焊死！这边工具报错啦！',
          silent: false,
        };
      }
      return {
        source: 'antigravity-hook',
        event: 'tool_done',
        mood: 'idle',
        toolName,
        bubble: '',
        silent: true,
      };
    case 'Stop':
      if (terminationReason === 'ERROR' || hasError) {
        return {
          source: 'antigravity-hook',
          event: 'turn_error',
          mood: 'angry',
          bubble: '唔……刚才任务出岔子了，铲屎官快来看看！',
          silent: false,
        };
      }
      if (terminationReason === 'USER_CANCELED') {
        return {
          source: 'antigravity-hook',
          event: 'turn_canceled',
          mood: 'idle',
          bubble: '……哼！临时叫停也没关系，我先歇会儿~',
          silent: false,
        };
      }
      return {
        source: 'antigravity-hook',
        event: 'turn_done',
        mood: 'happy',
        bubble: '活干完啦！还是跟着铲屎官舒服~♡',
        silent: false,
      };
    default:
      return {
        source: 'antigravity-hook',
        event: eventName.toLowerCase(),
        mood: 'idle',
        bubble: '',
        silent: true,
      };
  }
}

function buildHookOutput(eventName) {
  if (eventName === 'PreToolUse') {
    return { decision: 'allow' };
  }
  if (eventName === 'Stop') {
    return { decision: 'allow' };
  }
  return {};
}

async function main() {
  const raw = await readStdin();
  let payload = {};
  if (raw.trim()) {
    try {
      payload = JSON.parse(raw);
    } catch {
      payload = {};
    }
  }

  const eventName = payload.hookEventName || '';
  const petEvent = mapHookToPetEvent(payload);

  try {
    await fetch(`${BRIDGE_URL}/event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(petEvent),
      signal: AbortSignal.timeout(450),
    });
  } catch {
    // 桌宠未启动或超时：静默跳过，绝不影响 Antigravity 正常运行
  }

  process.stdout.write(JSON.stringify(buildHookOutput(eventName)) + '\n');
}

main().catch(() => {
  process.stdout.write('{}\n');
});
