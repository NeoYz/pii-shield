/** Typed domain errors. */
export class PiiShieldError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class DetectionError extends PiiShieldError {}

export class InvalidInputError extends PiiShieldError {}

export class SessionStoreError extends PiiShieldError {}
