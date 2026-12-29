#!/usr/bin/env node
/**
 * Gemini 猫娘桌宠 Stdio MCP Server（零外部依赖，纯 Node.js JSON-RPC 2.0）
 *
 * 向 Antigravity 暴露三个工具：
 * - pet_say: 让桌面猫娘冒泡说话并切换表情
 * - pet_notify: 发送任务完成/提醒通知
 * - pet_get_status: 查询桌宠状态与用户便签
 */

import readline from 'node:readline';

const BRIDGE_URL = process.env.GEMINI_PET_BRIDGE_URL || 'http://127.0.0.1:17890';

const TOOLS = [
  {
    name: 'pet_say',
    description: '让桌面上的 Gemini 猫娘桌宠弹出气泡说话并切换对应表情。',
    inputSchema: {
      type: 'object',
      properties: {
        text: {
          type: 'string',
          description: '桌宠要说的话（建议简洁可爱，不超过 60 字）',
        },
        mood: {
          type: 'string',
          enum: ['idle', 'happy', 'angry', 'sleepy', 'dragged'],
          description: '桌宠切换的表情状态',
          default: 'happy',
        },
      },
      required: ['text'],
    },
  },
  {
    name: 'pet_notify',
    description: '当长任务完成、测试通过或出现重要告警时，让桌宠弹起醒目提醒气泡。',
    inputSchema: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: '通知简短标题',
        },
        message: {
          type: 'string',
          description: '通知正文内容',
        },
        mood: {
          type: 'string',
          enum: ['idle', 'happy', 'angry', 'sleepy'],
          default: 'happy',
        },
      },
      required: ['message'],
    },
  },
  {
    name: 'pet_get_status',
    description: '获取桌面猫娘当前心情、互动统计以及用户在桌宠上记录的快捷便签。',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
];

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

function ok(id, result) {
  send({ jsonrpc: '2.0', id, result });
}

function err(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

async function callBridge(path, method = 'GET', body = null) {
  const options = {
    method,
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(1500),
  };
  if (body !== null) {
    options.body = JSON.stringify(body);
  }
  const resp = await fetch(`${BRIDGE_URL}${path}`, options);
  const text = await resp.text();
  try {
    return { ok: resp.ok, status: resp.status, data: JSON.parse(text) };
  } catch {
    return { ok: resp.ok, status: resp.status, data: text };
  }
}

async function handleToolCall(name, args = {}) {
  try {
    if (name === 'pet_say') {
      const text = String(args.text || '').trim();
      const mood = args.mood || 'happy';
      if (!text) {
        return { content: [{ type: 'text', text: 'text 参数不能为空。' }], isError: true };
      }
      await callBridge('/say', 'POST', { text, mood, source: 'antigravity-mcp' });
      return {
        content: [{ type: 'text', text: `已通过桌宠说出（mood=${mood}）：${text}` }],
      };
    }

    if (name === 'pet_notify') {
      const title = String(args.title || '反重力提醒').trim();
      const message = String(args.message || '').trim();
      const mood = args.mood || 'happy';
      await callBridge('/notify', 'POST', { title, message, mood, source: 'antigravity-mcp' });
      return {
        content: [{ type: 'text', text: `已推送桌宠提醒：[${title}] ${message}` }],
      };
    }

    if (name === 'pet_get_status') {
      const res = await callBridge('/status', 'GET');
      return {
        content: [{ type: 'text', text: JSON.stringify(res.data, null, 2) }],
      };
    }

    return {
      content: [{ type: 'text', text: `未知工具: ${name}` }],
      isError: true,
    };
  } catch (e) {
    return {
      content: [
        {
          type: 'text',
          text: `Gemini 猫娘桌宠当前未运行（无法连接 ${BRIDGE_URL}），已跳过桌面互动。`,
        },
      ],
    };
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

let lineQueue = Promise.resolve();

async function processLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return;

  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }

  const { id, method, params } = req;

  // Notifications have no id and expect no reply
  if (id === undefined || id === null) {
    return;
  }

  try {
    switch (method) {
      case 'initialize':
        ok(id, {
          protocolVersion: params?.protocolVersion || '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: {
            name: 'gemini-desk-pet-mcp',
            version: '0.1.0',
          },
        });
        break;
      case 'ping':
        ok(id, {});
        break;
      case 'tools/list':
        ok(id, { tools: TOOLS });
        break;
      case 'tools/call': {
        const result = await handleToolCall(params?.name, params?.arguments);
        ok(id, result);
        break;
      }
      default:
        err(id, -32601, `Method not found: ${method}`);
        break;
    }
  } catch (e) {
    err(id, -32603, e instanceof Error ? e.message : String(e));
  }
}

rl.on('line', (line) => {
  lineQueue = lineQueue.then(() => processLine(line));
});
