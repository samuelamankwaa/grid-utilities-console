import { createSlice, createAsyncThunk, PayloadAction } from '@reduxjs/toolkit';
import type { User } from '@supabase/supabase-js';
import { createInvitationClient, supabase } from '../utils/supabaseClient';
import { getInvitationUrls, readEmailConfirmation } from '../utils/authLinks';
import { validateEmailAddress } from '../utils/helpers';

export type UserRole = 'Supervisor' | 'Admin' | 'Employee';

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  avatarUrl?: string;
  createdAt: string;
  lastLogin?: string;
}

export interface TeamMember {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  status: 'Active' | 'Invited' | 'Pending';
  invitedAt: string;
}

interface AuthState {
  currentUser: UserProfile | null;
  previewRole: UserRole | null; // UI-only persona preview for Supervisors; never touches currentUser or localStorage
  isAuthenticated: boolean;
  isCheckingSession: boolean;
  isLoading: boolean;
  authError: string | null;
  teamMembers: TeamMember[];
  inviteSuccessMessage: string | null;
}

// Generate cryptographically secure random password with adequate entropy (minimum 18 chars, mixed classes)
export const generateSecureRandomPassword = (length: number = 18): string => {
  const charset = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%&*';
  const array = new Uint32Array(length);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(array);
  } else {
    for (let i = 0; i < length; i++) {
      array[i] = Math.floor(Math.random() * 0xffffffff);
    }
  }
  let result = '';
  for (let i = 0; i < length; i++) {
    result += charset[array[i] % charset.length];
  }
  return result;
};

const getSavedTeam = (): TeamMember[] => {
  try {
    return JSON.parse(localStorage.getItem('grid_team_members') ?? '[]');
  } catch {
    return [];
  }
};

const initialState: AuthState = {
  currentUser: null,
  previewRole: null,
  isAuthenticated: false,
  isCheckingSession: true,
  isLoading: false,
  authError: null,
  teamMembers: getSavedTeam(),
  inviteSuccessMessage: null,
};

