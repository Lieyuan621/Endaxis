import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter';

export const browserTestBudgetMs = 5_000;

/** Playwright 给 teardown 单独计时，已通过的用例仍可能超过总预算。 */
export default class DurationReporter implements Reporter {
  private readonly overruns: string[] = [];

  onTestEnd(test: TestCase, result: TestResult) {
    if (result.status === 'passed' && result.duration > browserTestBudgetMs) {
      this.overruns.push(`${test.titlePath().filter(Boolean).join(' › ')} (${result.duration} ms)`);
    }
  }

  async onEnd(result: FullResult) {
    if (this.overruns.length === 0) return;
    console.error(`浏览器用例超过 ${browserTestBudgetMs} ms\n${this.overruns.join('\n')}`);
    if (result.status === 'passed') return { status: 'failed' as const };
  }
}
