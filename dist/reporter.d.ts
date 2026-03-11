import Mocha from "mocha";
export declare class TestManagementReporter extends Mocha.reporters.Base {
    private config;
    private client;
    private results;
    private runCreation;
    private readonly BATCH_SIZE;
    constructor(runner: Mocha.Runner, options: Mocha.MochaOptions);
    private createRun;
    private collect;
    private finish;
}
