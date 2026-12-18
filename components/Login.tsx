import React, { useState } from 'react';
import { Language, User } from '../types';
import { TRANSLATIONS } from '../constants';
import { LanguageSelector } from './LanguageSelector';
import { Eye, EyeOff, Lock, User as UserIcon } from 'lucide-react';
import { apiUrl, setAuthToken } from '../services/apiClient';

interface Props {
  lang: Language;
  onLanguageChange?: (lang: Language) => void;
  onLogin: (user: User) => void;
}

const ERROR_MESSAGES: Record<
  Language,
  { empty: string; invalid: string; rateLimited: string; network: string }
> = {
  fr: {
    empty: 'Veuillez saisir votre identifiant et votre mot de passe.',
    invalid: 'Identifiant, mot de passe incorrect ou compte désactivé.',
    rateLimited: 'Trop de tentatives de connexion. Veuillez patienter avant de réessayer.',
    network: 'Serveur d’authentification inaccessible. Vérifiez votre connexion.',
  },
  ar: {
    empty: 'يرجى إدخال اسم المستخدم وكلمة المرور.',
    invalid: 'اسم المستخدم أو كلمة المرور غير صحيحة أو الحساب معطل.',
    rateLimited: 'محاولات دخول كثيرة جداً. يرجى الانتظار قبل المحاولة مرة أخرى.',
    network: 'تعذر الاتصال بخادم المصادقة. يرجى التحقق من الاتصال.',
  },
  en: {
    empty: 'Please enter both username and password.',
    invalid: 'Invalid username, password, or disabled account.',
    rateLimited: 'Too many login attempts. Please wait before trying again.',
    network: 'Authentication server unreachable. Please check your connection.',
  },
};

export const Login: React.FC<Props> = ({ lang, onLanguageChange, onLogin }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const t = TRANSLATIONS[lang];
  const isRTL = lang === 'ar';
  const msg = ERROR_MESSAGES[lang];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUser = username.trim().toLowerCase();
    const cleanPass = password.trim();

    if (!cleanUser || !cleanPass) {
      setError(msg.empty);
      return;
    }

    setIsSubmitting(true);
    try {
      const response = await fetch(apiUrl('/api/auth/login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: cleanUser, password: cleanPass }),
      });

      if (response.ok) {
        const data = await response.json();
        if (data.token) setAuthToken(data.token);
        setError(null);
        onLogin(data.user);
        return;
      }

      if (response.status === 429) {
        setError(msg.rateLimited);
        return;
      }

      setError(msg.invalid);
    } catch {
      setError(msg.network);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      dir={isRTL ? 'rtl' : 'ltr'}
      className={`h-screen w-screen overflow-y-auto flex items-center justify-center bg-slate-50 px-4 py-8 ${
        isRTL ? 'font-arabic' : ''
      }`}
    >
      <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-8 sm:p-10 space-y-6 shadow-sm">
        {onLanguageChange && (
          <div className="flex justify-end">
            <LanguageSelector current={lang} onChange={onLanguageChange} />
          </div>
        )}

        <div className="text-center space-y-3">
          <div className="w-12 h-12 bg-slate-900 rounded-xl flex items-center justify-center text-white font-bold text-lg mx-auto">
            DZ
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900 tracking-tight">ComptaDZ SCF</h1>
            <p className="text-slate-500 font-medium text-xs mt-1">{t.scfCompliant}</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          {error && (
            <div
              role="alert"
              className="text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3.5 py-2.5"
            >
              {error}
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="login-username" className="text-xs font-medium text-slate-600 block">
              {t.username}
            </label>
            <div className="relative">
              <UserIcon
                className={`w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 pointer-events-none ${
                  isRTL ? 'right-3.5' : 'left-3.5'
                }`}
              />
              <input
                id="login-username"
                name="username"
                type="text"
                autoComplete="username"
                className={`w-full bg-slate-50 border border-slate-200 focus:border-indigo-600 focus:bg-white rounded-lg py-2.5 text-sm font-medium text-slate-900 outline-none transition-colors ${
                  isRTL ? 'pr-10 pl-4' : 'pl-10 pr-4'
                }`}
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value);
                  if (error) setError(null);
                }}
                required
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="login-password" className="text-xs font-medium text-slate-600 block">
              {t.password}
            </label>
            <div className="relative">
              <Lock
                className={`w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 pointer-events-none ${
                  isRTL ? 'right-3.5' : 'left-3.5'
                }`}
              />
              <input
                id="login-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                className={`w-full bg-slate-50 border border-slate-200 focus:border-indigo-600 focus:bg-white rounded-lg py-2.5 text-sm font-medium text-slate-900 outline-none transition-colors ${
                  isRTL ? 'pr-10 pl-10' : 'pl-10 pr-10'
                }`}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (error) setError(null);
                }}
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={
                  showPassword
                    ? lang === 'ar'
                      ? 'إخفاء كلمة المرور'
                      : lang === 'en'
                      ? 'Hide password'
                      : 'Masquer le mot de passe'
                    : lang === 'ar'
                    ? 'إظهار كلمة المرور'
                    : lang === 'en'
                    ? 'Show password'
                    : 'Afficher le mot de passe'
                }
                className={`p-1.5 text-slate-400 hover:text-slate-700 absolute top-1/2 -translate-y-1/2 transition-colors ${
                  isRTL ? 'left-2' : 'right-2'
                }`}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full bg-indigo-600 text-white py-3 rounded-lg font-semibold text-sm hover:bg-indigo-700 transition-colors cursor-pointer disabled:opacity-60"
          >
            {t.login}
          </button>
        </form>

        <div className="pt-4 border-t border-slate-100 text-center space-y-1">
          <p className="text-xs text-slate-400">
            {lang === 'ar'
              ? 'مكتب الخبرة المحاسبية · النظام المحاسبي المالي الجزائري (SCF)'
              : lang === 'en'
              ? 'Chartered Accounting Firm · Algerian SCF Standards'
              : "Cabinet d'Expertise Comptable · SCF Algérie"}
          </p>
        </div>
      </div>
    </div>
  );
};
