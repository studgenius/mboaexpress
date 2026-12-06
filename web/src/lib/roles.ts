// One name per account type, used everywhere (menu, header, profile, settings).
import type { UserRole } from '@/lib/types';

export const ROLE_LABEL: Record<UserRole, string> = {
  customer: 'Passenger',
  driver: 'Driver',
  owner: 'Private owner',
  admin: 'Administrator',
  partner: 'Business',
};

export const roleLabel = (role: string | null | undefined) => ROLE_LABEL[(role ?? 'customer') as UserRole] ?? 'Passenger';
