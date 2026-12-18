import { Language, User, UserRole } from '../types';
import { tr } from './i18n';
import { hasPermission } from './governanceEngine';

export function canWriteEntries(role: UserRole): boolean {
  return hasPermission(role, 'entries:write') || hasPermission(role, 'entries:approve');
}

export function ensureEntryWritePermission(
  user: User,
  lang: Language,
  showBanner: (type: 'error' | 'success' | 'info', msg: string) => void
): boolean {
  if (!canWriteEntries(user.role)) {
    showBanner(
      'error',
      tr(
        lang,
        'Votre rôle est en lecture seule pour les écritures comptables.',
        'دورك مخصص للقراءة فقط بالنسبة للقيود المحاسبية.',
        'Your role has read-only access for journal entries.'
      )
    );
    return false;
  }
  return true;
}
