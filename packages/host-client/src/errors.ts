import type { HostErrorCode } from '@devpanel/protocol';

export class HostIncompatibleError extends Error {
  constructor(
    public readonly clientVersion: string,
    public readonly hostVersion: string,
  ) {
    super(`Terminal Host protocol ${hostVersion} is incompatible with client protocol ${clientVersion}`);
    this.name = 'HostIncompatibleError';
  }
}

/** The Host answered with an `error` message. */
export class HostError extends Error {
  constructor(
    public readonly code: HostErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'HostError';
  }
}

export class HostUnavailableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'HostUnavailableError';
  }
}

export class HostNotConnectedError extends Error {
  constructor() {
    super('Not connected to the Terminal Host');
    this.name = 'HostNotConnectedError';
  }
}

export class HostRequestTimeoutError extends Error {
  constructor(type: string) {
    super(`Terminal Host did not answer ${type} in time`);
    this.name = 'HostRequestTimeoutError';
  }
}
