export type UserRole = 'Supervisor' | 'Admin' | 'Employee';

export interface TeamMember {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  status: 'Active' | 'Invited';
  invitedAt: string;
}

export interface TeamInvitation {
  member: TeamMember;
  password: string;
  loginUrl: string;
}

export interface InvitationPasswordDraft {
  id: string;
  email: string;
  password: string;
}
