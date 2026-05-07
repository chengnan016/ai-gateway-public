// ============================================================
// AI Gateway — ChatAdapter 抽象基类（类型从 types.ts 导出）
// ============================================================

// ChatAdapter 接口定义在 types.ts 中，此处仅做 re-export
// 每个 Adapter 实现该接口即可

export type { ChatAdapter, ChatDelta, ChatParams } from "../types";

import type { ChatAdapter, Provider } from "../types";
import { KimiAdapter } from "./kimi";
import { YuanbaoAdapter } from "./yuanbao";

const adapters: Partial<Record<Provider, ChatAdapter>> = {};

function getAdapter(provider: Provider): ChatAdapter {
  if (!adapters[provider]) {
    switch (provider) {
      case "kimi":
        adapters[provider] = new KimiAdapter();
        break;
      case "yuanbao":
        adapters[provider] = new YuanbaoAdapter();
        break;
      default:
        throw new Error(`Unknown provider: ${provider}`);
    }
  }
  return adapters[provider]!;
}

export { getAdapter };
