export class DomainValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DomainValidationError";
  }
}

export const isDomainValidationError = (error: unknown): error is DomainValidationError =>
  error instanceof DomainValidationError;
