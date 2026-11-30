import type { DistOptions } from "./gates.js";
export default function fleetKit(options: Omit<DistOptions, "dist">): { name: string; hooks: Record<string, (...a: any[]) => unknown> };
