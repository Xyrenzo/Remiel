import type { PspErrorCode, PspErrorResponse } from '@remiel/contracts/psp';

export class ApiError extends Error {
  readonly status: number;
  readonly detail: PspErrorResponse['error'];

  constructor(status: number, code: PspErrorCode, message: string, extra: Omit<PspErrorResponse['error'], 'code' | 'message'> = {}) {
    super(message);
    this.status = status;
    this.detail = { code, message, ...extra };
  }
}
