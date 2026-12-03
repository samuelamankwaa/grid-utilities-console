import { FunctionsHttpError } from '@supabase/supabase-js';
import type { TeamInvitation, TeamMember, UserRole } from '../../supabase/functions/team-directory/contracts';
import { supabase } from './supabaseClient';

type TeamRequest =
  | { action: 'list' }
  | { action: 'invite'; name: string; email: string; role: UserRole }
  | { action: 'updateRole'; memberId: string; role: UserRole }
  | { action: 'remove'; memberId: string };

async function invoke<T>(body: TeamRequest): Promise<T> {
  const { data, error } = await supabase.functions.invoke<T>('team-directory', { body });
  if (error instanceof FunctionsHttpError) {
    const response = await error.context.json().catch(() => null);
    if (typeof response?.error === 'string') throw new Error(response.error);
  }
  if (error || !data) throw new Error('Could not reach the team directory. Please try again.');
  return data;
}

export const listTeamMembers = async () =>
  (await invoke<{ members: TeamMember[] }>({ action: 'list' })).members;
export const sendTeamInvitation = (name: string, email: string, role: UserRole) =>
  invoke<TeamInvitation>({ action: 'invite', name, email, role });
export const updateTeamMemberRole = async (memberId: string, role: UserRole) =>
  (await invoke<{ member: TeamMember }>({ action: 'updateRole', memberId, role })).member;
export const removeTeamMember = (memberId: string) =>
  invoke<{ removedId: string }>({ action: 'remove', memberId });
