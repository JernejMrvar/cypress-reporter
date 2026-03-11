import Mocha from "mocha";
import { TestManagementClient } from "./client";
import type { TestManagementReporterConfig, TestResultPayload } from "./types";
import { extractTestCaseId } from "./parser";

export class TestManagementReporter extends Mocha.reporters.Base {
  private config: TestManagementReporterConfig;
  private client: TestManagementClient;
  private results: TestResultPayload[] = [];
  private runCreation: Promise<number | null>;
  private readonly BATCH_SIZE = 50;

  constructor(runner: Mocha.Runner, options: Mocha.MochaOptions) {
    super(runner, options);

    const cfg = ((options as Record<string, unknown>).reporterOptions ?? {}) as TestManagementReporterConfig;

    if (!cfg.baseUrl) throw new Error("TestManagement reporter: baseUrl is required");
    if (!cfg.apiToken) throw new Error("TestManagement reporter: apiToken is required");

    this.config = {
      parseTags: true,
      idPattern: /@TC-(\d+)/,
      ...cfg,
    };
    this.client = new TestManagementClient(this.config.baseUrl, this.config.apiToken);

    // Kick off test run creation immediately to maximise time before end fires
    this.runCreation = this.createRun();

    runner.on("pass", (test) => {
      const isFlaky = (test as unknown as { currentRetry(): number }).currentRetry() > 0;
      this.collect(test, isFlaky ? "FLAKY" : "PASSED");
    });

    runner.on("fail", (runnable: Mocha.Runnable, err: Error) => {
      // Ignore hook failures — only report actual test failures
      if ((runnable as unknown as { type: string }).type !== "test") return;
      this.collect(runnable as Mocha.Test, "FAILED", err?.message);
    });

    runner.on("pending", (test) => {
      this.collect(test, "SKIPPED");
    });

    runner.on("end", () => {
      this.finish().catch(console.error);
    });
  }

  private async createRun(): Promise<number | null> {
    const timestamp = new Date().toISOString().slice(0, 19).replace("T", " ");
    const name = this.config.runName ?? `Cypress Run - ${timestamp}`;

    try {
      const run = await this.client.createTestRun({
        name,
        description: this.config.runDescription,
        source: "cypress",
      });
      console.log(`[TestManagement] Created test run #${run.id}: "${run.name}"`);
      return run.id;
    } catch (err) {
      console.error("[TestManagement] Failed to create test run:", err);
      return null;
    }
  }

  private collect(
    test: Mocha.Test,
    status: TestResultPayload["status"],
    errorMessage?: string
  ): void {
    const titlePath = test.titlePath();
    const testCaseId =
      this.config.parseTags !== false
        ? extractTestCaseId(test.title, titlePath, this.config.idPattern)
        : extractTestCaseId(test.title, [], this.config.idPattern);

    this.results.push({
      testCaseId,
      testTitle: test.title,
      filePath: test.file,
      status,
      durationMs: test.duration,
      errorMessage,
    });
  }

  private async finish(): Promise<void> {
    const testRunId = await this.runCreation;
    if (!testRunId) return;

    for (let i = 0; i < this.results.length; i += this.BATCH_SIZE) {
      const batch = this.results.slice(i, i + this.BATCH_SIZE);
      try {
        const res = await this.client.reportResults(testRunId, batch);
        console.log(
          `[TestManagement] Reported ${res.mapped} mapped, ${res.unmapped} unmapped results`
        );
        if (res.errors.length > 0) {
          console.warn("[TestManagement] Errors:", res.errors);
        }
      } catch (err) {
        console.error("[TestManagement] Failed to report results:", err);
      }
    }

    try {
      await this.client.completeTestRun(testRunId, "COMPLETED");
      console.log(`[TestManagement] Test run #${testRunId} completed.`);
    } catch (err) {
      console.error("[TestManagement] Failed to complete test run:", err);
    }
  }
}
