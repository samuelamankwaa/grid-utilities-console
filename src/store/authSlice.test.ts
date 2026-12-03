import { configureStore } from '@reduxjs/toolkit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import authReducer, { checkSessionThunk } from './authSlice';

const api = vi.hoisted(() => ({
  getUser: vi.fn(),
  getSession: vi.fn(),
  setSession: vi.fn(),
  verifyOtp: vi.fn(),
}));

vi.mock('../utils/supabaseClient', () => ({
  supabase: { auth: api },
}));

const production = 'https://grid-utilities-console-snowy.vercel.app/';
const confirmedUser = {
  id: 'invited-user',
  email: 'crew@example.com',
  email_confirmed_at: '2026-11-30T00:00:00Z',
  created_at: '2026-11-30T00:00:00Z',
  user_metadata: { name: 'Crew Member', role: 'Employee' },
};

function browserAt(href: string) {
  const replaceState = vi.fn();
  vi.stubGlobal('window', { location: { href }, history: { state: null, replaceState } });
  return replaceState;
}

function makeStore() {
  return configureStore({ reducer: { auth: authReducer } });
}


beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('localStorage', { setItem: vi.fn(), getItem: vi.fn() });
});

afterEach(() => {
  vi.unstubAllGlobals();
});


describe('email confirmation', () => {
  it('establishes a verified session and cleans the default Supabase confirmation URL', async () => {
    const replaceState = browserAt(production + '?auth=confirm#type=signup&access_token=test-access&refresh_token=test-refresh');
    api.setSession.mockResolvedValue({ data: { session: {} }, error: null });
    api.getUser.mockResolvedValue({ data: { user: confirmedUser }, error: null });
    const store = makeStore();

    await store.dispatch(checkSessionThunk()).unwrap();

    expect(api.setSession).toHaveBeenCalledWith({ access_token: 'test-access', refresh_token: 'test-refresh' });
    expect(store.getState().auth).toMatchObject({ isAuthenticated: true, isCheckingSession: false, currentUser: { id: 'invited-user' } });
    expect(String(replaceState.mock.calls[0][2])).toBe(production);
  });

  it('accepts an email token hash and verifies the user with Supabase', async () => {
    browserAt(production + '?auth=confirm&token_hash=test-hash&type=email');
    api.verifyOtp.mockResolvedValue({ data: { session: {} }, error: null });
    api.getUser.mockResolvedValue({ data: { user: confirmedUser }, error: null });
    const store = makeStore();

    await store.dispatch(checkSessionThunk()).unwrap();

    expect(api.verifyOtp).toHaveBeenCalledWith({ token_hash: 'test-hash', type: 'email' });
    expect(api.getUser).toHaveBeenCalledOnce();
    expect(store.getState().auth.isAuthenticated).toBe(true);
  });

  it('shows an expired-link error without opening the dashboard', async () => {
    browserAt(production + '?auth=confirm#error=access_denied&error_code=otp_expired');
    const store = makeStore();

    await expect(store.dispatch(checkSessionThunk()).unwrap()).rejects.toMatch(/invalid or expired/);

    expect(store.getState().auth).toMatchObject({ isAuthenticated: false, isCheckingSession: false });
    expect(api.getSession).not.toHaveBeenCalled();
  });
});
