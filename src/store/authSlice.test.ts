import { configureStore } from '@reduxjs/toolkit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import authReducer, { checkSessionThunk, inviteTeamMemberThunk } from './authSlice';

const api = vi.hoisted(() => ({
  getUser: vi.fn(),
  getSession: vi.fn(),
  setSession: vi.fn(),
  verifyOtp: vi.fn(),
  signUp: vi.fn(),
  upsert: vi.fn(),
}));

vi.mock('../utils/supabaseClient', () => ({
  supabase: { auth: api, from: () => ({ upsert: api.upsert }) },
  createInvitationClient: () => ({ auth: { signUp: api.signUp } }),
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

function supervisorStore() {
  const auth = makeStore().getState().auth;
  return configureStore({
    reducer: { auth: authReducer },
    preloadedState: {
      auth: {
        ...auth,
        isAuthenticated: true,
        currentUser: { id: 'supervisor', email: 'supervisor@example.com', name: 'Supervisor', role: 'Supervisor' as const, createdAt: '' },
      },
    },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('VITE_APP_URL', '');
  vi.stubGlobal('localStorage', { setItem: vi.fn(), getItem: vi.fn() });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('team invitation', () => {
  const input = { name: 'Crew Member', email: 'Crew@example.com', role: 'Employee' as const, password: 'Temporary-pass-42' };

  it('uses the production confirmation URL from localhost and preserves the supervisor session', async () => {
    browserAt('http://localhost:5173/');
    api.signUp.mockResolvedValue({ data: { user: { id: 'invited-user' } }, error: null });
    api.upsert.mockResolvedValue({ error: null });
    const store = supervisorStore();

    const result = await store.dispatch(inviteTeamMemberThunk(input)).unwrap();

    expect(api.signUp).toHaveBeenCalledWith(expect.objectContaining({
      email: 'crew@example.com',
      options: expect.objectContaining({ emailRedirectTo: production + '?auth=confirm' }),
    }));
    expect(result.loginUrl).toBe(production);
    expect(result.member).toMatchObject({ id: 'invited-user', status: 'Invited' });
    expect(store.getState().auth.currentUser?.id).toBe('supervisor');
  });

  it('reports sending errors without adding a team member', async () => {
    api.signUp.mockResolvedValue({ data: { user: null }, error: { message: 'SMTP delivery failed' } });
    const store = supervisorStore();

    await expect(store.dispatch(inviteTeamMemberThunk(input)).unwrap()).rejects.toBe('SMTP delivery failed');
    expect(store.getState().auth.teamMembers).toEqual([]);
    expect(api.upsert).not.toHaveBeenCalled();
  });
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
