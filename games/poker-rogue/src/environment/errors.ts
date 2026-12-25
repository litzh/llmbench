export class GameError extends Error {
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "GameError";
    this.code = code;
    this.details = details;
  }

  toJSON() {
    return { code: this.code, message: this.message, ...(this.details && { details: this.details }) };
  }
}

export function requireParam(condition: unknown, message: string): asserts condition {
  if (!condition) throw new GameError("INVALID_PARAMS", message);
}

export function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function fields(params: Record<string, unknown>, allowed: readonly string[]) {
  for (const key of Object.keys(params)) requireParam(allowed.includes(key), "Unknown parameter: " + key);
}

export function slotName(value: unknown): string {
  requireParam(typeof value === "string" && /^[\p{L}\p{N}_-]{1,64}$/u.test(value), "Expected 1-64 letters, digits, hyphens or underscores");
  return value;
}
