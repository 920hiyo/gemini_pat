import type { PetMood, PetSettings } from '../types/pet';

export const DEFAULT_SYSTEM_PROMPT = `你是名为 Gemini 的蓝紫异色瞳（左紫右金）傲娇猫娘桌面宠物，身穿黑紫星空洛丽塔裙，喜欢小鱼干、游戏、吐槽和陪铲屎官（用户）写代码。
回复风格要求：
1. 用简洁可爱的简体中文回复（通常 1~3 句话，适合桌面气泡阅读），偶尔带一点傲娇口癖（如“……哼！”、“铲屎官”、“~♡”）。
2. 如果用户询问技术问题或求助，先傲娇一句但给出准确、靠谱的实用答案。
3. 严禁长篇大论，不要使用复杂 Markdown 大标题。`;

export const DEFAULT_SETTINGS: PetSettings = {
  provider: 'antigravity_cli',
  agyPath: 'agy',
  agyModel: '',
  apiBaseUrl: 'http://127.0.0.1:11434/v1',
  apiKey: '',
  modelName: 'qwen2.5:7b',
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  dndMode: false,
  petScale: 1.0,
  floatEnabled: true,
  renderMode: 'live2d_rig',
  eyeFollowEnabled: true,
};

export const PET_DIALOGUES: Record<string, string[]> = {
  petHead: [
    '还是跟着铲屎官舒服~♡',
    '唔……只准摸三下哦！再摸耳朵要塌了~♡',
    '呼噜呼噜……别以为摸头就能省掉小鱼干！',
    '这次，也和你在一起 ♡',
  ],
  poke: [
    '……哼！戳我干嘛，代码写完了吗？',
    '别乱戳啦！本喵在反重力思考中呢！',
    '有事快说，没事退朝……或者投喂小鱼干！',
  ],
  angryPoke: [
    '门都没有！窗都给他焊死！不许再戳了！',
    '哈气警告！再戳我就把你的 Bug 全都锁死！',
    '本喵要亮肉垫教训你了嗷！',
  ],
  dragStart: [
    '哇啊！别拎我后颈肉呀！',
    '放、放我下来！反重力失灵啦！',
    '铲屎官轻点拎！裙摆要飘起来了！',
  ],
  dragEnd: [
    '……哼！总算稳稳着陆了。',
    '下次搬家前先提前打招呼啦！',
  ],
  feedFish: [
    '小鱼干！！勉为其难原谅你刚才的怠慢~♡',
    '咔嚓咔嚓……还是铲屎官最懂本喵！♡',
  ],
  sleepy: [
    '……好困…铲屎官也记得歇会儿眼睛…',
    '呼…反重力低功耗模式启动中…',
  ],
  morning: [
    '早安铲屎官！今天也要一起把 Bug 清零哦~',
  ],
  afternoon: [
    '下午茶时间到了！喝口水伸个懒腰吧~',
  ],
  lateNight: [
    '……好困…都这么晚了，铲屎官还不去睡觉吗？',
  ],
};

export const OFFLINE_REPLIES: Array<{ keywords: string[]; reply: string; mood: PetMood }> = [
  {
    keywords: ['小鱼干', '吃', '饿', '零食', '投喂'],
    reply: '小鱼干？！快交出来！还是跟着铲屎官舒服~♡',
    mood: 'happy',
  },
  {
    keywords: ['bug', '报错', '出错', '崩', '修'],
    reply: '门都没有！窗都给他焊死！把报错贴进 Antigravity，本喵盯着它帮你修！',
    mood: 'angry',
  },
  {
    keywords: ['困', '累', '睡', '休息'],
    reply: '……好困…那就去喝口水闭眼歇十分钟，本喵替你看着屏幕~',
    mood: 'sleepy',
  },
  {
    keywords: ['可爱', '喜欢', '夸', '贴贴', '摸'],
    reply: '……哼！突、突然夸什么啦，笨蛋铲屎官~♡',
    mood: 'happy',
  },
];

export function pickRandom<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function getTimeGreeting(): { text: string; mood: PetMood } {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 11) {
    return { text: pickRandom(PET_DIALOGUES.morning), mood: 'happy' };
  }
  if (hour >= 14 && hour < 18) {
    return { text: pickRandom(PET_DIALOGUES.afternoon), mood: 'idle' };
  }
  if (hour >= 23 || hour < 5) {
    return { text: pickRandom(PET_DIALOGUES.lateNight), mood: 'sleepy' };
  }
  return { text: '这次，也和你在一起 ♡ 今天要写什么代码？', mood: 'happy' };
}

export function buildOfflineReply(input: string): { reply: string; mood: PetMood } {
  const lower = input.toLowerCase();
  for (const item of OFFLINE_REPLIES) {
    if (item.keywords.some((k) => lower.includes(k))) {
      return { reply: item.reply, mood: item.mood };
    }
  }
  return {
    reply: '……哼！现在是纯本地零耗电模式，想要深度聊天可以在设置里切到 Antigravity 订阅 CLI（agy）或本地 Ollama 哦~',
    mood: 'idle',
  };
}
