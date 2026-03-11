"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.TestManagementReporter = void 0;
const mocha_1 = __importDefault(require("mocha"));
const client_1 = require("./client");
const parser_1 = require("./parser");
class TestManagementReporter extends mocha_1.default.reporters.Base {
    constructor(runner, options) {
        super(runner, options);
        this.results = [];
        this.BATCH_SIZE = 50;
        const cfg = (options.reporterOptions ?? {});
        if (!cfg.baseUrl)
            throw new Error("TestManagement reporter: baseUrl is required");
        if (!cfg.apiToken)
            throw new Error("TestManagement reporter: apiToken is required");
        this.config = {
            parseTags: true,
            idPattern: /@TC-(\d+)/,
            ...cfg,
        };
        this.client = new client_1.TestManagementClient(this.config.baseUrl, this.config.apiToken);
        // Kick off test run creation immediately to maximise time before end fires
        this.runCreation = this.createRun();
        runner.on("pass", (test) => {
            const isFlaky = test.currentRetry() > 0;
            this.collect(test, isFlaky ? "FLAKY" : "PASSED");
        });
        runner.on("fail", (runnable, err) => {
            // Ignore hook failures — only report actual test failures
            if (runnable.type !== "test")
                return;
            this.collect(runnable, "FAILED", err?.message);
        });
        runner.on("pending", (test) => {
            this.collect(test, "SKIPPED");
        });
        runner.on("end", () => {
            this.finish().catch(console.error);
        });
    }
    async createRun() {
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
        }
        catch (err) {
            console.error("[TestManagement] Failed to create test run:", err);
            return null;
        }
    }
    collect(test, status, errorMessage) {
        const titlePath = test.titlePath();
        const testCaseId = this.config.parseTags !== false
            ? (0, parser_1.extractTestCaseId)(test.title, titlePath, this.config.idPattern)
            : (0, parser_1.extractTestCaseId)(test.title, [], this.config.idPattern);
        this.results.push({
            testCaseId,
            testTitle: test.title,
            filePath: test.file,
            status,
            durationMs: test.duration,
            errorMessage,
        });
    }
    async finish() {
        const testRunId = await this.runCreation;
        if (!testRunId)
            return;
        for (let i = 0; i < this.results.length; i += this.BATCH_SIZE) {
            const batch = this.results.slice(i, i + this.BATCH_SIZE);
            try {
                const res = await this.client.reportResults(testRunId, batch);
                console.log(`[TestManagement] Reported ${res.mapped} mapped, ${res.unmapped} unmapped results`);
                if (res.errors.length > 0) {
                    console.warn("[TestManagement] Errors:", res.errors);
                }
            }
            catch (err) {
                console.error("[TestManagement] Failed to report results:", err);
            }
        }
        try {
            await this.client.completeTestRun(testRunId, "COMPLETED");
            console.log(`[TestManagement] Test run #${testRunId} completed.`);
        }
        catch (err) {
            console.error("[TestManagement] Failed to complete test run:", err);
        }
    }
}
exports.TestManagementReporter = TestManagementReporter;
