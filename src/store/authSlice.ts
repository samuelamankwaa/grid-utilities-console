import { createSlice, createAsyncThunk, PayloadAction } from '@reduxjs/toolkit';
import type { User } from '@supabase/supabase-js';
import { supabase } from '../utils/supabaseClient';
import { readEmailConfirmation } from '../utils/authLinks';
import { validateEmailAddress } from '../utils/helpers';
import type { UserRole } from '../../supabase/functions/team-directory/contracts';

export type { UserRole };

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  avatarUrl?: string;
  createdAt: string;
  lastLogin?: string;
}


interface AuthState {
  currentUser: UserProfile | null;
  previewRole: UserRole | null; // UI-only persona preview for Supervisors; never touches currentUser or localStorage
  isAuthenticated: boolean;
  isCheckingSession: boolean;
  isLoading: boolean;
  authError: string | null;
}


const initialState: AuthState = {
  currentUser: null,
  previewRole: null,
  isAuthenticated: false,
  isCheckingSession: true,
  isLoading: false,
  authError: null,
};

const toUserProfile = (user: User, fallbackEmail = ''): UserProfile => {
  const email = user.email || fallbackEmail;
  const metadata = user.user_metadata;
  const assignedRole = user.app_metadata?.role ?? metadata.role;
  const role = assignedRole === 'Supervisor' || assignedRole === 'Admin' ? assignedRole : 'Employee';
  return {
    id: user.id,
    email,
    name: metadata.name || metadata.full_name || email.split('@')[0] || 'User',
    role,
    createdAt: user.created_at,
    lastLogin: new Date().toISOString(),
  };
};

export const checkSessionThunk = createAsyncThunk<UserProfile | null, void, { rejectValue: string }>(
  'auth/checkSession',
  async (_, { rejectWithValue }) => {
    const callback = readEmailConfirmation(new URL(window.location.href));

    try {
      if (callback) {
        // Remove credentials from the URL before any async work or rendering.
        const cleanUrl = new URL(window.location.href);
        for (const name of ['auth', 'type', 'token_hash', 'error', 'error_code', 'error_description']) {
          cleanUrl.searchParams.delete(name);
        }
        cleanUrl.hash = '';
        window.history.replaceState(window.history.state, '', cleanUrl);

        if (callback.kind === 'error') return rejectWithValue(callback.message);

        const { data, error } = callback.kind === 'tokenHash'
          ? await supabase.auth.verifyOtp({ token_hash: callback.tokenHash, type: 'email' })
          : await supabase.auth.setSession({ access_token: callback.accessToken, refresh_token: callback.refreshToken });
        if (error || !data.session) {
          return rejectWithValue('This confirmation link is invalid or expired. Ask a supervisor for a new invitation.');
        }
      } else {
        const { data } = await supabase.auth.getSession();
        if (!data.session) return null;
      }

      const { data, error } = await supabase.auth.getUser();
      if (error || !data.user?.email_confirmed_at) {
        return rejectWithValue('Your email could not be verified. Sign in again or ask a supervisor for help.');
      }

      const user = toUserProfile(data.user);
      localStorage.setItem('grid_auth_user', JSON.stringify(user));
      return user;
    } catch {
      return rejectWithValue('Could not verify your session. Please try signing in again.');
    }
  }
);

// Login Thunk: Authenticates exclusively through Supabase Auth
export const loginThunk = createAsyncThunk(
  'auth/login',
  async ({ email, password }: { email: string; password: string }, { rejectWithValue }) => {
    const cleanEmail = email.trim().toLowerCase();

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });

      if (error || !data?.user) {
        return rejectWithValue(error?.message || 'Invalid email or password. Please verify your credentials.');
      }

      const user = toUserProfile(data.user, cleanEmail);
      localStorage.setItem('grid_auth_user', JSON.stringify(user));
      return user;
    } catch (err: any) {
      return rejectWithValue(err.message || 'Authentication service error. Please try again.');
    }
  }
);

// Update Profile Thunk
export const updateProfileThunk = createAsyncThunk(
  'auth/updateProfile',
  async ({ name, email }: { name: string; email: string }, { getState, rejectWithValue }) => {
    try {
      const state = getState() as { auth: AuthState };
      const current = state.auth.currentUser;
      if (!current) throw new Error('Not logged in');

      const emailValidation = validateEmailAddress(email);
      if (emailValidation) {
        return rejectWithValue(emailValidation);
      }

      const { data, error } = await supabase.auth.updateUser({
        email: email !== current.email ? email : undefined,
        data: { name },
      });
      if (error || !data.user) return rejectWithValue(error?.message || 'Failed to update profile');

      const updated = toUserProfile(data.user);
      localStorage.setItem('grid_auth_user', JSON.stringify(updated));
      return updated;
    } catch (err: any) {
      return rejectWithValue(err.message || 'Failed to update profile');
    }
  }
);

// Update Password Thunk
export const updatePasswordThunk = createAsyncThunk(
  'auth/updatePassword',
  async ({ newPassword }: { newPassword: string }, { rejectWithValue }) => {
    try {
      const { error } = await supabase.auth.updateUser({
        password: newPassword,
      });

      if (error) {
        return rejectWithValue(error.message);
      }
      return true;
    } catch (err: any) {
      return rejectWithValue(err.message || 'Failed to update password');
    }
  }
);


export const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    // UI-only persona preview for Supervisors (testing views); NEVER alters currentUser, NEVER persists
    setUiPreviewRole: (state, action: PayloadAction<UserRole | null>) => {
      if (state.currentUser?.role === 'Supervisor') {
        state.previewRole = action.payload;
      }
    },
    clearUiPreviewRole: (state) => {
      state.previewRole = null;
    },
    setCurrentUser: (state, action: PayloadAction<UserProfile>) => {
      state.currentUser = action.payload;
      state.isAuthenticated = true;
      localStorage.setItem('grid_auth_user', JSON.stringify(action.payload));
    },
    logout: (state) => {
      state.currentUser = null;
      state.previewRole = null;
      state.isAuthenticated = false;
      state.authError = null;
      localStorage.removeItem('grid_auth_user');
      try {
        supabase.auth.signOut();
      } catch {}
    },
    clearAuthError: (state) => {
      state.authError = null;
    },
  },
  extraReducers: (builder) => {
    // Session Check
    builder
      .addCase(checkSessionThunk.fulfilled, (state, action) => {
        state.isCheckingSession = false;
        state.currentUser = action.payload;
        state.isAuthenticated = !!action.payload;
      })
      .addCase(checkSessionThunk.rejected, (state, action) => {
        state.isCheckingSession = false;
        state.currentUser = null;
        state.isAuthenticated = false;
        state.authError = action.payload ?? 'Could not verify your session.';
      });

    // Login
    builder
      .addCase(loginThunk.pending, (state) => {
        state.isLoading = true;
        state.authError = null;
      })
      .addCase(loginThunk.fulfilled, (state, action) => {
        state.isLoading = false;
        state.isAuthenticated = true;
        state.currentUser = action.payload;
        state.previewRole = null;
        state.authError = null;
      })
      .addCase(loginThunk.rejected, (state, action) => {
        state.isLoading = false;
        state.authError = (action.payload as string) || 'Authentication failed';
      });

    builder.addCase(updateProfileThunk.fulfilled, (state, action) => {
      state.currentUser = action.payload;
    });
  },
});

export const {
  setUiPreviewRole,
  clearUiPreviewRole,
  setCurrentUser,
  logout,
  clearAuthError,
} = authSlice.actions;

export default authSlice.reducer;
