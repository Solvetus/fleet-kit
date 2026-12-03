export declare const RULES: readonly ["savable", "declared", "comments", "whitespace"];
export interface CmsCheckOptions {
  /** Site root (default "."). `yaml` is resolved from <root>/package.json. */
  root?: string;
  /** Sveltia config, relative to root (default "public/admin/config.yml"). */
  config?: string;
  /** Rules to run (default all four). */
  rules?: string[];
  /** Inject a YAML implementation (the `yaml` package) instead of resolving it. */
  yaml?: unknown;
}
/** Problems as `<file> [rule] <path>: <message>`; empty = pass. */
export declare function cmsCheckProblems(options?: CmsCheckOptions): string[];
/** "N entries, M files", for a success line. */
export declare function cmsCheckSummary(options?: Pick<CmsCheckOptions, "root" | "config" | "yaml">): string;
