import type { BitgetProvider } from '../provider/types.js';
import { logger } from '../utils/logger.js';

export interface BaseTemplateConfig {
  symbol: string;
  dryRun?: boolean;
  duration?: number;
}

/**
 * 模板基类，定义所有模板共享的生命周期和通用方法。
 */
export abstract class BaseTemplate<TConfig extends BaseTemplateConfig> {
  protected startTime = 0;

  constructor(
    protected config: TConfig,
    protected provider: BitgetProvider,
  ) {}

  async execute(): Promise<void> {
    this.startTime = Date.now();
    this.logBanner();
    await this.validate();
    await this.run();
  }

  protected abstract run(): Promise<void>;

  protected logBanner(): void {
    logger.info('========================================');
    logger.info(`模板: ${this.templateName}`);
    logger.info(`监控标的: ${this.config.symbol}`);
    logger.info(`Provider: ${this.provider.name}`);
    logger.info(`Dry-run: ${this.config.dryRun ? '是' : '否'}`);
    logger.info('========================================');
  }

  protected async validate(): Promise<void> {
    // 子类可覆盖添加自定义校验
  }

  protected get templateName(): string {
    return this.constructor.name;
  }

  protected isExpired(): boolean {
    if (!this.config.duration) return false;
    return Date.now() >= this.startTime + this.config.duration * 1000;
  }

  protected getElapsedSeconds(): number {
    return Math.round((Date.now() - this.startTime) / 1000);
  }
}
