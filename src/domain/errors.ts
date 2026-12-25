/**
 * Every rule the shop enforces fails with one of these codes. REST turns them into HTTP statuses and
 * the MCP server turns them into structured tool errors, so an assistant can explain what happened.
 */
export const ERROR_STATUS = {
  INVALID_INPUT: 400,
  UNAUTHENTICATED: 401,
  NOT_FOUND: 404,
  EMAIL_TAKEN: 409,
  RATE_LIMITED: 429,
  ALLERGEN_BLOCKED: 422,
  DIET_BLOCKED: 422,
  RESTAURANT_CLOSED: 422,
  OUT_OF_AREA: 422,
  DIFFERENT_RESTAURANT: 409,
  QUANTITY_LIMIT: 422,
  EMPTY_CART: 422,
  CART_BLOCKED: 422,
  CONFIRMATION_INVALID: 422,
  CONFIRMATION_EXPIRED: 422,
  CONFIRMATION_USED: 409,
  CONFIRMATION_STALE: 409,
  NOT_CANCELLABLE: 409,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

export class DomainError extends Error {
  readonly code: ErrorCode;
  readonly details: Record<string, unknown>;

  constructor(code: ErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    this.details = details;
  }

  get status(): number {
    return ERROR_STATUS[this.code];
  }
}