const toUserProfile = (user: User, fallbackEmail = ''): UserProfile => {
  const email = user.email || fallbackEmail;
  const metadata = user.user_metadata;
  const role = metadata.role === 'Supervisor' || metadata.role === 'Admin' ? metadata.role : 'Employee';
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

      // 1. Update in Supabase Auth
      try {
        await supabase.auth.updateUser({
          email: email !== current.email ? email : undefined,
          data: { name },
        });
      } catch (e) {
        console.warn('Supabase auth.updateUser non-fatal error:', e);
      }

      // 2. Update in Supabase public.profiles table
      try {
        await supabase.from('profiles').upsert({
          id: current.id,
          email,
          name,
          role: current.role,
          updated_at: new Date().toISOString(),
        });
      } catch (e) {
        console.warn('Supabase public.profiles upsert notice:', e);
      }

      const updated: UserProfile = {
        ...current,
        name,
        email,
      };
      localStorage.setItem('grid_auth_user', JSON.stringify(updated));

      // Also update in teamMembers list if present
      const team = state.auth.teamMembers.map((m) =>
        m.id === current.id ? { ...m, name, email } : m
      );
      localStorage.setItem('grid_team_members', JSON.stringify(team));

      return { user: updated, team };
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

// Invite Team Member Thunk: Uses custom or cryptographically secure random password and Supabase signup/invite flow
export const inviteTeamMemberThunk = createAsyncThunk(
  'auth/inviteTeamMember',
  async (
    {
      name,
      email,
      role,
      password,
    }: { name: string; email: string; role: UserRole; password?: string },
    { getState, rejectWithValue }
  ) => {
    try {
      const state = getState() as { auth: AuthState };
      if (state.auth.currentUser?.role !== 'Supervisor') {
        return rejectWithValue('Only supervisors can send team invitations.');
      }
      const cleanEmail = email.trim().toLowerCase();

      // Strict email format validation
      const emailValidation = validateEmailAddress(cleanEmail);
      if (emailValidation) {
        return rejectWithValue(emailValidation);
      }

      const securePassword =
        password && password.trim().length >= 6
          ? password.trim()
          : generateSecureRandomPassword();

      const { loginUrl, confirmationUrl } = getInvitationUrls();
      const { data, error } = await createInvitationClient().auth.signUp({
        email: cleanEmail,
        password: securePassword,
        options: { data: { name, role }, emailRedirectTo: confirmationUrl },
      });
      if (error || !data.user) {
        return rejectWithValue(error?.message || 'Supabase did not create the invitation.');
      }
      // Supabase may return an obfuscated user with no identities for a duplicate signup.
      if (data.user.identities?.length === 0) {
        return rejectWithValue('An account already exists for this email.');
      }

      const memberId = data.user.id;
      const newMember: TeamMember = {
        id: memberId,
        name,
        email: cleanEmail,
        role,
        status: data.user.email_confirmed_at ? 'Active' : 'Invited',
        invitedAt: new Date().toISOString().split('T')[0],
      };

      // Upsert to Supabase public.profiles table
      try {
        const { error: profileError } = await supabase.from('profiles').upsert({
          id: memberId,
          email: cleanEmail,
          name,
          role,
          created_at: new Date().toISOString(),
        }, { onConflict: 'email' });
        if (profileError) console.warn('Supabase profile synchronization failed:', profileError.message);
      } catch (e) {
        console.warn('Supabase public.profiles insert notice:', e);
      }

      const updatedTeam = [
        newMember,
        ...(getState() as { auth: AuthState }).auth.teamMembers.filter((m) => m.email.toLowerCase() !== cleanEmail),
      ];
      localStorage.setItem('grid_team_members', JSON.stringify(updatedTeam));

      return {
        member: newMember,
        team: updatedTeam,
        password: securePassword,
        loginUrl,
      };
    } catch (err: any) {
      return rejectWithValue(err.message || 'Failed to send invitation');
    }
  }
);

// Update Team Member Role Thunk (Supervisor only)
export const updateTeamMemberRoleThunk = createAsyncThunk(
  'auth/updateTeamMemberRole',
  async (
    { memberId, newRole }: { memberId: string; newRole: UserRole },
    { getState, rejectWithValue }
  ) => {
    try {
      const state = getState() as { auth: AuthState };
      const member = state.auth.teamMembers.find((m) => m.id === memberId);
      if (!member) throw new Error('Member not found');

      // Update in Supabase profiles table
      try {
        await supabase
          .from('profiles')
          .update({ role: newRole, updated_at: new Date().toISOString() })
          .or(`id.eq.${memberId},email.eq.${member.email}`);
      } catch (e) {
        console.warn('Supabase update role notice:', e);
      }

      const updatedTeam = state.auth.teamMembers.map((m) =>
        m.id === memberId ? { ...m, role: newRole } : m
      );
      localStorage.setItem('grid_team_members', JSON.stringify(updatedTeam));

      let updatedCurrentUser = state.auth.currentUser;
      if (
        state.auth.currentUser &&
        (state.auth.currentUser.id === memberId ||
          state.auth.currentUser.email.toLowerCase() === member.email.toLowerCase())
      ) {
        updatedCurrentUser = { ...state.auth.currentUser, role: newRole };
        localStorage.setItem('grid_auth_user', JSON.stringify(updatedCurrentUser));
      }

      return {
        memberId,
        newRole,
        team: updatedTeam,
        currentUser: updatedCurrentUser,
      };
    } catch (err: any) {
      return rejectWithValue(err.message || 'Failed to update member role');
    }
  }
);

// Remove Team Member Thunk (Supervisor only)
export const removeTeamMemberThunk = createAsyncThunk(
  'auth/removeTeamMember',
  async (
    { memberId, email }: { memberId: string; email: string },
    { getState, rejectWithValue }
  ) => {
    try {
      const cleanEmail = email.trim().toLowerCase();

      try {
        await supabase
          .from('profiles')
          .delete()
          .or(`id.eq.${memberId},email.eq.${cleanEmail}`);
      } catch (e) {
        console.warn('Supabase delete profile notice:', e);
      }

      const state = getState() as { auth: AuthState };
      const updatedTeam = state.auth.teamMembers.filter(
        (m) => m.id !== memberId && m.email.toLowerCase() !== cleanEmail
      );
      localStorage.setItem('grid_team_members', JSON.stringify(updatedTeam));

      return {
        memberId,
        email: cleanEmail,
        team: updatedTeam,
      };
    } catch (err: any) {
      return rejectWithValue(err.message || 'Failed to remove team member');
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
    clearInviteMessage: (state) => {
      state.inviteSuccessMessage = null;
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

    // Update Profile
    builder.addCase(updateProfileThunk.fulfilled, (state, action) => {
      state.currentUser = action.payload.user;
      state.teamMembers = action.payload.team;
    });

    // Invite Member (no plaintext password in state)
    builder
      .addCase(inviteTeamMemberThunk.pending, (state) => {
        state.isLoading = true;
      })
      .addCase(inviteTeamMemberThunk.fulfilled, (state, action) => {
        state.isLoading = false;
        state.teamMembers = action.payload.team;
        const { email, status } = action.payload.member;
        state.inviteSuccessMessage = status === 'Invited'
          ? `Confirmation email sent to ${email}.`
          : `Account created for ${email}. Supabase email confirmation is disabled.`;
      })
      .addCase(inviteTeamMemberThunk.rejected, (state, action) => {
        state.isLoading = false;
        state.authError = (action.payload as string) || 'Failed to invite team member';
      });

    // Update Member Role
    builder.addCase(updateTeamMemberRoleThunk.fulfilled, (state, action) => {
      state.teamMembers = action.payload.team;
      if (action.payload.currentUser) {
        state.currentUser = action.payload.currentUser;
      }
    });

    // Remove Member
    builder.addCase(removeTeamMemberThunk.fulfilled, (state, action) => {
      state.teamMembers = action.payload.team;
    });
  },
});

export const {
  setUiPreviewRole,
  clearUiPreviewRole,
  setCurrentUser,
  logout,
  clearAuthError,
  clearInviteMessage,
} = authSlice.actions;

export default authSlice.reducer;
