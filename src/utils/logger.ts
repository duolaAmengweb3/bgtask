import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const LOG_DIR = join(homedir(), '.bgtask', 'logs');

class Logger {
  private logFile: string | null = null;

  setLogFile(taskId: string) {
    mkdirSync(LOG_DIR, { recursive: true });
    this.logFile = join(LOG_DIR, `${taskId}.log`);
  }

  private write(level: string, message: string) {
    const timestamp = new Date().toISOString();
    const line = `[${timestamp}] [${level}] ${this.maskSensitive(message)}`;

    console.log(line);

    if (this.logFile) {
      appendFileSync(this.logFile, line + '\n');
    }
  }

  /** 脱敏 API Key 等敏感信息 */
  private maskSensitive(msg: string): string {
    return msg.replace(
      /(?:API_KEY|SECRET_KEY|PASSPHRASE)[=:]\s*["']?([^"'\s]{4})[^"'\s]*["']?/gi,
      (_, prefix) => `***${prefix}***`
    );
  }

  info(message: string) {
    this.write('INFO', message);
  }

  warn(message: string) {
    this.write('WARN', message);
  }

  error(message: string) {
    this.write('ERROR', message);
  }

  debug(message: string) {
    if (process.env.BGTASK_DEBUG) {
      this.write('DEBUG', message);
    }
  }
}

export const logger = new Logger();
