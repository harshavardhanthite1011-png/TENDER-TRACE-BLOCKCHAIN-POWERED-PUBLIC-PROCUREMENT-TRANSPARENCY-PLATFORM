/**
 * Resilient RPC Utilities for TenderTrace
 * Provides exponential backoff, rate limit (HTTP 429) detection,
 * pacing delays, and safe URL/key masking.
 */

export interface RetryOptions {
  maxRetries?: number;
  initialDelayMs?: number;
  factor?: number;
  operationName: string;
}

/**
 * Safely masks sensitive API keys in RPC URLs for secure console logging.
 * Never prints full API credentials.
 */
export function maskRpcUrl(urlStr: string): string {
  try {
    const parsed = new URL(urlStr);
    const host = parsed.host;
    const pathParts = parsed.pathname.split("/").filter(Boolean);
    if (pathParts.length > 0) {
      const last = pathParts[pathParts.length - 1];
      const maskedPart = last.length > 8
        ? `${last.substring(0, 4)}...${last.substring(last.length - 4)}`
        : "***";
      return `${parsed.protocol}//${host}/.../${maskedPart}`;
    }
    return `${parsed.protocol}//${host}`;
  } catch {
    return "https://[masked-rpc-endpoint]";
  }
}

/**
 * Adds an asynchronous delay between sequential RPC operations to respect
 * provider rate limits and burst caps.
 */
export const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Checks whether an error is caused by rate limiting (HTTP 429) or quota limits.
 */
export function isRateLimitError(err: any): boolean {
  if (!err) return false;
  const msg = (err.message || String(err)).toLowerCase();
  const code = err.code;
  const status = err.status || err.statusCode;

  return (
    msg.includes("429") ||
    msg.includes("too many requests") ||
    msg.includes("limit exceeded") ||
    msg.includes("rate limit") ||
    msg.includes("quota exceeded") ||
    code === -32005 ||
    code === 429 ||
    status === 429
  );
}

/**
 * Checks whether an error is transient (network timeout, connection reset, rate limit).
 */
export function isTransientError(err: any): boolean {
  if (isRateLimitError(err)) return true;
  const msg = (err?.message || String(err)).toLowerCase();
  const causeCode = String(err?.cause?.code || err?.code || "").toLowerCase();
  return (
    msg.includes("timeout") ||
    msg.includes("timed out") ||
    msg.includes("etimedout") ||
    msg.includes("econnreset") ||
    msg.includes("econnrefused") ||
    msg.includes("enotfound") ||
    msg.includes("network error") ||
    msg.includes("fetch failed") ||
    msg.includes("socket hang up") ||
    causeCode.includes("timeout") ||
    causeCode === "etimedout" ||
    causeCode === "econnreset" ||
    causeCode === "econnrefused"
  );
}

/**
 * Executes an async RPC operation with exponential backoff (max 3 retries).
 * Throws a clear, informative error if quota is exhausted.
 */
export async function executeWithRetry<T>(
  operation: () => Promise<T>,
  options: RetryOptions
): Promise<T> {
  const maxRetries = options.maxRetries ?? 3;
  let delayMs = options.initialDelayMs ?? 1500;
  const factor = options.factor ?? 2;

  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    try {
      return await operation();
    } catch (err: any) {
      const is429 = isRateLimitError(err);
      const isTransient = isTransientError(err);

      if (attempt <= maxRetries && isTransient) {
        console.warn(
          `   ⚠️  [Attempt ${attempt}/${maxRetries}] ${options.operationName} encountered ${
            is429 ? "Rate Limit (HTTP 429 / Too Many Requests)" : "transient network delay"
          }. Retrying in ${(delayMs / 1000).toFixed(1)}s (exponential backoff)...`
        );
        await delay(delayMs);
        delayMs *= factor;
      } else {
        if (is429) {
          throw new Error(
            `RPC Provider Rate Limit / Quota Exhausted (HTTP 429): The configured RPC endpoint has exceeded its burst limit or request quota. Please wait a few moments for the rate limit to cool down, or configure a dedicated Alchemy/Infura API key in .env.`
          );
        }
        throw err;
      }
    }
  }

  throw new Error(`${options.operationName} failed after ${maxRetries} retries.`);
}
