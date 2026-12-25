#!/usr/bin/env node
import { once } from "node:events";
import { createInterface } from "node:readline";
import { GameEnvironment, GameError } from "../environment/index.ts";
import { object } from "../environment/errors.ts";
import { encode } from "../profile/storage.ts";

const env = new GameEnvironment();

function handle(line: string) {
  let id: string | number | null = null;
  try {
    let request: unknown;
    try {
      request = JSON.parse(line);
    } catch {
      throw new GameError("INVALID_JSON", "Expected one JSON object per line");
    }
    if (!object(request)) throw new GameError("INVALID_REQUEST", "Request must be an object");
    if (typeof request.id === "string" && request.id.length > 0) id = request.id;
    if (typeof request.id === "number" && Number.isSafeInteger(request.id)) id = request.id;
    if (id === null || typeof request.method !== "string" || !request.method ||
        Object.keys(request).some(k => !["id", "method", "params"].includes(k))) {
      throw new GameError("INVALID_REQUEST", "Expected {id, method, params?}");
    }
    if (request.params !== undefined && !object(request.params)) throw new GameError("INVALID_PARAMS", "Expected an object");
    const result = env.request(request.method, request.params);
    return { response: { id, ok: true, result }, close: request.method === "close" };
  } catch (error) {
    if (!(error instanceof GameError)) console.error(error);
    const safe = error instanceof GameError ? error : new GameError("INTERNAL_ERROR", "Unexpected engine error");
    return { response: { id, ok: false, error: safe.toJSON() }, close: false };
  }
}

const reader = createInterface({ input: process.stdin, crlfDelay: Infinity, terminal: false });
for await (const line of reader) {
  const { response, close } = handle(line);
  if (!process.stdout.write(encode(response, 0))) await once(process.stdout, "drain");
  if (close) {
    // A client may wait for this process to exit before closing its write end.
    reader.close();
    process.stdin.destroy();
    break;
  }
}
