export interface RosterClient {
    scripts(): string[];
    selectedScript(): string;
    readSettings(script: string): Record<string, string>;
    assignScript(script: string): void;
    copySettings(script: string, values: Record<string, string>): void;
    configureScript(script: string, values: Record<string, string> | null, start: boolean): Promise<void>;
    startScript(): void;
    reloadScript?(): Promise<string>;
    recoverQuestPairs?(): string;
    stopScript(): void;
    travelTo(destination: string): Promise<void>;
    editSettings(): Promise<void>;
}

export function isRosterScript(name: string): boolean {
    return !!name.trim() && !['Global', 'MapPicker', 'Loadouts', 'PriceBooks'].includes(name);
}
