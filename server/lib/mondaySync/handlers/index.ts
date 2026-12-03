import type { MondayHandler } from "../types.ts";
import { icodevHandler } from "./icodev.ts";

/**
 * The handlers, one per client that uses Monday (see example.ts).
 * No handler for a client = nothing is synced for it.
 */
export const HANDLERS: MondayHandler[] = [icodevHandler];
