import React, { useEffect, useState } from 'react';
import { LogIn, UserPlus, ArrowLeft, MailCheck, KeyRound } from 'lucide-react';
import { api } from './api';
import { theme, techBackground } from './theme';
import { useLocaleT } from './i18n';
import { LanguageSwitcher } from './i18n/LanguageSwitcher';
import { GoogleSignIn } from './GoogleSignIn';
import { trackSignUp } from './analytics/tracking';

type AuthMode = 'login' | 'register';
type ApiError = { message?: string; verificationRequired?: boolean };

interface AuthProps {
    mode?: AuthMode;
    onLogin: () => void;
    onRegister?: () => void;
    onSwitchMode?: (mode: AuthMode) => void;
    onBackToLanding?: () => void;
}

export const Auth: React.FC<AuthProps> = ({
    mode = 'login',
    onLogin,
    onRegister,
    onSwitchMode,
    onBackToLanding,
}) => {
    const { t, locale } = useLocaleT();
    const [isLogin, setIsLogin] = useState(mode === 'login');
    // Onay kodu bekleyen e-posta; doluyken form yerine kod adımı gösterilir.
    const [verifyEmail, setVerifyEmail] = useState<string | null>(null);
    const [verifyAfterRegister, setVerifyAfterRegister] = useState(false);
    // Şifre sıfırlama: önce e-posta isteme adımı, sonra kod + yeni şifre adımı.
    const [forgotOpen, setForgotOpen] = useState(false);
    const [resetMode, setResetMode] = useState(false);
    const [newPassword, setNewPassword] = useState('');
    const [newPasswordRepeat, setNewPasswordRepeat] = useState('');
    const [code, setCode] = useState('');
    const [resendWait, setResendWait] = useState(0);
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [fullName, setFullName] = useState('');
    const [companyName, setCompanyName] = useState('');
    const [phoneNumber, setPhoneNumber] = useState('');
    const [error, setError] = useState('');
    const [successMessage, setSuccessMessage] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [focusedField, setFocusedField] = useState<string | null>(null);

    // Card entrance animation
    const [mounted, setMounted] = useState(false);
    useEffect(() => {
        const t = setTimeout(() => setMounted(true), 30);
        return () => clearTimeout(t);
    }, []);

    useEffect(() => {
        if (resendWait <= 0) return;
        const id = setTimeout(() => setResendWait((s) => s - 1), 1000);
        return () => clearTimeout(id);
    }, [resendWait]);

    const startVerification = (email: string, afterRegister: boolean) => {
        setVerifyEmail(email);
        setVerifyAfterRegister(afterRegister);
        setResetMode(false);
        setCode('');
        setError('');
        setSuccessMessage('');
        setResendWait(60);
    };

    const startReset = (email: string, waitSeconds = 60) => {
        setVerifyEmail(email);
        setVerifyAfterRegister(false);
        setResetMode(true);
        setForgotOpen(false);
        setCode('');
        setNewPassword('');
        setNewPasswordRepeat('');
        setError('');
        setSuccessMessage('');
        setResendWait(waitSeconds);
    };

    const handleForgotSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError('');
        setSuccessMessage('');
        setIsLoading(true);
        try {
            // Hesap yoksa da sunucu aynı yanıtı verir; kod adımı her durumda açılır.
            const res = await api.forgotPassword(username.trim(), locale);
            startReset(username.trim(), res.retryAfter ?? 60);
        } catch (err) {
            setError((err as ApiError).message || t('common.genericError'));
        } finally {
            setIsLoading(false);
        }
    };

    const finishLogin = (token: string, afterRegister: boolean) => {
        api.setToken(token);
        if (afterRegister) trackSignUp();
        if (afterRegister && onRegister) onRegister();
        else onLogin();
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError('');
        setSuccessMessage('');
        setIsLoading(true);

        try {
            if (isLogin) {
                const res = await api.login(username, password, locale);
                finishLogin(res.token, false);
            } else {
                const res = await api.register({
                    username,
                    password,
                    full_name: fullName,
                    company_name: companyName,
                    phone_number: phoneNumber,
                    lang: locale,
                });
                if (res.verificationRequired) startVerification(res.email || username.trim(), true);
                else finishLogin(res.token, true);
            }
        } catch (err) {
            const e = err as ApiError;
            if (e.verificationRequired) startVerification(username.trim(), false);
            else setError(e.message || t('common.genericError'));
        } finally {
            setIsLoading(false);
        }
    };

    const handleVerify = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!verifyEmail) return;
        setError('');
        setSuccessMessage('');
        if (resetMode) {
            if (newPassword.length < 6) {
                setError(t('auth.passwordTooShort'));
                return;
            }
            if (newPassword !== newPasswordRepeat) {
                setError(t('auth.passwordMismatch'));
                return;
            }
        }
        setIsLoading(true);
        try {
            if (resetMode) {
                const res = await api.resetPassword(verifyEmail, code.trim(), newPassword);
                setResetMode(false);
                finishLogin(res.token, false);
            } else {
                const res = await api.verifyEmail(verifyEmail, code.trim());
                finishLogin(res.token, verifyAfterRegister);
            }
        } catch (err) {
            setError((err as ApiError).message || t('common.genericError'));
        } finally {
            setIsLoading(false);
        }
    };

    const handleResend = async () => {
        if (!verifyEmail || resendWait > 0) return;
        setError('');
        setSuccessMessage('');
        try {
            if (resetMode) {
                const res = await api.forgotPassword(verifyEmail, locale);
                if (res.sent) {
                    setSuccessMessage(t('auth.resetCodeResent'));
                    setResendWait(60);
                } else if (res.retryAfter) {
                    setResendWait(res.retryAfter);
                }
                return;
            }
            const res = await api.resendVerificationCode(verifyEmail, locale);
            if (res.sent) {
                setSuccessMessage(t('auth.codeResent'));
                setResendWait(60);
            } else if (res.retryAfter) {
                setResendWait(res.retryAfter);
            }
        } catch (err) {
            setError((err as ApiError).message || t('common.genericError'));
        }
    };

    const leaveVerification = () => {
        setVerifyEmail(null);
        setResetMode(false);
        setForgotOpen(false);
        setCode('');
        setNewPassword('');
        setNewPasswordRepeat('');
        setError('');
        setSuccessMessage('');
        setIsLogin(true);
        if (onSwitchMode) onSwitchMode('login');
    };

    const handleToggleMode = () => {
        const next = !isLogin;
        setIsLogin(next);
        setForgotOpen(false);
        setError('');
        setSuccessMessage('');
        if (onSwitchMode) onSwitchMode(next ? 'login' : 'register');
    };

    // Reusable input style helper
    const inputStyle = (field: string): React.CSSProperties => ({
        width: '100%',
        boxSizing: 'border-box',
        background: '#fff',
        border: `1px solid ${focusedField === field ? theme.primary : theme.borderStrong}`,
        borderRadius: 12,
        padding: '12px 14px',
        color: theme.text,
        fontSize: 14,
        fontFamily: 'inherit',
        outline: 'none',
        transition: 'border-color 0.18s, box-shadow 0.18s, background 0.18s',
        boxShadow:
            focusedField === field
                ? theme.focusRing
                : 'none',
    });

    const labelStyle: React.CSSProperties = {
        color: theme.textMuted,
        fontSize: 11,
        fontWeight: 600,
        marginBottom: 6,
        letterSpacing: 0.6,
        textTransform: 'uppercase',
        display: 'block',
    };

    return (
        <div
            style={{
                position: 'relative',
                minHeight: '100vh',
                width: '100%',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                ...techBackground,
                fontFamily: theme.font,
                padding: '32px 24px',
                overflow: 'hidden',
            }}
        >
            {/* Sticky back link */}
            {onBackToLanding && (
                <button
                    type="button"
                    onClick={onBackToLanding}
                    style={{
                        position: 'fixed',
                        top: 24,
                        left: 24,
                        padding: '9px 16px',
                        background: 'rgba(255, 255, 255, 0.9)',
                        backdropFilter: 'blur(10px)',
                        WebkitBackdropFilter: 'blur(10px)',
                        border: `1px solid ${theme.border}`,
                        borderRadius: 999,
                        color: theme.textMuted,
                        boxShadow: theme.shadowSm,
                        fontSize: 13,
                        fontWeight: 500,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        zIndex: 10,
                        transition: 'background 0.18s, border-color 0.18s, color 0.18s',
                    }}
                    onMouseEnter={(e) => {
                        e.currentTarget.style.background = theme.primarySoft;
                        e.currentTarget.style.borderColor = 'rgba(124, 58, 237, 0.4)';
                        e.currentTarget.style.color = theme.primary;
                    }}
                    onMouseLeave={(e) => {
                        e.currentTarget.style.background = 'rgba(255, 255, 255, 0.9)';
                        e.currentTarget.style.borderColor = theme.border;
                        e.currentTarget.style.color = theme.textMuted;
                    }}
                >
                    <ArrowLeft size={14} /> {t('auth.backHome')}
                </button>
            )}
            <LanguageSwitcher style={{ position: 'fixed', top: 24, right: 24, zIndex: 10 }} />

            {/* Card */}
            <div
                style={{
                    position: 'relative',
                    zIndex: 1,
                    width: '100%',
                    maxWidth: isLogin || verifyEmail ? 440 : 560,
                    background: 'rgba(255, 255, 255, 0.92)',
                    backdropFilter: 'blur(20px)',
                    WebkitBackdropFilter: 'blur(20px)',
                    border: `1px solid ${theme.border}`,
                    borderRadius: 24,
                    padding: '40px 36px',
                    boxShadow: theme.shadowLg,
                    overflow: 'hidden',
                    opacity: mounted ? 1 : 0,
                    transform: mounted ? 'translateY(0)' : 'translateY(12px)',
                    transition: 'opacity 0.35s ease, transform 0.35s ease, max-width 0.3s ease',
                }}
            >
                <div aria-hidden style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 4, background: theme.gradient }} />
                {/* Header */}
                <div style={{ textAlign: 'center', marginBottom: 28 }}>
                    <img
                        src={`${import.meta.env.BASE_URL}logo-300x100.png?v=2`}
                        srcSet={`${import.meta.env.BASE_URL}logo-600x200.png?v=2 2x`}
                        alt="edXdocu"
                        width={300}
                        height={100}
                        style={{ display: 'block', height: 52, width: 'auto', margin: '0 auto 16px' }}
                    />
                    <h1
                        style={{
                            color: theme.text,
                            fontSize: 26,
                            fontWeight: 800,
                            letterSpacing: '-0.02em',
                            margin: 0,
                        }}
                    >
                        {verifyEmail
                            ? resetMode
                                ? t('auth.resetTitle')
                                : t(verifyAfterRegister ? 'auth.verifyTitle' : 'auth.verifyLoginTitle')
                            : forgotOpen ? t('auth.forgotTitle') : isLogin ? t('auth.welcomeBack') : t('auth.createTitle')}
                    </h1>
                    <p
                        style={{
                            color: theme.textMuted,
                            fontSize: 14,
                            marginTop: 8,
                            lineHeight: 1.5,
                        }}
                    >
                        {verifyEmail ? (
                            <>
                                {resetMode
                                    ? t('auth.resetSubBefore')
                                    : t(verifyAfterRegister ? 'auth.verifySubBefore' : 'auth.verifyLoginSubBefore')}
                                <strong style={{ color: theme.text, wordBreak: 'break-all' }}>{verifyEmail}</strong>
                                {resetMode
                                    ? t('auth.resetSubAfter')
                                    : t(verifyAfterRegister ? 'auth.verifySubAfter' : 'auth.verifyLoginSubAfter')}
                            </>
                        ) : forgotOpen ? t('auth.forgotSub') : isLogin ? t('auth.loginSub') : t('auth.registerSub')}
                    </p>
                </div>

                {/* Alerts */}
                {error && (
                    <div
                        role="alert"
                        style={{
                            color: theme.redText,
                            background: theme.redSoft,
                            border: '1px solid #fecaca',
                            padding: '10px 14px',
                            borderRadius: 10,
                            marginBottom: 18,
                            fontSize: 13,
                        }}
                    >
                        {error}
                    </div>
                )}
                {successMessage && (
                    <div
                        role="status"
                        style={{
                            color: theme.greenText,
                            background: theme.greenSoft,
                            border: '1px solid #a7f3d0',
                            padding: '10px 14px',
                            borderRadius: 10,
                            marginBottom: 18,
                            fontSize: 13,
                        }}
                    >
                        {successMessage}
                    </div>
                )}

                {verifyEmail ? (
                <form onSubmit={handleVerify} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    <div>
                        <label style={labelStyle}>{t('auth.code')}</label>
                        <input
                            type="text"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            pattern="[0-9]{6}"
                            maxLength={6}
                            required
                            autoFocus
                            placeholder="••••••"
                            value={code}
                            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                            onFocus={() => setFocusedField('code')}
                            onBlur={() => setFocusedField(null)}
                            style={{ ...inputStyle('code'), fontSize: 24, fontWeight: 700, letterSpacing: 10, textAlign: 'center' }}
                        />
                        <p style={{ color: theme.textSubtle, fontSize: 12, margin: '8px 0 0', lineHeight: 1.5 }}>
                            {t('auth.checkSpam')}
                        </p>
                    </div>
                    {resetMode && (
                        <>
                            <div>
                                <label style={labelStyle}>{t('auth.newPassword')}</label>
                                <input
                                    type="password"
                                    autoComplete="new-password"
                                    required
                                    placeholder="••••••••"
                                    value={newPassword}
                                    onChange={(e) => setNewPassword(e.target.value)}
                                    onFocus={() => setFocusedField('newPassword')}
                                    onBlur={() => setFocusedField(null)}
                                    style={inputStyle('newPassword')}
                                />
                            </div>
                            <div>
                                <label style={labelStyle}>{t('auth.newPasswordRepeat')}</label>
                                <input
                                    type="password"
                                    autoComplete="new-password"
                                    required
                                    placeholder="••••••••"
                                    value={newPasswordRepeat}
                                    onChange={(e) => setNewPasswordRepeat(e.target.value)}
                                    onFocus={() => setFocusedField('newPasswordRepeat')}
                                    onBlur={() => setFocusedField(null)}
                                    style={inputStyle('newPasswordRepeat')}
                                />
                            </div>
                        </>
                    )}
                    <button
                        type="submit"
                        disabled={isLoading || code.length !== 6}
                        style={{
                            marginTop: 6,
                            height: 48,
                            border: 'none',
                            borderRadius: 12,
                            fontSize: 15,
                            fontWeight: 700,
                            color: '#ffffff',
                            cursor: isLoading ? 'wait' : code.length !== 6 ? 'not-allowed' : 'pointer',
                            background: theme.gradient,
                            boxShadow: theme.shadowBrand,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 8,
                            fontFamily: 'inherit',
                            opacity: isLoading || code.length !== 6 ? 0.6 : 1,
                        }}
                    >
                        {isLoading ? t('auth.processing') : resetMode
                            ? <><KeyRound size={18} /> {t('auth.resetSubmit')}</>
                            : <><MailCheck size={18} /> {t('auth.verifySubmit')}</>}
                    </button>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
                        <button
                            type="button"
                            onClick={leaveVerification}
                            style={{ background: 'none', border: 'none', color: theme.textMuted, fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', padding: '6px 4px' }}
                        >
                            {t('auth.verifyBack')}
                        </button>
                        <button
                            type="button"
                            onClick={handleResend}
                            disabled={resendWait > 0}
                            style={{
                                background: 'none',
                                border: 'none',
                                color: resendWait > 0 ? theme.textSubtle : theme.primary,
                                fontSize: 13,
                                fontWeight: 600,
                                cursor: resendWait > 0 ? 'default' : 'pointer',
                                fontFamily: 'inherit',
                                padding: '6px 4px',
                            }}
                        >
                            {resendWait > 0 ? t('auth.resendIn', { seconds: resendWait }) : t('auth.resend')}
                        </button>
                    </div>
                </form>
                ) : forgotOpen ? (
                <form onSubmit={handleForgotSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    <div>
                        <label style={labelStyle}>{t('auth.email')}</label>
                        <input
                            type="email"
                            placeholder={t('auth.emailPh')}
                            required
                            autoFocus
                            value={username}
                            onChange={(e) => setUsername(e.target.value)}
                            onFocus={() => setFocusedField('username')}
                            onBlur={() => setFocusedField(null)}
                            style={inputStyle('username')}
                        />
                    </div>
                    <button
                        type="submit"
                        disabled={isLoading}
                        style={{
                            marginTop: 6,
                            height: 48,
                            border: 'none',
                            borderRadius: 12,
                            fontSize: 15,
                            fontWeight: 700,
                            color: '#ffffff',
                            cursor: isLoading ? 'wait' : 'pointer',
                            background: theme.gradient,
                            boxShadow: theme.shadowBrand,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 8,
                            fontFamily: 'inherit',
                            opacity: isLoading ? 0.75 : 1,
                        }}
                    >
                        {isLoading ? t('auth.processing') : <><KeyRound size={18} /> {t('auth.forgotSend')}</>}
                    </button>
                    <div style={{ marginTop: 8 }}>
                        <button
                            type="button"
                            onClick={() => { setForgotOpen(false); setError(''); setSuccessMessage(''); }}
                            style={{ background: 'none', border: 'none', color: theme.textMuted, fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', padding: '6px 4px' }}
                        >
                            {t('auth.verifyBack')}
                        </button>
                    </div>
                </form>
                ) : (
                <>
                <GoogleSignIn
                    mode={isLogin ? 'login' : 'register'}
                    onSuccess={(created) => {
                        if (created) trackSignUp();
                        if (created && onRegister) onRegister();
                        else onLogin();
                    }}
                    onError={(message) => { setSuccessMessage(''); setError(message); }}
                />

                <form
                    onSubmit={handleSubmit}
                    style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
                >
                    {!isLogin && (
                        <div
                            style={{
                                display: 'grid',
                                gridTemplateColumns: '1fr 1fr',
                                gap: 12,
                            }}
                        >
                            <div>
                                <label style={labelStyle}>{t('auth.fullName')}</label>
                                <input
                                    type="text"
                                    placeholder={t('auth.fullNamePh')}
                                    required
                                    value={fullName}
                                    onChange={(e) => setFullName(e.target.value)}
                                    onFocus={() => setFocusedField('fullName')}
                                    onBlur={() => setFocusedField(null)}
                                    style={inputStyle('fullName')}
                                />
                            </div>
                            <div>
                                <label style={labelStyle}>{t('auth.phone')}</label>
                                <input
                                    type="tel"
                                    placeholder={t('auth.phonePh')}
                                    value={phoneNumber}
                                    onChange={(e) => setPhoneNumber(e.target.value)}
                                    onFocus={() => setFocusedField('phoneNumber')}
                                    onBlur={() => setFocusedField(null)}
                                    style={inputStyle('phoneNumber')}
                                />
                            </div>
                        </div>
                    )}

                    {!isLogin && (
                        <div>
                            <label style={labelStyle}>{t('auth.company')}</label>
                            <input
                                type="text"
                                placeholder={t('auth.companyPh')}
                                required
                                value={companyName}
                                onChange={(e) => setCompanyName(e.target.value)}
                                onFocus={() => setFocusedField('companyName')}
                                onBlur={() => setFocusedField(null)}
                                style={inputStyle('companyName')}
                            />
                        </div>
                    )}

                    <div>
                        <label style={labelStyle}>{t('auth.email')}</label>
                        <input
                            type="email"
                            placeholder={t('auth.emailPh')}
                            required
                            value={username}
                            onChange={(e) => setUsername(e.target.value)}
                            onFocus={() => setFocusedField('username')}
                            onBlur={() => setFocusedField(null)}
                            style={inputStyle('username')}
                        />
                    </div>

                    <div>
                        <label style={labelStyle}>{t('auth.password')}</label>
                        <input
                            type="password"
                            placeholder="••••••••"
                            required
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            onFocus={() => setFocusedField('password')}
                            onBlur={() => setFocusedField(null)}
                            style={inputStyle('password')}
                        />
                        {isLogin && (
                            <div style={{ textAlign: 'right', marginTop: 8 }}>
                                <button
                                    type="button"
                                    onClick={() => { setForgotOpen(true); setError(''); setSuccessMessage(''); }}
                                    style={{
                                        background: 'none',
                                        border: 'none',
                                        color: theme.primary,
                                        fontSize: 13,
                                        fontWeight: 600,
                                        cursor: 'pointer',
                                        fontFamily: 'inherit',
                                        padding: '4px 2px',
                                    }}
                                >
                                    {t('auth.forgotLink')}
                                </button>
                            </div>
                        )}
                    </div>

                    <button
                        type="submit"
                        disabled={isLoading}
                        style={{
                            marginTop: 6,
                            height: 48,
                            border: 'none',
                            borderRadius: 12,
                            fontSize: 15,
                            fontWeight: 700,
                            color: '#ffffff',
                            cursor: isLoading ? 'wait' : 'pointer',
                            background: theme.gradient,
                            boxShadow: theme.shadowBrand,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 8,
                            fontFamily: 'inherit',
                            opacity: isLoading ? 0.75 : 1,
                            transition: 'transform 0.15s, box-shadow 0.2s, opacity 0.2s',
                        }}
                        onMouseEnter={(e) => {
                            if (isLoading) return;
                            e.currentTarget.style.transform = 'translateY(-1px)';
                            e.currentTarget.style.boxShadow =
                                '0 16px 36px rgba(109, 40, 217, 0.38)';
                        }}
                        onMouseLeave={(e) => {
                            e.currentTarget.style.transform = 'translateY(0)';
                            e.currentTarget.style.boxShadow = theme.shadowBrand;
                        }}
                    >
                        {isLoading ? (
                            t('auth.processing')
                        ) : isLogin ? (
                            <>
                                <LogIn size={18} /> {t('auth.login')}
                            </>
                        ) : (
                            <>
                                <UserPlus size={18} /> {t('auth.create')}
                            </>
                        )}
                    </button>
                </form>

                <div style={{ marginTop: 22, textAlign: 'center' }}>
                    <button
                        type="button"
                        onClick={handleToggleMode}
                        style={{
                            background: 'none',
                            border: 'none',
                            color: theme.primary,
                            fontSize: 13,
                            fontWeight: 600,
                            cursor: 'pointer',
                            fontFamily: 'inherit',
                            padding: '6px 10px',
                            borderRadius: 8,
                            transition: 'color 0.18s, background 0.18s',
                        }}
                        onMouseEnter={(e) => {
                            e.currentTarget.style.color = theme.primaryHover;
                            e.currentTarget.style.background = theme.primarySoft;
                        }}
                        onMouseLeave={(e) => {
                            e.currentTarget.style.color = theme.primary;
                            e.currentTarget.style.background = 'transparent';
                        }}
                    >
                        {isLogin ? t('auth.toRegister') : t('auth.toLogin')}
                    </button>
                </div>
                </>
                )}
            </div>

            {/* Footer mark */}
            <div
                style={{
                    position: 'relative',
                    zIndex: 1,
                    marginTop: 24,
                    color: theme.textSubtle,
                    fontSize: 12,
                    textAlign: 'center',
                }}
            >
                {t('auth.footer')}
            </div>
        </div>
    );
};