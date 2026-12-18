import React, { useState } from 'react';
import { X } from 'lucide-react';
import {
  AuditTrailEvent,
  CollaborationComment,
  Language,
  User,
} from '../types';
import { getRoleLabel, tr } from '../utils/i18n';
import {
  addCollaborationComment,
  hasPermission,
  resolveCollaborationComment,
} from '../utils/governanceEngine';

export interface CollaborationCommentModalProps {
  commentTarget: {
    targetType: CollaborationComment['targetType'];
    targetId: string;
    targetLabel: string;
  };
  lang: Language;
  comments: CollaborationComment[];
  auditTrail: AuditTrailEvent[];
  user: User;
  activeDossierId: string;
  onClose: () => void;
  onCommentsChange: (comments: CollaborationComment[]) => void;
}

export const CollaborationCommentModal: React.FC<CollaborationCommentModalProps> = ({
  commentTarget,
  lang,
  comments,
  auditTrail,
  user,
  activeDossierId,
  onClose,
  onCommentsChange,
}) => {
  const [inlineCommentDraft, setInlineCommentDraft] = useState('');

  const targetComments = comments.filter(
    (c) =>
      c.targetType === commentTarget.targetType &&
      c.targetId === commentTarget.targetId
  );

  return (
    <div
      className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-mono uppercase text-indigo-600">
              {tr(lang, 'Collaboration', 'التعاون والمراجعة', 'Collaboration')} ·{' '}
              {commentTarget.targetType === 'entry'
                ? tr(lang, 'Écriture', 'قيد', 'Entry')
                : commentTarget.targetType === 'expense'
                  ? tr(lang, 'Note de frais', 'مصاريف', 'Expense')
                  : commentTarget.targetType === 'document'
                    ? tr(lang, 'Document', 'وثيقة', 'Document')
                    : commentTarget.targetType}
            </p>
            <h3 className="text-sm font-bold text-slate-900 truncate">
              {commentTarget.targetLabel}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 max-h-72 overflow-y-auto space-y-3 bg-slate-50/50">
          {targetComments.length === 0 ? (
            <p className="text-xs text-slate-500 text-center py-6">
              {tr(
                lang,
                'Aucun commentaire sur cet élément pour le moment.',
                'لا توجد تعليقات على هذا العنصر حالياً.',
                'No comments on this item yet.'
              )}
            </p>
          ) : (
            targetComments.map((c) => (
              <div
                key={c.id}
                className="bg-white border border-slate-200 rounded-lg p-3 space-y-1"
              >
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                  <span>
                    <strong className="text-slate-900">{c.authorUsername}</strong> ·{' '}
                    {getRoleLabel(c.authorRole, lang)}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const res = resolveCollaborationComment(
                        comments,
                        auditTrail,
                        c.id,
                        user.username,
                        user.role
                      );
                      onCommentsChange(res.comments);
                    }}
                    className="text-indigo-600 hover:underline font-medium"
                  >
                    {c.resolved
                      ? tr(lang, 'Réouvrir', 'إعادة فتح', 'Reopen')
                      : tr(lang, 'Résoudre', 'تسوية', 'Resolve')}
                  </button>
                </div>
                <p
                  className={`text-xs ${
                    c.resolved ? 'line-through text-slate-400' : 'text-slate-800'
                  }`}
                >
                  {c.message}
                </p>
              </div>
            ))
          )}
        </div>

        {hasPermission(user.role, 'comments:write') && (
          <div className="p-4 border-t border-slate-200 flex items-center gap-2">
            <input
              type="text"
              value={inlineCommentDraft}
              onChange={(e) => setInlineCommentDraft(e.target.value)}
              placeholder={tr(
                lang,
                'Ajouter une annotation ou demande de justificatif...',
                'أضف ملاحظة أو طلب وثيقة ثبوتية...',
                'Add a review note or supporting document request...'
              )}
              className="flex-1 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs outline-none focus:border-indigo-600"
            />
            <button
              type="button"
              disabled={!inlineCommentDraft.trim()}
              onClick={() => {
                const res = addCollaborationComment(
                  comments,
                  auditTrail,
                  {
                    dossierId: activeDossierId,
                    targetType: commentTarget.targetType,
                    targetId: commentTarget.targetId,
                    targetLabel: commentTarget.targetLabel,
                    authorUsername: user.username,
                    authorRole: user.role,
                    message: inlineCommentDraft,
                  }
                );
                onCommentsChange(res.comments);
                setInlineCommentDraft('');
              }}
              className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg disabled:opacity-50"
            >
              {tr(lang, 'Envoyer', 'إرسال', 'Send')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
