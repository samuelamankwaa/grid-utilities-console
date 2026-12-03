import type { SupabaseClient, User } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { createTeamDirectoryHandler } from '../../supabase/functions/team-directory/handler';
import type { UserRole } from '../../supabase/functions/team-directory/contracts';

const employeeEmail = 'crew@example.com';
const invite = { action: 'invite', name: 'Crew Member', email: employeeEmail, role: 'Employee' };

function account(role: UserRole, email: string): User {
  return {
    id: crypto.randomUUID(),
    email,
    aud: 'authenticated',
    app_metadata: { role },
    user_metadata: { name: email.split('@')[0], role },
    email_confirmed_at: '2026-12-03T00:00:00Z',
    created_at: '2026-12-03T00:00:00Z',
  };
}

function setup() {
  const supervisor = account('Supervisor', 'supervisor@example.com');
  const admin = account('Admin', 'admin@example.com');
  const employee = account('Employee', 'other@example.com');
  employee.user_metadata.role = 'Supervisor';
  const users = new Map([supervisor, admin, employee].map((user) => [user.id, user]));
  const createUser = vi.fn(async ({ email, app_metadata, user_metadata }: Partial<User>) => {
    if ([...users.values()].some((user) => user.email === email)) {
      return { data: { user: null }, error: { code: 'email_exists' } };
    }
    const user = account('Employee', email!);
    user.app_metadata = app_metadata!;
    user.user_metadata = user_metadata!;
    delete user.email_confirmed_at;
    users.set(user.id, user);
    return { data: { user }, error: null };
  });
  const deleteUser = vi.fn(async (id: string) => {
    users.delete(id);
    return { error: null as { status: number } | null };
  });
  const resend = vi.fn(async () => ({ error: null as { message: string } | null }));
  const supabase = {
    auth: {
      getUser: async (token: string) => ({ data: { user: users.get(token) ?? null }, error: null }),
      admin: {
        createUser,
        deleteUser,
        listUsers: async () => ({ data: { users: [...users.values()] }, error: null }),
        getUserById: async (id: string) => ({
          data: { user: users.get(id) ?? null },
          error: users.has(id) ? null : { status: 404 },
        }),
      },
    },
  } as unknown as SupabaseClient;
  const mail = { auth: { resend } } as unknown as SupabaseClient;
  const handler = createTeamDirectoryHandler(supabase, mail, 'test-service-secret');
  const request = (body: object, actor: User = supervisor) => handler(new Request('https://app.example.com/team-directory', {
    method: 'POST',
    headers: { Authorization: `Bearer ${actor.id}` },
    body: JSON.stringify(body),
  }));
  return { users, request, supervisor, admin, employee, createUser, deleteUser, resend };
}

describe('server team directory', () => {
  it('uses the server password preview for the invitation and keeps passwords out of directory reads', async () => {
    const { request, users, admin, resend, createUser } = setup();
    const preview = await request({ action: 'prepareInvitation', email: employeeEmail.toUpperCase() });
    expect(preview.status).toBe(200);
    expect(preview.headers.get('cache-control')).toBe('no-store');
    const draft = await preview.json();
    expect(draft.email).toBe(employeeEmail);
    expect(createUser).not.toHaveBeenCalled();
    expect(resend).not.toHaveBeenCalled();

    const response = await request({ ...invite, passwordDraftId: draft.id, password: 'user-supplied-password' });
    expect(response.status).toBe(201);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const { member, password } = await response.json();
    expect(member).toMatchObject({ email: employeeEmail, status: 'Invited' });
    expect(password).toMatch(/^Aa1![a-f0-9]{48}$/);
    expect(password).toBe(draft.password);
    expect(createUser).toHaveBeenCalledWith(expect.objectContaining({
      password, email_confirm: false, app_metadata: { role: 'Employee' },
    }));
    expect(resend).toHaveBeenCalledWith({
      type: 'signup', email: employeeEmail,
      options: { emailRedirectTo: 'https://grid-utilities-console-snowy.vercel.app/?auth=confirm' },
    });
    users.get(member.id)!.email_confirmed_at = '2026-12-03T00:00:00Z';

    const fromAnotherSession = await (await request({ action: 'list' }, admin)).text();
    expect(JSON.parse(fromAnotherSession).members).toContainEqual(expect.objectContaining({ id: member.id, status: 'Active' }));
    expect(fromAnotherSession).not.toContain(password);
  });

  it('hard-deletes the Auth account so the same address can receive a new invitation', async () => {
    const { admin, request, deleteUser } = setup();
    const first = await (await request(invite)).json();
    expect((await request(invite)).status).toBe(409);

    const removed = await request({ action: 'remove', memberId: first.member.id }, admin);
    expect(removed.status).toBe(200);
    expect(deleteUser).toHaveBeenCalledWith(first.member.id);
    const { members } = await (await request({ action: 'list' })).json();
    expect(members).not.toContainEqual(expect.objectContaining({ email: employeeEmail }));

    const second = await request(invite, admin);
    expect(second.status).toBe(201);
    expect((await second.json()).member.id).not.toBe(first.member.id);
  });

  it('ignores self-assigned roles and disallows privileged or self-targeted mutations', async () => {
    const { request, employee, supervisor, admin, deleteUser, createUser } = setup();
    expect((await request({ action: 'list' }, employee)).status).toBe(403);
    expect((await request({ action: 'prepareInvitation', email: employeeEmail }, employee)).status).toBe(403);
    expect((await request({ action: 'remove', memberId: supervisor.id }, admin)).status).toBe(403);
    expect((await request({ action: 'remove', memberId: supervisor.id })).status).toBe(403);
    expect((await request({ ...invite, role: 'Supervisor' }, admin)).status).toBe(403);
    expect(deleteUser).not.toHaveBeenCalled();
    expect(createUser).not.toHaveBeenCalled();
  });

  it('keeps the account visible when Auth rejects a deletion', async () => {
    const { request, deleteUser } = setup();
    const { member } = await (await request(invite)).json();
    deleteUser.mockResolvedValueOnce({ error: { status: 500 } });

    expect((await request({ action: 'remove', memberId: member.id })).status).toBe(502);
    const { members } = await (await request({ action: 'list' })).json();
    expect(members).toContainEqual(expect.objectContaining({ id: member.id }));
  });

  it('releases the email again when confirmation delivery fails', async () => {
    const { request, resend, users } = setup();
    resend.mockResolvedValueOnce({ error: { message: 'SMTP error' } });
    expect((await request(invite)).status).toBe(502);
    expect([...users.values()]).not.toContainEqual(expect.objectContaining({ email: employeeEmail }));
    expect((await request(invite)).status).toBe(201);
  });
});
