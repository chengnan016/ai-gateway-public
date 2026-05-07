import { execSync } from 'child_process';

let allEnvLoaded = false;

/**
 * 通过 coze_workload_identity SDK 加载项目所有环境变量到 process.env
 * 与 supabase-client.ts 中的 loadEnv() 不同，此函数加载全部环境变量
 */
export function loadAllEnv(): void {
  if (allEnvLoaded) return;

  try {
    // 优先尝试 dotenv
    try {
      require('dotenv').config();
    } catch {
      // dotenv not available
    }

    const pythonCode = `
import os
import sys
try:
    from coze_workload_identity import Client
    client = Client()
    env_vars = client.get_project_env_vars()
    client.close()
    for env_var in env_vars:
        print(f"{env_var.key}={env_var.value}")
except Exception as e:
    print(f"# Error: {e}", file=sys.stderr)
`;

    const output = execSync(`python3 -c '${pythonCode.replace(/'/g, "'\"'\"'")}'`, {
      encoding: 'utf-8',
      timeout: 10000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const lines = output.trim().split('\n');
    for (const line of lines) {
      if (line.startsWith('#')) continue;
      const eqIndex = line.indexOf('=');
      if (eqIndex > 0) {
        const key = line.substring(0, eqIndex);
        let value = line.substring(eqIndex + 1);
        if ((value.startsWith("'") && value.endsWith("'")) ||
            (value.startsWith('"') && value.endsWith('"'))) {
          value = value.slice(1, -1);
        }
        if (!process.env[key]) {
          process.env[key] = value;
        }
      }
    }

    allEnvLoaded = true;
  } catch {
    // Silently fail
  }
}
