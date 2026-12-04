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
  /**
   * The gate before a normalisation pass: runs the `comments` rule only and reports every comment
   * except the leading block at line 1 of the YAML (empty = the pass may start). Since 1.1.1.
   */
  normalise?: boolean;
}
/** Problems as `<file> [rule] <path>: <message>`; empty = pass. */
export declare function cmsCheckProblems(options?: CmsCheckOptions): string[];
/** "N entries, M files", for a success line. */
export declare function cmsCheckSummary(options?: Pick<CmsCheckOptions, "root" | "config" | "yaml">): string;
