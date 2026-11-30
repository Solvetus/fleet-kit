export const TURNSTILE_HOST: string;
export function contactGuardProblems(guard?: object): Promise<string[]>;
export function cspScopeProblems(o: { headers: string; formPages: string[]; host?: string; sitewideFrameSrcNone?: boolean }): string[];
export interface Page { rel: string; file?: string; src: string }
export function formOnlyProblems(o: { dist: string; pages: Page[]; jsFiles: string[]; formPages: string[]; host?: string }): string[];
export function sitekeyProblems(o: { pages: Page[]; formPages: string[]; formId?: string; allowTestKey?: boolean }): string[];
export function envPublicOnlyProblems(o?: { path?: string; required?: string[] }): string[];
export interface DistOptions {
  formPages: string[];
  dist?: string;
  headers?: string;
  env?: string;
  formId?: string;
  exclude?: (rel: string) => boolean;
  allowTestKey?: boolean;
  selfTest?: boolean;
}
export function turnstileDistProblems(o: DistOptions): Promise<string[]>;
