/**
 * Daemon 客户端 — CLI 通过 Unix socket 与常驻守护进程通信。
 */
import * as net from 'node:net';
import { SOCK_PATH } from './daemon-manager.js';
import type { DaemonRequest, DaemonResponse } from './ipc-messages.js';

export async function sendToDaemon(request: DaemonRequest): Promise<DaemonResponse> {
  return new Promise((resolve, reject) => {
    const client = net.createConnection(SOCK_PATH, () => {
      client.write(JSON.stringify(request) + '\n');
    });

    let buffer = '';
    client.on('data', (chunk) => {
      buffer += chunk.toString();
      const newlineIdx = buffer.indexOf('\n');
      if (newlineIdx !== -1) {
        const line = buffer.slice(0, newlineIdx);
        try {
          resolve(JSON.parse(line));
        } catch {
          reject(new Error('无法解析守护进程响应'));
        }
        client.end();
      }
    });

    client.on('error', (err) => {
      if ((err as any).code === 'ENOENT' || (err as any).code === 'ECONNREFUSED') {
        reject(new Error('守护进程未运行。请先执行: bgtask daemon start'));
      } else {
        reject(err);
      }
    });

    client.setTimeout(10_000, () => {
      client.destroy();
      reject(new Error('连接守护进程超时'));
    });
  });
}

export function isDaemonReachable(): Promise<boolean> {
  return new Promise((resolve) => {
    const client = net.createConnection(SOCK_PATH, () => {
      client.end();
      resolve(true);
    });
    client.on('error', () => resolve(false));
    client.setTimeout(2000, () => {
      client.destroy();
      resolve(false);
    });
  });
}
