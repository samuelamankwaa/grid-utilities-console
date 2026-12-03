const confirmationError = 'This confirmation link is invalid or expired. Ask a supervisor for a new invitation.';

export function readEmailConfirmation(url: URL) {
  const query = url.searchParams;
  const fragment = new URLSearchParams(url.hash.slice(1));
  const type = query.get('type') ?? fragment.get('type');
  const tokenHash = query.get('token_hash');
  const accessToken = fragment.get('access_token');
  const refreshToken = fragment.get('refresh_token');
  const isEmailType = type === 'signup' || type === 'email';
  if (query.get('auth') !== 'confirm' && !(isEmailType && (accessToken || tokenHash))) return null;

  if (query.has('error') || query.has('error_code') || fragment.has('error') || fragment.has('error_code')) {
    return { kind: 'error', message: confirmationError } as const;
  }
  if (isEmailType && tokenHash) return { kind: 'tokenHash', tokenHash } as const;
  if (isEmailType && accessToken && refreshToken) return { kind: 'session', accessToken, refreshToken } as const;
  return { kind: 'error', message: confirmationError } as const;
}
