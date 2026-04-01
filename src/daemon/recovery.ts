import { DaemonManager } from './daemon-manager.js';
import { logger } from '../utils/logger.js';

/**
 * 崩溃恢复逻辑。
 * 守护进程启动时调用，检查之前中断的任务并恢复。
 */
export function performRecovery(daemon: DaemonManager): number {
  logger.info('检查需要恢复的任务...');
  const recovered = daemon.recoverTasks();

  if (recovered > 0) {
    logger.info(`已恢复 ${recovered} 个之前中断的任务`);
  } else {
    logger.info('没有需要恢复的任务');
  }

  return recovered;
}
