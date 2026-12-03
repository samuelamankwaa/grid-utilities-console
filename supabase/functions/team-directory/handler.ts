import type { SupabaseClient, User } from '@supabase/supabase-js';
import type { TeamMember, UserRole } from './contracts.ts';

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};

const json = (body: object, status = 200) => Response.json(body, { headers, status });
const failure = (message: string, status: number) => json({ error: message }, status);
const isRole = (role: unknown): role is UserRole => role === 'Employee' || role === 'Admin' || role === 'Supervisor';
const trustedRole = (user: User): UserRole => isRole(user.app_metadata.role) ? user.app_metadata.role : 'Employee';

function toMember(user: User): TeamMember {
  return {
    id: user.id,
    name: typeof user.user_metadata.name === 'string' ? user.user_metadata.name : user.email?.split('@')[0] || 'Team member',
    email: user.email ?? '',
    role: trustedRole(user),
    status: user.email_confirmed_at ? 'Active' : 'Invited',
    invitedAt: (user.invited_at ?? user.created_at).slice(0, 10),
  };
}

function invitationUrls(appUrl: string) {
  const url = new URL(appUrl);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
    /^(?:localhost|.*\.localhost|127\..*|0\.0\.0\.0|\[::1\])\.?$/i.test(url.hostname)) {
    throw new Error('APP_URL must be the public HTTPS URL of the console.');
  }
  const loginUrl = url.href;
  url.searchParams.set('auth', 'confirm');
  return { loginUrl, confirmationUrl: url.href };
}

export function createTeamDirectoryHandler(
  admin: SupabaseClient,
  mail: SupabaseClient,
  appUrl = 'https://grid-utilities-console-snowy.vercel.app/',
) {
  return async (request: Request) => {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (request.method !== 'POST') return failure('Method not allowed.', 405);

    const token = /^Bearer (\S+)$/i.exec(request.headers.get('Authorization') ?? '')?.[1];
    if (!token) return failure('Sign in to manage the team directory.', 401);

    try {
      const { data: { user: actor }, error: authError } = await admin.auth.getUser(token);
      if (authError || !actor?.email_confirmed_at) return failure('Sign in to manage the team directory.', 401);
      const actorRole = trustedRole(actor);
      if (actorRole === 'Employee') return failure('A server-assigned Supervisor or Admin role is required.', 403);

      const body: Record<string, unknown> | null = await request.json().catch(() => null);
      if (!body || typeof body !== 'object') return failure('Invalid team directory request.', 400);

      if (body.action === 'list') {
        const members: TeamMember[] = [];
        const perPage = 100;
        for (let page = 1; ; page++) {
          const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
          if (error) return failure('Could not load the team directory.', 502);
          members.push(...data.users.filter((user) => user.email && !user.is_anonymous).map(toMember));
          if (data.users.length < perPage) break;
        }
        return json({ members });
      }

      if (body.action === 'invite') {
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        const role = body.role;
        if (!name || name.length > 120 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !isRole(role)) {
          return failure('Enter a valid name, email, and role.', 400);
        }
        if (actorRole === 'Admin' && role !== 'Employee') return failure('Admins can only invite Employees.', 403);
        const { loginUrl, confirmationUrl } = invitationUrls(appUrl);
        const random = crypto.getRandomValues(new Uint8Array(24));
        const password = 'Aa1!' + Array.from(random, (byte) => byte.toString(16).padStart(2, '0')).join('');

        const { data: { user }, error } = await admin.auth.admin.createUser({
          email, password, email_confirm: false,
          app_metadata: { role },
          user_metadata: { name, role },
        });
        if (error || !user) {
          if (error?.code === 'email_exists' || error?.code === 'user_already_exists') {
            return failure('An account already exists for this email.', 409);
          }
          return failure('Could not create the invited account.', 502);
        }

        // Use the existing Confirm signup template and production callback without
        // changing the supervisor's session or sending the password in the email.
        const delivery = await mail.auth.resend({
          type: 'signup',
          email,
          options: { emailRedirectTo: confirmationUrl },
        }).catch(() => null);
        if (!delivery || delivery.error) {
          const rollback = await admin.auth.admin.deleteUser(user.id).catch(() => null);
          if (!rollback || (rollback.error && rollback.error.status !== 404)) {
            return failure('Email could not be sent and account cleanup failed. Refresh the directory and remove the pending account before retrying.', 502);
          }
          return failure('Confirmation email could not be sent. Check the Supabase email settings and retry.', 502);
        }

        return json({ member: toMember(user), password, loginUrl }, 201);
      }

      if (body.action !== 'remove' && body.action !== 'updateRole') return failure('Unknown team directory action.', 400);
      if (typeof body.memberId !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(body.memberId)) {
        return failure('Invalid team member ID.', 400);
      }
      if (body.memberId === actor.id) return failure('You cannot remove or change the role of your own account.', 403);

      const { data: { user: member }, error: lookupError } = await admin.auth.admin.getUserById(body.memberId);
      if (lookupError?.status === 404 && body.action === 'remove') return json({ removedId: body.memberId });
      if (lookupError || !member) return failure('Could not load the selected account.', lookupError?.status === 404 ? 404 : 502);
      if (actorRole === 'Admin' && (trustedRole(member) !== 'Employee' || body.action === 'updateRole')) {
        return failure('Admins can only remove Employee accounts.', 403);
      }

      if (body.action === 'remove') {
        const { error } = await admin.auth.admin.deleteUser(member.id);
        if (error && error.status !== 404) return failure('Could not delete the account. It remains in the directory.', 502);
        return json({ removedId: member.id });
      }

      if (!isRole(body.role)) return failure('Select a valid role.', 400);
      const { data: { user }, error } = await admin.auth.admin.updateUserById(member.id, {
        app_metadata: { role: body.role },
        user_metadata: { role: body.role },
      });
      if (error || !user) return failure('Could not update the team member role.', 502);
      return json({ member: toMember(user) });
    } catch {
      return failure('The team directory request could not be completed.', 500);
    }
  };
}
